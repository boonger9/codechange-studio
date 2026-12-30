// 위치 기반 연결: homr 음표 위치(imgpos) + RapidOCR 글자 위치 → 가사·코드를 바로 아래·위 음표에 붙임
import { cleanSyllable } from './sheetjson.js';
import { durTicks } from './sheetjson.js';
import { parseChordSymbol } from '../core/chord.js';
const isChord = (x) => { try { parseChordSymbol(x); return true; } catch { return false; } };
// AI 글자(가사·코드 이름)는 '맞춤법 교정용'으로만 쓴다. 자리는 그림 속 위치로 정한다.

const HANGUL = /[가-힣]/;
const CHORD_START = /^[A-G]/;

/**
 * homr 음표가 새 줄(시스템)로 넘어갔는지: 가로 위치가 크게 되돌아가고, 세로로 지금 줄보다 아래일 때만
 * (사진에서 homr 위치가 한 줄 안에서 뒤로 튀는 일이 있어 가로만 보면 줄이 잘못 쪼개졌다, 2026-12-04)
 */
export function systemTracker() {
  let prevX = -Infinity, y0 = Infinity, y1 = -Infinity, started = false;
  return (p) => {
    let isNew = false;
    if (!started) { isNew = true; started = true; }
    else if (p.x < prevX - 300 && (p.y === null || p.y > y1 + Math.max(20, (y1 - y0) * 0.25))) isNew = true;
    if (isNew) { y0 = Infinity; y1 = -Infinity; }
    if (p.y !== null) { y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    prevX = p.x;
    return isNew;
  };
}

/** homr 위치로 줄(시스템) 끝 마디 표시: 합치기 전에 호출 (끝 세로줄 판단용) */
export function markSystemEnds(omr, pos) {
  let k = 0, lastMi = -1;
  const isNew = systemTracker();
  omr.measures.forEach((m, mi) => {
    for (const it of m.items) {
      if (it.pos === undefined && it.rest === undefined) continue;
      const p = pos[k++];
      if (p && p.x !== null) {
        if (isNew(p) && lastMi >= 0) omr.measures[lastMi]._sysEnd = true;
      }
      lastMi = mi;
    }
  });
  return omr;
}

/** homr MusicXML 원문에서 음표·쉼표마다 그림 위치 읽기 (문서 순서) */
export function homrPositions(xmlText) {
  const out = [];
  for (const m of xmlText.matchAll(/<note\b[\s\S]*?<\/note>/g)) {
    if (/<chord\s*\/>|<grace\b/.test(m[0])) continue; // 겹친 음·꾸밈음은 음표 목록(items)에 따로 없음
    const p = /imgpos:\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/.exec(m[0]);
    out.push({ rest: /<rest\b/.test(m[0]), x: p ? +p[1] : null, y: p ? +p[2] : null });
  }
  return out;
}

const center = (box) => {
  const xs = box.map((p) => p[0]), ys = box.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2 };
};

function median(a) {
  if (!a.length) return 0;
  const s = [...a].sort((p, q) => p - q);
  return s[Math.floor(s.length / 2)];
}

/** 순서를 지키는 짝짓기 (DP). cost(i,j) 짝 비용, skipA/skipB 건너뛰기 비용 */
function alignDP(A, B, cost, skipA, skipB) {
  const n = A.length, m = B.length;
  const D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const P = Array.from({ length: n + 1 }, () => new Int8Array(m + 1));
  for (let i = 1; i <= n; i++) { D[i][0] = D[i - 1][0] + skipA(A[i - 1]); P[i][0] = 1; }
  for (let j = 1; j <= m; j++) { D[0][j] = D[0][j - 1] + skipB(B[j - 1]); P[0][j] = 2; }
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const a = D[i - 1][j - 1] + cost(A[i - 1], B[j - 1]);
    const b = D[i - 1][j] + skipA(A[i - 1]);
    const c = D[i][j - 1] + skipB(B[j - 1]);
    if (a <= b && a <= c) { D[i][j] = a; P[i][j] = 0; } else if (b <= c) { D[i][j] = b; P[i][j] = 1; } else { D[i][j] = c; P[i][j] = 2; }
  }
  const pairs = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    const p = i > 0 && j > 0 ? P[i][j] : i > 0 ? 1 : 2;
    if (p === 0) { pairs.push([A[i - 1], B[j - 1]]); i--; j--; } else if (p === 1) { pairs.push([A[i - 1], null]); i--; } else { pairs.push([null, B[j - 1]]); j--; }
  }
  return pairs.reverse();
}

/**
 * @param {object} omr  musicXmlToSheet(homr 결과) — 이 함수가 가사·코드를 채워 넣는다 (복사본 반환)
 * @param {Array} pos   homrPositions(homr 원문)
 * @param {object} ocr  ocr_page.py 결과 JSON
 * @param {object} [ai] AI 시트 (가사·코드 글자 교정용, 선택)
 * @returns {{sheet, report}}
 */
// 한글 글자 비슷한 정도 (초성·중성·종성 중 다른 개수) → 0(같음)~0.7
// 잉크 덩어리 → 가사 행마다 글자 상자. counts = 절마다 글자 수. 못 찾으면 null
export function inkVerses(ink, yTop, yEnd, counts) {
  const lim = yEnd === null ? yTop + 1e4 : yEnd;
  const reg = ink.filter((b) => (b[1] + b[3]) / 2 > yTop && (b[1] + b[3]) / 2 < lim);
  // 세로로 이어진 띠(행) 나누기
  const ys = [...reg].sort((a, b) => a[1] - b[1]);
  const bands = [];
  for (const b of ys) { const l = bands[bands.length - 1]; if (l && b[1] <= l.y1) { l.y1 = Math.max(l.y1, b[3]); l.c.push(b); } else bands.push({ y0: b[1], y1: b[3], c: [b] }); }
  const out = [];
  let from = 0;
  for (const n of counts) {
    let hit = null;
    for (let k = from; k < bands.length && !hit; k++) {
      const cs = segmentBand(bands[k], n);
      if (cs) { hit = cs; from = k + 1; }
    }
    if (!hit) return null;
    out.push(hit);
  }
  return out;
}
function segmentBand({ y0, y1, c }, n) {
  const H = y1 - y0;
  if (H < 12 || c.length < n) return null;
  // 가로로 겹치는 덩어리 합치기 → 조각(atom)
  const xs = [...c].sort((a, b) => a[0] - b[0]);
  const atoms = [];
  for (const b of xs) {
    const l = atoms[atoms.length - 1];
    const ov = l ? Math.min(l.x1, b[2]) - Math.max(l.x0, b[0]) : -1;
    if (l && ov > 0.3 * Math.min(l.x1 - l.x0, b[2] - b[0])) { l.x0 = Math.min(l.x0, b[0]); l.x1 = Math.max(l.x1, b[2]); l.y0 = Math.min(l.y0, b[1]); l.y1 = Math.max(l.y1, b[3]); } else atoms.push({ x0: b[0], y0: b[1], x1: b[2], y1: b[3] });
  }
  const A = atoms.filter((a) => a.y1 - a.y0 > H * 0.25); // 낮은 것 = 늘임표(—)·점
  const dashes = atoms.filter((a) => a.y1 - a.y0 <= H * 0.25 && a.x1 - a.x0 > H * 0.2 && (a.y0 + a.y1) / 2 > y0 + H * 0.25 && (a.y0 + a.y1) / 2 < y0 + H * 0.8).map((a) => (a.x0 + a.x1) / 2);
  const m = A.length;
  if (m < n || m > n * 4) return null;
  let best = null;
  for (let f = 0.7; f <= 1.2; f += 0.05) {
    const e = H * f;
    // D[i][j] = 앞 i조각으로 j글자
    const D = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(Infinity)), B = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    D[0][0] = 0;
    for (let i = 1; i <= m; i++) for (let j = 0; j <= n; j++) {
      if (D[i - 1][j] + 0.9 < D[i][j]) { D[i][j] = D[i - 1][j] + 0.9; B[i][j] = 0; } // 글자가 아닌 조각(절 번호 등)
      if (!j) continue;
      let inner = 0;
      for (let k = i; k >= 1 && k > i - 5; k--) {
        const w = A[i - 1].x1 - A[k - 1].x0;
        if (w > e * 1.25) break;
        if (k < i) inner += Math.max(0, (A[k].x0 - A[k - 1].x1) / e - 0.12) * 3;
        const g = k > 1 ? (A[k - 1].x0 - A[k - 2].x1) / e : 1;
        const cost = inner + Math.max(0, w / e - 1.02) * 4 + Math.max(0, 0.62 - w / e) * 2.5 + Math.max(0, 0.05 - g);
        if (D[k - 1][j - 1] + cost < D[i][j]) { D[i][j] = D[k - 1][j - 1] + cost; B[i][j] = i - k + 1; }
      }
    }
    if (D[m][n] < (best ? best.cost : Infinity)) {
      const cs = [];
      for (let i = m, j = n; i > 0;) { const t = B[i][j]; if (!t) { i--; continue; } cs.unshift({ x0: A[i - t].x0, x1: A[i - 1].x1, cx: (A[i - t].x0 + A[i - 1].x1) / 2, cy: (y0 + y1) / 2 }); i -= t; j--; }
      best = { cost: D[m][n], cs, e };
    }
  }
  return best && best.cost / n < 0.16 ? Object.assign(best.cs.map((x) => ({ ...x, e: best.e })), { dashes }) : null;
}
// 글자 상자 → 음표 번호 (차례 유지, 모든 글자를 놓음). 못 놓으면 null
// 코드 줄의 잉크를 코드 이름 목록에 맞춰 나누기 (2026-12-28: 글자 인식이 코드를 통째로 놓쳐 자리가 밀림)
// names = 그 줄 코드 이름들(확대 읽기, 차례대로). 결과 = 이름마다 { t, x0, x1 }. 못 맞추면 null
const CHAR_W = { m: 0.86, M: 0.86, s: 0.42, u: 0.52, '/': 0.4, '(': 0.32, ')': 0.32, b: 0.45, '#': 0.5, i: 0.24, j: 0.24, '+': 0.55 };
const INK_CHORD_MAX = 0.2, SKIP = 0.3;
const nameW = (n) => [...n].reduce((s, c) => s + (CHAR_W[c] || (/[A-G]/.test(c) ? 0.62 : 0.52)), 0);
// minX = 이보다 왼쪽(마디 번호·음자리표)은 버림, seen = 글자 인식이 찾은 코드 [{t,x0}] (같은 자리면 더 믿음)
export function inkChords(ink, cy, H, names, minX = 0, seen = [], max = INK_CHORD_MAX) {
  const n = names.length;
  const reg = ink.filter((b) => { const c = (b[1] + b[3]) / 2; return b[0] >= minX && c > cy - H * 0.7 && c < cy + H * 0.8 && b[3] - b[1] < H * 1.6; }).sort((a, b) => a[0] - b[0]);
  const A = [];
  for (const b of reg) {
    const l = A[A.length - 1];
    if (l && b[0] <= l.x1 + 1) l.x1 = Math.max(l.x1, b[2]); else A.push({ x0: b[0], x1: b[2] });
  }
  const m = A.length;
  if (!n || m < n || m > 160) return null;
  let best = null;
  for (let f = 0.55; f <= 1.4; f += 0.05) {
    const e = H * f;
    const D = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(Infinity)), B = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    D[0][0] = 0;
    for (let i = 1; i <= m; i++) for (let j = 0; j <= n; j++) {
      if (D[i - 1][j] + SKIP < D[i][j]) { D[i][j] = D[i - 1][j] + SKIP; B[i][j] = 0; }
      if (!j) continue;
      // ♭ 앞뒤를 넓게 띄우는 글꼴(C ♭ +/D ♭)도 있음 → ♭ 있는 코드는 빈칸과 폭을 너그럽게
      const flats = (names[j - 1].match(/b(?!5|9)/g) || []).length, loose = flats ? 0.65 : 0.25;
      const want = nameW(names[j - 1]) * e, near = seen.filter((s) => s.t[0] === names[j - 1][0]);
      let inner = 0;
      for (let k = i; k >= 1 && k > i - 16; k--) {
        const w = A[i - 1].x1 - A[k - 1].x0;
        if (w > want * (flats ? 2.2 : 1.7)) break;
        if (k < i) inner += Math.max(0, (A[k].x0 - A[k - 1].x1) / e - loose) * 4;
        const g = k > 1 ? (A[k - 1].x0 - A[k - 2].x1) / e : 1;
        const cost = inner + (Math.max(0, w - want * (1 + 0.45 * Math.min(1, flats)), want - w) / Math.max(want, e)) * 1.5 + Math.max(0, 0.2 - g) * 4 + (near.some((s) => Math.abs(s.x0 - A[k - 1].x0) < H * 0.5) ? 0 : 0.2);
        if (D[k - 1][j - 1] + cost < D[i][j]) { D[i][j] = D[k - 1][j - 1] + cost; B[i][j] = i - k + 1; }
      }
    }
    if (D[m][n] < (best ? best.cost : Infinity)) {
      const cs = [];
      let skips = 0;
      for (let i = m, j = n; i > 0;) { const t = B[i][j]; if (!t) { i--; skips++; continue; } cs.unshift({ t: names[j - 1], x0: A[i - t].x0, x1: A[i - 1].x1 }); i -= t; j--; }
      best = { cost: D[m][n], cs, f, own: D[m][n] - SKIP * skips }; // own = 버린 조각(덧줄·꼬리)을 뺀 코드 이름만의 어긋남
    }
  }
  return best && best.own / n < max ? Object.assign(best.cs, { cost: best.own / n, f: best.f }) : null;
}
const okNum = (x) => { try { parseChordSymbol(x); return true; } catch { return false; } };
function placeByX(cs, free, n, isStop = null) {
  if (n > free.length) return null;
  const e = cs[0].e;
  let off = new Array(n).fill(0), res = null;
  // 음표 바로 아래에 늘임표(—)가 있으면 그 음에는 글자가 없음
  const dashed = free.map((s) => ((cs.dashes || []).some((x) => Math.abs(x - s.x) < e * 0.3) ? 1 : 0) + (isStop && isStop.has(s) ? 1 : 0));
  for (let pass = 0; pass < 2; pass++) {
    const pairs = alignDP(cs.map((c, j) => ({ c, j })), free.map((s, k) => ({ s, k })), (a, b) => Math.min(3, Math.abs(a.c.cx - off[a.j] - b.s.x) / e) + dashed[b.k] * 0.6, () => 50, () => 0.3);
    res = new Array(n).fill(-1);
    for (const [a, b] of pairs) if (a && b) res[a.j] = b.k;
    if (res.includes(-1)) return null;
    const d = res.map((k, j) => cs[j].cx - free[k].x);
    off = d.map((_, j) => Math.max(-0.35 * e, Math.min(0.35 * e, median(d.slice(Math.max(0, j - 3), j + 4))))); // 음표 위치 오차가 옆으로 번지지 않게 묶어 둠
  }
  const far = res.filter((k, j) => Math.abs(cs[j].cx - off[j] - free[k].x) > e * 1.1).length;
  return far <= n * 0.1 ? res : null;
}

function hangulCost(a, b) {
  if (a === b) return 0;
  const j = (ch) => { const c = (ch || '').charCodeAt(0) - 0xac00; return c >= 0 && c < 11172 ? [Math.floor(c / 588), Math.floor((c % 588) / 28), c % 28] : null; };
  const x = j(a), y = j(b);
  if (!x || !y) return 0.7;
  return 0.7 * ((x[0] !== y[0]) + (x[1] !== y[1]) + (x[2] !== y[2])) / 3;
}

// AI가 읽은 이 줄의 음표들 (붙임줄 뒤 음표 제외, 바로 앞 코드 기억)
function aiMeasuresOfSystem(ai, si, nSys, omrMeasures) {
  if (!ai) return null;
  const maxSys = Math.max(-1, ...ai.measures.map((m) => (m._sys === undefined ? -1 : m._sys)));
  if (maxSys + 1 === nSys) return ai.measures.filter((m) => m._sys === si);
  if (ai._pairs) return ai._pairs.filter(([oi]) => omrMeasures.includes(oi)).map(([, a]) => ai.measures[a]);
  return null;
}
function aiNotesOfSystem(ai, si, nSys, omrMeasures) {
  const ms = aiMeasuresOfSystem(ai, si, nSys, omrMeasures);
  if (!ms) return [];
  const out = [];
  let tieOpen = false, chord = null, chordAtStart = false;
  out.measureCount = ms.length;
  ms.forEach((m, mk) => {
    let seen = false;
    for (const it of m.items || []) {
      if (it.chord !== undefined) { chord = it.chord; chordAtStart = !seen; continue; }
      seen = true;
      if (it.pos === undefined) { tieOpen = false; continue; }
      if (!tieOpen) out.push({ ...it, _chord: chord, _chordAtStart: chord !== null && chordAtStart, _mk: mk });
      chord = null; chordAtStart = false;
      tieOpen = !!it.tie && it.tie !== 'stop';
    }
  });
  return out;
}

export function geoAttach(omr, pos, ocr, ai = null) {
  const sheet = structuredClone(omr);
  // 글자 인식 전체 글(한글만). a가 앞뒤 글자와 붙어 나오고 b는 안 나오면 a 편
  const ocrText = (ocr.lines || []).map((l) => (l.text || '').replace(/[^가-힣]/g, '')).join('|');
  const ocrBacks = (prev, a, b, next) => {
    const seen = (c) => (prev && ocrText.includes(prev.t + c)) || (next && ocrText.includes(c + next.t));
    return !!seen(a) && !seen(b);
  };
  // homr가 읽은 붙임줄 그대로 기억 (가사로 고친 붙임줄을 되돌릴 때 씀)
  const tie0 = new Map(), tieStop0 = new Set();
  { let open = false; for (const m of sheet.measures) for (const it of m.items) { if (it.chord !== undefined) continue; if (it.pos === undefined) { open = false; continue; } tie0.set(it, it.tie); if (open) tieStop0.add(it); open = !!it.tie; } }
  const report = { systems: 0, lyricChars: 0, lyricPlaced: 0, chordTokens: 0, chordPlaced: 0, textFixes: [], problems: [] };
  // 일부 마디에만 있는 절(2절 등): 1절과 글자가 가장 많이 겹치는 자리부터. 붙임줄 끝 음까지 세어 글자 수가 마디(들)에
  // 꼭 맞으면 그 붙임줄은 잘못 읽은 것 → 끊고 모든 음에 한 글자씩 (2026-12-10 열어주소서 13마디)
  const fixedVerse = new Set();
  const placePartialVerse = (si, vi, syl, slots) => {
    if (!syl.length || syl.length > slots.length) return false;
    const v1 = slots.map((sl) => (sl.it.lyrics || [])[0] || '');
    let best = -1, bestScore = -1;
    for (let st = 0; st + syl.length <= slots.length; st++) {
      let sc = 0;
      for (let j = 0; j < syl.length; j++) if (v1[st + j] && v1[st + j] === syl[j]) sc++;
      if (v1[st] === syl[0]) sc += 0.5;
      if (sc > bestScore) { bestScore = sc; best = st; }
    }
    if (best < 0 || bestScore < Math.max(1, syl.length * 0.2)) {
      // 같은 글자가 없으면: 1절 글자가 있는 음끼리 이어 보며 비슷한 글자(을/를처럼 조사)가 끝나는 자리 (2026-12-25 '눈을'→'귀를')
      const sung = slots.filter((sl) => ((sl.it.lyrics || [])[0] || '').trim());
      const PAIR = ['을를', '이가', '은는', '과와'];
      const like = (a, b) => a === b || PAIR.some((p) => p.includes(a) && p.includes(b));
      const hits = [];
      for (let st = 0; st + syl.length <= sung.length; st++) if (like(sung[st + syl.length - 1].it.lyrics[0], syl[syl.length - 1])) hits.push(st);
      if (syl.length < 2 || syl.length > 3 || hits.length !== 1) return false; // 짧은 토막만 (긴 절은 다른 방법이 나음)
      syl.forEach((t, j) => { sung[hits[0] + j].it.lyrics[vi] = t; report.lyricPlaced++; });
      fixedVerse.add(`${si}:${vi}`);
      report.textFixes.push(`${si + 1}번째 줄 ${vi + 1}절: ${syl.length}글자를 1절의 조사 자리에 맞춰 배치`);
      return true;
    }
    const evs = systems[si].events;
    const startMi = slots[best].mi;
    const notesFrom = evs.filter((e) => e.it.rest === undefined && e.x !== null && e.mi >= startMi);
    const n = syl.length;
    const exact = notesFrom.length >= n && notesFrom[0] === slots[best] && (n === notesFrom.length || notesFrom[n].mi !== notesFrom[n - 1].mi);
    if (exact) {
      const take = notesFrom.slice(0, n);
      const tieStops = take.filter((e) => !slots.includes(e));
      for (const e of tieStops) {
        const k = evs.indexOf(e);
        for (let b = k - 1; b >= 0; b--) { const pv = evs[b]; if (pv.it.rest === undefined) { pv.it.tie = false; break; } }
        e.it.lyrics = e.it.lyrics || [];
        if (!slots.includes(e)) slots.splice(slots.indexOf(take[take.indexOf(e) - 1]) + 1, 0, e);
      }
      syl.forEach((t, j) => { take[j].it.lyrics = take[j].it.lyrics || []; take[j].it.lyrics[vi] = t; report.lyricPlaced++; });
      report.textFixes.push(`${si + 1}번째 줄 ${vi + 1}절: 글자 ${n}개를 마디 음에 꼭 맞춰 배치${tieStops.length ? ` (붙임줄 ${tieStops.length}개 끊음)` : ''}`);
      return true;
    }
    syl.forEach((t, j) => { slots[best + j].it.lyrics[vi] = t; report.lyricPlaced++; });
    report.textFixes.push(`${si + 1}번째 줄 ${vi + 1}절: 글자 인식 행 없이 AI 가사 ${n}글자를 1절과 맞춰 배치`);
    return true;
  };
  // 1) 음표·쉼표에 위치 붙이기 (문서 순서 = musicXmlToSheet 항목 순서)
  const events = [];
  let k = 0;
  sheet.measures.forEach((m, mi) => {
    for (const it of m.items) {
      if (it.pos === undefined && it.rest === undefined) continue;
      const p = pos[k++];
      events.push({ it, mi, x: p ? p.x : null, y: p ? p.y : null });
    }
  });
  if (k !== pos.length) report.problems.push(`위치 개수(${pos.length})와 음표 개수(${k})가 다름`);
  if (events.some((e) => e.x === null)) report.problems.push('위치가 없는 음표가 있음');
  const located = events.filter((e) => e.x !== null);
  if (!located.length) return { sheet, report: { ...report, problems: [...report.problems, '위치 정보 없음'] } };

  // 2) 기울기: 글자 줄 상자 방향의 중앙값
  const angles = (ocr.lines || []).map((l) => {
    const b = l.box;
    const w = b[1][0] - b[0][0];
    return w > 80 ? Math.atan2(b[1][1] - b[0][1], w) : null;
  }).filter((a) => a !== null);
  const tan = Math.tan(median(angles) || 0);
  const ry = (x, y) => y - tan * x;

  // 3) 줄(시스템) 나누기: 가로 위치가 크게 되돌아가면 새 줄
  const systems = [];
  let cur = null;
  const isNewSys = systemTracker();
  for (const e of events) {
    if (e.x === null) { if (cur) cur.events.push(e); continue; }
    if (isNewSys(e) || !cur) { cur = { events: [] }; systems.push(cur); }
    cur.events.push(e);
  }
  // 3-2) homr 위치 보정: 한 줄 안에서 앞 음표보다 왼쪽이거나 너무 붙은 음표는
  //      박자 비율로 앞뒤 정상 음표 사이에 다시 놓는다 (homr가 가끔 위치를 겹치게 줌)
  let tAcc = 0;
  for (const e of events) { e.t = tAcc; tAcc += durTicks(e.it.rest || e.it.dur).d; }
  for (const s of systems) {
    const ev = s.events.filter((e) => e.x !== null);
    const gaps = ev.slice(1).map((e, i) => e.x - ev[i].x).filter((g) => g > 0);
    const minGap = (median(gaps) || 40) * 0.3;
    const good = ev.map(() => true);
    let lastGood = -1;
    ev.forEach((e, i) => {
      if (lastGood >= 0 && e.x < ev[lastGood].x + minGap) good[i] = false;
      else lastGood = i;
    });
    ev.forEach((e, i) => {
      if (good[i]) return;
      let a = i - 1; while (a >= 0 && !good[a]) a--;
      let b = i + 1; while (b < ev.length && !good[b]) b++;
      if (a < 0) return;
      const A = ev[a];
      if (b >= ev.length) { e.x = A.x + minGap * 3 * ((e.t - A.t) / 24 || 1); return; }
      const B = ev[b];
      e.x = A.x + ((B.x - A.x) * (e.t - A.t)) / Math.max(1, B.t - A.t);
      e.fixed = true;
    });
    report.positionFixes = (report.positionFixes || 0) + good.filter((g) => !g).length;
  }
  for (const s of systems) {
    const ys = s.events.filter((e) => e.x !== null).map((e) => ry(e.x, e.y));
    s.top = Math.min(...ys); s.bot = Math.max(...ys);
    s.measures = [...new Set(s.events.map((e) => e.mi))];
  }
  report.systems = systems.length;
  // 줄 끝 마디 표시 (끝 세로줄 판단에 사용)
  for (const s of systems) { const last = s.measures[s.measures.length - 1]; if (last !== undefined) sheet.measures[last]._sysEnd = true; }

  // 4) 글자 모으기
  // 맨 아래 오른쪽의 작사·작곡 표기(예: '송명희 詩 최덕신 曲')는 가사가 아님 — 마지막 줄 아래, 오른쪽 절반에서 시작하고
  // 위 가사 줄과 떨어진 마지막 글자 줄이면 뺀다 (2026-12-06 열어주소서: 2절 가사로 들어감)
  const ocrLines = (ocr.lines || []).filter((l) => l.box && l.box.length);
  const lb = (l) => center(l.box);
  const skipLines = new Set();
  if (systems.length && ocrLines.length) {
    const bottom = Math.max(...systems.map((x) => x.bot));
    const xs = ocrLines.flatMap((l) => [lb(l).x0, lb(l).x1]);
    const left = Math.min(...xs), right = Math.max(...xs);
    const below = ocrLines.filter((l) => lb(l).cy > bottom).sort((a, b) => lb(a).cy - lb(b).cy);
    if (below.length) {
      const last = below[below.length - 1], lastB = lb(last);
      const sameRow = below.filter((l) => Math.abs(lb(l).cy - lastB.cy) < (lastB.y1 - lastB.y0) * 0.6);
      const rowLeft = Math.min(...sameRow.map((l) => lb(l).x0));
      const prev = below.filter((l) => !sameRow.includes(l));
      const prevY = prev.length ? lb(prev[prev.length - 1]).cy : bottom;
      const h = lastB.y1 - lastB.y0;
      const gap = lastB.cy - prevY;
      const hPrev = prev.length ? (lb(prev[prev.length - 1]).y1 - lb(prev[prev.length - 1]).y0) : h;
      if ((prev.length && gap > Math.min(h, hPrev) * 1.8) || (rowLeft > left + (right - left) * 0.55 && gap > h * 1.6)) for (const l of sameRow) skipLines.add(l);
    }
  }
  const chars = [];
  for (const l of ocr.lines || []) {
    if (skipLines.has(l)) continue;
    for (const c of l.chars || []) {
      if (!c.box || !c.t || !c.t.trim()) continue;
      const b = center(c.box);
      chars.push({ t: c.t.trim(), s: c.s, ...b, ry: ry(b.cx, b.cy), h: b.y1 - b.y0 });
    }
  }
  const charH = median(chars.filter((c) => HANGUL.test(c.t)).map((c) => c.h)) || 30;

  // 5) 가사: 한글 글자 → 바로 위 줄의 음표들 아래
  const lyricChars = chars.filter((c) => HANGUL.test(c.t));
  report.lyricChars = lyricChars.length;
  const bySys = systems.map(() => []);
  // (가) 줄 순서로 배정: 글자들을 가로줄(행)로 묶고, '코드 행'을 경계로 위에서부터 k번째 줄
  //     기울어진 사진에서 homr(내부에서 펴서 계산)와 글자 인식(원본 기준)의 세로 기준이 달라도 안전
  const allRows = [];
  for (const c of [...chars].sort((a, b) => a.ry - b.ry)) {
    const row = allRows[allRows.length - 1];
    if (row && c.ry - row.ry < charH * 0.6) { row.cs.push(c); row.ry = (row.ry * (row.cs.length - 1) + c.ry) / row.cs.length; } else allRows.push({ ry: c.ry, cs: [c] });
  }
  for (const r of allRows) {
    const hangul = r.cs.filter((c) => HANGUL.test(c.t)).length;
    const latinStart = r.cs.filter((c) => /^[A-G]$/.test(c.t)).length;
    r.type = hangul >= 2 && hangul >= latinStart ? 'lyric' : (latinStart >= 1 && hangul === 0 ? 'chord' : 'other');
  }
  const chordRows = allRows.filter((r) => r.type === 'chord');
  report.rowMode = chordRows.length === systems.length ? 'order' : 'height';
  if (report.rowMode === 'order') {
    allRows.forEach((r) => {
      if (r.type !== 'lyric') return;
      const k = chordRows.filter((cr) => cr.ry < r.ry).length - 1; // 바로 위 코드 행의 줄
      if (k >= 0) for (const c of r.cs) if (HANGUL.test(c.t)) bySys[k].push(c);
    });
    chordRows.forEach((cr, k) => { for (const c of cr.cs) c.sysByOrder = k; });
  } else {
    for (const c of lyricChars) {
      let best = -1;
      systems.forEach((s, i) => { if (s.bot < c.ry && (best < 0 || systems[best].bot < s.bot)) best = i; });
      if (best >= 0 && c.ry - systems[best].bot < charH * 8) bySys[best].push(c);
    }
  }
  // 가사 슬롯 (쉼표·붙임줄 이어받은 음 제외)
  let tieOpen = false;
  const slotsBySys = systems.map(() => []);
  const sysOf = new Map();
  systems.forEach((s, i) => s.events.forEach((e) => sysOf.set(e, i)));
  // 붙임줄 끝 음 밑에 가사 글자가 바로 있으면 그 붙임줄은 잘못 읽은 것(이음줄 등) → 끊고 가사 자리로
  // (2026-12-05 임재 10마디: homr가 C–C 사이에 없는 붙임줄을 넣어 '립'이 빠짐)
  const notesOnly = events.filter((e) => e.it.rest === undefined && e.x !== null);
  const lyricUnder = (e) => {
    const k = notesOnly.indexOf(e); const prev = notesOnly[k - 1], next = notesOnly[k + 1];
    if (!prev || sysOf.get(prev) !== sysOf.get(e)) return false;
    const gapL = Math.abs(e.x - prev.x), gapR = next && sysOf.get(next) === sysOf.get(e) ? Math.abs(next.x - e.x) : gapL;
    return (bySys[sysOf.get(e)] || []).some((c) => Math.abs(c.cx - e.x) < Math.min(gapL, gapR) * 0.4);
  };
  let prevNote = null;
  report.tiesBroken = 0;
  for (const e of events) {
    if (e.it.rest !== undefined) { tieOpen = false; prevNote = null; continue; }
    if (tieOpen && e.x !== null && prevNote && prevNote.it.tie && lyricUnder(e)) { prevNote.it.tie = false; tieOpen = false; report.tiesBroken++; }
    if (!tieOpen && e.x !== null) slotsBySys[sysOf.get(e)].push(e);
    tieOpen = !!e.it.tie;
    e.it.lyrics = [];
    prevNote = e;
  }
  report.lyricCharsBySys = bySys.map((x) => x.length);
  bySys.forEach((cs, si) => {
    // 글자 위치를 거의 못 찾은 줄(흐리거나 화면을 찍은 사진)도 AI 음표 짝짓기로
    if (cs.length < Math.max(1, slotsBySys[si].length * 0.4)) {
      // 글자 인식이 이 줄 가사를 못 찾음(흐린 사진 등) → AI가 읽은 음표와 homr 음표를 박자·음높이로 짝지어 AI 가사를 옮김
      const slots0 = slotsBySys[si];
      const aiSys = aiNotesOfSystem(ai, si, systems.length, systems[si].measures);
      if (!aiSys.length || !slots0.length) { report.problems.push(`${si + 1}번째 줄: 가사 위치 정보 없음`); return; }
      const stepIdx = (pp) => { const m = /^([A-G])(?:#|b|##|bb)?(-?\d)$/.exec(pp || ''); return m ? 'CDEFGAB'.indexOf(m[1]) + 7 * +m[2] : null; };
      const pairs0 = alignDP(aiSys, slots0, (a, e) => {
        const d1 = stepIdx(a.pos), d2 = stepIdx(e.it.pos);
        const dp = d1 === null || d2 === null ? 0.5 : Math.min(1, Math.abs(d1 - d2) * 0.25);
        return (a.dur === e.it.dur ? 0 : 0.5) + dp;
      }, () => 0.8, () => 0.8);
      const matched = pairs0.filter(([a, e]) => a && e);
      const lyricSlotOfAi = new Map(); // AI 음표 번호 → 1절 가사를 놓은 homr 음표
      // 멜리스마(가사 없는 음표)는 보통 마디 첫 음이 아니라 뒤쪽 음
      const firstInMeasure = (j) => j === 0 || slots0[j].mi !== slots0[j - 1].mi;
      for (let vi = 0; vi < 8; vi++) {
        const a1 = aiSys.map((a) => ((a.lyrics || [])[vi] || '').trim());
        const hasSecond = ai && ai.lyricsReads && ai.lyricsReads.length === systems.length && ((ai.lyricsReads[si] || [])[vi] || []).some((x) => String(x).trim());
        if (!a1.some(Boolean) && !hasSecond) break; // 음표 읽기에 없는 절도 가사 확대 읽기에 있으면 살림
        // 음표별 AI 글자 (짝 없는 음표는 undefined, 멜리스마는 '')
        const slotAi = slots0.map(() => undefined);
        for (const [a, e] of matched) slotAi[slots0.indexOf(e)] = a1[aiSys.indexOf(a)];
        const second = ai && ai.lyricsReads && ai.lyricsReads.length === systems.length ? ((ai.lyricsReads[si] || [])[vi] || []).map((x) => String(x).trim()).filter(Boolean) : [];
        if (second.length) {
          // 두 읽기 합치기: 글자가 다르면 확대 읽기, 한쪽만 읽은 글자는 살림 (확대 읽기가 글자를 빠뜨리는 경우가 있음)
          const firstSeq = a1.map((t, ni) => ({ t, ni })).filter((x) => x.t);
          const un = alignDP(firstSeq, second.map((t) => ({ t })), (x, y) => hangulCost(x.t, y.t), () => 0.8, () => 0.8);
          const merged = un.map(([x, y], k) => (y ? (x && x.t !== y.t && ocrBacks((un[k - 1] || [])[1], x.t, y.t, (un[k + 1] || [])[1]) ? x.t : y.t) : x.t));
          const mergedNi = un.map(([x]) => (x ? x.ni : -1)); // 합친 글자 → AI 음표 번호
          for (const [x, y] of un) if (x && y && x.t !== y.t) report.textFixes.push(`가사 확대 읽기 "${x.t}"→"${y.t}" (${si + 1}번째 줄)`);
          second.length = 0; second.push(...merged);
          // 글자 수 = 가사 자리 수 → 차례대로 (AI가 박자를 틀려도 글자 순서는 맞음, 2026-12-06 임재)
          if (second.length === slots0.length) {
            second.forEach((t, k) => { slots0[k].it.lyrics[vi] = t; report.lyricPlaced++; if (vi === 0 && mergedNi[k] >= 0) lyricSlotOfAi.set(mergedNi[k], slots0[k]); });
            report.textFixes.push(`${si + 1}번째 줄 ${vi + 1}절: 글자 수와 가사 자리 수가 같아 차례대로 배치`);
            continue;
          }
          if (vi > 0 && second.length < slots0.length * 0.7 && placePartialVerse(si, vi, second, slots0)) continue;
          // 가사만 확대해 다시 읽은 글자 순서(흐린 그림에서 더 정확)를 음표에 배치: AI가 같은 글자를 붙인 음표, AI가 비운 음표(멜리스마)를 참고
          const T = slots0.map((e, j) => ({ e, j }));
          const dp = alignDP(second.map((t, k) => ({ t, k })), T, (x, y) => (slotAi[y.j] === x.t ? 0 : slotAi[y.j] === undefined ? 0.4 : slotAi[y.j] === '' ? 0.9 : 0.4),
            () => 5, (y) => (slotAi[y.j] === '' ? 0.2 : 0.8 + (firstInMeasure(y.j) ? 0.3 : 0)));
          for (const [x, y] of dp) if (x && y) {
            y.e.it.lyrics[vi] = x.t; report.lyricPlaced++;
            if (vi === 0 && mergedNi[x.k] >= 0) lyricSlotOfAi.set(mergedNi[x.k], y.e);
          }
          continue;
        }
        const seq = a1.map((t, ni) => ({ t, ni })).filter((x) => x.t);
        if (seq.length === slots0.length) {
          seq.forEach((x, k) => { slots0[k].it.lyrics[vi] = x.t; report.lyricPlaced++; if (vi === 0) lyricSlotOfAi.set(x.ni, slots0[k]); });
          report.textFixes.push(`${si + 1}번째 줄 ${vi + 1}절: 글자 수와 가사 자리 수가 같아 차례대로 배치`);
          continue;
        }
        for (const [a, e] of matched) { const t = a1[aiSys.indexOf(a)]; if (t) { e.it.lyrics[vi] = t; report.lyricPlaced++; } }
      }
      // 마디마다 음표 수가 AI와 같으면 그 마디 가사는 AI가 음표마다 적은 그대로 (줄 전체 짝짓기가 한 음 밀리는 것 방지)
      // 붙임줄 끝·늘임(-) 음은 빈칸. (2026-12-10 열어주소서 5·8마디: '눈'이 셋째 음에, '서'가 G# 음에 붙음)
      {
        const ams = aiMeasuresOfSystem(ai, si, systems.length, systems[si].measures);
        const sysMs = systems[si].measures || [];
        const slotSet = new Set(slots0);
        if (ams && ams.length === sysMs.length) {
          let fixed = 0;
          sysMs.forEach((mi, k) => {
            const oN = systems[si].events.filter((e) => e.mi === mi && e.it.rest === undefined);
            const aN = (ams[k].items || []).filter((it) => it.pos !== undefined);
            if (!oN.length || oN.length !== aN.length) return;
            if (!oN.every((e, j) => e.it.dur === aN[j].dur)) return; // 리듬까지 같을 때만 (AI 리듬이 틀리면 음표별 가사도 틀림)
            const nV = Math.max(0, ...aN.map((a) => (a.lyrics || []).length));
            for (let vi = 0; vi < nV; vi++) {
              if (fixedVerse.has(`${si}:${vi}`)) continue;
              // AI에게서는 '어느 음에 글자가 있는지'만 가져오고, 글자 자체는 이미 고른 것(가사 확대 읽기와 맞춘 것)을 차례대로
              const pattern = aN.map((a, j) => !!cleanSyllable((a.lyrics || [])[vi]) && slotSet.has(oN[j]));
              const have = oN.filter((e) => slotSet.has(e)).map((e) => (e.it.lyrics || [])[vi] || '').filter(Boolean);
              const want = pattern.filter(Boolean).length;
              if (!want || want !== have.length) continue;
              const cur = oN.map((e) => (e.it.lyrics || [])[vi] || '');
              if (oN.every((e, j) => !!cur[j] === pattern[j])) continue; // 이미 같은 자리
              let q = 0;
              oN.forEach((e, j) => { if (!slotSet.has(e)) return; e.it.lyrics = e.it.lyrics || []; e.it.lyrics[vi] = pattern[j] ? have[q++] : ''; });
              fixed++;
            }
          });
          // 1절 자리가 옮겨졌으니 조사 자리에 맞춘 짧은 절은 다시 맞춘다
          if (fixed) for (const key of [...fixedVerse].filter((k) => k.startsWith(`${si}:`))) {
            const vi = +key.split(':')[1];
            const syl = slots0.map((e) => (e.it.lyrics || [])[vi] || '').filter(Boolean);
            slots0.forEach((e) => { if ((e.it.lyrics || [])[vi]) e.it.lyrics[vi] = ''; });
            placePartialVerse(si, vi, syl, slots0);
          }
          if (fixed) report.textFixes.push(`${si + 1}번째 줄: 음표 수가 같은 마디 ${fixed}곳은 AI가 음표마다 적은 가사 그대로`);
        }
      }
      // 코드: AI 코드가 붙은 음표 → 짝지은 homr 음표 (위치 인식이 없는 줄)
      // 1절 가사로 이어진 음표가 있으면 그것을, 없으면 박자·음높이 짝을 씀
      const noteSlot = new Map(matched.map(([a, e]) => [aiSys.indexOf(a), e]));
      // 마디 첫머리 코드는 짝지은 homr 마디의 첫 음으로 (음표 짝이 한 칸 밀려 앞 마디 끝에 붙는 일 막기, 2026-12-09)
      const sysMs = systems[si].measures || [];
      const firstNoteOf = (mi) => systems[si].events.find((e) => e.mi === mi); // 쉼표로 시작하면 그 쉼표 위
      aiSys.forEach((a, ni) => {
        if (!a._chord) return;
        let e = lyricSlotOfAi.get(ni) || noteSlot.get(ni);
        if (a._chordAtStart && aiSys.measureCount === sysMs.length) { const f = firstNoteOf(sysMs[a._mk]); if (f) e = f; }
        if (e) e.chordFromAi = a._chord;
      });
      report.problems.push(`${si + 1}번째 줄: 글자 위치 인식 없음 → AI 음표 짝짓기로 가사 배치 (${matched.length}/${slots0.length})`);
      return;
    }
    // 절 나누기: 세로 위치로 묶음
    cs.sort((a, b) => a.ry - b.ry);
    const rows = [];
    for (const c of cs) {
      const row = rows[rows.length - 1];
      if (row && c.ry - row.ry < charH * 0.7) { row.cs.push(c); row.ry = (row.ry * (row.cs.length - 1) + c.ry) / row.cs.length; } else rows.push({ ry: c.ry, cs: [c] });
    }
    // 한 행 안 글자는 왼쪽부터 (세로 순으로 모았기 때문에 사진이 조금만 기울어도 순서가 섞였다 → 다수결이 엉뚱하게 됨)
    for (const r of rows) r.cs.sort((a, b) => a.cx - b.cx);
    const slots = slotsBySys[si];
    const gap = median(slots.slice(1).map((s, i) => s.x - slots[i].x)) || charH * 2;
    // AI가 읽은 이 줄의 절별 가사 순서 (글자는 빠짐없음, 자리는 가끔 밀림)
    const aiMeas = ai && ai._pairs ? ai._pairs.filter(([oi]) => systems[si].measures.includes(oi)).map(([, a]) => ai.measures[a]) : [];
    const aiVerse1 = (vi) => aiMeas.flatMap((m) => (m.items || []).filter((it) => it.pos !== undefined).map((it) => ((it.lyrics || [])[vi] || '').trim())).filter(Boolean);
    // 다수결: AI 1차(악보 전체 읽기) · AI 2차(가사만 확대 읽기) · 글자 인식 — 두 개 이상 같으면 그 글자
    const aiVerse = (vi) => {
      const a1 = aiVerse1(vi);
      const second = ai && ai.lyricsReads && ai.lyricsReads.length === systems.length ? (ai.lyricsReads[si] || [])[vi] : null;
      if (!second || !a1.length) return a1;
      const a2 = second.map((x) => String(x).trim()).filter(Boolean);
      const ocrTxt = (rows[vi] ? rows[vi].cs : []).map((c) => c.t);
      const m2 = alignDP(a1.map((t, i) => ({ t, i })), a2, (x, y) => (x.t === y ? 0 : 0.7), () => 0.8, () => 0.8);
      const mo = alignDP(a1.map((t, i) => ({ t, i })), ocrTxt, (x, y) => (x.t === y ? 0 : 0.7), () => 0.8, () => 0.8);
      const v2 = new Map(m2.filter(([x, y]) => x && y).map(([x, y]) => [x.i, y]));
      const vo = new Map(mo.filter(([x, y]) => x && y).map(([x, y]) => [x.i, y]));
      const voted = a1.map((t, i) => {
        const b = v2.get(i), o = vo.get(i);
        if (b && b !== t && (b === o)) { report.textFixes.push(`가사 다수결 "${t}"→"${b}" (${si + 1}번째 줄)`); return b; }
        if (b && b !== t && o !== t) report.problems.push(`${si + 1}번째 줄 가사 "${t}"/"${b}" 판단 불확실`);
        return t;
      });
      // 악보 전체 읽기가 이 줄 가사를 많이 빠뜨렸으면(줄 읽기 실패 등) 가사만 읽은 쪽에서 빠진 글자를 살림
      if (a2.length > voted.length + 2) {
        const un = alignDP(voted.map((t) => ({ t })), a2.map((t) => ({ t })), (x, y) => hangulCost(x.t, y.t), () => 0.8, () => 0.8);
        report.textFixes.push(`${si + 1}번째 줄 ${vi + 1}절: 전체 읽기 ${voted.length}글자 → 가사만 읽기로 ${a2.length}글자 보충`);
        return un.map(([x, y]) => (x ? x.t : y.t));
      }
      return voted;
    };
    rows.forEach((row, vi) => {
      row.cs.sort((a, b) => a.cx - b.cx);
      // (가) 글자 인식 글자 → 음표 (위치로). homr 위치가 구간별로 밀릴 수 있어 두 번 맞춘다
      let sx = slots.map((sl) => sl.x);
      let pairs = [];
      for (let pass = 0; pass < 2; pass++) {
        pairs = alignDP(row.cs, slots.map((sl, i) => ({ sl, i })), (c, o) => Math.abs(c.cx - sx[o.i]) / gap, () => 1.2, () => 0.45);
        const res = pairs.filter(([c, o]) => c && o && Math.abs(c.cx - sx[o.i]) <= gap * 0.9).map(([c, o]) => ({ i: o.i, d: c.cx - sx[o.i] }));
        if (res.length < 3) break;
        // 각 음표 위치에 가까운 짝 3개의 차이 중앙값만큼 옮김
        sx = sx.map((x, i) => {
          const near = [...res].sort((a, b) => Math.abs(a.i - i) - Math.abs(b.i - i)).slice(0, 3).map((r) => r.d);
          return x + median(near);
        });
      }
      const placed = new Map(); // char → slot index
      for (const [c, o] of pairs) if (c && o && Math.abs(c.cx - sx[o.i]) <= gap * 1.2) placed.set(c, o.i);
      const text = new Array(slots.length).fill('');
      const aiSyl = aiVerse(vi);
      if (!aiSyl.length) {
        for (const [c, idx] of placed) text[idx] = c.t;
      } else {
        // (나) AI 글자 순서와 인식 글자 맞추기 → 말뚝(이 AI 글자는 이 음표)
        const ocrSeq = row.cs.filter((c) => placed.has(c));
        const nA = Math.max(1, aiSyl.length - 1), nS = Math.max(1, slots.length - 1);
        const ap = alignDP(aiSyl.map((t, i) => ({ t, i })), ocrSeq, (a, c) => (a.t === c.t ? 0 : 0.8) + 2.5 * Math.abs(a.i / nA - placed.get(c) / nS), () => 0.6, () => 0.6);
        let anchors = ap.filter(([a, c]) => a && c).map(([a, c]) => ({ ai: a.i, slot: placed.get(c), x: c.cx, same: a.t === c.t }));
        // 순서가 꼬인 말뚝 제거
        anchors = anchors.filter((a, i, arr) => i === 0 || (a.slot > arr[i - 1].slot && a.ai > arr[i - 1].ai));
        // 글자가 다른 말뚝은 그 행의 말뚝 대부분이 글자까지 맞을 때만 믿음 — 엉뚱하게 읽은 손글씨 행(국·롬·크)이 가사를 밀어냄
        // (2026-12-07 나는 아네 1~2절)
        // 확대 읽기와 전체 읽기의 글자 수가 같고 가사 자리 수와도 같으면 한 음에 한 글자 (2026-12-25 열어주소서 1번째 줄)
        const zoomN = ai && ai.lyricsReads && ai.lyricsReads.length === systems.length ? ((ai.lyricsReads[si] || [])[vi] || []).filter((x) => String(x).trim()).length : 0;
        // 전체 읽기가 글자를 빠뜨렸고 확대 읽기만 자리 수와 맞으면 확대 읽기 글자를 쓴다
        if (vi === 0 && zoomN === slots.length && aiSyl.length < zoomN) aiSyl.splice(0, aiSyl.length, ...ai.lyricsReads[si][vi].map((x) => String(x).trim()).filter(Boolean));
        if (vi === 0 && aiSyl.length === slots.length && zoomN === slots.length) anchors = aiSyl.map((t, i) => ({ ai: i, slot: i, x: slots[i].x, same: true }));
        const sameShare = anchors.length ? anchors.filter((a) => a.same).length / anchors.length : 0;
        if (sameShare < 0.15) {
          const dropped = anchors.filter((a) => !a.same).length;
          if (dropped) report.problems.push(`${si + 1}번째 줄 ${vi + 1}절: 글자 인식이 AI 가사와 거의 안 맞아 말뚝 ${dropped}개 버림`);
          anchors = anchors.filter((a) => a.same);
        }
        for (const a of anchors) { if (!a.same) report.textFixes.push(`가사 인식 "${row.cs.find((c) => placed.get(c) === a.slot)?.t}"→AI "${aiSyl[a.ai]}"`); text[a.slot] = aiSyl[a.ai]; }
        const step = gap;
        // (다-0) 말뚝 사이 글자가 음보다 많으면(말뚝이 한 칸씩 밀림) 자리가 생길 때까지 옆 말뚝을 푼다 (2026-12-25 열어주소서 19마디)
        for (let guard = 0; guard < 6; guard++) {
          const P = [{ ai: -1, slot: -1 }, ...anchors, { ai: aiSyl.length, slot: slots.length }];
          const bad = P.findIndex((p, k) => k > 0 && p.ai - P[k - 1].ai > p.slot - P[k - 1].slot);
          if (bad < 0) break;
          const fits = (l, r) => l >= 0 && r < P.length && P[r].ai - P[l].ai <= P[r].slot - P[l].slot;
          let pick = null;
          for (let k = 1; k <= 5 && !pick; k++) { if (fits(bad - 1 - k, bad)) pick = [bad - 1 - k, bad]; else if (fits(bad - 1, bad + k)) pick = [bad - 1, bad + k]; }
          if (!pick) break;
          const drop = new Set(P.slice(pick[0] + 1, pick[1]));
          for (const a of drop) text[a.slot] = '';
          anchors = anchors.filter((a) => !drop.has(a));
        }
        // (다) 말뚝 사이 채우기
        const segs = [];
        let prev = { ai: -1, slot: -1, x: null };
        for (const a of [...anchors, { ai: aiSyl.length, slot: slots.length, x: null }]) { segs.push([prev, a]); prev = a; }
        for (const [A, B] of segs) {
          const S = aiSyl.slice(A.ai + 1, B.ai).map((t, k) => ({ t, k }));
          const T = slots.slice(A.slot + 1, B.slot).map((sl, k) => ({ sl, idx: A.slot + 1 + k }));
          if (!S.length || !T.length) { if (S.length) report.problems.push(`${si + 1}번째 줄 ${vi + 1}절 가사 ${S.length}글자 자리 없음`); continue; }
          if (S.length === T.length) { S.forEach((x, k) => { text[T[k].idx] = x.t; }); continue; }
          // 글자 수와 음표 수가 다름 → 예상 위치로 짝짓기 (멜리스마는 빈 음표로 남음)
          const x0 = A.x !== null ? A.x : (B.x !== null ? B.x - step * (S.length + 1) : T[0].sl.x - step);
          const x1 = B.x !== null ? B.x : x0 + step * (S.length + 1);
          S.forEach((x, k) => { x.ex = x0 + ((x1 - x0) * (k + 1)) / (S.length + 1); });
          const dp = alignDP(S, T, (x, y) => Math.abs(x.ex - y.sl.x) / step, () => 3, () => 0.4);
          for (const [x, y] of dp) if (x && y) text[y.idx] = x.t;
          if (S.length > T.length) report.problems.push(`${si + 1}번째 줄 ${vi + 1}절 가사가 음표보다 많음`);
        }
      }
      text.forEach((t, idx) => {
        if (!t) return;
        const sl = slots[idx];
        sl.it.lyrics[vi] = t;
        report.lyricPlaced++;
      });
      // 코드 배치용 1절 가사 위치 (인식 글자 위치 우선, 없으면 음표 위치)
      if (vi === 0) {
        for (const [c, idx] of placed) { slots[idx].lyricX0 = c.x0; slots[idx].lyricY = c.cy; }
      }
    });
    // 글자 인식이 행을 못 찾은 절(일부 마디에만 있는 2절 등)은 AI 가사만 읽기로: 1절과 글자가 가장 많이 겹치는 자리부터 차례대로
    // (2026-12-07 열어주소서 13마디 '주님말씀들을수')
    const lr = ai && ai.lyricsReads && ai.lyricsReads.length === systems.length ? ai.lyricsReads[si] || [] : [];
    for (let vi = rows.length; vi < lr.length; vi++) {
      const syl = (lr[vi] || []).map((x) => String(x).trim()).filter(Boolean);
      if (!placePartialVerse(si, vi, syl, slots) && syl.length) report.problems.push(`${si + 1}번째 줄 ${vi + 1}절: 자리를 못 정해 가사 ${syl.length}글자 뺌`);
    }
  });
  // 깨끗한 인쇄 악보: 잉크 덩어리로 가사 자리를 직접 재어 다시 놓는다 (글자 수를 이미 알고 있으므로 정확히 나눌 수 있음)
  // (2026-12-26 드라이브 악보: 글자 인식이 가사 절반을 놓쳐 뒤 글자가 밀림)
  if (ocr.ink && ai && ai.lyricsReads && ai.lyricsReads.length === systems.length) systems.forEach((s, si) => {
    const verses = (ai.lyricsReads[si] || []).map((v) => (v || []).map((x) => String(x).trim()).filter(Boolean)).filter((v) => v.length);
    if (!verses.length) return;
    // 처음 읽기와 확대 읽기가 다르고 글자 인식이 처음 읽기 편이면 2:1로 처음 읽기 (하나님의 부르심: 이끄심 / 이끌심)
    verses.forEach((v, vi) => {
      const first = ai.measures.filter((m) => m._sys === si).flatMap((m) => m.items || []).map((it) => String((it.lyrics || [])[vi] || '').trim()).filter((t) => HANGUL.test(t));
      const un = alignDP(first.map((t) => ({ t })), v.map((t, j) => ({ t, j })), (x, y) => hangulCost(x.t, y.t), () => 0.8, () => 0.8);
      for (const [x, y] of un) if (x && y && x.t !== y.t && ocrBacks(v[y.j - 1] && { t: v[y.j - 1] }, x.t, y.t, v[y.j + 1] && { t: v[y.j + 1] })) { v[y.j] = x.t; report.textFixes.push(`가사 "${y.t}"→"${x.t}" (두 읽기가 같음, ${si + 1}번째 줄)`); }
    });
    const next = systems[si + 1];
    const found = inkVerses(ocr.ink, s.bot, next ? next.top : null, verses.map((v) => v.length));
    if (!found) return;
    const all = s.events.filter((e) => e.it.rest === undefined && e.x !== null);
    const stops = new Set(all.filter((e) => tieStop0.has(e.it)));
    const free = all.filter((e) => !stops.has(e));
    // 글자가 부를 음보다 많은 절: 붙임줄로 이어진 둘째 음에서도 새 글자를 부름 (충만 3절 '내몸') → 그 음도 자리로 줌
    const put = found.map((cs, vi) => {
      const p = placeByX(cs, free, verses[vi].length);
      if (p) return p.map((k) => free[k]);
      const q = stops.size && placeByX(cs, all, verses[vi].length, stops);
      return q ? q.map((k) => all[k]) : null;
    });
    if (put.some((x) => !x) || put.every((p) => p.some((e) => stops.has(e)))) return;
    for (const e of all) { e.it.lyrics = []; e.it.tie = tie0.get(e.it); e.lyricX0 = undefined; }
    put.forEach((map, vi) => map.forEach((e, j) => {
      e.it.lyrics[vi] = verses[vi][j];
      if (stops.has(e)) e.it.tieSyl = true;
      if (vi === 0) { e.lyricX0 = found[0][j].x0; e.lyricY = found[0][j].cy; }
    }));
    report.inkSystems = (report.inkSystems || 0) + 1;
  });
  // 바로 앞 음과 높이가 같은데 어느 절에도 글자가 없으면 붙임줄 (같은 높이의 음은 글자 없이 새로 부르지 않음).
  // 그 줄의 다른 가사가 다 놓였고, 앞 음에는 글자가 있을 때만 (2026-12-25 임재 7마디)
  systems.forEach((s, si) => {
    const n1 = s.events.filter((e) => e.it.rest === undefined && (e.it.lyrics || []).some(Boolean)).length;
    const z = ai && ai.lyricsReads && ai.lyricsReads.length === systems.length ? ((ai.lyricsReads[si] || [])[0] || []).length : 0;
    if (!z || n1 < z) return;
    for (let k = 1; k < s.events.length; k++) {
      const a = s.events[k - 1], b = s.events[k];
      if (a.it.rest !== undefined || b.it.rest !== undefined || a.it.pos !== b.it.pos || a.it.tie || b.it.acc) continue;
      if (!(a.it.lyrics || []).some(Boolean) || (b.it.lyrics || []).some(Boolean)) continue;
      a.it.tie = true; report.textFixes.push(`${b.mi + 1}마디: 글자 없이 이어진 같은 높이의 음 → 붙임줄`);
    }
  });
  for (const e of events) if (e.it.lyrics) e.it.lyrics = Array.from(e.it.lyrics, (x) => x || '');

  // 6) 코드: 글자 덩어리(띄어 쓴 단위) 중 A~G로 시작하는 것 → 바로 아래 줄의 가장 가까운 음표 앞
  const tokens = [];
  for (const l of ocr.lines || []) {
    const cs = (l.chars || []).filter((c) => c.box && c.t && c.t.trim()).map((c) => {
      const b = center(c.box);
      const src = chars.find((x) => x.x0 === b.x0 && x.y0 === b.y0);
      return { t: c.t.trim(), ...b, sysByOrder: src ? src.sysByOrder : undefined };
    });
    cs.sort((a, b) => a.cx - b.cx);
    let tok = null;
    for (const c of cs) {
      c.t = c.t.replace(/[‡♯]/g, '#').replace(/♭/g, 'b');
      if (tok && c.x0 - tok.x1 < charH * 0.45) { tok.t += c.t; tok.x1 = c.x1; tok.y1 = Math.max(tok.y1, c.y1); }
      else { tok = { t: c.t, x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1, cy: c.cy, sysByOrder: c.sysByOrder }; tokens.push(tok); }
    }
    if (!cs.length && l.text && CHORD_START.test(l.text.trim())) {
      const b = center(l.box);
      tokens.push({ t: l.text.trim(), x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, cy: b.cy });
    }
  }
  report.sysMeasures = systems.map((x) => x.measures || []);
  // '1.C' '] 2.C': 괄호 번호와 붙어 읽힌 코드에서 번호 떼기
  for (const t of tokens) {
    const m = /^[\[\]|]*\s*[1-4][.,]\s*(?=[A-G])/.exec(t.t);
    if (m && okNum(t.t.slice(m[0].length))) { t.x0 += ((t.x1 - t.x0) * m[0].length) / t.t.length; t.t = t.t.slice(m[0].length); }
  }
  // 붙어서 한 덩어리로 읽힌 코드 두 개 나누기 (D#m7(b5)E → D#m7(b5) + E)
  const okChord = (x) => { try { parseChordSymbol(x); return true; } catch { return false; } };
  const splits = (x) => { for (let k = x.length - 1; k > 0; k--) { const b = x.slice(k); if (/^[A-G]/.test(b) && okChord(x.slice(0, k)) && (okChord(b) || splits(b))) return true; } return false; };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!CHORD_START.test(t.t) || HANGUL.test(t.t) || t.t.length < 2 || okChord(t.t)) continue;
    for (let k = t.t.length - 1; k > 0; k--) {
      const a = t.t.slice(0, k), b = t.t.slice(k);
      if (!/^[A-G]/.test(b) || !okChord(a) || !(okChord(b) || splits(b))) continue;
      if (a.length === 1 && b.length === 1) continue; // DF = 빗금을 놓친 D/F일 때가 많음
      let xm = t.x0 + ((t.x1 - t.x0) * k) / t.t.length;
      if (ocr.ink) { // 실제 빈칸을 잉크로 찾아 나눔
        const bs = ocr.ink.filter((q) => q[0] > t.x0 - charH && q[2] < t.x1 + charH && Math.abs((q[1] + q[3]) / 2 - t.cy) < charH * 0.8).sort((p, q) => p[0] - q[0]);
        let end = -1e9, bestGap = charH * 0.15;
        for (const q of bs) { if (end > 0 && q[0] - end > bestGap && Math.abs(q[0] - xm) < (t.x1 - t.x0) * 0.35) { bestGap = q[0] - end; xm = q[0]; } end = Math.max(end, q[2]); }
      }
      tokens.splice(i, 1, { ...t, t: a, x1: xm }, { ...t, t: b, x0: xm });
      break;
    }
  }
  const chordToks = tokens.filter((t) => CHORD_START.test(t.t) && !HANGUL.test(t.t));
  report.chordTokens = chordToks.length;
  for (const m of sheet.measures) m.items = m.items.filter((it) => it.chord === undefined);
  const inserts = new Map();
  const chordsBySys = systems.map(() => []);
  for (const t of chordToks) {
    if (report.rowMode === 'order' && t.sysByOrder !== undefined) { chordsBySys[t.sysByOrder].push(t); continue; }
    const r = ry(t.x0, t.cy);
    let best = -1;
    systems.forEach((s, i) => { if (s.top > r && (best < 0 || s.top < systems[best].top)) best = i; });
    if (best >= 0 && systems[best].top - r < charH * 10) chordsBySys[best].push(t);
  }
  // AI 코드 글자(교정용): 줄별 순서
  const aiChordsBySys = systems.map(() => []);
  const aiChordAt = [];
  if (ai && ai._pairs) {
    for (const [oi, aiIdx] of ai._pairs) {
      const si = systems.findIndex((s) => s.measures.includes(oi));
      if (si < 0) continue;
      for (const it of ai.measures[aiIdx].items || []) if (it.chord !== undefined) { aiChordsBySys[si].push(it.chord); (aiChordAt[si] ||= []).push({ mi: oi, atStart: (ai.measures[aiIdx].items || []).find((x) => x.chord !== undefined || x.pos !== undefined || x.rest !== undefined) === it, stacked: (() => { const L = ai.measures[aiIdx].items; const p = L[L.indexOf(it) - 1]; return !!p && p.chord !== undefined; })() }); }
    }
  }
  // 깨끗한 그림: 확대 읽기의 코드 목록만큼 잉크를 나눠 자리를 직접 잼
  const inkSys = new Set();
  if (ocr.ink && ai && Array.isArray(ai.chordReads) && ai.chordReads.length === systems.length) chordsBySys.forEach((toks, si) => {
    const base = toks.filter((t) => isChord(t.t)).sort((a, b) => a.x0 - b.x0);
    if (!base.length) return;
    const cy = median(base.map((t) => t.cy)), H = median(base.map((t) => t.y1 - t.y0));
    const minX = (systems[si].events.find((e) => e.x !== null) || { x: 0 }).x - H * 1.8;
    // 이름 목록 후보: 확대 읽기, 처음 읽기, 그리고 서로에게 없는 것을 끼워 넣은 것. 한 읽기가 코드 하나를 빠뜨려도 됨 (2026-12-30 주의 손이)
    const clean = (L) => (L || []).map((x) => String(x).trim());
    const add = (A, B) => alignDP(A.map((n) => ({ n })), B.map((n) => ({ n })), (x, y) => (x.n === y.n ? 0 : x.n[0] === y.n[0] ? 0.3 : 3), () => 1, () => 1).map(([x, y]) => (x || y).n);
    const zoom = clean(ai.chordReads[si]), main = clean(aiChordsBySys[si]), seenT = base.filter((t) => Math.abs(t.cy - cy) < H && okChord(t.t)).map((t) => t.t);
    // 한 목록에 다른 목록의 것 1~2개만 끼워 넣은 것도 모두 (어느 쪽이 맞는지는 잉크 폭이 정함)
    const plus = (A, B) => {
      const al = alignDP(A.map((n) => ({ n })), B.map((n) => ({ n })), (x, y) => (x.n === y.n ? 0 : x.n[0] === y.n[0] ? 0.3 : 3), () => 1, () => 1);
      const ex = al.map(([x], k) => (x ? -1 : k)).filter((k) => k >= 0).slice(0, 6), out = [];
      const make = (keep) => al.filter(([x], k) => x || keep.includes(k)).map(([x, y]) => (x || y).n);
      ex.forEach((a, m) => { out.push(make([a])); ex.slice(m + 1).forEach((b) => out.push(make([a, b]))); });
      return out;
    };
    const cands = [zoom, ...plus(zoom, main), ...plus(zoom, seenT), ...plus(main, seenT), ...plus(main, zoom), add(add(zoom, main), seenT)].filter((L, k, all) => L.length && L.every(okChord) && all.findIndex((q) => q.join(' ') === L.join(' ')) === k);
    // 글자 인식이 분명히 읽은 코드 자리에는 코드가 있어야 함. 첫 글자가 다른 것은 하나까지(E를 F로 읽는 일)
    const covers = (g) => {
      const spots = new Map();
      for (const t of base) if (Math.abs(t.cy - cy) < H) { const k = Math.round(t.x0); spots.set(k, (spots.get(k) || '') + t.t[0]); }
      let bad = 0;
      for (const [x, letters] of spots) {
        const at = g.filter((q) => Math.abs(q.x0 - x) < H * 0.6 || (x > q.x0 && x < q.x1 && letters.includes(q.t[0]))); // 붙은 글자를 나눈 자리는 코드 가운데일 수 있음
        if (!at.length) return false;
        if (!at.some((q) => letters.includes(q.t[0]))) bad++;
      }
      return bad <= 1;
    };
    // 확대 읽기 목록이 잘 맞으면 그대로. 아니면 후보 중 가장 잘 맞는 것 (0.2~0.27은 둘째 후보보다 뚜렷이 나을 때만)
    let got = inkChords(ocr.ink, cy, H, zoom.length && zoom.every(okChord) ? zoom : [], minX, toks);
    if (got && !covers(got)) got = null;
    const fits = cands.map((L) => inkChords(ocr.ink, cy, H, L, minX, toks, 0.4)).filter(Boolean).sort((a, b) => a.cost - b.cost);
    if (got) { // 코드 수가 줄지 않으면서 더 잘 맞는 목록이 있으면 그것 ('Cb','C+/Db' → 'Cb+/Db','C')
      const alt = fits.find((g) => g.length >= got.length && covers(g));
      if (alt && alt.cost < got.cost - 0.01) got = alt;
    } else {
      const best = fits.find(covers);
      if (best && (best.cost < INK_CHORD_MAX || (best.cost < 0.27 && best === fits[0] && (!fits[1] || fits[1].cost > best.cost + 0.04)))) got = best;
    }
    if (!got) return;
    chordsBySys[si] = got.map((g) => ({ t: g.t, x0: g.x0, x1: g.x1, y0: cy - H / 2, y1: cy + H / 2, cy }));
    inkSys.add(si);
    ai.chordReads[si] = got.map((g) => g.t); // 이름 바로잡기(fixChordNames)도 같은 목록으로
    (report.inkSystemsList ||= []).push(si);
    report.inkChordSystems = (report.inkChordSystems || 0) + 1;
  });
  // 악보마다 코드 글자가 음표보다 왼쪽에 찍히는 정도가 다름: AI가 '마디 첫머리 코드'라고 본 것들로 그 간격을 잰다
  // (2026-12-25 임재: 모두 약 60픽셀 왼쪽 → 3박 코드가 앞 16분음표에 붙음)
  const lefts = [];
  chordsBySys.forEach((toks, si) => {
    toks.sort((a, b) => a.x0 - b.x0);
    const seq = aiChordsBySys[si].map((n, k) => ({ n, at: (aiChordAt[si] || [])[k] }));
    for (const [t, a] of alignDP(toks, seq, (x, y) => (x.t[0] === y.n[0] ? 0 : 3), () => 1, () => 1)) {
      if (!t || !a || !a.at || !a.at.atStart) continue;
      const f = systems[si].events.find((e) => e.mi === a.at.mi && e.x !== null);
      const nx = f && systems[si].events.filter((e) => e.x !== null && e.x > f.x)[0];
      if (f && nx && Math.abs(f.x - t.x0) < (nx.x - f.x) * 2) lefts.push(f.x - t.x0);
    }
  });
  const chordLeft = lefts.length >= 5 ? Math.max(0, median(lefts)) : 0;
  const spread = lefts.length >= 5 ? median(lefts.map((v) => Math.abs(v - chordLeft))) : 1e9;
  report.chordLeft = Math.round(chordLeft); report.chordLeftN = lefts.length; report.chordLeftSpread = Math.round(spread);
  const useLeft = spread < Math.max(12, chordLeft * 0.35) && chordLeft > 25 ? chordLeft : 0;
  chordsBySys.forEach((toks, si) => {
    for (const t of toks) t.nx = t.x0 + useLeft; // 음표와 견줄 때 쓰는 가로 위치
    const evs = systems[si].events.filter((e) => e.x !== null);
    const gap = median(evs.slice(1).map((e, i) => e.x - evs[i].x)) || charH * 2;
    // 코드 이름 교정: AI 코드와 순서대로 짝짓기 (첫 글자=근음이 같으면 가까움)
    const aiSeq = aiChordsBySys[si].map((n, k) => Object.assign(new String(n), { at: (aiChordAt[si] || [])[k] }));
    const names = alignDP(toks, aiSeq, (t, a0) => { const a = String(a0); return t.t[0] === a[0] ? (t.t.replace(/[^A-Za-z0-9#b/()+]/g, '') === a ? 0 : 0.3) : (isChord(t.t) ? 3 : 1.5); }, () => 1, () => 1);
    for (const [t, a0] of names) if (t && a0) { const a = String(a0); if (t.t !== a) report.textFixes.push(`코드 "${t.t}"→"${a}"`); t.name = a; t.at = a0.at; }
    // 1순위: 바로 아래 1절 가사 글자 (코드와 가사는 같은 글자 인식으로 잰 위치라 서로 잘 맞음)
    const anchors = evs.filter((e) => e.lyricX0 !== undefined);
    // 기울어진 사진: 코드 줄과 가사 줄의 세로 차이만큼 가로 위치를 보정 (x' = x + tan·y)
    const dx = (t, e) => (t.x0 + tan * t.cy) - (e.lyricX0 + tan * e.lyricY);
    const anchorPairs = alignDP(toks, anchors, (t, e) => Math.abs(dx(t, e)) / gap, () => 0.8, () => 0.25);
    const viaLyric = new Map();
    for (const [t, e] of anchorPairs) if (t && e && Math.abs(dx(t, e)) < gap * 0.6) viaLyric.set(t, e);
    // 가사 글자로 찾은 음보다 다른 음표 머리가 코드 글자에 뚜렷이 더 가까우면 그 음 (붙임줄로 이어진 음 위 코드 — 그 음엔 가사가 없음)
    // (2026-12-05 임재: D 코드가 '가—'의 늘이는 음 위에 있는데 한 음 앞 16분음표에 붙음)
    for (const [t, e] of viaLyric) {
      const d0 = Math.abs(t.nx - e.x);
      let best = e, bd = d0;
      for (const n of evs) { if (n.lyricX0 !== undefined) continue; const d = Math.abs(t.nx - n.x); if (d < bd) { best = n; bd = d; } }
      if (best !== e && bd + gap * 0.25 < d0) viaLyric.set(t, best);
    }
    // 2순위: 음표 위치
    const rest = toks.filter((t) => !viaLyric.has(t));
    // 긴 음(2분음표 이상)에는 둘째 박부터도 코드 자리를 줌: 한 음 위에 코드가 둘 이상일 수 있음 (2026-12-28 주는 완전합니다)
    const slots = evs.flatMap((e, i) => {
      const own = [{ e, x: e.x, k: 0 }], nx = evs[i + 1], beats = e.it.dur ? durTicks(e.it.dur).d / 24 : 0;
      if (nx && beats >= 2) for (let k = 1; k < beats; k++) own.push({ e, x: e.x + ((nx.x - e.x) * k) / beats, k });
      return own;
    });
    const slotPairs = alignDP(rest, slots, (t, q) => Math.abs(t.nx - q.x) / gap + (t.nx < q.x - gap * 0.6 ? 0.5 : 0) + (!q.k && q.e.t % 24 ? 0.12 : 0) + (q.k ? (t.at && (t.at.mi !== q.e.mi || t.at.atStart) ? (inkSys.has(si) ? 1.4 : 2) : t.at && t.at.stacked ? 0.2 : 0.5) : 0), () => 2, () => 0.3);
    const notePairs = slotPairs.filter(([t]) => t).map(([t, q]) => { t.inner = q ? q.k : 0; return [t, q ? q.e : null]; });
    const pairs = [...[...viaLyric.entries()], ...notePairs];
    const claimed = new Set(pairs.filter(([t, e]) => t && e).map(([, e]) => e));
    // 뒤(오른쪽) 코드부터: 뒤 코드가 다음 마디로 옮겨 가면 그 자리가 비어 앞 코드가 제자리를 찾을 수 있음
    const byX = pairs.filter(([t, e]) => t && e).sort((p, q) => q[0].nx - p[0].nx || (q[0].inner || 0) - (p[0].inner || 0));
    for (const [t, e0] of byX) {
      // 마디 첫 음 코드가 앞 마디 마지막 음에 붙는 일 막기: 다음 음이 다음 마디이고 코드 글자에 더 가까우면 그 음으로
      // (2026-12-09 열어주소서·임재: 코드가 '13마디 4.5박'에 붙고 14마디 1박이 비는 일 5건)
      let e = e0;
      if (t.inner) { // 긴 음의 둘째 박 이후: 자리를 옮기지 않음
        const nm = t.name || t.t.replace(/[^A-Za-z0-9#b/()+]/g, '');
        if (!CHORD_START.test(nm)) continue;
        if (!inserts.has(e.it)) inserts.set(e.it, []);
        inserts.get(e.it).unshift(nm); report.chordPlaced++;
        continue;
      }
      const k = evs.indexOf(e0), nx = k >= 0 ? evs[k + 1] : null;
      if (nx && nx.mi !== e0.mi && nx.x !== null && !claimed.has(nx) && t.nx >= (e0.x + nx.x) / 2 - (nx.x - e0.x) * 0.1) { claimed.delete(e0); e = nx; claimed.add(nx); report.chordBarFix = (report.chordBarFix || 0) + 1; }
      // AI가 '마디 첫머리 코드'라고 본 것이 바로 앞 마디 마지막 음에 붙었으면 그 마디 첫 음(쉼표)으로
      if (t.at && t.at.atStart && e.mi === t.at.mi - 1 && evs[evs.indexOf(e) + 1] && evs[evs.indexOf(e) + 1].mi === t.at.mi && !claimed.has(evs[evs.indexOf(e) + 1])) { claimed.delete(e); e = evs[evs.indexOf(e) + 1]; claimed.add(e); }
      // 같은 마디의 둘째 음에 붙었어도 AI가 첫머리라고 봤고 첫 음이 비어 있으면 첫 음으로 (열어주소서 19마디)
      if (t.at && t.at.atStart && e.mi === t.at.mi) {
        const k1 = evs.indexOf(e), f1 = evs[k1 - 1];
        if (f1 && f1.mi === e.mi && (!evs[k1 - 2] || evs[k1 - 2].mi !== e.mi) && !claimed.has(f1)
          && Math.abs(t.nx - f1.x) < Math.abs(t.nx - e.x) * 3) { e = f1; claimed.add(e); }
      }
      // 앞당겨 부르는 음(박 사이에서 시작해 다음 박으로 붙임줄)의 코드는, 글자가 음 머리보다 오른쪽이면 박에 있는 다음 음 위 (임재 4·19마디)
      {
        const f2 = evs[evs.indexOf(e) + 1];
        if (e.it.tie && f2 && f2.it.pos === e.it.pos && !claimed.has(f2) && e.t % 24 !== 0 && f2.t % 24 === 0 && t.nx > e.x) { e = f2; claimed.add(e); }
      }
      // 긴 음(점2분 이상) 위 둘째 코드: 뒤 음·쉼표보다 뚜렷이 앞에서 시작하면 뒤 음이 아니라 긴 음 위 (주를 향한 나의 예배: Dsus4 D)
      {
        const p = evs[evs.indexOf(e) - 1];
        if (((t.at && t.at.stacked) || e.x - t.nx > charH * 0.85) && p && p.mi === e.mi && p.it.dur && claimed.has(p) && durTicks(p.it.dur).d >= 72 && t.nx > p.x && t.nx < p.x + (e.x - p.x) * 0.8) { claimed.delete(e); e = p; }
      }
      const name = t.name || t.t.replace(/[^A-Za-z0-9#b/()+]/g, '');
      if (!CHORD_START.test(name)) continue;
      if (!inserts.has(e.it)) inserts.set(e.it, []);
      inserts.get(e.it).unshift(name); // 오른쪽부터 넣으므로 앞에 끼움
      report.chordPlaced++;
    }
  });
  // 가사 위치 인식이 없는 줄: AI 음표 짝짓기로 붙인 코드로 채움
  //  - 코드 글자 인식도 없으면 전부, 있으면 인식이 놓친 이름(개수 부족분)만
  chordsBySys.forEach((toks, si) => {
    if (inkSys.has(si)) return; // 이미 빠짐없이 자리를 잼
    const evs = systems[si].events;
    const have = new Map();
    for (const e of evs) for (const c of inserts.get(e.it) || []) have.set(c, (have.get(c) || 0) + 1);
    const want = new Map();
    for (const e of evs) if (e.chordFromAi) want.set(e.chordFromAi, (want.get(e.chordFromAi) || 0) + 1);
    for (const e of evs) if (e.chordFromAi) {
      const n = e.chordFromAi;
      if (inserts.has(e.it) && inserts.get(e.it).length) continue;
      if ((have.get(n) || 0) >= (want.get(n) || 0)) continue;
      if (!inserts.has(e.it)) inserts.set(e.it, []);
      inserts.get(e.it).push(n);
      have.set(n, (have.get(n) || 0) + 1);
      report.chordPlaced++;
      if (toks.length) report.textFixes.push(`코드 인식이 놓친 ${n}를 AI 위치로 채움 (${si + 1}번째 줄)`);
    }
  });
  for (const m of sheet.measures) {
    const items = [];
    for (const it of m.items) {
      for (const c of inserts.get(it) || []) items.push({ chord: c });
      items.push(it);
    }
    m.items = items;
  }
  report.measureSystem = [];
  systems.forEach((q, si) => { for (const e of q.events) report.measureSystem[e.mi] = si; });
  return { sheet, report };
}

/**
 * 코드 보완: 위치 기반 결과(geoItems)에 AI 순서 기반 결과(seqItems)의 코드가 빠져 있으면 그 자리에 채움.
 * 두 목록의 음표·쉼표는 같은 homr 결과라 순서가 같다.
 */
export function reconcileChords(geoItems, seqItems, neighborNames = []) {
  const chordsAt = (items) => {
    const out = [];
    let ev = 0;
    for (const it of items) {
      if (it.chord !== undefined) out.push({ name: it.chord, ev });
      else if (it.pos !== undefined || it.rest !== undefined) ev++;
    }
    return out;
  };
  const g = chordsAt(geoItems);
  const s = chordsAt(seqItems);
  const left = [...g.map((x) => x.name)];
  const missing = [];
  for (const c of s) {
    const k = left.indexOf(c.name);
    if (k >= 0) left.splice(k, 1); else missing.push(c);
  }
  // 위치로 찾은 코드가 이미 그 수만큼 있거나, 이웃 마디에 같은 코드가 있으면 (순서 기반이 한 마디 밀린 것) 채우지 않음
  // 긴 음 하나 위에 AI가 코드를 여러 개 봤고, 위치로 찾은 것은 그중 하나뿐이면 그 음은 AI 목록 그대로
  const evItems = geoItems.filter((it) => it.pos !== undefined || it.rest !== undefined);
  for (let k = 0; k < evItems.length; k++) {
    const sk = s.filter((x) => x.ev === k).map((x) => x.name), gk = g.filter((x) => x.ev === k).map((x) => x.name);
    if (sk.length < 2 || gk.length !== 1 || !sk.includes(gk[0]) || durTicks(evItems[k].dur || evItems[k].rest).d < 48) continue;
    if (sk.some((n) => n !== gk[0] && (neighborNames.includes(n) || g.some((x) => x.name === n)))) continue; // 이미 다른 자리에 있으면 그 자리가 맞음
    const res = []; let e2 = 0, held = [];
    for (const it of geoItems) {
      if (it.chord !== undefined) { held.push(it); continue; }
      if (e2 === k) res.push(...sk.map((n) => ({ chord: n }))); else res.push(...held);
      held = []; res.push(it); e2++;
    }
    return { items: res, added: sk.filter((n) => n !== gk[0]) };
  }
  const deficit = s.length - g.length;
  const nb = new Set(neighborNames);
  const taken = new Set(g.map((x) => x.ev));
  const add = deficit > 0 ? missing.filter((c) => !nb.has(c.name) && !taken.has(c.ev)).slice(0, deficit) : [];
  missing.length = 0; missing.push(...add);
  if (!missing.length) return { items: geoItems, added: [] };
  const out = [];
  let ev = 0;
  for (const it of geoItems) {
    if (it.pos !== undefined || it.rest !== undefined) {
      for (const c of missing.filter((x) => x.ev === ev)) out.push({ chord: c.name });
      ev++;
    }
    out.push(it);
  }
  return { items: out, added: missing.map((x) => x.name) };
}
