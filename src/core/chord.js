// 코드 기호 (MusicXML <harmony>) 읽기·쓰기·옮기기
import { noteName, transposeNoteName } from './pitch.js';

export const KIND_TEXT = {
  major: '', minor: 'm', augmented: 'aug', diminished: 'dim', dominant: '7', 'major-seventh': 'maj7',
  'minor-seventh': 'm7', 'diminished-seventh': 'dim7', 'augmented-seventh': 'aug7', 'half-diminished': 'm7b5',
  'major-minor': 'm(maj7)', 'major-sixth': '6', 'minor-sixth': 'm6', 'dominant-ninth': '9', 'major-ninth': 'maj9',
  'minor-ninth': 'm9', 'dominant-11th': '11', 'major-11th': 'maj11', 'minor-11th': 'm11', 'dominant-13th': '13',
  'major-13th': 'maj13', 'minor-13th': 'm13', 'suspended-second': 'sus2', 'suspended-fourth': 'sus4', power: '5',
  none: 'N.C.',
};

const childText = (el, tag) => {
  const c = el.getElementsByTagName(tag)[0];
  return c ? c.textContent.trim() : null;
};

/** <harmony> 요소 → 코드 객체 */
export function readHarmony(h) {
  const rootStep = childText(h, 'root-step');
  const kindEl = h.getElementsByTagName('kind')[0];
  const kind = kindEl ? kindEl.textContent.trim() : 'major';
  if (!rootStep) {
    if (kind === 'none') return { nc: true, symbol: 'N.C.' };
    return { unknown: true, symbol: '?' };
  }
  const c = {
    root: { step: rootStep, alter: +(childText(h, 'root-alter') || 0) },
    kind,
    degrees: [],
  };
  const bassStep = childText(h, 'bass-step');
  if (bassStep) c.bass = { step: bassStep, alter: +(childText(h, 'bass-alter') || 0) };
  for (const d of Array.from(h.getElementsByTagName('degree'))) {
    c.degrees.push({
      value: +childText(d, 'degree-value'),
      alter: +(childText(d, 'degree-alter') || 0),
      type: childText(d, 'degree-type') || 'add',
    });
  }
  c.symbol = chordSymbol(c);
  return c;
}

/** 코드 객체 → 비교·표시용 문자열 (예: "D/F#", "E7(b9)") */
export function chordSymbol(c) {
  if (c.nc) return 'N.C.';
  if (c.unknown) return '?';
  let s = noteName(c.root) + (KIND_TEXT[c.kind] ?? `[${c.kind}]`);
  let degs = c.degrees || [];
  if (c.kind === 'suspended-fourth' && degs.some((d) => d.value === 7 && d.alter === -1)) {
    s = noteName(c.root) + '7sus4'; degs = degs.filter((d) => !(d.value === 7 && d.alter === -1));
  }
  for (const d of degs) {
    const acc = d.alter > 0 ? '#' : d.alter < 0 ? 'b' : '';
    s += d.type === 'add' && !d.alter ? (d.value === 2 && c.kind === 'major' ? '2' : `add${d.value}`) : d.type === 'subtract' ? `(no${d.value})` : `(${acc}${d.value})`;
  }
  if (c.bass) s += '/' + noteName(c.bass);
  return s;
}

/** 코드 옮기기: 근음·베이스만 이동, 성질·텐션 유지 */
export function transposeChord(c, iv) {
  if (c.nc || c.unknown) return { ...c };
  const t = { ...c, root: transposeNoteName(c.root, iv) };
  if (c.bass) t.bass = transposeNoteName(c.bass, iv);
  t.symbol = chordSymbol(t);
  return t;
}

/** 문자열 코드 → 코드 객체 (시험·수정 요청용 간이 해석기) */
const TEXT_KIND = Object.fromEntries(Object.entries(KIND_TEXT).map(([k, v]) => [v, k]));
// 악보마다 다른 표기 → 표준 표기 (한국 찬양 악보에 흔한 것: F#o, C+7, FM7, Bø, Csus, C(add9))
const QUALITY_ALIAS = [
  [/^(°|o)7$/, 'dim7'], [/^(°|o)$/, 'dim'], [/^ø7?$/, 'm7b5'], [/^\+7$/, 'aug7'], [/^\+$/, 'aug'], [/^7\+$|^7#5$/, 'aug7'],
  [/^(M|△|Δ|ma|Maj)7$/, 'maj7'], [/^(M|△|Δ)$/, 'maj7'], [/^(M|△|Δ|ma|Maj)9$/, 'maj9'], [/^-$/, 'm'], [/^-7$|^mi7$|^min7$/, 'm7'],
  [/^mi$|^min$/, 'm'], [/^sus$/, 'sus4'], [/^7sus$/, '7sus4'], [/^m7\(b5\)$|^m7-5$/, 'm7b5'], [/^dim7$/, 'dim7'],
];
export function normalizeChordText(s) {
  let t = String(s).trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, '');
  t = t.replace(/^([A-G][#b]?m?)6\/9/, '$16add9'); // C6/9
  const [main, ...rest] = t.split('/');
  const m = /^([A-G](?:#|b)?)(.*)$/.exec(main);
  if (!m) return t;
  let q = m[2].replace(/^\((add\d+)\)$/, '$1').replace(/^(7?)\((sus[24]?)\)$/, '$1$2'); // C(add9), D7(sus4)
  if (q === '2') q = 'add2'; // G2 = 솔·시·레에 2음(라)을 더한 것
  for (const [re, rep] of QUALITY_ALIAS) if (re.test(q)) { q = rep; break; }
  return [m[1] + q, ...rest].join('/');
}
export function parseChordSymbol(s0) {
  if (s0 === 'N.C.') return { nc: true, symbol: 'N.C.' };
  const s = normalizeChordText(s0);
  const [main, bass] = s.split('/');
  let m = /^([A-G])(#|b)?([^(]*)(\((b|#)(\d+)\))?$/.exec(main);
  let add = null;
  if (m && !(m[3] in TEXT_KIND)) {
    const a = /^(.*?)(add)(\d+)$/.exec(m[3]); // Cadd9, Cmadd9, Csus4add9 …
    if (a && a[1] in TEXT_KIND) { add = +a[3]; m = [...m]; m[3] = a[1]; }
    else if (m[3] === '7sus4') { m = [...m]; m[3] = 'sus4'; add = 'm7'; }
  }
  if (!m || !(m[3] in TEXT_KIND)) throw new Error('코드 해석 실패: ' + s0);
  const c = { root: { step: m[1], alter: m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0 }, kind: TEXT_KIND[m[3]], degrees: [] };
  if (add === 'm7') c.degrees.push({ value: 7, alter: -1, type: 'add' });
  else if (add) c.degrees.push({ value: add, alter: 0, type: 'add' });
  if (m[4]) c.degrees.push({ value: +m[6], alter: m[5] === '#' ? 1 : -1, type: 'add' });
  if (bass) {
    const b = /^([A-G])(#|b)?$/.exec(bass);
    if (!b) throw new Error('베이스 해석 실패: ' + s);
    c.bass = { step: b[1], alter: b[2] === '#' ? 1 : b[2] === 'b' ? -1 : 0 };
  }
  c.symbol = chordSymbol(c);
  return c;
}
