import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addBeams, transposeXml } from '../../src/core/index.js';
import { sheetToMusicXml } from '../../src/read/sheetjson.js';
const mk = (items, time = '4/4') => sheetToMusicXml({ time, keySignature: { sharps: 0, flats: 0 }, measures: [{ items }] }).xml;
const n = (dur) => ({ pos: 'G4', dur });
const kinds = (x) => [...x.matchAll(/<beam number="(\d)">([^<]+)</g)].map((m) => m[1] + m[2]);
test('박 단위로 묶고 쉼표에서 끊는다', () => {
  assert.deepEqual(kinds(addBeams(mk([n('8'), n('8'), { rest: '8' }, n('8'), n('8.'), n('16'), n('q')]))), ['1begin', '1end', '1begin', '1end', '2backward hook']);
});
test('6/8은 셋씩', () => {
  assert.deepEqual(kinds(addBeams(mk(Array(6).fill(0).map(() => n('8')), '6/8'))), ['1begin', '1continue', '1end', '1begin', '1continue', '1end']);
});
test('꼬리 묶음 말고는 한 글자도 바꾸지 않는다, 두 번 해도 같다', async () => {
  for (const f of fs.readdirSync('tests/fixtures').filter((x) => x.endsWith('.musicxml'))) {
    const x = (await transposeXml(fs.readFileSync('tests/fixtures/' + f, 'utf8'), 'A')).xml;
    const b = addBeams(x);
    assert.equal(b.replace(/<beam number="\d">[^<]*<\/beam>/g, ''), x);
    assert.equal(addBeams(b), b);
  }
});
