// 사이트 묶기: site/ + 키 바꾸기 엔진(src/core) + Verovio + 글꼴 + 시험곡 → _site/
// 사용: node tools/build_site.mjs [출력폴더=_site]
import fs from 'node:fs';
import path from 'node:path';
import { ensureXml, parseMusicXml } from '../src/core/index.js';
import { tonicOf } from '../src/core/pitch.js';
import { build } from 'esbuild';

const out = process.argv[2] || '_site';
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync('site', out, { recursive: true });
fs.cpSync('src/core', path.join(out, 'lib/core'), { recursive: true });
fs.rmSync(path.join(out, 'fb-entry.js'));
await build({ entryPoints: ['site/fb-entry.js'], bundle: true, format: 'esm', minify: true, outfile: path.join(out, 'lib/fb.js'), logLevel: 'warning' });
fs.mkdirSync(path.join(out, 'lib/verovio'), { recursive: true });
for (const f of ['verovio.mjs', 'verovio-module.mjs']) fs.copyFileSync(`node_modules/verovio/dist/${f}`, path.join(out, 'lib/verovio', f));
fs.mkdirSync(path.join(out, 'lib/fonts'), { recursive: true });
const font = ['assets/fonts/Leipzig.otf', `${process.env.HOME}/.fonts/Leipzig.otf`].find((p) => fs.existsSync(p));
if (font) fs.copyFileSync(font, path.join(out, 'lib/fonts/Leipzig.otf'));
else console.warn('Leipzig 글꼴 없음 — 코드의 ♯·♭ 모양이 다를 수 있음');

// 시험곡 (직접 만든 곡, 저작권 없음)
await ensureXml();
fs.mkdirSync(path.join(out, 'samples'), { recursive: true });
const list = [];
for (const f of fs.readdirSync('tests/fixtures').filter((x) => /^answer_\d\d\.musicxml$/.test(x)).sort()) {
  const xml = fs.readFileSync(`tests/fixtures/${f}`, 'utf8');
  const doc = parseMusicXml(xml);
  const title = (doc.getElementsByTagName('work-title')[0] || {}).textContent || f;
  const key = doc.getElementsByTagName('key')[0];
  const fifths = +key.getElementsByTagName('fifths')[0].textContent;
  const mode = ((key.getElementsByTagName('mode')[0] || {}).textContent || 'major') === 'minor' ? 'minor' : 'major';
  fs.copyFileSync(`tests/fixtures/${f}`, path.join(out, 'samples', f));
  list.push({ id: f.replace('.musicxml', ''), file: f, title, tonic: tonicOf(fifths, mode), mode });
}
fs.writeFileSync(path.join(out, 'samples/index.json'), JSON.stringify(list, null, 1));
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`${out}/ 완성 — 시험곡 ${list.length}곡`);
