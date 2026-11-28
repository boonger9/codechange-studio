// 합치기 시험 (인터넷 없이)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ensureXml, parseMusicXml } from '../../src/core/index.js';
import { compareScores } from '../../src/core/score.js';
import { musicXmlToSheet, sheetToMusicXml } from '../../src/read/sheetjson.js';
import { mergeSheets } from '../../src/read/merge.js';
await ensureXml();
const answer = (id) => fs.readFileSync(`tests/fixtures/answer_${id}.musicxml`, 'utf8');

test('합치기: 음표(가사·코드 없음) + AI(가사·코드, 코드 위치 밀림·syl 있음) → 정답과 동일', () => {
  for (const id of ['01', '02', '03', '04', '05']) {
    const truth = musicXmlToSheet(parseMusicXml(answer(id)));
    const omr = structuredClone(truth);
    for (const m of omr.measures) { m.items = m.items.filter((x) => x.chord === undefined); for (const it of m.items) if (it.pos) it.lyrics = []; m.texts = []; m.segno = false; m.ending = null; }
    // AI: 코드를 일부러 한 칸 앞 음표 앞으로 옮기고, 아래 가사 글자(syl)를 적어 둠
    const ai = structuredClone(truth);
    for (const m of ai.measures) {
      const items = m.items;
      for (let i = 0; i < items.length; i++) {
        if (items[i].chord === undefined) continue;
        const next = items.slice(i + 1).find((x) => x.pos || x.rest);
        items[i].syl = next && next.lyrics ? next.lyrics[0] || '' : '';
        if (i > 0 && items[i - 1].pos) { const c = items.splice(i, 1)[0]; items.splice(i - 1, 0, c); }
      }
    }
    const { sheet } = mergeSheets(omr, ai);
    const g = compareScores(parseMusicXml(answer(id)), parseMusicXml(sheetToMusicXml(sheet).xml));
    assert.equal(g.total, 0, id + ' ' + JSON.stringify(g.details.slice(0, 3)));
  }
});

test('합치기: 음표 프로그램이 음표 하나를 빠뜨리면 그 마디를 AI 읽기로 대체하고 의심 표시', () => {
  const truth = musicXmlToSheet(parseMusicXml(answer('04')));
  const omr = structuredClone(truth);
  const m6 = omr.measures[5];
  m6.items.splice(m6.items.findIndex((x) => x.pos), 1); // 첫 음 빠뜨림
  const { sheet, suspects } = mergeSheets(omr, truth);
  assert.ok(suspects.some((s) => s.index === 5 && s.replaced));
  assert.equal(compareScores(parseMusicXml(answer('04')), parseMusicXml(sheetToMusicXml(sheet).xml)).total, 0);
});
