// 음높이 계산 (브라우저·Node 공용, 외부 의존 없음)
export const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export const STEP_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];

/** MIDI식 정수 음높이: 12*(octave+1) + 음이름 + 변화음 */
export function midi({ step, alter = 0, octave }) {
  return 12 * (octave + 1) + STEP_PC[step] + alter;
}

/** 조표(fifths)에서 해당 음이름의 기본 변화음 */
export function keyAlter(fifths, step) {
  const idx = SHARP_ORDER.indexOf(step);
  if (fifths > 0) return idx < fifths ? 1 : 0;
  if (fifths < 0) return idx >= 7 + fifths ? -1 : 0;
  return 0;
}

/** 장조 으뜸음 ↔ fifths */
const MAJOR_TONIC_BY_FIFTHS = {
  '-7': 'Cb', '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F',
  0: 'C', 1: 'G', 2: 'D', 3: 'A', 4: 'E', 5: 'B', 6: 'F#', 7: 'C#',
};
const MINOR_TONIC_BY_FIFTHS = {
  '-7': 'Ab', '-6': 'Eb', '-5': 'Bb', '-4': 'F', '-3': 'C', '-2': 'G', '-1': 'D',
  0: 'A', 1: 'E', 2: 'B', 3: 'F#', 4: 'C#', 5: 'G#', 6: 'D#', 7: 'A#',
};
export function tonicOf(fifths, mode = 'major') {
  return (mode === 'minor' ? MINOR_TONIC_BY_FIFTHS : MAJOR_TONIC_BY_FIFTHS)[fifths];
}
export function fifthsOf(tonic, mode = 'major') {
  const table = mode === 'minor' ? MINOR_TONIC_BY_FIFTHS : MAJOR_TONIC_BY_FIFTHS;
  for (const [f, t] of Object.entries(table)) if (t === tonic) return +f;
  return null;
}

/** "F#" → {step:'F', alter:1} */
export function parseNoteName(name) {
  const m = /^([A-G])(#{1,2}|b{1,2}|♯|♭)?$/.exec(name);
  if (!m) throw new Error('음이름 해석 실패: ' + name);
  const acc = m[2] || '';
  const alter = acc === '#' || acc === '♯' ? 1 : acc === '##' ? 2 : acc === 'b' || acc === '♭' ? -1 : acc === 'bb' ? -2 : 0;
  return { step: m[1], alter };
}
export function noteName({ step, alter = 0 }) {
  return step + (alter > 0 ? '#'.repeat(alter) : 'b'.repeat(-alter));
}

/**
 * 조옮김 음정 = {diatonic: 음이름 칸 수, semitones: 반음 수}
 * direction: 'nearest' | 'up' | 'down'
 */
export function intervalBetween(fromTonic, toTonic, direction = 'nearest') {
  const a = parseNoteName(fromTonic);
  const b = parseNoteName(toTonic);
  let dia = (STEPS.indexOf(b.step) - STEPS.indexOf(a.step) + 7) % 7; // 0..6 위로
  let semi = (((STEP_PC[b.step] + b.alter - (STEP_PC[a.step] + a.alter)) % 12) + 12) % 12; // 0..11 위로
  // 위로 가는 경우 기준값. 아래로 = 한 옥타브 빼기
  // 같은 글자인데 반음이 큰 경우(예: D→Db 위로 = 한 옥타브 가까이) 글자 칸을 7로 맞춤
  const up = dia === 0 && semi > 6 ? { diatonic: 7, semitones: semi } : { diatonic: dia, semitones: semi };
  const same = dia === 0 && semi === 0;
  const down = same ? { diatonic: 0, semitones: 0 }
    : dia === 0 && semi > 6 ? { diatonic: 0, semitones: semi - 12 }
    : { diatonic: dia - 7, semitones: semi - 12 };
  if (direction === 'up') return up;
  if (direction === 'down') return down;
  // 가장 가까운 쪽. 동률(6반음)이면 아래로 하고 tie 표시
  if (semi === 0) return { diatonic: 0, semitones: 0 };
  if (semi < 6) return up;
  if (semi > 6) return down;
  return { ...down, tie: true };
}

/** 음 하나 옮기기 (음이름 칸 + 반음 동시 적용 → 이명동음이 음정 관계에 맞게 정해짐) */
export function transposePitch(p, iv) {
  const idx = STEPS.indexOf(p.step) + iv.diatonic;
  const octShift = Math.floor(idx / 7);
  const step = STEPS[((idx % 7) + 7) % 7];
  const octave = p.octave + octShift;
  const target = midi(p) + iv.semitones;
  const alter = target - midi({ step, alter: 0, octave });
  if (Math.abs(alter) > 2) throw new Error(`변화음 범위 초과: ${noteName(p)}${p.octave} → ${step}${alter}`);
  return { step, alter, octave };
}

/** 옥타브 없는 음이름 옮기기 (코드 근음·베이스용) */
export function transposeNoteName(n, iv) {
  const p = transposePitch({ ...n, octave: 4 }, iv);
  return { step: p.step, alter: p.alter };
}
