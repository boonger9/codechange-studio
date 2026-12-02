// 합치기 방식 한 장 읽기: homr(음표) + Gemini(가사·코드·글자) + RapidOCR(글자 위치)
// 시험 도구(tools/hybrid.mjs)와 실제 처리기(tools/worker.mjs)가 함께 쓴다.
import sharp from 'sharp';
import { splitSystems } from './imageprep.js';
import { systemPrompt, lyricsPrompt } from './prompts.js';
import { musicXmlToSheet, sanitizeSheet } from './sheetjson.js';
import { mergeSheets } from './merge.js';
import { homrPositions, geoAttach, markSystemEnds, reconcileChords } from './geoalign.js';
import { parseMusicXml } from '../core/index.js';

// AI가 줄(시스템)별로 읽기 + 가사만 2배 확대해 한 번 더 읽기
export async function aiReadPage(imageBuf, client, { lyrics = true, log = () => {} } = {}) {
  const sp = await splitSystems(imageBuf);
  const aiSheet = { title: '', keySignature: null, time: null, measures: [], model: null, systems: 0 };
  for (const png of sp.systems) {
    const r = await client.json(systemPrompt(), [{ mime: 'image/png', base64: png.toString('base64') }]);
    if (!aiSheet.keySignature && r.keySignature) aiSheet.keySignature = r.keySignature;
    if (r.keySignature) (aiSheet.keyVotes = aiSheet.keyVotes || []).push(r.keySignature);
    if (!aiSheet.time && r.time) aiSheet.time = r.time;
    if (!aiSheet.title && r.title) aiSheet.title = String(r.title).slice(0, 200);
    const ms = r.measures || [];
    ms.forEach((m, k) => { m._sys = aiSheet.systems; if (k === ms.length - 1) m._sysEnd = true; });
    aiSheet.systems += 1;
    aiSheet.measures.push(...ms);
  }
  aiSheet.model = client.model;
  if (lyrics) await addLyricsReads(imageBuf, aiSheet, client, { log, systems: sp.systems });
  return aiSheet;
}

export async function addLyricsReads(imageBuf, aiSheet, client, { log = () => {}, systems = null } = {}) {
  try {
    const sys = systems || (await splitSystems(imageBuf)).systems;
    const reads = [];
    for (const png of sys) {
      const meta = await sharp(png).metadata();
      const big = await sharp(png).resize({ width: meta.width * 2 }).png().toBuffer();
      const r = await client.json(lyricsPrompt(), [{ mime: 'image/png', base64: big.toString('base64') }]);
      reads.push(Array.isArray(r.verses) ? r.verses.map((v) => (Array.isArray(v) ? v.map(String) : [])) : []);
    }
    aiSheet.lyricsReads = reads;
    aiSheet.lyricsModel = client.model;
  } catch (e) { log(`가사 다시 읽기 실패: ${e.message}`); }
  return aiSheet;
}

// homr MusicXML + AI 읽기 + (있으면) 글자 위치 → 합친 악보
// 돌려줌: { sheet, suspects, notes, report, omrSheet, aiSheet, seqSheet, geoOcrOnlySheet }
export function combinePage({ homrXml, aiSheet: rawAi, ocr = null }) {
  const aiSheet = sanitizeSheet(rawAi).sheet;
  const omrSheet = musicXmlToSheet(parseMusicXml(homrXml));
  const pos = homrPositions(homrXml);
  markSystemEnds(omrSheet, pos);
  const m = mergeSheets(omrSheet, aiSheet);
  if (!ocr) return { sheet: m.sheet, suspects: m.suspects, notes: m.notes, report: null, omrSheet, aiSheet, seqSheet: m.sheet };
  const replaced = new Set(m.suspects.filter((x) => x.replaced).map((x) => x.index));
  const build = (g) => {
    const out = structuredClone(m.sheet);
    out.measures.forEach((om, i) => {
      if (replaced.has(i)) return; // AI 읽기로 바꾼 마디는 그대로
      // 이웃 마디에서 위치로 찾았지만 순서 기반에는 없는 코드 = 순서 기반이 밀렸다는 신호
      const names = (sh, k) => (((sh.measures[k] || {}).items) || []).filter((x) => x.chord !== undefined).map((x) => x.chord);
      const extra = (k) => { const left = names(m.sheet, k); return names(g.sheet, k).filter((n) => { const j = left.indexOf(n); if (j >= 0) { left.splice(j, 1); return false; } return true; }); };
      const r = reconcileChords(structuredClone(g.sheet.measures[i].items), om.items, [...extra(i - 1), ...extra(i + 1)]);
      om.items = r.items;
      if (r.added.length) g.report.textFixes.push(`${i + 1}마디 코드 보완: ${r.added.join(', ')}`);
    });
    return out;
  };
  const geoOcrOnly = geoAttach(omrSheet, pos, ocr, null);
  const geo = geoAttach(omrSheet, pos, ocr, { ...aiSheet, _pairs: m.pairs });
  return {
    sheet: build(geo), suspects: m.suspects, notes: m.notes, report: geo.report,
    omrSheet, aiSheet, seqSheet: m.sheet, geoOcrOnlySheet: build(geoOcrOnly),
  };
}

// 여러 쪽 합치기 (조표·박자표는 첫 쪽 기준, 마디는 이어 붙임)
export function joinPages(pages) {
  if (pages.length === 1) return pages[0];
  const first = structuredClone(pages[0]);
  let offset = first.sheet.measures.length;
  for (const p of pages.slice(1)) {
    first.sheet.measures.push(...structuredClone(p.sheet.measures));
    first.suspects.push(...p.suspects.map((s) => ({ ...s, index: s.index + offset })));
    first.notes.push(...p.notes);
    offset += p.sheet.measures.length;
  }
  return first;
}
