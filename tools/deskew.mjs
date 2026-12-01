// homr·글자 인식에 넘길 그림 다듬기 (처리기와 같은 방법: src/read/imageprep.js의 preparePhoto)
// 사용: node tools/deskew.mjs <출력폴더> <그림...>   → <출력폴더>/<이름>.png
import fs from 'node:fs';
import path from 'node:path';
import { preparePhoto } from '../src/read/imageprep.js';

const [outDir, ...files] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
for (const f of files) {
  const out = path.join(outDir, path.basename(f).replace(/\.(jpe?g|png)$/i, '') + '.png');
  try {
    const r = await preparePhoto(fs.readFileSync(f));
    fs.writeFileSync(out, r.png);
    console.log(`${path.basename(f)}: 기울기 ${r.angle}°, ${r.width}×${r.height}`);
  } catch (e) {
    fs.copyFileSync(f, out);
    console.log(`${path.basename(f)}: 다듬기 실패(${e.message}) — 원본 사용`);
  }
}
