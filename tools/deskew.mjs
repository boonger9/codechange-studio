// 기울어진 사진 바로 세우기 (homr·글자 인식이 같은 바로 선 그림을 보게 함)
// 사용: node tools/deskew.mjs <출력폴더> <그림...>
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { estimateSkew } from '../src/read/imageprep.js';

const [outDir, ...files] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
for (const f of files) {
  const out = path.join(outDir, path.basename(f));
  try {
    const buf = fs.readFileSync(f);
    const a = await estimateSkew(buf);
    if (Math.abs(a) < 0.25) { fs.copyFileSync(f, out); console.log(`${path.basename(f)}: 기울기 ${a}° — 그대로`); continue; }
    let img = sharp(buf).rotate().flatten({ background: '#ffffff' }).rotate(a, { background: '#ffffff' });
    img = /\.jpe?g$/i.test(f) ? img.jpeg({ quality: 95 }) : img.png();
    fs.writeFileSync(out, await img.toBuffer());
    console.log(`${path.basename(f)}: 기울기 ${a}° — 바로 세움`);
  } catch (e) {
    fs.copyFileSync(f, out);
    console.log(`${path.basename(f)}: 바로 세우기 실패(${e.message}) — 원본 사용`);
  }
}
