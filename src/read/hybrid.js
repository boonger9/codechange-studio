// 합치기 방식 한 장 읽기: homr(음표) + Gemini(가사·코드·글자) + RapidOCR(글자 위치)
// 시험 도구(tools/hybrid.mjs)와 실제 처리기(tools/worker.mjs)가 함께 쓴다.
import { parseChordSymbol } from '../core/chord.js';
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
        if (/한도|quota|429|답하는/i.test(e.message)) throw e;
        log(`묶음 읽기 실패 → 한 줄씩: ${e.message.slice(0, 80)}`);
      }
    }
    if (!got) { got = []; for (const im of imgs) got.push(await client.json(prompt, [im])); }
    out.push(...got);
  }
  return out;
}

export async function aiReadPage(imageBuf, client, { lyrics = true, strict = false, log = () => {}, homrXml = null, batch = BATCH } = {}) {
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
  if (lyrics) await addLyricsReads(imageBuf, aiSheet, client, { log, systems: sp.systems, batch, strict });
  return aiSheet;
}

// strict: 한도·붐빔으로 못 읽으면 그냥 넘어가지 않고 오류로 알림 (사이트 처리기: 덜 정확한 채로 끝내지 않고 기다렸다 이어 읽음)
export async function addLyricsReads(imageBuf, aiSheet, client, { log = () => {}, systems = null, batch = BATCH, strict = false } = {}) {
  try {
    const sys = systems || (await splitSystems(imageBuf)).systems;
    const enlarge = async (png) => { const meta = await sharp(png).metadata(); return sharp(png).resize({ width: meta.width * 2 }).png().toBuffer(); };
    const raw = await readBatched(client, sys, lyricsPrompt(), 'lines', { batch, log, prep: enlarge });
    const reads = raw.map((r) => (Array.isArray(r.verses) ? r.verses.map((v) => (Array.isArray(v) ? v.map(String) : [])) : []));
    aiSheet.lyricsReads = reads;
    if (raw.some((r) => Array.isArray(r.chords))) aiSheet.chordReads = raw.map((r) => (Array.isArray(r.chords) ? r.chords.map(String) : []));
    aiSheet.lyricsModel = client.model;
  } catch (e) {
    if (strict && (e.busy || /한도|답하는|계속 실패/.test(String(e.message)))) throw e;
    log(`가사 다시 읽기 실패: ${e.message}`);
  }
  return aiSheet;
}

// homr MusicXML + AI 읽기 + (있으면) 글자 위치 → 합친 악보
// 돌려줌: { sheet, suspects, notes, report, omrSheet, aiSheet, seqSheet, geoOcrOnlySheet }
// 코드 이름 바로잡기: 줄마다 '확대해서 읽은 코드 차례'와 합친 악보의 코드 차례를 맞춰, 뿌리음이 같은데 꾸밈(m6, 9, 7 …)이나
// 베이스가 다르면 확대 읽기를 따른다. 코드의 자리와 개수는 바꾸지 않는다. (2026-12-25)
export function fixChordNames(sheet, chordReads, sysMeasures) {
  const fixes = [];
  if (!Array.isArray(chordReads) || chordReads.length !== sysMeasures.length) return fixes;
  const parse = (n) => { try { return parseChordSymbol(n); } catch { return null; } };
  const root = (c) => (c && c.root ? c.root.step + c.root.alter : null);
  const bass = (c) => (c && c.bass ? c.bass.step + c.bass.alter : '');
  sysMeasures.forEach((mis, si) => {
    const have = mis.flatMap((mi) => sheet.measures[mi].items.filter((it) => it.chord !== undefined).map((it) => ({ it, mi, c: parse(it.chord) })));
    const read = chordReads[si].map((n) => ({ n, c: parse(n) })).filter((x) => x.c);
    if (!have.length || !read.length) return;
    const cost = (a, b) => (!a.c || root(a.c) !== root(b.c) ? 1.5 : (a.c.symbol === b.c.symbol ? 0 : 0.3 + (bass(a.c) === bass(b.c) ? 0 : 0.2)));
    const N = have.length, M = read.length;
    const D = Array.from({ length: N + 1 }, (_, i) => Array.from({ length: M + 1 }, (_, j) => (i ? (j ? 0 : i * 0.7) : j * 0.7)));
    for (let i = 1; i <= N; i++) for (let j = 1; j <= M; j++) D[i][j] = Math.min(D[i - 1][j - 1] + cost(have[i - 1], read[j - 1]), D[i - 1][j] + 0.7, D[i][j - 1] + 0.7);
    const used = new Set(); let matchedRead = 0;
    for (let i = N, j = M; i > 0 && j > 0;) {
      const a = have[i - 1], b = read[j - 1], cc = cost(a, b);
      if (Math.abs(D[i][j] - (D[i - 1][j - 1] + cc)) < 1e-9) {
        const keep = cc > 0 && cc < 1 && (
          (/(9|11|13)/.test(a.c.symbol) && !/(9|11|13)/.test(b.c.symbol)) // 자세한 이름을 줄이지 않음 (C11→C7)
          || (/^[A-G][#b]?$/.test(a.c.symbol) && b.c.symbol === a.c.symbol + '7')); // 단순 코드에 7만 붙음 = 음표 기둥 줄을 7로 본 것 (D→D7)
        used.add(a);
        if (cc < 1 && cc >= 0) matchedRead++;
        if (cc > 0 && cc < 1 && !keep) { fixes.push(`${a.mi + 1}마디 코드 이름 "${a.it.chord}"→"${b.c.symbol}" (확대 읽기)`); a.it.chord = b.c.symbol; }
        i--; j--;
      } else if (Math.abs(D[i][j] - (D[i - 1][j] + 0.7)) < 1e-9) i--; else j--;
    }
    // 확대 읽기의 코드가 모두 짝을 찾았는데 악보에 하나가 더 있으면 그것은 없는 코드
    if (matchedRead === M && N === M + 1) for (const a of have) if (!used.has(a)) {
      const items = sheet.measures[a.mi].items; items.splice(items.indexOf(a.it), 1);
      fixes.push(`${a.mi + 1}마디 코드 "${a.it.chord}" 지움 (확대 읽기에 없음)`);
    }
  });
  return fixes;
}

// 음표 프로그램이 보통 음표를 꾸밈음으로 잘못 본 것 되돌리기: 마디 박자가 안 맞고 이음줄이 없는 꾸밈음은 보통 음표
// (열어주소서 9마디 = 잘못 본 것, 주의 손이 전주 = 이음줄 달린 진짜 꾸밈음)
export function fixFalseGrace(xml) {
  let div = 1, beats = 4, type = 4;
  return xml.replace(/<measure\b[\s\S]*?<\/measure>/g, (m) => {
    const num = (re, d) => { const x = re.exec(m); return x ? +x[1] : d; };
    div = num(/<divisions>(\d+)</, div); beats = num(/<beats>(\d+)</, beats); type = num(/<beat-type>(\d+)</, type);
    if (!/<grace\b/.test(m)) return m;
    const NOTE = /<note\b[\s\S]*?<\/note>/g;
    let total = 0;
    for (const [n] of m.matchAll(NOTE)) if (!/<chord\s*\/>|<grace\b/.test(n)) total += +((/<duration>([\d.]+)</.exec(n) || [])[1] || 0);
    if (total === (beats * 4 * div) / type) return m; // 박자가 꼭 맞으면 진짜 꾸밈음
    const LEN = { quarter: 1, eighth: 0.5, '16th': 0.25 };
    return m.replace(NOTE, (n) => {
      if (!/<grace\b/.test(n) || /<slur\b/.test(n)) return n;
      const d = (LEN[(/<type>([^<]+)</.exec(n) || [])[1]] || 0.5) * div;
      return n.replace(/<grace\b[^>]*\/>/, '').replace('</pitch>', `</pitch><duration>${d}</duration>`);
    });
  });
}

// 코드 글자의 #을 옆 음표의 올림표로 잘못 본 것 지우기 (하나님의 부르심 전주: 'A2/C#' 바로 오른쪽의 높은 미)
export function dropChordSharps(sheet, pos, ocr) {
  if (!ocr || !ocr.lines) return 0;
  const boxes = ocr.lines.filter((l) => /^[A-G]/.test(l.text || '')).map((l) => {
    const xs = l.box.map((p) => p[0]), ys = l.box.map((p) => p[1]);
    return { x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  });
  const evs = sheet.measures.flatMap((m) => m.items.filter((it) => it.chord === undefined));
  if (evs.length !== pos.length) return 0;
  let n = 0;
  evs.forEach((it, k) => {
    if (!it.acc || pos[k].x === null) return;
    const { x, y } = pos[k];
    if (boxes.some((b) => { const h = b.y1 - b.y0; return x > b.x1 - h * 0.6 && x < b.x1 + h * 1.3 && y > b.y0 - h * 0.3 && y < b.y1 + h * 0.3; })) { it.acc = ''; n++; }
  });
  return n;
}

export function combinePage({ homrXml: homrRaw, aiSheet: rawAi, ocr = null }) {
  const homrXml = fixFalseGrace(homrRaw);
  const aiSheet = sanitizeSheet(rawAi).sheet;
  const omrSheet = musicXmlToSheet(parseMusicXml(homrXml), { forceTreble: true });
  const pos = homrPositions(homrXml);
  dropChordSharps(omrSheet, pos, ocr);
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
      // 단, AI도 그 마디에서 코드를 그만큼 봤으면 진짜 (자리만 다르게 적은 것)
      const nCh = (L) => L.filter((it) => it.chord !== undefined).length;
      // 잉크로 코드 자리를 하나하나 잰 줄은 겹친 코드도 그대로 믿음
      const inked = (g.report.inkSystemsList || []).includes((g.report.measureSystem || [])[i]);
      if (stacked(gItems) && !inked && !(aiM && (stacked(aiM.items || []) || nCh(aiM.items || []) >= nCh(gItems)))) gItems = gItems.filter((it, k) => !(it.chord !== undefined && gItems[k + 1] && gItems[k + 1].chord !== undefined));
      const r = reconcileChords(gItems, om.items, [...extra(i - 1), ...extra(i + 1)]);
      om.items = r.items;
      if (r.added.length) g.report.textFixes.push(`${i + 1}마디 코드 보완: ${r.added.join(', ')}`);
    });
    return out;
  };
  // 합치기에서 바로잡은 임시표·붙임줄을 위치 맞추기 쪽 악보에도 옮김 (안 하면 마지막에 homr 값으로 되돌아감)
  if (omrSheet.measures.length === m.sheet.measures.length) omrSheet.measures.forEach((om, i) => {
    if (replaced.has(i)) return;
    const a = om.items.filter((x) => x.pos !== undefined), b = m.sheet.measures[i].items.filter((x) => x.pos !== undefined);
    if (a.length === b.length && a.every((n, k) => n.pos === b[k].pos)) a.forEach((n, k) => { n.acc = b[k].acc; n.tie = b[k].tie; });
  });
  const geoOcrOnly = geoAttach(omrSheet, pos, ocr, null);
  const geo = geoAttach(omrSheet, pos, ocr, { ...aiSheet, _pairs: m.pairs });
  const finalSheet = build(geo);
  geo.report.textFixes.push(...fixChordNames(finalSheet, aiSheet.chordReads, geo.report.sysMeasures || []));
  return {
    sheet: finalSheet, suspects: m.suspects, notes: m.notes, report: geo.report,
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
