// 자동 받아 적기 순서 P1~P7 (설계서 §5). AI 호출은 client.json() 하나로만 한다.
import { qualityCheck, splitSystems } from './imageprep.js';
import { systemPrompt, pagePrompt, judgePrompt, comparePrompt } from './prompts.js';
import { sheetToMusicXml, sanitizeSheet } from './sheetjson.js';

const b64 = (buf) => ({ mime: 'image/png', base64: Buffer.from(buf).toString('base64') });

/** 비교용 표준형: 기본값 채우고 키 순서 고정 */
export function canonMeasure(m) {
  const items = (m.items || []).map((it) => {
    if (it.chord !== undefined) return { chord: String(it.chord).replace(/♯/g, '#').replace(/♭/g, 'b').trim() };
    if (it.rest !== undefined) return { rest: it.rest };
    return { pos: it.pos, acc: it.acc || '', dur: it.dur, tie: !!it.tie, lyrics: (it.lyrics || []).map((s) => (s || '').trim()) };
  });
  return {
    repeatStart: !!m.repeatStart, repeatEnd: !!m.repeatEnd, ending: m.ending || null,
    barEnd: m.barEnd || 'normal', segno: !!m.segno, coda: !!m.coda,
    texts: (m.texts || []).map((t) => String(t).trim()).filter(Boolean), items,
  };
}
const same = (a, b) => JSON.stringify(canonMeasure(a)) === JSON.stringify(canonMeasure(b));

function validMeasureList(x) {
  return x && Array.isArray(x.measures) && x.measures.every((m) => m && Array.isArray(m.items));
}

/**
 * @param {Buffer[]} pages 쪽 그림들 (PNG/JPG)
 * @param {object} o { client: GeminiClient, render: async(fragment)=>pngBuffer, notes: string[], log, maxCompareRounds }
 */
export async function readScore(pages, o) {
  const { client, render, notes = [], log = () => {}, maxCompareRounds = 3 } = o;
  const report = { quality: [], warnings: [], steps: [], suspects: [] };
  const step = (s) => { report.steps.push(s); log(s); };

  // P1 사진 다듬기
  const systems = []; // {page, idx, png}
  const pageImgs = [];
  for (let p = 0; p < pages.length; p++) {
    const q = await qualityCheck(pages[p]);
    report.quality.push(q);
    if (!q.ok) throw Object.assign(new Error(q.problems.join(' ')), { userMessage: true });
    report.warnings.push(...(q.warnings || []));
    const sp = await splitSystems(pages[p]);
    step(`P1 ${p + 1}쪽: 기울기 ${sp.angle}°, 줄 ${sp.systems.length}개`);
    if (!sp.systems.length) throw Object.assign(new Error('악보의 오선을 찾지 못했습니다. 악보 전체가 나오게 다시 찍어 주세요.'), { userMessage: true });
    pageImgs.push(sp.page);
    sp.systems.forEach((png, idx) => systems.push({ page: p, idx, png }));
  }

  // P2 줄별 읽기
  let keySignature = null, time = null;
  const A = []; // {m, sys, k}
  for (let s = 0; s < systems.length; s++) {
    const r = await client.json(systemPrompt({ notes }), [b64(systems[s].png)]);
    if (!validMeasureList(r)) throw new Error(`${s + 1}번째 줄 읽기 결과 형식이 이상합니다.`);
    if (!keySignature && r.keySignature) keySignature = r.keySignature;
    if (!time && r.time) time = r.time;
    r.measures.forEach((m, k) => A.push({ m, sys: s, k: k + 1 }));
  }
  step(`P2 줄별 읽기: ${A.length}마디`);

  // P3 전체 읽기
  const B = [];
  let title = '';
  for (let p = 0; p < pageImgs.length; p++) {
    const r = await client.json(pagePrompt({ notes }), [b64(pageImgs[p])]);
    if (!validMeasureList(r)) { step(`P3 ${p + 1}쪽 형식 이상 — 건너뜀`); continue; }
    if (p === 0) { title = r.title || ''; keySignature = keySignature || r.keySignature; time = time || r.time; }
    B.push(...r.measures);
  }
  step(`P3 전체 읽기: ${B.length}마디`);

  // P4 대조·재판정
  let disagreements = 0;
  if (A.length === B.length) {
    for (let i = 0; i < A.length; i++) {
      if (same(A[i].m, B[i])) continue;
      disagreements++;
      const r = await client.json(judgePrompt({ measureIndexInSystem: A[i].k, candidates: [canonMeasure(A[i].m), canonMeasure(B[i])], notes }), [b64(systems[A[i].sys].png)]);
      if (r && r.measure && Array.isArray(r.measure.items)) A[i].m = r.measure;
      else report.suspects.push({ index: i, why: '두 번 읽은 결과가 달라 재판정했으나 응답 이상' });
    }
    step(`P4 대조: 다른 마디 ${disagreements}개 재판정`);
  } else {
    step(`P4 대조: 마디 수가 다름 (줄별 ${A.length} / 전체 ${B.length}) — 줄별 결과 사용, 이후 검사 강화`);
    report.warnings.push('두 번 읽은 마디 수가 달랐습니다.');
  }

  const build = () => sheetToMusicXml(sanitizeSheet({ title, keySignature: keySignature || { sharps: 0, flats: 0 }, time: time || '4/4', measures: A.map((x) => x.m) }).sheet);

  // P5 규칙 검사 → 문제 마디 다시 읽기 (최대 2회)
  for (let round = 1; round <= 2; round++) {
    const { issues } = build();
    const byIdx = new Map();
    for (const is of issues) {
      if (typeof is.index !== 'number') continue;
      byIdx.set(is.index, (byIdx.get(is.index) ? byIdx.get(is.index) + '; ' : '') + is.msg);
    }
    step(`P5 규칙 검사 ${round}회: 문제 마디 ${byIdx.size}개`);
    if (!byIdx.size) break;
    for (const [i, why] of byIdx) {
      const r = await client.json(judgePrompt({ measureIndexInSystem: A[i].k, candidates: [canonMeasure(A[i].m)], reason: why, notes }), [b64(systems[A[i].sys].png)]);
      if (r && r.measure && Array.isArray(r.measure.items)) A[i].m = r.measure;
    }
  }

  // P6 다시 그려서 대조 (최대 maxCompareRounds회)
  let pending = new Set(systems.map((_, s) => s));
  for (let round = 1; round <= maxCompareRounds && pending.size; round++) {
    const next = new Set();
    let diffs = 0;
    for (const s of pending) {
      const members = A.map((x, i) => ({ ...x, i })).filter((x) => x.sys === s);
      if (!members.length) continue;
      const frag = { title: '', keySignature: keySignature || { sharps: 0, flats: 0 }, time: time || '4/4', measures: members.map((x) => x.m) };
      let png;
      try { png = await render(frag); } catch (e) { step(`P6 ${s + 1}번째 줄 그리기 실패: ${e.message}`); continue; }
      const r = await client.json(comparePrompt({ count: members.length }), [b64(systems[s].png), b64(png)]);
      const list = (r && Array.isArray(r.differences)) ? r.differences : [];
      for (const d of list) {
        const mem = members[(d.measure || 0) - 1];
        if (!mem) continue;
        diffs++;
        const j = await client.json(judgePrompt({ measureIndexInSystem: mem.k, candidates: [canonMeasure(A[mem.i].m)], reason: `A re-engraving differed from the original: ${d.what}`, notes }), [b64(systems[s].png)]);
        if (j && j.measure && Array.isArray(j.measure.items)) A[mem.i].m = j.measure;
        next.add(s);
        if (round === maxCompareRounds) report.suspects.push({ index: mem.i, why: d.what });
      }
    }
    step(`P6 다시 그려 대조 ${round}회: 차이 ${diffs}곳`);
    pending = next;
  }

  // P7 확정
  const { xml, issues } = build();
  for (const is of issues) report.suspects.push({ where: is.where, why: is.msg });
  step(`P7 확정: ${A.length}마디, 남은 의심 ${report.suspects.length}곳, AI 호출 ${client.calls}회`);
  return { xml, sheet: { title, keySignature, time, measures: A.map((x) => x.m) }, report, calls: client.calls };
}

