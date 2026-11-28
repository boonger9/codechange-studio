// Node용 그리기: 시트 JSON 조각 → 한 줄 악보 PNG (P6 비교용)
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import { Resvg } from '@resvg/resvg-js';
import os from 'node:os';
import path from 'node:path';
import { sheetToMusicXml } from './sheetjson.js';

let tk = null;
async function toolkit() {
  if (!tk) tk = new VerovioToolkit(await createVerovioModule());
  return tk;
}

export async function svgToPng(svg, width = 2400) {
  const r = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    background: 'white',
    font: { loadSystemFonts: true, fontDirs: [path.join(os.homedir(), '.fonts'), '/usr/share/fonts'], defaultFontFamily: 'Noto Sans CJK KR' },
  });
  return Buffer.from(r.render().asPng());
}

/** 조각을 한 줄로 그리기 */
export async function renderFragmentPng(fragment) {
  const { xml } = sheetToMusicXml(fragment);
  const t = await toolkit();
  t.setOptions({ breaks: 'none', adjustPageWidth: true, adjustPageHeight: true, scale: 60, header: 'none', footer: 'none', lyricTopMinMargin: 7.0, svgViewBox: true });
  if (!t.loadData(xml)) throw new Error('조각 그리기 실패');
  return svgToPng(t.renderToSVG(1));
}
