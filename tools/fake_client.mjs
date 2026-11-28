// 인터넷 없이 파이프라인 배관을 시험하는 가짜 AI. 정답 시트를 알고 있고, 일부러 실수를 섞을 수 있다.
import fs from 'node:fs';
import { parseMusicXml, ensureXml } from '../src/core/index.js';
import { musicXmlToSheet } from '../src/read/sheetjson.js';
import { renderPages, makeToolkit } from './render.mjs';

export async function makeFakeClient(answerXmlPath, { mistakes = [] } = {}) {
  await ensureXml();
  const xml = fs.readFileSync(answerXmlPath, 'utf8');
  const truth = musicXmlToSheet(parseMusicXml(xml));
  // 시험지와 같은 배치로 줄마다 몇 마디인지 알아내기
  const tk = await makeToolkit();
  const svg = renderPages(tk, xml)[0];
  const perSystem = svg.split('class="system"').slice(1).map((chunk) => (chunk.match(/class="measure"/g) || []).length);
  let sysCall = 0;
  const client = {
    calls: 0,
    async json(prompt, images) {
      this.calls++;
      if (prompt.includes('ONE system (one line) of a lead sheet') && prompt.includes('Transcribe this system')) {
        const s = sysCall++;
        const start = perSystem.slice(0, s).reduce((a, b) => a + b, 0);
        const measures = structuredClone(truth.measures.slice(start, start + perSystem[s]));
        for (const mk of mistakes) {
          const local = mk.measure - start;
          if (local >= 0 && local < measures.length) mk.apply(measures[local]);
        }
        return { keySignature: s === 0 ? truth.keySignature : null, time: s === 0 ? truth.time : null, firstMeasureNumber: null, measures };
      }
      if (prompt.includes('Transcribe the WHOLE page')) return structuredClone(truth);
      if (prompt.includes('Candidate transcriptions')) {
        // 재판정: 정답과 같은 후보가 있으면 그걸, 없으면 정답을 돌려줌 (판정 능력 100% 가정)
        const m = /Candidate A: (.*)/.exec(prompt);
        const k = +(/measure number (\d+)/.exec(prompt) || [0, 1])[1];
        void m; void k;
        return { measure: findTruthFor(prompt, truth) };
      }
      if (prompt.includes('Two images follow')) return { differences: [] };
      throw new Error('가짜 AI가 모르는 지시문');
    },
  };
  return { client, truth, perSystem };
}

function findTruthFor(prompt, truth) {
  const cands = [...prompt.matchAll(/Candidate [A-Z]: (.*)/g)].map((x) => JSON.parse(x[1]));
  // 후보와 가장 비슷한 정답 마디를 찾아 돌려줌
  const score = (a, b) => JSON.stringify(a).split('').filter((c, i) => c === JSON.stringify(b)[i]).length;
  let best = truth.measures[0], bs = -1;
  for (const t of truth.measures) { const s = score(t, cands[0]); if (s > bs) { bs = s; best = t; } }
  return structuredClone(best);
}
