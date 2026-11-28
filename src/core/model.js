// MusicXML → 비교·검사용 정규화 데이터 (첫 번째 파트 기준)
import { kids, kid, txt } from './xml.js';
import { midi } from './pitch.js';
import { readHarmony } from './chord.js';

const TPQ = 1920; // 4분음표 하나 = 1920틱

export function normalize(doc) {
  const part = doc.getElementsByTagName('part')[0];
  if (!part) throw new Error('악보에 파트가 없습니다.');
  const titleEl = doc.getElementsByTagName('work-title')[0] || doc.getElementsByTagName('movement-title')[0];
  const out = { title: titleEl ? titleEl.textContent.trim() : '', measures: [], hasTransposeElement: false };
  let divisions = 1;
  for (const m of kids(part, 'measure')) {
    const ms = {
      number: m.getAttribute('number'), implicit: m.getAttribute('implicit') === 'yes',
      events: [], harmonies: [], marks: [], keys: [], times: [], length: 0,
    };
    let cursor = 0;
    let lastStart = 0;
    let pendingHarmonies = [];
    for (const el of kids(m)) {
      const name = el.nodeName;
      if (name === 'attributes') {
        const d = txt(el, 'divisions');
        if (d) divisions = +d;
        for (const k of kids(el, 'key')) ms.keys.push({ fifths: +txt(k, 'fifths'), mode: txt(k, 'mode') || 'major' });
        for (const t of kids(el, 'time')) ms.times.push(`${txt(t, 'beats')}/${txt(t, 'beat-type')}`);
        if (kid(el, 'transpose')) out.hasTransposeElement = true;
      } else if (name === 'backup') {
        cursor -= Math.round((+txt(el, 'duration') * TPQ) / divisions);
      } else if (name === 'forward') {
        cursor += Math.round((+txt(el, 'duration') * TPQ) / divisions);
      } else if (name === 'harmony') {
        const off = txt(el, 'offset');
        const t = cursor + (off ? Math.round((+off * TPQ) / divisions) : 0);
        ms.harmonies.push({ t, chord: readHarmony(el) });
      } else if (name === 'direction') {
        for (const dt of el.getElementsByTagName('direction-type')) {
          if (dt.getElementsByTagName('segno').length) ms.marks.push('segno');
          if (dt.getElementsByTagName('coda').length) ms.marks.push('coda');
          for (const w of Array.from(dt.getElementsByTagName('words'))) {
            const s = w.textContent.trim();
            if (s) ms.marks.push('words:' + s.replace(/\s+/g, ' '));
          }
        }
      } else if (name === 'barline') {
        const loc = el.getAttribute('location') || 'right';
        const rep = kid(el, 'repeat');
        if (rep) ms.marks.push(`repeat-${rep.getAttribute('direction')}`);
        const end = kid(el, 'ending');
        if (end) ms.marks.push(`ending-${end.getAttribute('number')}-${end.getAttribute('type')}`);
        const style = txt(el, 'bar-style');
        if (style && loc === 'right' && style !== 'regular') ms.marks.push('bar-' + style);
        if (kid(el, 'segno')) ms.marks.push('segno');
        if (kid(el, 'coda')) ms.marks.push('coda');
      } else if (name === 'note') {
        const isChordTone = !!kid(el, 'chord');
        const grace = !!kid(el, 'grace');
        const durEl = txt(el, 'duration');
        const d = grace ? 0 : Math.round(((+durEl || 0) * TPQ) / divisions);
        const t = isChordTone ? lastStart : cursor;
        const ev = { t, d, voice: txt(el, 'voice') || '1', grace, chordTone: isChordTone, lyrics: {} };
        const p = kid(el, 'pitch');
        if (kid(el, 'rest')) ev.type = 'rest';
        else if (p) {
          ev.type = 'note';
          ev.pitch = { step: txt(p, 'step'), alter: +(txt(p, 'alter') || 0), octave: +txt(p, 'octave') };
          ev.midi = midi(ev.pitch);
        } else ev.type = 'unpitched';
        for (const tie of kids(el, 'tie')) {
          if (tie.getAttribute('type') === 'start') ev.tieStart = true;
          if (tie.getAttribute('type') === 'stop') ev.tieStop = true;
        }
        for (const ly of kids(el, 'lyric')) {
          const n = ly.getAttribute('number') || '1';
          const tx = Array.from(ly.getElementsByTagName('text')).map((x) => x.textContent).join('');
          if (tx) ev.lyrics[n] = tx;
        }
        ms.events.push(ev);
        if (!isChordTone) { lastStart = cursor; cursor += d; }
      }
      ms.length = Math.max(ms.length, cursor);
    }
    out.measures.push(ms);
  }
  return out;
}

export const ticksToBeats = (t) => t / TPQ;
