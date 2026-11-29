// 위치 기반 연결 시험: 실제 homr 결과(위치 포함) + 정확한 글자 위치(시험지 그림에서 계산) → 0개
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeToolkit, renderPages } from '../../tools/render.mjs';
import { ensureXml, parseMusicXml } from '../../src/core/index.js';
import { compareScores } from '../../src/core/score.js';
import { musicXmlToSheet, sheetToMusicXml } from '../../src/read/sheetjson.js';
import { mergeSheets } from '../../src/read/merge.js';
import { homrPositions, geoAttach } from '../../src/read/geoalign.js';
await ensureXml();

function fakeOcr(svg) {
  const S = 2480 / 21000, px = (v) => (v + 1200) * S;
  const lines = [];
  for (const g of svg.matchAll(/class="(syl|harm)">\s*<text x="(\d+)" y="(\d+)"[^>]*>([\s\S]*?)<\/text>/g)) {
    const kind = g[1], x = +g[2], y = +g[3];
    const txt = [...g[4].matchAll(/>([^<>]+)</g)].map((m) => m[1]).join('').trim();
    if (!txt) continue;
    const w = kind === 'syl' ? 330 : 220;
    const chars = [...txt].map((c, i) => ({ t: c, s: 0.95, box: [[px(x + i * w), px(y - 300)], [px(x + (i + 1) * w), px(y - 300)], [px(x + (i + 1) * w), px(y + 60)], [px(x + i * w), px(y + 60)]] }));
    lines.push({ text: txt, score: 0.95, box: [chars[0].box[0], chars.at(-1).box[1], chars.at(-1).box[2], chars[0].box[3]], chars });
  }
  return { lines };
}

test('위치 기반: homr 위치 + 글자 위치로 가사·코드를 붙이면 5곡 모두 0개 (멜리스마·붙임줄·homr 위치 오차 포함)', { timeout: 60000 }, async () => {
  const tk = await makeToolkit();
  for (const id of ['01', '02', '03', '04', '05']) {
    const ans = fs.readFileSync(`tests/fixtures/answer_${id}.musicxml`, 'utf8');
    const homr = fs.readFileSync(`tests/fixtures/homr/answer_${id}_p1.musicxml`, 'utf8');
    const omr = musicXmlToSheet(parseMusicXml(homr));
    const truth = musicXmlToSheet(parseMusicXml(ans));
    const m = mergeSheets(omr, truth);
    const geo = geoAttach(omr, homrPositions(homr), fakeOcr(renderPages(tk, ans)[0]), { ...truth, _pairs: m.pairs });
    const out = structuredClone(m.sheet);
    out.measures.forEach((om, i) => { om.items = structuredClone(geo.sheet.measures[i].items); });
    const g = compareScores(parseMusicXml(ans), parseMusicXml(sheetToMusicXml(out).xml));
    assert.equal(g.total, 0, `${id}: ${JSON.stringify(g.details.slice(0, 3))}`);
  }
});

test('코드 보완: 위치로 못 찾은 코드는 채우고, 한 마디 밀린 코드는 채우지 않음', async () => {
  const { reconcileChords } = await import('../../src/read/geoalign.js');
  const n = (l) => ({ pos: 'C4', dur: 'q', lyrics: [l] });
  // 인식이 G를 놓침 → 순서 기반의 G로 채움
  const a = reconcileChords([n('가'), n('나')], [{ chord: 'G' }, n('가'), n('나')], []);
  assert.deepEqual(a.added, ['G']);
  assert.equal(a.items[0].chord, 'G');
  // 이미 같은 수의 코드가 있으면 채우지 않음
  const b = reconcileChords([{ chord: 'Bb' }, n('가')], [{ chord: 'Dm' }, n('가')], []);
  assert.deepEqual(b.added, []);
  // 이웃 마디에만 있는 코드(순서 기반이 밀림)는 채우지 않음
  const c = reconcileChords([n('가')], [{ chord: 'Dm' }, n('가')], ['Dm']);
  assert.deepEqual(c.added, []);
});
