// 독립 검산기: 원본과 변환본을 각각 정규화해서 비교 (변환 엔진 코드와 다른 경로로 계산)
// 음높이는 MIDI 정수 차이로, 음이름은 '글자 칸 수'로 따로 확인한다.
import { normalize } from './model.js';

const LETTERS = 'CDEFGAB';
const letterIndex = (p) => p.octave * 7 + LETTERS.indexOf(p.step);
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const pc = (n) => (((PC[n.step] + n.alter) % 12) + 12) % 12;

export function verifyTransposition(origDoc, newDoc, iv) {
  const a = normalize(origDoc);
  const b = normalize(newDoc);
  const errors = [];
  const err = (m, what, expected, actual) => errors.push({ measure: m, what, expected, actual });
  let checkedNotes = 0;
  let checkedChords = 0;
  if (a.measures.length !== b.measures.length) err('-', '마디 수', a.measures.length, b.measures.length);
  const n = Math.min(a.measures.length, b.measures.length);
  for (let i = 0; i < n; i++) {
    const ma = a.measures[i];
    const mb = b.measures[i];
    const label = ma.number;
    if (ma.events.length !== mb.events.length) { err(label, '음표·쉼표 개수', ma.events.length, mb.events.length); continue; }
    ma.events.forEach((ea, j) => {
      const eb = mb.events[j];
      const where = `${label}마디 ${j + 1}번째`;
      if (ea.type !== eb.type) return err(where, '종류', ea.type, eb.type);
      if (ea.t !== eb.t || ea.d !== eb.d) err(where, '박자 위치·길이', `${ea.t}/${ea.d}`, `${eb.t}/${eb.d}`);
      if (!!ea.tieStart !== !!eb.tieStart || !!ea.tieStop !== !!eb.tieStop) err(where, '붙임줄', '', '');
      if (JSON.stringify(ea.lyrics) !== JSON.stringify(eb.lyrics)) err(where, '가사', JSON.stringify(ea.lyrics), JSON.stringify(eb.lyrics));
      if (ea.type === 'note') {
        checkedNotes++;
        if (eb.midi - ea.midi !== iv.semitones) err(where, '음높이(반음 이동)', iv.semitones, eb.midi - ea.midi);
        if (letterIndex(eb.pitch) - letterIndex(ea.pitch) !== iv.diatonic) err(where, '음이름 관계', iv.diatonic, letterIndex(eb.pitch) - letterIndex(ea.pitch));
      }
    });
    if (ma.harmonies.length !== mb.harmonies.length) err(label, '코드 개수', ma.harmonies.length, mb.harmonies.length);
    ma.harmonies.forEach((ha, j) => {
      const hb = mb.harmonies[j];
      if (!hb) return;
      const where = `${label}마디 코드 ${j + 1}번째`;
      checkedChords++;
      if (ha.t !== hb.t) err(where, '코드 위치', ha.t, hb.t);
      const ca = ha.chord, cb = hb.chord;
      if (ca.nc || ca.unknown) { if (ca.symbol !== cb.symbol) err(where, '코드', ca.symbol, cb.symbol); return; }
      if (ca.kind !== cb.kind || JSON.stringify(ca.degrees) !== JSON.stringify(cb.degrees)) err(where, '코드 성질', ca.symbol, cb.symbol);
      const want = (((iv.semitones % 12) + 12) % 12);
      if ((pc(cb.root) - pc(ca.root) + 12) % 12 !== want) err(where, '코드 근음', ca.symbol, cb.symbol);
      if (!!ca.bass !== !!cb.bass) err(where, '슬래시 베이스 유무', ca.symbol, cb.symbol);
      else if (ca.bass && (pc(cb.bass) - pc(ca.bass) + 12) % 12 !== want) err(where, '슬래시 베이스', ca.symbol, cb.symbol);
      const ld = (LETTERS.indexOf(cb.root.step) - LETTERS.indexOf(ca.root.step) + 7) % 7;
      if (ld !== ((iv.diatonic % 7) + 7) % 7) err(where, '코드 이름 표기', ca.symbol, cb.symbol);
    });
    if (JSON.stringify(ma.marks) !== JSON.stringify(mb.marks)) err(label, '반복·기호', ma.marks.join(','), mb.marks.join(','));
    if (JSON.stringify(ma.times) !== JSON.stringify(mb.times)) err(label, '박자표', ma.times.join(','), mb.times.join(','));
    // 조표: 음정만으로 따로 계산 (5도권 칸 수 = 7×반음 − 12×글자칸)
    if (ma.keys.length !== mb.keys.length) err(label, '조표 개수', ma.keys.length, mb.keys.length);
    ma.keys.forEach((k, j) => {
      const exp = k.fifths + 7 * iv.semitones - 12 * iv.diatonic;
      if (mb.keys[j] && mb.keys[j].fifths !== exp) err(label, '조표', exp, mb.keys[j].fifths);
    });
  }
  return { ok: errors.length === 0, errors, checkedNotes, checkedChords };
}
