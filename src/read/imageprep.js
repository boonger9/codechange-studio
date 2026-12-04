// P1 사진 다듬기 (Node: sharp). 기울기 보정 + 오선 줄(시스템)별로 자르기 + 품질 검사
import sharp from 'sharp';

const WORK_W = 1200; // 분석용 축소 폭

// 조명 고르게: 원본 ÷ 크게 흐린 배경 (그림자·누런 종이 보정)
async function normalizedGray(buf, width, angle = 0) {
  const base = sharp(buf).rotate().flatten({ background: '#ffffff' }).resize({ width }).rotate(angle, { background: '#ffffff' }).greyscale();
  const { data, info } = await base.clone().raw().toBuffer({ resolveWithObject: true });
  const bg = await sharp(data, { raw: { width: info.width, height: info.height, channels: 1 } }).blur(Math.max(8, width / 40)).raw().toBuffer();
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = Math.min(255, Math.round((data[i] * 255) / Math.max(1, bg[i])));
  return { data: out, w: info.width, h: info.height };
}
async function gray(buf, width) {
  return normalizedGray(buf, width, 0);
}

// 행마다 평균 어두움 (가운데 80%만 봄: 사진 테두리·그림자 영향 줄이기)
function rowDarkness(img) {
  const rows = new Float64Array(img.h);
  const x0 = Math.floor(img.w * 0.1), x1 = Math.ceil(img.w * 0.9);
  for (let y = 0; y < img.h; y++) {
    let c = 0;
    for (let x = x0; x < x1; x++) c += 255 - img.data[y * img.w + x];
    rows[y] = c / ((x1 - x0) * 255);
  }
  return thinLines(rows);
}

// 얇은 가로줄만 남기기: 위아래 이웃보다 진한 정도 (넓은 그림자·종이 가장자리는 지워짐)
function thinLines(rows, k = 3) {
  const t = new Float64Array(rows.length);
  for (let y = k; y < rows.length - k; y++) t[y] = Math.max(0, rows[y] - (rows[y - k] + rows[y + k]) / 2);
  return t;
}

/** 오선 가로줄이 가장 또렷해지는 각도 찾기 (-5°~5°, 1° 간격 → 0.25° 간격) */
export async function estimateSkew(buf) {
  const n = await normalizedGray(buf, 800, 0);
  const png = await sharp(n.data, { raw: { width: n.w, height: n.h, channels: 1 } }).png().toBuffer();
  const scoreAt = async (a) => {
    const { data, info } = await sharp(png).rotate(a, { background: '#ffffff' }).greyscale().extractChannel(0).raw().toBuffer({ resolveWithObject: true });
    let score = 0;
    for (const v of rowDarkness({ data, w: info.width, h: info.height })) score += v * v;
    return score;
  };
  let best = { a: 0, s: -1 };
  for (let a = -5; a <= 5; a += 1) { const sc = await scoreAt(a); if (sc > best.s) best = { a, s: sc }; }
  const center = best.a;
  for (let a = center - 0.75; a <= center + 0.751; a += 0.25) { const sc = await scoreAt(a); if (sc > best.s) best = { a, s: sc }; }
  return Math.round(best.a * 100) / 100;
}

/** 품질 검사: 해상도·밝기·흐림. 미달이면 사용자에게 다시 찍기 안내 */
export async function qualityCheck(buf) {
  const meta = await sharp(buf).metadata();
  const st = await sharp(buf).greyscale().stats();
  const problems = [];
  const w = meta.autoOrient?.width || meta.width;
  if (w < 1000) problems.push('사진 해상도가 낮습니다. 더 가까이, 또는 원본 파일로 올려 주세요.');
  const mean = st.channels[0].mean;
  if (mean < 110) problems.push('사진이 어둡습니다. 밝은 곳에서 다시 찍어 주세요.');
  // 선명도: 라플라시안 분산 근사
  const { data, info } = await sharp(buf).greyscale().resize({ width: 1000 }).raw().toBuffer({ resolveWithObject: true });
  let sum = 0, sum2 = 0, n = 0;
  for (let y = 1; y < info.height - 1; y++) for (let x = 1; x < info.width - 1; x++) {
    const i = y * info.width + x;
    const l = 4 * data[i] - data[i - 1] - data[i + 1] - data[i - info.width] - data[i + info.width];
    sum += l; sum2 += l * l; n++;
  }
  const variance = sum2 / n - (sum / n) ** 2;
  if (variance < 4) problems.push('사진이 너무 흐립니다. 흔들리지 않게 다시 찍어 주세요.');
  const warnings = variance < 60 ? ['사진이 조금 흐립니다. 결과가 부정확할 수 있어요.'] : [];
  return { ok: problems.length === 0, problems, warnings, sharpness: Math.round(variance), brightness: Math.round(mean), width: w };
}

/** 오선 5줄 묶음(스태프) 찾기 → 시스템 단위 띠로 자르기 */
export async function splitSystems(buf, { angle = null } = {}) {
  const a = angle === null ? await estimateSkew(buf) : angle;
  const straight = await sharp(buf).rotate().flatten({ background: '#ffffff' }).rotate(a, { background: '#ffffff' }).png().toBuffer();
  const img = await gray(straight, WORK_W);
  const rows = rowDarkness(img);
  // 오선 줄 후보: 가장 진한 행들의 절반 이상 진한 행 (흐린 사진에도 맞춰짐)
  const sorted = Array.from(rows).sort((p, q) => q - p);
  const peak = sorted[Math.min(sorted.length - 1, Math.floor(img.h * 0.005))];
  const thr = Math.max(0.03, peak * 0.22);
  const lineRows = [];
  for (let y = 0; y < img.h; y++) if (rows[y] > thr) lineRows.push(y);
  // 붙어 있는 행 합치기 → 줄 중심
  const lines = [];
  for (const y of lineRows) {
    const last = lines[lines.length - 1];
    if (last && y - last.end <= 2) last.end = y; else lines.push({ start: y, end: y });
  }
  const centers = lines.map((l) => (l.start + l.end) / 2);
  // 5줄씩 묶기: 간격이 비슷한 연속 5줄
  const staves = [];
  for (let i = 0; i + 4 < centers.length;) {
    const g = centers.slice(i, i + 5);
    const gaps = g.slice(1).map((v, k) => v - g[k]);
    const avg = gaps.reduce((s, v) => s + v, 0) / 4;
    if (gaps.every((x) => Math.abs(x - avg) < avg * 0.35) && avg > 3) { staves.push({ top: g[0], bottom: g[4], space: avg }); i += 5; }
    else i++;
  }
  const meta = await sharp(straight).metadata();
  const scale = meta.width / img.w;
  const bands = staves.map((s, k) => {
    const prevBottom = k === 0 ? 0 : staves[k - 1].bottom;
    const nextTop = k === staves.length - 1 ? img.h : staves[k + 1].top;
    const h5 = s.bottom - s.top;
    const top = k === 0 ? Math.max(0, s.top - Math.min((s.top - prevBottom) * 0.6, h5 * 2.5)) : prevBottom + (s.top - prevBottom) * 0.45;
    const bottom = k === staves.length - 1 ? Math.min(img.h, s.bottom + Math.min((nextTop - s.bottom) * 0.6, h5 * 3)) : s.bottom + (nextTop - s.bottom) * 0.55;
    return { top: Math.floor(top * scale), bottom: Math.ceil(bottom * scale) };
  });
  const crops = [];
  for (const b of bands) {
    crops.push(await sharp(straight).extract({ left: 0, top: b.top, width: meta.width, height: Math.max(1, Math.min(meta.height, b.bottom) - b.top) }).png().toBuffer());
  }
  return { angle: a, page: straight, systems: crops, staffSpace: staves.length ? (staves[0].space * scale) : null };
}

/**
 * 악보 인식(homr)·글자 인식에 넘길 사진 다듬기 (실제 폰 사진 시험으로 정함, 2026-12-01)
 * 방향 바로잡기 → 회색 → 크게 줄이지 않기(긴 쪽 최대 width) → 기울기 보정 → 조명 고르게(원본 ÷ 흐린 배경)
 * 대비를 억지로 늘리거나 흐리게 하면(모니터 촬영의 물결무늬 대책) 오히려 나빠졌다.
 */
// 이 방향에서 찾은 오선(5줄 묶음) 개수 — 기울기를 먼저 바로잡고 셈
async function staffCount(buf) {
  let a = 0;
  try { a = await estimateSkew(buf); } catch { a = 0; }
  const straight = await sharp(buf).rotate(a, { background: '#ffffff' }).png().toBuffer();
  const img = await gray(straight, WORK_W);
  const rows = rowDarkness(img);
  const sorted = Array.from(rows).sort((p, q) => q - p);
  const peak = sorted[Math.min(sorted.length - 1, Math.floor(img.h * 0.005))];
  const thr = Math.max(0.03, peak * 0.22);
  const lines = [];
  for (let y = 0; y < img.h; y++) if (rows[y] > thr) {
    const last = lines[lines.length - 1];
    if (last && y - last.end <= 2) last.end = y; else lines.push({ start: y, end: y });
  }
  const c = lines.map((l) => (l.start + l.end) / 2);
  let n = 0;
  for (let i = 0; i + 4 < c.length;) {
    const gaps = c.slice(i + 1, i + 5).map((v, k) => v - c[i + k]);
    const avg = gaps.reduce((x, y) => x + y, 0) / 4;
    if (gaps.every((x) => Math.abs(x - avg) < avg * 0.35) && avg > 3) { n++; i += 5; } else i++;
  }
  return n;
}
// 오선 줄 간격(픽셀, 원래 크기 기준) — 못 찾으면 0
export async function staffSpace(buf) {
  const meta = await sharp(buf).metadata();
  const img = await gray(buf, Math.min(meta.width, 4000));
  const rows = rowDarkness(img);
  const sorted = Array.from(rows).sort((p, q) => q - p);
  const peak = sorted[Math.min(sorted.length - 1, Math.floor(img.h * 0.005))];
  const thr = Math.max(0.03, peak * 0.22);
  const lines = [];
  for (let y = 0; y < img.h; y++) if (rows[y] > thr) {
    const last = lines[lines.length - 1];
    if (last && y - last.end <= 1) last.end = y; else lines.push({ start: y, end: y });
  }
  const c = lines.map((l) => (l.start + l.end) / 2);
  const found = [];
  for (let i = 0; i + 4 < c.length;) {
    const gaps = c.slice(i + 1, i + 5).map((v, k) => v - c[i + k]);
    const avg = gaps.reduce((x, y) => x + y, 0) / 4;
    if (gaps.every((x) => Math.abs(x - avg) < avg * 0.3) && avg > 2) { found.push(avg); i += 5; } else i++;
  }
  if (!found.length) return 0;
  found.sort((a, b) => a - b);
  return (found[Math.floor(found.length / 2)] * meta.width) / img.w;
}
// 오선 왼쪽 끝(음자리표·조표)이 오른쪽 끝보다 진한지: 옆으로 찍은 사진의 90°/270° 고르기
async function leftHeavy(buf) {
  const img = await gray(buf, 900);
  const rows = rowDarkness(img);
  const thr = Math.max(0.03, Array.from(rows).sort((a, b) => b - a)[Math.floor(img.h * 0.005)] * 0.3);
  let L = 0, R = 0;
  for (let y = 0; y < img.h; y++) {
    if (rows[y] <= thr) continue;
    // 이 줄에서 잉크가 있는 가로 범위
    let x0 = -1, x1 = -1;
    for (let x = 0; x < img.w; x++) if (img.data[y * img.w + x] < 128) { if (x0 < 0) x0 = x; x1 = x; }
    if (x1 - x0 < img.w * 0.3) continue;
    const band = Math.floor((x1 - x0) * 0.08);
    for (let dy = -12; dy <= 12; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= img.h) continue;
      for (let x = x0; x < x0 + band; x++) if (img.data[yy * img.w + x] < 128) L++;
      for (let x = x1 - band; x <= x1; x++) if (img.data[yy * img.w + x] < 128) R++;
    }
  }
  return L >= R;
}
/** 옆으로·거꾸로 찍은 사진 바로 놓기 (사진 정보의 방향을 먼저 적용한 뒤) */
export async function uprightPhoto(buf) {
  const base = await sharp(buf).rotate().flatten({ background: '#ffffff' }).greyscale().png().toBuffer();
  const side = await sharp(base).rotate(90).png().toBuffer();
  const [s0, s90] = await Promise.all([staffCount(base), staffCount(side)]);
  if (s90 <= s0) return { buf: base, turned: 0 };
  const other = await sharp(base).rotate(270).png().toBuffer();
  return (await leftHeavy(side)) ? { buf: side, turned: 90 } : { buf: other, turned: 270 };
}

export async function preparePhoto(buf, { width = 3400, targetSpace = 22 } = {}) {
  const up = await uprightPhoto(buf);
  // 작은 그림(인터넷에서 받은 작은 악보)은 오선 간격이 ~22픽셀이 되게 키움 (최대 6배) — homr가 작은 글씨를 못 읽음
  let space = 0, scaleUp = 1;
  try { space = await staffSpace(up.buf); } catch { space = 0; }
  const W0 = (await sharp(up.buf).metadata()).width;
  if (space > 0 && space < targetSpace * 0.8) scaleUp = Math.min(6, targetSpace / space, width / W0);
  const g = scaleUp > 1.05
    ? await sharp(up.buf).greyscale().resize({ width: Math.round(W0 * scaleUp), kernel: 'lanczos3' }).png().toBuffer()
    : await sharp(up.buf).greyscale()
      .resize({ width, height: Math.round(width * 1.42), fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' }).png().toBuffer();
  let angle = 0;
  try { angle = await estimateSkew(g); } catch { angle = 0; }
  const { data, info } = await sharp(g).rotate(angle, { background: '#ffffff' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const bg = await sharp(data, { raw: { width: W, height: H, channels: 1 } }).blur(Math.max(8, W / 40)).raw().toBuffer();
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = Math.min(255, Math.round((data[i] * 255) / Math.max(1, bg[i])));
  return { png: await sharp(out, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer(), angle, turned: up.turned, width: W, height: H, staffSpace: Math.round(space * 10) / 10, scaleUp: Math.round(scaleUp * 100) / 100 };
}
