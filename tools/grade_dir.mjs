// 다른 프로그램이 만든 MusicXML/MXL 결과들을 정답과 채점해 표로 만든다.
// 사용: node tools/grade_dir.mjs <후보이름> <결과폴더> [시험지폴더=tests/sheets/A]
// 결과 폴더 안에서 시험지 파일 이름(answer_01_p1 등)이 들어간 .musicxml/.xml/.mxl을 찾는다.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensureXml, parseMusicXml } from '../src/core/index.js';
import { compareScores } from '../src/core/score.js';

const [, , name, dir, sheetsDir = 'tests/sheets/A'] = process.argv;
await ensureXml();

function walk(d) {
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
}
function readAny(f) {
  if (f.endsWith('.mxl')) {
    const tmp = fs.mkdtempSync('/tmp/mxl-');
    execFileSync('unzip', ['-o', '-q', f, '-d', tmp]);
    const inner = walk(tmp).find((x) => /\.(musicxml|xml)$/.test(x) && !/container\.xml$/.test(x));
    return fs.readFileSync(inner, 'utf8');
  }
  return fs.readFileSync(f, 'utf8');
}

const sheets = fs.readdirSync(sheetsDir).filter((f) => /\.(png|jpe?g|pdf)$/i.test(f)).sort();
const outs = walk(dir).filter((f) => /\.(musicxml|xml|mxl)$/i.test(f) && !/container\.xml$/.test(f));
const cats = ['음높이', '길이', '쉼표', '붙임줄', '가사', '코드', '코드 위치', '음표 빠짐·추가', '조표·박자표', '마디 수', '반복·기호'];
const rows = [];
for (const s of sheets) {
  const stem = s.replace(/\.[^.]+$/, '');
  const f = outs.find((o) => path.basename(o).includes(stem)) || outs.find((o) => o.includes(stem));
  const id = s.match(/answer_\d\d/)[0];
  const row = { sheet: s };
  if (!f) { row.failed = '결과 파일 없음'; rows.push(row); continue; }
  try {
    const g = compareScores(parseMusicXml(fs.readFileSync(`tests/fixtures/${id}.musicxml`, 'utf8')), parseMusicXml(readAny(f)));
    Object.assign(row, { errors: g.total, byCategory: g.count, details: g.details.slice(0, 15), stats: g.stats });
  } catch (e) { row.failed = '읽기 실패: ' + e.message.slice(0, 120); }
  rows.push(row);
}
let md = `## ${name}\n\n| 시험지 | 틀린 곳 | ${cats.join(' | ')} |\n|${'---|'.repeat(cats.length + 2)}\n`;
for (const r of rows) md += `| ${r.sheet} | ${r.failed ? r.failed : r.errors} | ${cats.map((k) => (r.byCategory ? r.byCategory[k] : '-')).join(' | ')} |\n`;
const sum = Object.fromEntries(cats.map((k) => [k, rows.reduce((s, r) => s + (r.byCategory ? r.byCategory[k] : 0), 0)]));
md += `| **합계** | **${rows.reduce((s, r) => s + (r.errors || 0), 0)}** (실패 ${rows.filter((r) => r.failed).length}) | ${cats.map((k) => sum[k]).join(' | ')} |\n`;
md += '\n<details><summary>틀린 곳 예시</summary>\n\n';
for (const r of rows) if (r.details) for (const d of r.details.slice(0, 6)) md += `- ${r.sheet} [${d.cat}] ${d.where}: 정답 \`${d.expected}\` / 결과 \`${d.actual}\`\n`;
md += '\n</details>\n';
fs.mkdirSync('results', { recursive: true });
fs.appendFileSync('results/omr-compare.md', md + '\n');
fs.writeFileSync(`results/omr-${name}.json`, JSON.stringify(rows, null, 2));
console.log(md);
