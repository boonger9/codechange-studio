// 자동 채점기: 정답 MusicXML과 받아 적은 MusicXML을 비교해 항목별 오류 수를 센다.
// 한 군데 실수가 뒤로 줄줄이 번지지 않도록 '정렬(alignment)' 후 비교한다.
import { normalize } from './model.js';

const CATS = ['음높이', '길이', '쉼표', '붙임줄', '가사', '코드', '코드 위치', '음표 빠짐·추가', '조표·박자표', '마디 수', '반복·기호'];

function align(a, b, same, subCost = 1) {
  // Needleman–Wunsch. same(x,y) → 0(완전 일치)..1
  const n = a.length, m = b.length;
  const D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = 0; i <= n; i++) D[i][0] = i;
  for (let j = 0; j <= m; j++) D[0][j] = j;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + same(a[i - 1], b[j - 1]) * subCost);
  }
  const pairs = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && D[i][j] === D[i - 1][j - 1] + same(a[i - 1], b[j - 1]) * subCost) { pairs.push([a[i - 1], b[j - 1]]); i--; j--; }
    else if (i > 0 && D[i][j] === D[i - 1][j] + 1) { pairs.push([a[i - 1], null]); i--; }
    else { pairs.push([null, b[j - 1]]); j--; }
  }
  return pairs.reverse();
}

// 겹친 음(화음)은 적힌 차례와 상관없이 높은 음부터 비교. 가사는 맨 위 음에 모음
const flatEvents = (s) => s.measures.flatMap((m, mi) => {
  const groups = [];
  for (const e0 of m.events) {
    if (e0.grace) continue;
    const e = { ...e0, mi, mnum: m.number };
    if (e.chordTone && groups.length) groups[groups.length - 1].push(e); else groups.push([e]);
  }
  return groups.flatMap((g) => {
    if (g.length < 2) return g;
    const lyrics = Object.assign({}, ...g.map((e) => e.lyrics));
    return g.sort((x, y) => (y.midi || 0) - (x.midi || 0)).map((e, k) => ({ ...e, lyrics: k ? {} : lyrics }));
  });
});
const flatChords = (s) => s.measures.flatMap((m, mi) => m.harmonies.map((h) => ({ ...h, mi, mnum: m.number })));

export function compareScores(answerDoc, candDoc) {
  const A = normalize(answerDoc);
  const B = normalize(candDoc);
  const count = Object.fromEntries(CATS.map((c) => [c, 0]));
  const details = [];
  const add = (cat, where, expected, actual) => { count[cat]++; details.push({ cat, where, expected, actual }); };

  // 구조
  if (A.measures.length !== B.measures.length) add('마디 수', '전체', A.measures.length, B.measures.length);
  const keysA = A.measures.flatMap((m) => m.keys.map((k) => k.fifths)).join(',');
  const keysB = B.measures.flatMap((m) => m.keys.map((k) => k.fifths)).join(',');
  if (keysA !== keysB) add('조표·박자표', '조표', keysA, keysB);
  const timesA = A.measures.flatMap((m) => m.times).join(',');
  const timesB = B.measures.flatMap((m) => m.times).join(',');
  if (timesA !== timesB) add('조표·박자표', '박자표', timesA, timesB);
  // Intro·Verse 같은 구역 이름과 빠르기는 음악 내용이 아니라 채점에서 뺌
  const isLabel = (x) => /^words:(\[?(intro|verse|chorus|bridge|interlude|outro|ending|tag|pre-?chorus|전주|간주|후렴|후주)\b.*|.{0,3}=\s*\d{2,3})$/i.test(x);
  const marksA = A.measures.map((m) => m.marks.filter((x) => !isLabel(x)).map((x) => `${m.number}:${x}`)).flat();
  const marksB = B.measures.map((m) => m.marks.filter((x) => !isLabel(x)).map((x) => `${m.number}:${x}`)).flat();
  for (const [x, y] of align(marksA, marksB, (p, q) => (p === q ? 0 : 2))) {
    if (!x || !y) add('반복·기호', (x || y).split(':')[0] + '마디', x || '(없음)', y || '(없음)');
  }

  // 음표·쉼표
  const ea = flatEvents(A);
  const eb = flatEvents(B);
  const sim = (x, y) => {
    if (x.type !== y.type) return 0.9;
    let c = 0;
    if (x.type === 'note' && x.midi !== y.midi) c += 0.5;
    if (x.d !== y.d) c += 0.4;
    return Math.min(c, 0.95);
  };
  for (const [x, y] of align(ea, eb, sim)) {
    if (!x || !y) { add('음표 빠짐·추가', `${(x || y).mnum}마디`, x ? desc(x) : '(없음)', y ? desc(y) : '(없음)'); continue; }
    const where = `${x.mnum}마디`;
    if (x.type !== y.type) { add('쉼표', where, desc(x), desc(y)); continue; }
    if (x.type === 'note' && (x.midi !== y.midi || x.pitch.step !== y.pitch.step)) add('음높이', where, desc(x), desc(y));
    if (x.d !== y.d) add('길이', where, desc(x), desc(y));
    if (!!x.tieStart !== !!y.tieStart || !!x.tieStop !== !!y.tieStop) add('붙임줄', where, tieDesc(x), tieDesc(y));
    const verses = new Set([...Object.keys(x.lyrics), ...Object.keys(y.lyrics)]);
    for (const v of verses) if ((x.lyrics[v] || '') !== (y.lyrics[v] || '')) add('가사', `${where} ${v}절`, x.lyrics[v] || '(없음)', y.lyrics[v] || '(없음)');
  }

  // 코드
  const ca = flatChords(A);
  const cb = flatChords(B);
  for (const [x, y] of align(ca, cb, (p, q) => (p.chord.symbol === q.chord.symbol ? 0 : 0.9))) {
    if (!x || !y) { add('코드', `${(x || y).mnum}마디`, x ? x.chord.symbol : '(없음)', y ? y.chord.symbol : '(없음)'); continue; }
    if (x.chord.symbol !== y.chord.symbol) add('코드', `${x.mnum}마디`, x.chord.symbol, y.chord.symbol);
    else if (x.mi !== y.mi || x.t !== y.t) add('코드 위치', `${x.mnum}마디`, `${x.mnum}마디 ${x.t / 1920 + 1}박`, `${y.mnum}마디 ${y.t / 1920 + 1}박`);
  }

  const total = Object.values(count).reduce((s, v) => s + v, 0);
  return { total, count, details, stats: { measures: A.measures.length, events: ea.length, chords: ca.length } };
}

function desc(e) {
  const dur = `${e.d / 1920}박`;
  if (e.type === 'rest') return `쉼표 ${dur}`;
  if (e.type !== 'note') return `${e.type} ${dur}`;
  const acc = e.pitch.alter > 0 ? '#'.repeat(e.pitch.alter) : 'b'.repeat(-e.pitch.alter);
  return `${e.pitch.step}${acc}${e.pitch.octave} ${dur}`;
}
const tieDesc = (e) => (e.tieStart ? '시작' : '') + (e.tieStop ? '끝' : '') || '없음';
