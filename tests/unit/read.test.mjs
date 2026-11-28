// 읽기 단계 배관 시험 (인터넷·AI 없이)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ensureXml, parseMusicXml } from '../../src/core/index.js';
import { compareScores } from '../../src/core/score.js';
import { musicXmlToSheet, sheetToMusicXml } from '../../src/read/sheetjson.js';
import { readScore } from '../../src/read/pipeline.js';
import { renderFragmentPng } from '../../src/read/renderNode.js';
import { splitSystems } from '../../src/read/imageprep.js';
import { makeFakeClient } from '../../tools/fake_client.mjs';

await ensureXml();
const IDS = ['01', '02', '03', '04', '05'];
const answer = (id) => fs.readFileSync(`tests/fixtures/answer_${id}.musicxml`, 'utf8');

test('AI용 JSON 형식을 거쳐도 5곡 모두 원본과 동일 (정보 손실 없음)', () => {
  for (const id of IDS) {
    const { xml, issues } = sheetToMusicXml(musicXmlToSheet(parseMusicXml(answer(id))));
    assert.equal(issues.length, 0, id);
    assert.equal(compareScores(parseMusicXml(answer(id)), parseMusicXml(xml)).total, 0, id);
  }
});

test('규칙 검사: 박자가 모자란 마디와 붙임줄 높이 불일치를 찾아냄', () => {
  const sheet = musicXmlToSheet(parseMusicXml(answer('03')));
  sheet.measures[1].items = sheet.measures[1].items.filter((x, i, arr) => i !== arr.length - 1); // 2마디 마지막 음 삭제
  sheet.measures[4].items.find((x) => x.pos).pos = 'F4'; // 붙임줄 이어받는 음 높이 바꿈
  const { issues } = sheetToMusicXml(sheet);
  assert.ok(issues.some((x) => x.index === 1 && /박자/.test(x.msg)));
  assert.ok(issues.some((x) => x.index === 4 && /붙임줄/.test(x.msg)));
});

test('줄 나누기: 깨끗한 그림·기울어진·흐린·그림자 진 그림 모두 줄 수 정확', { timeout: 120000 }, async () => {
  const expect = { '01': 2, '02': 2, '03': 3, '04': 2, '05': 2 };
  for (const id of IDS) {
    for (const f of [`A/answer_${id}_p1.png`, `B/answer_${id}_b1_rotate.jpg`, `B/answer_${id}_b2_blur.png`, `B/answer_${id}_b3_shadow.jpg`]) {
      const r = await splitSystems(fs.readFileSync(`tests/sheets/${f}`));
      assert.equal(r.systems.length, expect[id], f);
    }
  }
});

test('읽기 순서 P1~P7 배관: 가짜 AI가 줄별 읽기에서 틀려도 대조·재판정으로 고쳐져 0개', { timeout: 120000 }, async () => {
  for (const id of IDS) {
    const { client } = await makeFakeClient(`tests/fixtures/answer_${id}.musicxml`, {
      mistakes: [{ measure: 2, apply: (m) => { const n = m.items.find((x) => x.pos); n.dur = n.dur === 'q' ? 'h' : 'q'; } }],
    });
    const out = await readScore([fs.readFileSync(`tests/sheets/A/answer_${id}_p1.png`)], { client, render: renderFragmentPng });
    assert.equal(compareScores(parseMusicXml(answer(id)), parseMusicXml(out.xml)).total, 0, id);
    assert.ok(out.report.steps.some((s) => /재판정/.test(s)));
  }
});
