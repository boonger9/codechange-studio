// MusicXML → SVG(쪽별) 그리기. 사용: node tools/render.mjs 입력.musicxml 출력접두어 [transpose]
import { addBeams } from '../src/core/beams.js';
import fs from 'node:fs';
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';

export async function makeToolkit() {
  const M = await createVerovioModule();
  return new VerovioToolkit(M);
}

// A4 세로(210×297mm). Verovio 단위: 1mm ≈ 10
export const A4_OPTIONS = {
  pageWidth: 2100, pageHeight: 2970, pageMarginTop: 120, pageMarginBottom: 120,
  pageMarginLeft: 120, pageMarginRight: 120, scale: 45, adjustPageHeight: false,
  footer: 'none', header: 'auto', lyricSize: 4.0, lyricTopMinMargin: 7.0, spacingSystem: 14, spacingStaff: 12,
  breaks: 'auto', svgViewBox: true,
};

// 꼬리 묶기(addBeams)는 여기서 하지 않는다: 시험용 그림·미리 잰 음표 위치가 묶지 않은 그림 기준이라서
export function renderPages(tk, xml, extra = {}) {
  tk.setOptions({ ...A4_OPTIONS, ...extra });
  if (!tk.loadData(xml)) throw new Error('Verovio가 악보를 읽지 못함');
  const n = tk.getPageCount();
  const pages = [];
  for (let i = 1; i <= n; i++) pages.push(tk.renderToSVG(i));
  return pages;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , input, prefix, transpose] = process.argv;
  const tk = await makeToolkit();
  const pages = renderPages(tk, addBeams(fs.readFileSync(input, 'utf8')), transpose ? { transpose } : {});
  pages.forEach((svg, i) => fs.writeFileSync(`${prefix}_p${i + 1}.svg`, svg));
  console.log(input, '→', pages.length, '쪽');
}
