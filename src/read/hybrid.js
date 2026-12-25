// 합치기 방식 한 장 읽기: homr(음표) + Gemini(가사·코드·글자) + RapidOCR(글자 위치)
// 시험 도구(tools/hybrid.mjs)와 실제 처리기(tools/worker.mjs)가 함께 쓴다.
import sharp from 'sharp';
import { splitSystems } from './imageprep.js';
import { systemPrompt, lyricsPrompt, multiPrompt } from './prompts.js';
import { musicXmlToSheet, sanitizeSheet } from './sheetjson.js';
import { mergeSheets } from './merge.js';
import { homrPositions, geoAttach, markSystemEnds, reconcileChords, systemTracker } from './geoalign.js';
import { parseMusicXml } from '../core/index.js';

// homr가 찾은 음표 위치로 줄(시스템)의 위·아래 범위 정하기 — 사진에서 오선 찾기가 실패할 때 더 믿을 만함
// 줄 사이 빈칸은 위 줄의 가사(여러 절)와 아래 줄의 코드가 나눠 쓰므로 70% 지점에서 자름
export function systemBoxesFromHomr(homrXml, imgHeight) {
  const pos = homrPositions(homrXml).filter((p) => p.x !== null && p.y !== null);
  const sys = [];
  const isNew = systemTracker();
  for (const p of pos) {
    if (isNew(p)) sys.push({ y0: p.y, y1: p.y, n: 0 });
    const s = sys[sys.length - 1];
    s.y0 = Math.min(s.y0, p.y); s.y1 = Math.max(s.y1, p.y); s.n++;
  }
  // 같은 줄 안에서 위치가 뒤로 튄 경우(겹치는 세로 범위)는 한 줄로 합침
  const merged = [];
  for (const s of sys) {
    const last = merged[merged.length - 1];
    const h = Math.max(30, s.y1 - s.y0, last ? last.y1 - last.y0 : 0);
    if (last && s.y0 < last.y1 + h * 0.25 && s.y1 > last.y0 - h * 0.25) { last.y0 = Math.min(last.y0, s.y0); last.y1 = Math.max(last.y1, s.y1); last.n += s.n; }
    else merged.push({ ...s });
  }
  const good = merged.filter((s) => s.n >= 3);
  if (!good.length) return [];
  const gaps = good.slice(1).map((s, i) => s.y0 - good[i].y1).filter((g) => g > 0);
  const gap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : (good[0].y1 - good[0].y0 + 1) * 2;
  return good.map((s, i) => {
    const top = i === 0 ? s.y0 - Math.max(80, gap * 0.45) : good[i - 1].y1 + (s.y0 - good[i - 1].y1) * 0.7;
    const bottom = i === good.length - 1 ? s.y1 + Math.max(120, gap * 0.8) : s.y1 + (good[i + 1].y0 - s.y1) * 0.7;
    return { top: Math.max(0, Math.round(top)), bottom: Math.min(imgHeight, Math.round(bottom)) };
  });
}

async function cropSystems(imageBuf, boxes) {
  const meta = await sharp(imageBuf).metadata();
  const out = [];
  for (const b of boxes) {
    const h = Math.min(meta.height, b.bottom) - b.top;
    if (h < 20) continue;
    out.push(await sharp(imageBuf).extract({ left: 0, top: b.top, width: meta.width, height: h }).png().toBuffer());
  }
  return out;
}

// AI가 줄(시스템)별로 읽기 + 가사만 2배 확대해 한 번 더 읽기
// homrXml을 주면 homr 음표 위치로 줄을 자르고(오선 찾기가 덜 찾았을 때), 아니면 오선 찾기로 자름
export async function pageSystems(imageBuf, homrXml = null, log = () => {}) {
  const sp = await splitSystems(imageBuf);
  if (homrXml) {
    const meta = await sharp(imageBuf).metadata();
    const boxes = systemBoxesFromHomr(homrXml, meta.height);
    if (boxes.length > sp.systems.length) {
      log(`줄 나누기: 오선 찾기 ${sp.systems.length}줄 → homr 위치 ${boxes.length}줄`);
      sp.systems = await cropSystems(imageBuf, boxes);
    }
  }
  return sp;
}

// 줄 그림 여러 장을 묶어 한 번에 읽기. 묶음 응답이 이상하면 그 묶음만 한 줄씩 다시.
export const BATCH = 4;
async function readBatched(client, pngs, prompt, key, { batch = BATCH, log = () => {}, prep = (b) => b } = {}) {
  const out = [];
  for (let i = 0; i < pngs.length; i += batch) {
    const group = pngs.slice(i, i + batch);
    const imgs = [];
    for (const g of group) imgs.push({ mime: 'image/png', base64: (await prep(g)).toString('base64') });
    let got = null;
    if (group.length > 1) {
      try {
        const r = await client.json(multiPrompt(prompt, group.length, key), imgs);
        if (Array.isArray(r[key]) && r[key].length === group.length && r[key].every((x) => x && typeof x === 'object')) got = r[key];
        else log(`묶음 읽기 응답 모양이 다름 (${Array.isArray(r[key]) ? r[key].length : '없음'}/${group.length}) → 한 줄씩`);
      } catch (e) {
        if (/한도|quota|429/i.test(e.message)) throw e;
        log(`묶음 읽기 실패 → 한 줄씩: ${e.message.slice(0, 80)}`);
      }
    }
    if (!got) { got = []; for (const im of imgs) got.push(await client.json(prompt, [im])); }
    out.push(...got);
  }
  return out;
}

export async function aiReadPage(imageBuf, client, { lyrics = true, log = () => {}, homrXml = null, batch = BATCH } = {}) {
  const sp = await pageSystems(imageBuf, homrXml, log);
  const aiSheet = { title: '', keySignature: null, time: null, measures: [], model: null, systems: 0 };
  const reads = await readBatched(client, sp.systems, systemPrompt(), 'systems', { batch, log });
  for (const r of reads) {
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
  if (lyrics) await addLyricsReads(imageBuf, aiSheet, client, { log, systems: sp.systems, batch });
  return aiSheet;
}

export async function addLyricsReads(imageBuf, aiSheet, client, { log = () => {}, systems = null, batch = BATCH } = {}) {
  try {
    const sys = systems || (await splitSystems(imageBuf)).systems;
    const enlarge = async (png) => { const meta = await sharp(png).metadata(); return sharp(png).resize({ width: meta.width * 2 }).png().toBuffer(); };
    const raw = await readBatched(client, sys, lyricsPrompt(), 'lines', { batch, log, prep: enlarge });
    const reads = raw.map((r) => (Array.isArray(r.verses) ? r.verses.map((v) => (Array.isArray(v) ? v.map(String) : [])) : []));
    aiSheet.lyricsReads = reads;
    if (raw.some((r) => Array.isArray(r.chords))) aiSheet.chordReads = raw.map((r) => (Array.isArray(r.chords) ? r.chords.map(String) : []));
    aiSheet.lyricsModel = client.model;
  } catch (e) { log(`가사 다시 읽기 실패: ${e.message}`); }
  return aiSheet;
}

// homr MusicXML + AI 읽기 + (있으면) 글자 위치 → 합친 악보
// 돌려줌: { sheet, suspects, notes, report, omrSheet, aiSheet, seqSheet, geoOcrOnlySheet }
export function combinePage({ homrXml, aiSheet: rawAi, ocr = null }) {
  const aiSheet = sanitizeSheet(rawAi).sheet;
  const omrSheet = musicXmlToSheet(parseMusicXml(homrXml), { forceTreble: true });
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
      // 한 음 위에 코드가 겹치는 것은 AI도 이 마디에서 그렇게 봤을 때만 인정 (아니면 마지막 코드만)
      const stacked = (items) => items.some((it, k) => it.chord !== undefined && items[k + 1] && items[k + 1].chord !== undefined);
      const aiIdx = (m.pairs.find(([oi]) => oi === i) || [])[1];
      const aiM = aiSheet.measures[aiIdx];
      let gItems = structuredClone(g.sheet.measures[i].items);
      if (stacked(gItems) && !(aiM && stacked(aiM.items || []))) gItems = gItems.filter((it, k) => !(it.chord !== undefined && gItems[k + 1] && gItems[k + 1].chord !== undefined));
      const r = reconcileChords(gItems, om.items, [...extra(i - 1), ...extra(i + 1)]);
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
