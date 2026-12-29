// 처리기: Firestore 대기열(jobs)을 읽어 사진 악보 읽기(read)와 수정 요청(fix)을 처리한다.
// GitHub Actions(worker.yml)에서 5분마다 실행. 공개 저장소라 로그에 악보 내용(가사·코드·사진)을 절대 남기지 않는다.
// 사용: node tools/worker.mjs --check  (대기 작업 수만 확인, GITHUB_OUTPUT에 has_jobs 기록)
//       node tools/worker.mjs          (처리)
// 필요: FIREBASE_SA(서비스 계정 JSON), GEMINI_API_KEY, homr(/tmp/v-homr), poppler(pdftoppm)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import sharp from 'sharp';
import { ensureXml, parseMusicXml, transposeXml } from '../src/core/index.js';
import { tonicOf } from '../src/core/pitch.js';
import { compareScores } from '../src/core/score.js';
import { GeminiClient } from '../src/read/gemini.js';
import { preparePhoto } from '../src/read/imageprep.js';
import { aiReadPage, combinePage, joinPages } from '../src/read/hybrid.js';
import { sheetToMusicXml, musicXmlToSheet, sanitizeSheet, durTicks } from '../src/read/sheetjson.js';
import { fixPrompt } from '../src/read/prompts.js';

const CHECK = process.argv.includes('--check');
const HOMR = process.env.HOMR_BIN || '/tmp/v-homr/bin/homr';
const PY = process.env.HOMR_PY || '/tmp/v-homr/bin/python';
const MAX_PAGES = 4;
const MAX_ATTEMPTS = 120; // 붐빔·한도 때문에 다시 기다린 횟수 상한 (30분 간격 깨우기 → 약 2~3일)
const log = (s) => console.log(`[처리기] ${s}`);
// Gemini 쪽 기록 중 모델 선택·교체·한도 정보만 남김 (읽은 내용이 섞일 수 있는 줄은 버림)
const aiLog = (s) => { if (/^(모델 |  \(한도 정보\)|  AI \d+회째)/.test(s)) console.log(`[AI] ${s.trim()}`); };

if (process.env.FIRESTORE_EMULATOR_HOST) initializeApp({ projectId: 'demo-ccs' }); // 시험용 에뮬레이터
else if (!process.env.FIREBASE_SA) { log('FIREBASE_SA 없음 — 종료'); process.exit(CHECK ? 0 : 1); }
else initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SA)) });
const db = getFirestore();

const queued = (await db.collection('jobs').where('status', '==', 'queued').get()).docs
  .sort((a, b) => (a.get('createdAt')?.toMillis?.() || 0) - (b.get('createdAt')?.toMillis?.() || 0));
// 처리 도중 멈춘 작업(30분 넘게 working) → 다시 대기열로
const stale = (await db.collection('jobs').where('status', '==', 'working').get()).docs
  .filter((d) => Date.now() - (d.get('startedAt')?.toMillis?.() || 0) > 30 * 60 * 1000);
for (const d of stale) await d.ref.update({ status: 'queued', message: '처리가 중간에 멈춰서 다시 기다리는 중입니다.' });

if (CHECK) {
  const n = queued.length + stale.length;
  const needRead = [...queued, ...stale].some((d) => d.get('kind') === 'read');
  log(`대기 작업 ${n}개`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `has_jobs=${n > 0}\nneed_read=${needRead}\n`);
  process.exit(0);
}

await ensureXml();
// 사진 읽기는 시험을 통과한 정식 모델만, 수정 요청(한 마디 고치기)은 가벼운 모델도 허용
const clients = {};
async function ai(kind = 'read') {
  const lite = kind === 'fix' || process.env.WORKER_ALLOW_LITE === '1';
  const key = lite ? 'lite' : 'full';
  if (clients[key] && clients[key].model) { clients[key].memo = null; return clients[key]; }
  if (!process.env.GEMINI_API_KEY) throw Object.assign(new Error('AI 열쇠 없음'), { busy: true });
  const c = new GeminiClient({ apiKey: process.env.GEMINI_API_KEY, log: aiLog, allowLite: lite });
  try { await c.warmup(); } catch { throw Object.assign(new Error('busy'), { busy: true }); }
  clients[key] = c;
  return c;
}

const jobs = [...queued, ...stale].slice(0, 6);
for (const snap of jobs) {
  const ref = snap.ref;
  const job = snap.data();
  const t0 = Date.now();
  if (job.kind === 'read' && job.parts) {
    const have = (await ref.collection('parts').count().get()).data().count;
    const age = Date.now() - (job.createdAt?.toMillis?.() || 0);
    if (have < job.parts && age < 15 * 60 * 1000) { log(`작업 ${ref.id}: 아직 올리는 중 — 건너뜀`); continue; }
  }
  // 다른 처리기가 먼저 잡았으면 건너뜀
  const took = await db.runTransaction(async (tx) => {
    const cur = await tx.get(ref);
    if (!cur.exists || cur.get('status') !== 'queued') return false;
    tx.update(ref, { status: 'working', startedAt: FieldValue.serverTimestamp(), attempts: (cur.get('attempts') || 0) + 1, message: job.kind === 'read' ? '악보를 읽는 중입니다… (3~5분)' : '고치는 중입니다…' });
    return true;
  });
  if (!took) continue;
  log(`작업 ${ref.id} (${job.kind}) 시작`);
  try {
    if (job.kind === 'read') await doRead(ref, job);
    else if (job.kind === 'fix') await doFix(ref, job);
    else throw new Error('알 수 없는 작업 종류');
    log(`작업 ${ref.id} 완료 (${Math.round((Date.now() - t0) / 1000)}초)`);
  } catch (e) {
    const attempts = (job.attempts || 0) + 1;
    // Gemini 한도 소진·붐빔·응답 없음은 사진 탓이 아님 → 기다렸다 다시
    if (/한도|Gemini|답하는|모델/.test(String(e.message)) && !e.userMessage) e.busy = true;
    // 하루 한도는 다음 날 풀리므로 횟수가 아니라 시간(3일)으로 기다림. 그 밖의 AI 오류는 정해진 횟수까지만
    const quota = /한도|답하는|busy/.test(String(e.message));
    const waited = (Date.now() - (job.createdAt?.toMillis?.() || 0)) / 3600000;
    if (e.busy && (quota ? waited < 72 : attempts < MAX_ATTEMPTS)) {
      await ref.update({ status: 'queued', message: '구글 AI가 붐비거나 오늘 쓸 수 있는 양을 다 써서 기다리는 중입니다. 자동으로 다시 시도합니다.' });
      log(`작업 ${ref.id}: AI 사용 불가 — 다음 실행에 다시 시도`);
      if (job.kind === 'read') break; // 정식 모델이 안 되면 남은 읽기도 기다림
      continue; // 수정 요청도 '실패'가 아니라 기다림으로 둠
    }
    await ref.update({ status: 'failed', message: e.userMessage || '처리하지 못했습니다. "다시 시도"를 누르거나, 더 밝고 반듯한 사진으로 다시 올려 주세요.', finishedAt: FieldValue.serverTimestamp() });
    // 공개 로그: 우리 코드의 오류 문구만 그대로, AI 응답·가사가 섞일 수 있는 부분은 가림
    log(`작업 ${ref.id} 실패: ${e.code || e.name || ''} ${String(e.message).split(/[:"]/)[0].slice(0, 80)}`);
  }
}

// ---------- 사진 악보 읽기 ----------
async function doRead(ref, job) {
  const parts = await ref.collection('parts').get();
  if (!parts.size) throw Object.assign(new Error('조각 없음'), { userMessage: '올린 파일을 찾지 못했습니다. 다시 올려 주세요.' });
  const buf = Buffer.concat(parts.docs.sort((a, b) => a.id.localeCompare(b.id)).map((d) => Buffer.from(d.get('data').toUint8Array ? d.get('data').toUint8Array() : d.get('data'))));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'job-'));
  try {
    // 1) 쪽 그림 만들기 (PDF는 쪽마다 300dpi, 사진은 방향 바로잡고 크기 맞춤)
    let pageFiles = [];
    if (/pdf/.test(job.mime || '') || buf.subarray(0, 4).toString() === '%PDF') {
      fs.writeFileSync(path.join(dir, 'in.pdf'), buf);
      const r = spawnSync('pdftoppm', ['-r', '300', '-gray', '-png', '-l', String(MAX_PAGES), path.join(dir, 'in.pdf'), path.join(dir, 'raw')], { timeout: 120000 });
      if (r.status !== 0) throw Object.assign(new Error('pdf'), { userMessage: 'PDF를 열지 못했습니다. 사진(JPG·PNG)으로 올려 주세요.' });
      pageFiles = fs.readdirSync(dir).filter((f) => /^raw.*\.png$/.test(f)).sort().map((f) => path.join(dir, f));
    } else {
      const f = path.join(dir, 'raw-1.png');
      fs.writeFileSync(f, buf);
      pageFiles = [f];
    }
    if (!pageFiles.length) throw Object.assign(new Error('no pages'), { userMessage: '악보 그림을 찾지 못했습니다.' });
    await ref.update({ message: `악보를 읽는 중입니다… (${pageFiles.length}쪽, 쪽마다 2~3분)` });

    // 2) 바로 세우기 → homr(음표) → 글자 위치
    const pages = [];
    for (let i = 0; i < pageFiles.length; i++) {
      // 실제 폰 사진 시험으로 정한 다듬기: 크게 줄이지 않고, 기울기 보정, 조명 고르게
      const { png: img } = await preparePhoto(fs.readFileSync(pageFiles[i]));
      const pf = path.join(dir, `page${i + 1}.png`);
      fs.writeFileSync(pf, img);
      const h = spawnSync(HOMR, [pf], { timeout: 20 * 60 * 1000, encoding: 'utf8' });
      const xf = pf.replace(/\.png$/, '.musicxml');
      if (!fs.existsSync(xf)) throw Object.assign(new Error(`homr 실패 (쪽 ${i + 1}, 코드 ${h.status})`), { userMessage: `${i + 1}쪽에서 오선 악보를 찾지 못했습니다. 악보 전체가 반듯하게 나오도록 다시 찍어 주세요.` });
      spawnSync(PY, ['tools/ocr_page.py', path.join(dir, 'ocr'), pf], { timeout: 10 * 60 * 1000, encoding: 'utf8' });
      const of = path.join(dir, 'ocr', `page${i + 1}.ocr.json`);
      pages.push({ img, homrXml: fs.readFileSync(xf, 'utf8'), ocr: fs.existsSync(of) ? JSON.parse(fs.readFileSync(of, 'utf8')) : null });
    }

    // 3) AI(가사·코드) → 합치기
    const c = await ai();
    // 읽은 조각을 작업 아래 저장 → 하루 한도로 끊겨도 다음 실행에서 이어 읽음
    const memo = ref.collection('ai');
    let reused = 0, asked = 0;
    // 시험용: AI를 N번 부른 뒤 한도가 끝난 것처럼 끊음 (worker_e2e)
    const cut = +process.env.WORKER_CUT_AFTER || 0;
    const request = GeminiClient.prototype.request;
    c.request = function (...a) { if (cut && asked >= cut) throw Object.assign(new Error('시험용 한도'), { busy: true }); asked++; return request.apply(this, a); };
    c.memo = {
      get: async (k) => { const d = await memo.doc(k).get(); if (d.exists) reused++; return d.exists ? JSON.parse(d.get('json')) : null; },
      set: async (k, v) => { await memo.doc(k).set({ json: JSON.stringify(v) }); },
    };
    const combined = [];
    let title = '';
    const waitedH = (Date.now() - (job.createdAt?.toMillis?.() || Date.now())) / 3600000; // 이틀을 기다려도 안 되면 확대 읽기 없이라도 끝냄
    for (const p of pages) {
      const aiSheet = await aiReadPage(p.img, c, { lyrics: true, strict: waitedH < 48, log: () => {}, homrXml: p.homrXml });
      if (!title && aiSheet.title) title = aiSheet.title;
      combined.push(combinePage({ homrXml: p.homrXml, aiSheet, ocr: p.ocr }));
    }
    log(`AI에 물은 횟수 ${asked}, 저장해 둔 조각 다시 쓴 횟수 ${reused}`);
    const all = joinPages(combined);
    const finalTitle = (job.title || title || '제목 없는 악보').slice(0, 200);
    const { xml } = sheetToMusicXml({ ...all.sheet, title: finalTitle });

    // 4) 조옮김 엔진으로 한 번 검사 (같은 키로 옮겨 보기)
    const doc = parseMusicXml(xml);
    const keyEl = doc.getElementsByTagName('key')[0];
    const fifths = keyEl ? +keyEl.getElementsByTagName('fifths')[0].textContent : 0;
    const mode = keyEl && (keyEl.getElementsByTagName('mode')[0] || {}).textContent === 'minor' ? 'minor' : 'major';
    const tonic = tonicOf(fifths, mode);
    const t = await transposeXml(xml, tonic, 'nearest');
    if (!t.ok) throw Object.assign(new Error('검산 실패'), { userMessage: '읽은 악보를 검산하지 못했습니다. 다시 시도해 주세요.' });

    const suspects = [...new Set(all.suspects.map((s) => s.index + 1))].sort((a, b) => a - b).slice(0, 200);
    // 시험곡(직접 만든 곡, 저작권 없음)이면 정답과 채점해서 기록 (C계단 실제 사진 시험)
    let graded = '';
    const tm = /시험곡\s*([1-5])/.exec(job.title || '');
    if (tm && fs.existsSync(`tests/fixtures/answer_0${tm[1]}.musicxml`)) {
      const g = compareScores(parseMusicXml(fs.readFileSync(`tests/fixtures/answer_0${tm[1]}.musicxml`, 'utf8')), doc);
      graded = ` (시험 채점: 틀린 곳 ${g.total}개)`;
      log(`시험곡 ${tm[1]} 채점: 틀린 곳 ${g.total}개 ${JSON.stringify(g.count)}`);
      for (const d of g.details.slice(0, 15)) log(`  [${d.cat}] ${d.where}: 정답 ${d.expected} / 결과 ${d.actual}`);
    }
    const songRef = await db.collection('songs').add({
      title: finalTitle, tonic, mode, xml, source: 'photo', suspects, jobId: ref.id,
      createdBy: job.createdBy, createdAt: FieldValue.serverTimestamp(),
    });
    await ref.update({ status: 'done', songId: songRef.id, message: (suspects.length ? `다 읽었습니다. 확인이 필요해 보이는 마디 ${suspects.length}곳에 점을 표시했습니다.` : '다 읽었습니다.') + graded, finishedAt: FieldValue.serverTimestamp() });
    // 올린 사진 조각은 지움 (저장 공간 절약)
    const batch = db.batch();
    parts.docs.forEach((d) => batch.delete(d.ref));
    (await ref.collection('ai').get()).docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- 수정 요청: N번째 마디를 말로 고치기 ----------
async function doFix(ref, job) {
  const songRef = db.collection('songs').doc(job.songId || '-');
  const song = await songRef.get();
  if (!song.exists) throw Object.assign(new Error('no song'), { userMessage: '곡을 찾지 못했습니다.' });
  const sheet = musicXmlToSheet(parseMusicXml(song.get('xml')));
  const i = (job.measure | 0) - 1;
  if (i < 0 || i >= sheet.measures.length) throw Object.assign(new Error('bad measure'), { userMessage: '마디 번호가 맞지 않습니다.' });
  const strip = (m) => (m ? { ...m, items: m.items } : null);
  const c = await ai('fix');
  const r = await c.json(fixPrompt({ measureJson: strip(sheet.measures[i]), before: strip(sheet.measures[i - 1]), after: strip(sheet.measures[i + 1]), request: job.request || '', keySignature: sheet.keySignature, time: sheet.time }));
  if (!r || !r.measure || !Array.isArray(r.measure.items)) throw Object.assign(new Error('bad fix'), { userMessage: '요청을 이해하지 못했습니다. 조금 더 구체적으로 적어 주세요. (예: "셋째 박 코드는 D입니다")' });
  const fixed = sanitizeSheet({ ...sheet, measures: [r.measure] }).sheet.measures[0];
  const len = (m) => m.items.filter((x) => x.chord === undefined).reduce((a, x) => a + ((durTicks(x.dur || x.rest) || {}).d || 0), 0);
  const changedRhythm = len(fixed) !== len(sheet.measures[i]);
  if (changedRhythm && !/박자|리듬|길이|쉼표|음표/.test(job.request || '')) throw Object.assign(new Error('rhythm changed'), { userMessage: '고치다가 박자가 달라져서 적용하지 않았습니다. 요청을 조금 더 자세히 적어 주세요.' });
  // 고치기 전 상태를 기록 (되돌리기용)
  await songRef.collection('history').add({ by: job.createdBy, at: FieldValue.serverTimestamp(), xml: song.get('xml'), note: `${i + 1}번째 마디: ${String(job.request || '').slice(0, 200)}`, measure: i + 1 });
  const out = structuredClone(sheet);
  out.measures[i] = { ...sheet.measures[i], ...fixed };
  const { xml } = sheetToMusicXml(out);
  const t = await transposeXml(xml, song.get('tonic'), 'nearest');
  if (!t.ok) throw Object.assign(new Error('check'), { userMessage: '고친 결과가 검산을 통과하지 못해 적용하지 않았습니다.' });
  const suspects = (song.get('suspects') || []).filter((n) => n !== i + 1);
  await songRef.update({ xml, suspects, updatedBy: job.createdBy, updatedAt: FieldValue.serverTimestamp() });
  await updateShares(job.songId, xml);
  await ref.update({ status: 'done', message: `${i + 1}번째 마디를 고쳤습니다. ${String(r.note || '').slice(0, 200)}`, finishedAt: FieldValue.serverTimestamp() });
}

// 찬양팀 링크도 새 악보로 (링크마다 정해 둔 키로 다시 옮김)
async function updateShares(songId, xml) {
  const shares = await db.collection('shares').where('songId', '==', songId).get();
  for (const s of shares.docs) {
    const t = await transposeXml(xml, s.get('tonic'), s.get('dir') || 'nearest');
    if (t.ok) await s.ref.update({ xml: t.xml, updatedAt: FieldValue.serverTimestamp() });
  }
}
