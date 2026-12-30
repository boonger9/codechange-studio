// 화음 전주·중간 박자표·꾸밈음·붙은 코드·잉크 자리 (2026-12-26 새 악보 시험에서 나온 것)
import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureXml, parseMusicXml, transposeXml } from '../../src/core/index.js';
import { addBeams } from '../../src/core/beams.js';
import { parseChordSymbol } from '../../src/core/chord.js';
import { compareScores } from '../../src/core/score.js';
import { musicXmlToSheet, sanitizeSheet, sheetToMusicXml } from '../../src/read/sheetjson.js';
import { fixFalseGrace } from '../../src/read/hybrid.js';
import { inkChords, inkVerses } from '../../src/read/geoalign.js';
await ensureXml();
const n = (pos, dur, o = {}) => ({ pos, acc: '', dur, tie: false, lyrics: [], ...o });
const sheet = {
  title: '시험', keySignature: { sharps: 1, flats: 0 }, time: '4/4',
  measures: [
    { items: [n('G4', 'h', { tie: true, low: [{ pos: 'D4', acc: '', tie: true }, { pos: 'B3', acc: '', tie: false }] }), n('G4', 'h', { low: [{ pos: 'D4', acc: '', tie: false }] })] },
    { time: '2/4', items: [n('A4', 'h', { low: [{ pos: 'C4', acc: '#', tie: false }] })] },
    { time: '4/4', items: [n('F4', 'h.')] },
    { items: [n('G4', 'q')] },
  ],
};
test('겹친 음과 중간 박자표: 쓰고 다시 읽어도 그대로, 옮겨도 그대로', async () => {
  const a = sheetToMusicXml(sheet);
  assert.deepEqual(a.issues, []); // 3박 + 1박으로 갈라진 마디도 정상
  const back = musicXmlToSheet(parseMusicXml(a.xml));
  assert.equal(back.measures[0].items.length, 2);
  assert.deepEqual(back.measures[0].items[0].low.map((q) => q.pos), ['D4', 'B3']);
  assert.deepEqual(back.measures.map((m) => m.time || ''), ['', '2/4', '4/4', '']);
  assert.equal(compareScores(parseMusicXml(a.xml), parseMusicXml(sheetToMusicXml(back).xml)).total, 0);
  const t = await transposeXml(a.xml, 'A', 'up');
  assert.equal(t.ok, true);
  const tb = musicXmlToSheet(parseMusicXml(t.xml));
  assert.deepEqual([tb.measures[0].items[0].pos, ...tb.measures[0].items[0].low.map((q) => q.pos)], ['A4', 'E4', 'C4']);
});
test('겹친 음은 적힌 차례가 달라도 같은 화음', () => {
  const x = sheetToMusicXml(sheet).xml;
  const y = x.replace(/<note>(<pitch><step>A<[\s\S]*?)<\/note><note><chord\/>([\s\S]*?)<\/note>/, '<note>$2</note><note><chord/>$1</note>');
  assert.notEqual(x, y);
  assert.equal(compareScores(parseMusicXml(x), parseMusicXml(y)).total, 0);
});
test('꾸밈음: 박자가 안 맞고 이음줄이 없으면 보통 음표로', () => {
  const g = (extra, d) => `<measure number="1"><attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><grace/><pitch><step>A</step><octave>4</octave></pitch><type>eighth</type>${extra}</note><note><pitch><step>A</step><octave>4</octave></pitch><duration>${d}</duration></note></measure>`;
  assert.ok(!/<grace/.test(fixFalseGrace(g('', 7))));
  assert.ok(/<grace/.test(fixFalseGrace(g('', 8))));
  assert.ok(/<grace/.test(fixFalseGrace(g('<notations><slur type="start"/></notations>', 7))));
});
test('A2, D7(sus4), C6/9 코드', () => {
  for (const [a, b] of [['A2/C#', 'A2/C#'], ['D7(sus4)', 'D7sus4'], ['C6/9', 'C6add9']]) assert.equal(parseChordSymbol(a).symbol, b);
});
test('잉크 덩어리를 글자 수만큼 나누기 (한 글자가 두 조각이어도)', () => {
  const ink = [];
  for (let k = 0; k < 6; k++) { ink.push([100 + k * 100, 200, 122 + k * 100, 240], [126 + k * 100, 200, 138 + k * 100, 240]); }
  ink.push([160, 218, 180, 222]); // 늘임표
  const r = inkVerses(ink, 100, 400, [6]);
  assert.deepEqual(r[0].map((c) => c.x0), [100, 200, 300, 400, 500, 600]);
  assert.equal(inkVerses(ink, 100, 400, [9]), null);
});
test('AI가 코드 둘을 한 칸에 적거나 코드만 있는 마디로 뗀 것', () => {
  const r = sanitizeSheet({ measures: [{ items: [{ chord: 'C' }, { pos: 'G4', dur: 'w' }] }, { items: [{ chord: 'Dsus D' }] }] }).sheet;
  assert.equal(r.measures.length, 1);
  assert.deepEqual(r.measures[0].items.map((i) => i.chord || i.pos), ['C', 'Dsus', 'D', 'G4']);
});
test('코드 줄 잉크를 코드 이름 목록에 맞춰 나누기', () => {
  // 글자 하나 = 상자 하나. H=60, 글자 크기 0.9배
  const e = 54, W = { m: 0.86, '/': 0.4, '#': 0.5 };
  const ink = [], at = { G: 100, 'D/F#': 400, Em7: 700, C: 1000 };
  for (const [name, x0] of Object.entries(at)) {
    let x = x0;
    for (const c of name) { const w = (W[c] || (/[A-G]/.test(c) ? 0.62 : 0.52)) * e; ink.push([Math.round(x), 200, Math.round(x + w - 5), 240]); x += w; }
  }
  ink.push([560, 215, 566, 235]); // 잡티
  const seen = Object.entries(at).map(([t, x0]) => ({ t, x0 }));
  const r = inkChords(ink, 220, 60, Object.keys(at), 0, seen);
  assert.deepEqual(r.map((c) => c.x0), Object.values(at));
  assert.equal(inkChords(ink, 220, 60, ['G', 'D/F#', 'Em7', 'C', 'Am7', 'D7', 'G', 'C']), null);
});
test('G2는 그릴 때 G(2)가 아니라 G2', () => {
  const x = addBeams(sheetToMusicXml({ ...sheet, measures: [{ items: [{ chord: 'G2/B' }, n('G4', 'w')] }] }).xml);
  assert.ok(/<kind text="2">major<\/kind>/.test(x) && !/<degree>/.test(x));
});
test('빠르기 표시와 구역 이름', () => {
  const s = { ...sheet, measures: sheet.measures.map((m, i) => (i ? m : { ...m, texts: ['q = 65', 'Intro'] })) };
  const x = sheetToMusicXml(s).xml;
  assert.ok(x.includes('♩=65'));
  assert.equal(compareScores(parseMusicXml(sheetToMusicXml(sheet).xml), parseMusicXml(x)).total, 0);
});
test('♭ 앞뒤가 넓게 벌어진 코드(C ♭ +/D ♭)도 첫 글자부터 자리를 잼', () => {
  // 실제 악보에서 잰 폭: C 30, ♭ 22, +/ 52, D 31 / 그다음 코드 C
  const ink = [[100, 200, 131, 240], [400, 200, 430, 240], [452, 200, 474, 240], [498, 200, 550, 240], [556, 200, 587, 240], [620, 200, 652, 240], [900, 200, 931, 240]];
  const seen = [{ t: 'G', x0: 100 }, { t: 'C', x0: 620 }, { t: 'G', x0: 900 }];
  const r = inkChords(ink, 220, 91, ['G', 'Cb+/Db', 'C', 'G'], 0, seen);
  assert.deepEqual(r.map((c) => c.x0), [100, 400, 620, 900]);
});
test('붙임줄 둘째 음에 어떤 절만 새 글자: 쓰고 다시 읽어도 남음', () => {
  const s = { ...sheet, measures: [{ items: [n('G4', 'h', { tie: true, lyrics: ['무', '내'] }), n('G4', 'h', { lyrics: ['', '몸'], tieSyl: true })] }] };
  const x = sheetToMusicXml(s).xml;
  const back = musicXmlToSheet(parseMusicXml(x));
  assert.equal(back.measures[0].items[1].lyrics[1], '몸');
  assert.ok(sheetToMusicXml(back).xml.includes('몸'));
});
