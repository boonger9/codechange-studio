// 0단계 시험 실행기 (설계서 §10). GitHub Actions에서 GEMINI_API_KEY 비밀값으로 실행.
// 사용: node tools/stage0.mjs --stage A|A2|B|C|all [--model 모델이름] [--only 03]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensureXml, parseMusicXml } from '../src/core/index.js';
import { compareScores } from '../src/core/score.js';
import { readScore } from '../src/read/pipeline.js';
import { renderFragmentPng } from '../src/read/renderNode.js';
import { GeminiClient } from '../src/read/gemini.js';
import { sheetToMusicXml, musicXmlToSheet } from '../src/read/sheetjson.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]]] : a), []));
const stage = args.stage || 'A';
const only = args.only || null;
await ensureXml();

const SHEETS = 'tests/sheets';
const answerOf = (name) => `tests/fixtures/${name.match(/answer_\d\d/)[0]}.musicxml`;

function cases() {
  const list = [];
  const want = (s) => stage === 'all' || stage === s;
  const ls = (d, re) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => re.test(f)).sort().map((f) => path.join(d, f)) : []);
  if (want('A')) for (const f of ls(`${SHEETS}/A`, /\.png$/)) list.push({ stage: 'A', file: f, kind: 'image' });
  if (want('A2')) {
    for (const f of ls(`${SHEETS}/A2`, /\.pdf$/)) list.push({ stage: 'A2', file: f, kind: 'pdf' });
    for (const f of ls(`${SHEETS}/A2`, /_data\.musicxml$/)) list.push({ stage: 'A2', file: f, kind: 'musicxml' });
  }
  if (want('B')) for (const f of ls(`${SHEETS}/B`, /\.(png|jpe?g)$/i)) list.push({ stage: 'B', file: f, kind: 'image' });
  if (want('C')) for (const f of ls(`${SHEETS}/C_photos`, /\.(png|jpe?g|heic)$/i)) list.push({ stage: 'C', file: f, kind: 'image' });
  return list.filter((c) => !only || c.file.includes(`answer_${only}`));
}

function pdfPages(file) {
  const tmp = fs.mkdtempSync('/tmp/pdf-');
  execFileSync('pdftoppm', ['-r', '300', '-png', file, path.join(tmp, 'p')]);
  return fs.readdirSync(tmp).sort().map((f) => fs.readFileSync(path.join(tmp, f)));
}

const log = (s) => console.log(s);
const client = process.env.GEMINI_API_KEY ? new GeminiClient({ apiKey: process.env.GEMINI_API_KEY, model: args.model || process.env.GEMINI_MODEL || null, log }) : null;
const rows = [];
const outDir = 'results';
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
let stopReason = null;

for (const c of cases()) {
  const t0 = Date.now();
  const callsBefore = client ? client.calls : 0;
  const row = { stage: c.stage, file: c.file, kind: c.kind };
  try {
    let xml;
    if (c.kind === 'musicxml') {
      // 데이터 파일: AI 없이 규칙 검사만 거쳐 그대로 사용
      const sheet = musicXmlToSheet(parseMusicXml(fs.readFileSync(c.file, 'utf8')));
      const r = sheetToMusicXml(sheet);
      xml = r.xml;
      row.suspects = r.issues.length;
      row.steps = ['MusicXML 파일 — AI 사용 안 함'];
    } else {
      if (!client) throw new Error('GEMINI_API_KEY가 없어 AI 읽기를 할 수 없습니다.');
      const pages = c.kind === 'pdf' ? pdfPages(c.file) : [fs.readFileSync(c.file)];
      const r = await readScore(pages, { client, render: renderFragmentPng, log: (s) => log(`  ${s}`) });
      xml = r.xml;
      row.suspects = r.report.suspects.length;
      row.steps = r.report.steps;
      row.warnings = r.report.warnings;
      fs.mkdirSync(`${outDir}/xml`, { recursive: true });
      fs.writeFileSync(`${outDir}/xml/${stage}-${path.basename(c.file)}.musicxml`, xml);
    }
    const g = compareScores(parseMusicXml(fs.readFileSync(answerOf(c.file), 'utf8')), parseMusicXml(xml));
    Object.assign(row, { errors: g.total, byCategory: g.count, details: g.details.slice(0, 30) });
  } catch (e) {
    row.failed = e.message;
    if (/하루 한도/.test(e.message)) stopReason = e.message;
  }
  row.calls = (client ? client.calls : 0) - callsBefore;
  row.seconds = Math.round((Date.now() - t0) / 1000);
  rows.push(row);
  log(`${row.failed ? '실패' : row.errors === 0 ? '0개 ✓' : `${row.errors}개 ✗`}  ${c.file}  (AI ${row.calls}회, ${row.seconds}초)${row.failed ? ' — ' + row.failed : ''}`);
  if (stopReason) break;
}

// 보고서
const cats = ['음높이', '길이', '쉼표', '붙임줄', '가사', '코드', '코드 위치', '음표 빠짐·추가', '조표·박자표', '마디 수', '반복·기호'];
let md = `# 0단계 시험 결과 — ${stage}계단\n\n- 실행 시각(UTC): ${new Date().toISOString()}\n- 모델: ${client ? client.model : '(없음)'}\n- AI 호출 합계: ${client ? client.calls : 0}회 (모델별 ${client ? JSON.stringify(client.callsByModel) : '-'})\n`;
if (stopReason) md += `- **중단:** ${stopReason}\n`;
const done = rows.filter((r) => !r.failed);
md += `- 합격 여부(틀린 곳 0개): **${done.length === rows.length && done.every((r) => r.errors === 0) ? '합격' : '불합격'}**\n\n`;
md += `| 계단 | 파일 | 틀린 곳 | ${cats.join(' | ')} | 의심 | AI 호출 | 초 |\n|${'---|'.repeat(cats.length + 6)}\n`;
for (const r of rows) {
  md += `| ${r.stage} | ${path.basename(r.file)} | ${r.failed ? '실패' : r.errors} | ${cats.map((k) => (r.byCategory ? r.byCategory[k] : '-')).join(' | ')} | ${r.suspects ?? '-'} | ${r.calls} | ${r.seconds} |\n`;
}
md += '\n## 틀린 곳 자세히\n';
for (const r of rows) {
  if (r.failed) { md += `\n### ${path.basename(r.file)}\n- 실패: ${r.failed}\n`; continue; }
  if (!r.errors) continue;
  md += `\n### ${path.basename(r.file)} (${r.errors}개)\n`;
  for (const d of r.details) md += `- [${d.cat}] ${d.where}: 정답 \`${d.expected}\` / 결과 \`${d.actual}\`\n`;
}
md += '\n## 처리 단계 기록\n';
for (const r of rows) if (r.steps) md += `\n**${path.basename(r.file)}**: ${r.steps.join(' → ')}\n`;
fs.writeFileSync(`${outDir}/stage0-${stage}-${stamp}.md`, md);
fs.writeFileSync(`${outDir}/stage0-${stage}-${stamp}.json`, JSON.stringify({ stage, model: client?.model, rows }, null, 2));
fs.writeFileSync(`${outDir}/LATEST.md`, md);
console.log(`\n보고서: ${outDir}/stage0-${stage}-${stamp}.md`);
