// 합치기 시험: homr(음표) + AI(가사·코드·글자) → 채점
// 사용: node tools/hybrid.mjs --sheets tests/sheets/A --homr out/homr [--only 01] [--model 이름] [--use-cache] [--answers 정답폴더]
import fs from 'node:fs';
import path from 'node:path';
import { ensureXml, parseMusicXml } from '../src/core/index.js';
import { compareScores } from '../src/core/score.js';
import { GeminiClient } from '../src/read/gemini.js';
import { musicXmlToSheet, sheetToMusicXml, sanitizeSheet } from '../src/read/sheetjson.js';
import { aiReadPage, addLyricsReads, combinePage, pageSystems } from '../src/read/hybrid.js';
import { preparePhoto } from '../src/read/imageprep.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]] : a), []));
const sheetsDir = args.sheets || 'tests/sheets/A';
const homrDir = args.homr || 'out/homr';
await ensureXml();
const log = (s) => console.log(s);
const client = process.env.GEMINI_API_KEY ? new GeminiClient({ apiKey: process.env.GEMINI_API_KEY, model: args.model && args.model !== true ? args.model : null, log, allowLite: !args['no-lite'] }) : null;
const cacheDir = 'results/ai-cache';
fs.mkdirSync(cacheDir, { recursive: true });
// 읽다 끊긴 곡의 조각 저장 (--memo). 답에 가사가 들어 있으므로 비공개 저장소에서만 씀
if (client && args.memo) {
  const md = `${cacheDir}/parts`;
  fs.mkdirSync(md, { recursive: true });
  client.memo = {
    get: async (k) => (fs.existsSync(`${md}/${k}.json`) ? JSON.parse(fs.readFileSync(`${md}/${k}.json`, 'utf8')) : null),
    set: async (k, v, model) => { if (!/lite/.test(model || '')) fs.writeFileSync(`${md}/${k}.json`, JSON.stringify(v)); },
  };
}

const sheets = fs.readdirSync(sheetsDir).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort().filter((f) => !args.only || f.includes(`answer_${args.only}`));
const cats = ['음높이', '길이', '쉼표', '붙임줄', '가사', '코드', '코드 위치', '음표 빠짐·추가', '조표·박자표', '마디 수', '반복·기호'];
const rows = [];
for (const s of sheets) {
  const stem = s.replace(/\.[^.]+$/, '');
  // 정답이 없는 실제 악보(D계단)는 채점 없이 결과 악보만 저장 → 원본 사진과 눈으로 대조
  const idm = s.match(/answer_\d\d/);
  // --answers 폴더: 시험지 이름이 정답 파일 이름으로 시작하면 그 정답으로 채점 (비공개 저장소용)
  const ansDir = args.answers && args.answers !== true ? args.answers : null;
  const ansFile = ansDir && fs.existsSync(ansDir) ? fs.readdirSync(ansDir).filter((f) => f.endsWith('.musicxml')).find((f) => stem.startsWith(f.replace(/\.musicxml$/, ''))) : null;
  const answer = ansFile ? parseMusicXml(fs.readFileSync(path.join(ansDir, ansFile), 'utf8'))
    : idm ? parseMusicXml(fs.readFileSync(`tests/fixtures/${idm[0]}.musicxml`, 'utf8')) : null;
  const row = { sheet: s };
  const t0 = Date.now();
  const calls0 = client ? client.calls : 0;
  try {
    // AI 줄별 읽기 (캐시 있으면 재사용)
    const cacheFile = `${cacheDir}/${stem}.json`;
    let aiSheet;
    if (args['use-cache'] && fs.existsSync(cacheFile)) aiSheet = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    // 가벼운(lite) 모델로 읽은 캐시는 정식 모델만 쓰는 시험에서 다시 읽는다
    if (aiSheet && args['no-lite'] && client && /lite/.test(aiSheet.model || '')) aiSheet = null;
    // 처리기와 똑같이: 다듬은 그림 + homr 위치로 줄 나누기
    const homrFile0 = fs.readdirSync(homrDir).find((f) => f.startsWith(stem) && /\.(musicxml|xml)$/.test(f));
    const homrXml0 = homrFile0 ? fs.readFileSync(path.join(homrDir, homrFile0), 'utf8') : null;
    let prepared = null;
    const prep = async () => (prepared ||= (await preparePhoto(fs.readFileSync(path.join(sheetsDir, s)))).png);
    if (!aiSheet) {
      if (!client) throw new Error('GEMINI_API_KEY 없음');
      aiSheet = await aiReadPage(await prep(), client, { lyrics: false, log, homrXml: homrXml0 });
      fs.writeFileSync(cacheFile, JSON.stringify(aiSheet, null, 1));
    }
    // 가사만 2배 확대해 한 번 더 읽기 (다수결용) — 캐시에 없으면 이번에 읽어 저장
    if ((!aiSheet.lyricsReads || (args['chord-reads'] && !aiSheet.chordReads)) && client && !args['no-lyrics']) {
      const img = await prep();
      await addLyricsReads(img, aiSheet, client, { log, systems: (await pageSystems(img, homrXml0)).systems });
      if (aiSheet.lyricsReads) fs.writeFileSync(cacheFile, JSON.stringify(aiSheet, null, 1));
    }
    row.model = aiSheet.model;
    row.dropped = sanitizeSheet(aiSheet).dropped.length;
    const homrFile = fs.readdirSync(homrDir).find((f) => f.startsWith(stem) && /\.(musicxml|xml)$/.test(f));
    if (!homrFile) throw new Error('homr 결과 없음');
    const homrXml = fs.readFileSync(path.join(homrDir, homrFile), 'utf8');
    const ocrFile = args.ocr && args.ocr !== true ? path.join(args.ocr, stem + '.ocr.json') : null;
    const ocr = ocrFile && fs.existsSync(ocrFile) ? JSON.parse(fs.readFileSync(ocrFile, 'utf8')) : null;
    const c = combinePage({ homrXml, aiSheet, ocr });
    const score = (sh) => (answer ? compareScores(answer, parseMusicXml(sheetToMusicXml(sh).xml)).total : null);
    row.aiAlone = score({ ...c.aiSheet, keySignature: c.aiSheet.keySignature || { sharps: 0, flats: 0 }, time: c.aiSheet.time || '4/4' });
    row.homrAlone = score(musicXmlToSheet(parseMusicXml(homrXml)));
    row.seqOnly = score(c.seqSheet);
    if (c.geoOcrOnlySheet) row.geoOcrOnly = score(c.geoOcrOnlySheet);
    row.geo = c.report;
    const m = { suspects: c.suspects, notes: c.notes };
    const finalSheet = c.sheet;
    const { xml } = sheetToMusicXml(finalSheet);
    fs.mkdirSync('results/hybrid-xml', { recursive: true });
    fs.writeFileSync(`results/hybrid-xml/${stem}.musicxml`, xml);
    if (answer) {
      const g = compareScores(answer, parseMusicXml(xml));
      Object.assign(row, { errors: g.total, byCategory: g.count, details: g.details.slice(0, 20), suspects: m.suspects, notes: m.notes });
    } else Object.assign(row, { errors: '정답 없음', suspects: m.suspects, notes: m.notes });
  } catch (e) { row.failed = e.message; }
  row.calls = (client ? client.calls : 0) - calls0;
  row.seconds = Math.round((Date.now() - t0) / 1000);
  rows.push(row);
  log(`${row.failed ? '실패 ' + row.failed : `합치기 ${row.errors}개 (AI 혼자 ${row.aiAlone}, homr 혼자 ${row.homrAlone})`}  ${s}  AI ${row.calls}회 ${row.seconds}초`);
  // 정식 모델이 모두 붐비거나 한도 소진 → 나머지는 다음 실행으로 (호출 낭비 방지)
  if (row.failed && client && args['no-lite'] && (!client.model || /한도|답하는/.test(row.failed))) { log('정식 모델 사용 불가 — 나머지 시험지는 다음 실행으로 미룸'); break; }
}
let md = `# 합치기 시험 — ${sheetsDir} — ${new Date().toISOString()}\n\n- 모델: ${[...new Set(rows.map((r) => r.model).filter(Boolean))].join(', ') || '(캐시/없음)'}\n- AI 호출: ${client ? client.calls : 0}회\n\n`;
md += `| 시험지 | 최종 틀린 곳 | 순서 기반 | 위치(글자인식만) | AI 혼자 | homr 혼자 | ${cats.join(' | ')} | 의심 |\n|${'---|'.repeat(cats.length + 7)}\n`;
for (const r of rows) md += `| ${r.sheet} | ${r.failed ? '실패' : r.errors} | ${r.seqOnly ?? '-'} | ${r.geoOcrOnly ?? '-'} | ${r.aiAlone ?? '-'} | ${r.homrAlone ?? '-'} | ${cats.map((k) => (r.byCategory ? r.byCategory[k] : '-')).join(' | ')} | ${r.suspects ? r.suspects.length : '-'} |\n`;
md += `\n**합계: 합치기 ${rows.reduce((a, r) => a + (Number.isFinite(r.errors) ? r.errors : 0), 0)}개 / AI 혼자 ${rows.reduce((a, r) => a + (r.aiAlone || 0), 0)}개 / homr 혼자 ${rows.reduce((a, r) => a + (r.homrAlone || 0), 0)}개 (실패 ${rows.filter((r) => r.failed).length})**\n\n## 틀린 곳\n`;
for (const r of rows) {
  if (r.failed) { md += `- ${r.sheet}: 실패 — ${r.failed}\n`; continue; }
  for (const d of r.details || []) md += `- ${r.sheet} [${d.cat}] ${d.where}: 정답 \`${d.expected}\` / 결과 \`${d.actual}\`\n`;
  for (const sp of r.suspects || []) md += `  - (의심 표시) ${sp.index + 1}번째 마디: ${sp.why}\n`;
  for (const n of r.notes || []) md += `  - (참고) ${n}\n`;
  if (r.geo) md += `  - (위치) 줄 ${r.geo.systems}, 가사 글자 ${r.geo.lyricChars}개 중 ${r.geo.lyricPlaced}개 배치, 코드 ${r.geo.chordTokens}개 중 ${r.geo.chordPlaced}개 배치, 교정 ${r.geo.textFixes.length}건${r.geo.problems.length ? ', 문제: ' + r.geo.problems.slice(0, 4).join(' / ') : ''}\n`;
}
fs.writeFileSync('results/HYBRID-LATEST.md', md);
fs.writeFileSync(`results/hybrid-${path.basename(sheetsDir)}-${Date.now()}.json`, JSON.stringify(rows, null, 1));
console.log('\n' + md.split('## 틀린 곳')[0]);
