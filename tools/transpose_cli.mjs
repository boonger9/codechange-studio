// 사용: node tools/transpose_cli.mjs 입력.musicxml 목표키 [nearest|up|down] 출력.musicxml
import fs from 'node:fs';
import { transposeXml } from '../src/core/index.js';
const [, , input, key, dir = 'nearest', output] = process.argv;
const r = await transposeXml(fs.readFileSync(input, 'utf8'), key, dir);
console.log(`${r.plan.from.tonic} → ${r.plan.to.tonic} (${r.plan.interval.semitones > 0 ? '+' : ''}${r.plan.interval.semitones}반음${r.plan.interval.tie ? ', 위·아래 거리 같음' : ''})`);
console.log(`음표 ${r.stats.notes}개, 코드 ${r.stats.harmonies}개 옮김 / 검산: ${r.ok ? '통과' : '실패 ' + r.check.errors.length + '건'} (음 ${r.check.checkedNotes}개, 코드 ${r.check.checkedChords}개 확인)`);
if (!r.ok) { console.log(r.check.errors.slice(0, 10)); process.exit(2); }
if (output) fs.writeFileSync(output, r.xml);
