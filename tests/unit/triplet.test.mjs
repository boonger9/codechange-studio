import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { durTicks, sheetToMusicXml, musicXmlToSheet, sanitizeSheet } from '../../src/read/sheetjson.js';

test('셋잇단 길이', () => {
  assert.equal(durTicks('8t').d, 8);
  assert.equal(durTicks('qt').d, 16);
  assert.equal(durTicks('q.').d, 36);
  assert.throws(() => durTicks('x'));
});

test('셋잇단 마디: 박자 맞음, 다시 읽어도 같음', () => {
  const sheet = sanitizeSheet({ time: '4/4', keySignature: { sharps: 1, flats: 0 }, measures: [
    { items: [{ pos: 'D4', dur: 'h' }, { pos: 'D4', dur: '8t' }, { pos: 'E4', dur: '8t' }, { pos: 'F4', dur: '8t' }, { pos: 'G4', dur: 'qt' }, { pos: 'A4', dur: '8t' }] },
  ] }).sheet;
  const r = sheetToMusicXml(sheet);
  assert.equal(r.issues.filter((x) => x.kind === 'meter').length, 0);
  assert.equal((r.xml.match(/<time-modification>/g) || []).length, 5);
  assert.equal((r.xml.match(/<tuplet type="start"/g) || []).length, 2);
  assert.equal((r.xml.match(/<tuplet type="stop"/g) || []).length, 2);
  const back = musicXmlToSheet(new DOMParser().parseFromString(r.xml, 'text/xml'));
  assert.deepEqual(back.measures[0].items.map((x) => x.dur), ['h', '8t', '8t', '8t', 'qt', '8t']);
});

import { parseChordSymbol } from '../../src/core/chord.js';
test('코드 표기 여러 가지', () => {
  const m = { 'F#o': 'F#dim', 'B°7': 'Bdim7', 'C+7': 'Caug7', 'FM7': 'Fmaj7', 'F△7': 'Fmaj7', 'Bø': 'Bm7b5', 'Csus': 'Csus4', 'C(add9)': 'Cadd9', 'C7sus4': 'C7sus4', 'B♭M7': 'Bbmaj7' };
  for (const [k, v] of Object.entries(m)) assert.equal(parseChordSymbol(k).symbol, v, k);
});
