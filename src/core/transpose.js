// 키 바꾸기 엔진: MusicXML 문서를 직접 수정 (AI 사용 없음)
import { kids, kid, txt } from './xml.js';
import {
  STEPS, keyAlter, tonicOf, fifthsOf, intervalBetween, transposePitch, transposeNoteName, noteName,
} from './pitch.js';

export class UnsupportedError extends Error {}

function setChild(doc, parent, tag, value, beforeTags = []) {
  let el = kid(parent, tag);
  if (value === null) { if (el) parent.removeChild(el); return; }
  if (!el) {
    el = doc.createElement(tag);
    const before = kids(parent).find((c) => beforeTags.includes(c.nodeName));
    before ? parent.insertBefore(el, before) : parent.appendChild(el);
  }
  el.textContent = String(value);
}

function writePitch(doc, pitchEl, p) {
  setChild(doc, pitchEl, 'step', p.step, ['alter', 'octave']);
  setChild(doc, pitchEl, 'alter', p.alter ? p.alter : null, ['octave']);
  setChild(doc, pitchEl, 'octave', p.octave);
}

function transposeNameEl(doc, parent, stepTag, alterTag, iv) {
  const step = txt(parent, stepTag);
  if (!step) return;
  const n = transposeNoteName({ step, alter: +(txt(parent, alterTag) || 0) }, iv);
  const after = alterTag === 'root-alter' ? [] : [];
  setChild(doc, parent, stepTag, n.step, [alterTag]);
  setChild(doc, parent, alterTag, n.alter ? n.alter : null, after);
}

// <note> 안에서 <accidental>이 들어갈 자리 (이 요소들보다 앞)
const AFTER_ACCIDENTAL = ['time-modification', 'stem', 'notehead', 'notehead-text', 'staff', 'beam', 'notations', 'lyric', 'play', 'listen'];
const ACC_NAME = { '-2': 'flat-flat', '-1': 'flat', 0: 'natural', 1: 'sharp', 2: 'double-sharp' };

/** 첫 조표의 으뜸음과 목표 으뜸음으로 음정 결정 */
export function planTransposition(doc, targetTonic, direction = 'nearest') {
  const firstKey = doc.getElementsByTagName('key')[0];
  if (!firstKey || txt(firstKey, 'fifths') === null) throw new UnsupportedError('악보에 조표 정보가 없어 원래 키를 알 수 없습니다.');
  const fifths = +txt(firstKey, 'fifths');
  const mode = txt(firstKey, 'mode') || 'major';
  if (mode !== 'major' && mode !== 'minor') throw new UnsupportedError(`'${mode}' 선법은 아직 지원하지 않습니다.`);
  const fromTonic = tonicOf(fifths, mode);
  const iv = intervalBetween(fromTonic, targetTonic, direction);
  const targetFifths = fifthsOf(targetTonic, mode);
  if (targetFifths === null) throw new UnsupportedError(`${targetTonic} ${mode === 'minor' ? '단조' : '장조'}는 표기할 수 없는 조입니다.`);
  return { from: { tonic: fromTonic, fifths, mode }, to: { tonic: targetTonic, fifths: targetFifths, mode }, interval: iv };
}

/** 문서를 제자리에서 조옮김. 반환: 처리 개수 */
export function transposeDoc(doc, iv) {
  if (doc.getElementsByTagName('transpose').length) {
    throw new UnsupportedError('이조악기(<transpose>)가 들어 있는 악보는 아직 지원하지 않습니다.');
  }
  const stats = { notes: 0, harmonies: 0, keys: 0 };
  // 1) 조표
  for (const k of Array.from(doc.getElementsByTagName('key'))) {
    const f = txt(k, 'fifths');
    if (f === null) throw new UnsupportedError('조표 형식(비표준 조표)을 지원하지 않습니다.');
    const mode = txt(k, 'mode') || 'major';
    const tonic = tonicOf(+f, mode === 'minor' ? 'minor' : 'major');
    const nt = noteName(transposeNoteName(parseTonic(tonic), iv));
    const nf = fifthsOf(nt, mode === 'minor' ? 'minor' : 'major');
    if (nf === null) throw new UnsupportedError(`곡 중간 조성 ${tonic}이(가) ${nt}(으)로 바뀌어 표기할 수 없습니다. 다른 목표 키를 골라 주세요.`);
    setChild(doc, k, 'fifths', nf);
    stats.keys++;
  }
  // 2) 음표
  for (const p of Array.from(doc.getElementsByTagName('pitch'))) {
    const cur = { step: txt(p, 'step'), alter: +(txt(p, 'alter') || 0), octave: +txt(p, 'octave') };
    writePitch(doc, p, transposePitch(cur, iv));
    stats.notes++;
  }
  // 3) 코드
  for (const h of Array.from(doc.getElementsByTagName('harmony'))) {
    const root = kid(h, 'root');
    if (root) transposeNameEl(doc, root, 'root-step', 'root-alter', iv);
    const bass = kid(h, 'bass');
    if (bass) transposeNameEl(doc, bass, 'bass-step', 'bass-alter', iv);
    if (root) stats.harmonies++;
  }
  // 4) 임시표 다시 계산
  respellAccidentals(doc);
  return stats;
}

function parseTonic(t) {
  return { step: t[0], alter: t.slice(1) === '#' ? 1 : t.slice(1) === 'b' ? -1 : 0 };
}

/** 조표와 마디 안 변화음 상태에 맞춰 <accidental> 표시를 새로 붙임 */
export function respellAccidentals(doc) {
  const part = doc.getElementsByTagName('part');
  for (const pt of Array.from(part)) {
    let fifths = 0;
    for (const m of kids(pt, 'measure')) {
      const state = {}; // "voice|step|octave" → alter
      for (const el of kids(m)) {
        if (el.nodeName === 'attributes') {
          const k = kid(el, 'key');
          if (k && txt(k, 'fifths') !== null) fifths = +txt(k, 'fifths');
        }
        if (el.nodeName !== 'note') continue;
        const p = kid(el, 'pitch');
        const old = kid(el, 'accidental');
        if (old) el.removeChild(old);
        if (!p) continue;
        const step = txt(p, 'step');
        const octave = txt(p, 'octave');
        const alter = +(txt(p, 'alter') || 0);
        const isTieStop = kids(el, 'tie').some((t) => t.getAttribute('type') === 'stop');
        const key = `${step}|${octave}`;
        const expected = key in state ? state[key] : keyAlter(fifths, step);
        if (isTieStop) continue; // 붙임줄로 이어진 음은 표시하지 않음
        if (alter !== expected) {
          const a = doc.createElement('accidental');
          a.textContent = ACC_NAME[alter];
          const before = kids(el).find((c) => AFTER_ACCIDENTAL.includes(c.nodeName));
          before ? el.insertBefore(a, before) : el.appendChild(a);
          state[key] = alter;
        }
      }
    }
  }
}

export { STEPS };
