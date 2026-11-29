// 합치기 시험: homr(음표) + AI(가사·코드·글자) → 채점
// 사용: node tools/hybrid.mjs --sheets tests/sheets/A --homr out/homr [--only 01] [--model 이름] [--use-cache]
import fs from 'node:fs';
import path from 'node:path';
import { ensureXml, parseMusicXml } from '../src/core/index.js';
import { compareScores } from '../src/core/score.js';
import { GeminiClient } from '../src/read/gemini.js';
import { splitSystems } from '../src/read/imageprep.js';
import { systemPrompt, lyricsPrompt } from '../src/read/prompts.js';
import sharp from 'sharp';
import { musicXmlToSheet, sheetToMusicXml, sanitizeSheet } from '../src/read/sheetjson.js';
import { mergeSheets } from '../src/read/merge.js';
import { homrPositions, geoAttach, markSystemEnds, reconcileChords } from '../src/read/geoalign.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]] : a), []));
const sheetsDir = args.sheets || 'tests/sheets/A';
const homrDir = args.homr || 'out/homr';
await ensureXml();
const log = (s) => console.log(s);
const client = process.env.GEMINI_API_KEY ? new GeminiClient({ apiKey: process.env.GEMINI_API_KEY, model: args.model && args.model !== true ? args.model : null, log, allowLite: !args['no-lite'] }) : null;
const cacheDir = 'results/ai-cache';
fs.mkdirSync(cacheDir, { recursive: true });

const sheets = fs.readdirSync(sheetsDir).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort().filter((f) => !args.only || f.includes(`answer_${args.only}`));
const cats = ['음높이', '길이', '쉼표', '붙임줄', '가사', '코드', '코드 위치', '음표 빠짐·추가', '조표·박자표', '마디 수', '반복·기호'];
const rows = [];
for (const s of sheets) {
  const stem = s.replace(/\.[^.]+$/, '');
  const id = s.match(/answer_\d\d/)[0];
  const answer = parseMusicXml(fs.readFileSync(`tests/fixtures/${id}.musicxml`, 'utf8'));
  const row = { sheet: s };
  const t0 = Date.now();
  const calls0 = client ? client.calls : 0;
  try {
    // AI 줄별 읽기 (캐시 있으면 재사용)
    const cacheFile = `${cacheDir}/${stem}.json`;
    let aiSheet;
    if (args['use-cache'] && fs.existsSync(cacheFile)) aiSheet = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    // 가벼운(lite) 모델로 읽은 캐시는 정식 모델만 쓰는 시험에서 다시 읽는다
    if (aiSheet && args['no-lite'] && client && /lite/.test(aiSheet.model || '')) aiSheet = null;
    if (aiSheet) {}
    else {
      if (!client) throw new Error('GEMINI_API_KEY 없음');
      const sp = await splitSystems(fs.readFileSync(path.join(sheetsDir, s)));
      aiSheet = { title: '', keySignature: null, time: null, measures: [], model: null };
      for (const png of sp.systems) {
        const r = await client.json(systemPrompt(), [{ mime: 'image/png', base64: png.toString('base64') }]);
        if (!aiSheet.keySignature && r.keySignature) aiSheet.keySignature = r.keySignature;
        if (!aiSheet.time && r.time) aiSheet.time = r.time;
        const ms = (r.measures || []);
        ms.forEach((m, k) => { m._sys = aiSheet.systems = (aiSheet.systems || 0); if (k === ms.length - 1) m._sysEnd = true; });
        aiSheet.systems = (aiSheet.systems || 0) + 1;
        aiSheet.measures.push(...ms);
      }
      aiSheet.model = client.model;
      fs.writeFileSync(cacheFile, JSON.stringify(aiSheet, null, 1));
    }
    // 가사만 2배 확대해 한 번 더 읽기 (다수결용) — 캐시에 없으면 이번에 읽어 저장
    if (!aiSheet.lyricsReads && client && !args['no-lyrics']) {
      try {
        const sp = await splitSystems(fs.readFileSync(path.join(sheetsDir, s)));
        const reads = [];
        for (const png of sp.systems) {
          const meta = await sharp(png).metadata();
          const big = await sharp(png).resize({ width: meta.width * 2 }).png().toBuffer();
          const r = await client.json(lyricsPrompt(), [{ mime: 'image/png', base64: big.toString('base64') }]);
          reads.push(Array.isArray(r.verses) ? r.verses.map((v) => (Array.isArray(v) ? v.map(String) : [])) : []);
        }
        aiSheet.lyricsReads = reads;
        aiSheet.lyricsModel = client.model;
        fs.writeFileSync(cacheFile, JSON.stringify(aiSheet, null, 1));
      } catch (e) { log(`  가사 다시 읽기 실패: ${e.message}`); }
    }
    row.model = aiSheet.model;
    // 예전 캐시에는 줄 정보가 없음 → 줄 끝 표시 없이 진행
    const san = sanitizeSheet(aiSheet);
    aiSheet = san.sheet;
    row.dropped = san.dropped.length;
    // AI 혼자
    const aiAlone = sheetToMusicXml({ ...aiSheet, keySignature: aiSheet.keySignature || { sharps: 0, flats: 0 }, time: aiSheet.time || '4/4' });
    row.aiAlone = compareScores(answer, parseMusicXml(aiAlone.xml)).total;
    // homr 혼자
    const homrFile = fs.readdirSync(homrDir).find((f) => f.startsWith(stem) && /\.(musicxml|xml)$/.test(f));
    if (!homrFile) throw new Error('homr 결과 없음');
    const omrSheet = musicXmlToSheet(parseMusicXml(fs.readFileSync(path.join(homrDir, homrFile), 'utf8')));
    row.homrAlone = compareScores(answer, parseMusicXml(sheetToMusicXml(omrSheet).xml)).total;
    // 줄 끝 표시 (homr 위치) → 합치기 (순서 기반)
    markSystemEnds(omrSheet, homrPositions(fs.readFileSync(path.join(homrDir, homrFile), 'utf8')));
    const m = mergeSheets(omrSheet, aiSheet);
    row.seqOnly = compareScores(answer, parseMusicXml(sheetToMusicXml(m.sheet).xml)).total;
    // 위치 기반 (RapidOCR 글자 위치 + homr 음표 위치)
    let finalSheet = m.sheet;
    const ocrFile = args.ocr && args.ocr !== true ? path.join(args.ocr, stem + '.ocr.json') : null;
    if (ocrFile && fs.existsSync(ocrFile)) {
      const homrText = fs.readFileSync(path.join(homrDir, homrFile), 'utf8');
      const ocr = JSON.parse(fs.readFileSync(ocrFile, 'utf8'));
      const pos = homrPositions(homrText);
      const geoOcrOnly = geoAttach(omrSheet, pos, ocr, null);
      const geo = geoAttach(omrSheet, pos, ocr, { ...aiSheet, _pairs: m.pairs });
      row.geo = geo.report;
      // 순서 기반 결과에서 가사·코드만 위치 기반 결과로 바꿈 (AI로 대체한 마디는 그대로)
      const replaced = new Set(m.suspects.filter((x) => x.replaced).map((x) => x.index));
      const build = (g) => {
        const out = structuredClone(m.sheet);
        out.measures.forEach((om, i) => {
          if (replaced.has(i)) return;
          // 이웃 마디에서 위치로 찾았지만 순서 기반에는 없는 코드 = 순서 기반이 밀렸다는 신호
          const names = (sh, k) => (((sh.measures[k] || {}).items) || []).filter((x) => x.chord !== undefined).map((x) => x.chord);
          const extra = (k) => { const left = names(m.sheet, k); return names(g.sheet, k).filter((n) => { const j = left.indexOf(n); if (j >= 0) { left.splice(j, 1); return false; } return true; }); };
          const r = reconcileChords(structuredClone(g.sheet.measures[i].items), om.items, [...extra(i - 1), ...extra(i + 1)]);
          om.items = r.items;
          if (r.added.length) g.report.textFixes.push(`${i + 1}마디 코드 보완: ${r.added.join(', ')}`);
        });
        return out;
      };
      row.geoOcrOnly = compareScores(answer, parseMusicXml(sheetToMusicXml(build(geoOcrOnly)).xml)).total;
      finalSheet = build(geo);
    }
    const { xml } = sheetToMusicXml(finalSheet);
    fs.mkdirSync('results/hybrid-xml', { recursive: true });
    fs.writeFileSync(`results/hybrid-xml/${stem}.musicxml`, xml);
    const g = compareScores(answer, parseMusicXml(xml));
    Object.assign(row, { errors: g.total, byCategory: g.count, details: g.details.slice(0, 20), suspects: m.suspects, notes: m.notes });
  } catch (e) { row.failed = e.message; }
  row.calls = (client ? client.calls : 0) - calls0;
  row.seconds = Math.round((Date.now() - t0) / 1000);
  rows.push(row);
  log(`${row.failed ? '실패 ' + row.failed : `합치기 ${row.errors}개 (AI 혼자 ${row.aiAlone}, homr 혼자 ${row.homrAlone})`}  ${s}  AI ${row.calls}회 ${row.seconds}초`);
  // 정식 모델이 모두 붐비거나 한도 소진 → 나머지는 다음 실행으로 (호출 낭비 방지)
  if (row.failed && client && !client.model && args['no-lite']) { log('정식 모델 사용 불가 — 나머지 시험지는 다음 실행으로 미룸'); break; }
}
let md = `# 합치기 시험 — ${sheetsDir} — ${new Date().toISOString()}\n\n- 모델: ${[...new Set(rows.map((r) => r.model).filter(Boolean))].join(', ') || '(캐시/없음)'}\n- AI 호출: ${client ? client.calls : 0}회\n\n`;
md += `| 시험지 | 최종 틀린 곳 | 순서 기반 | 위치(글자인식만) | AI 혼자 | homr 혼자 | ${cats.join(' | ')} | 의심 |\n|${'---|'.repeat(cats.length + 7)}\n`;
for (const r of rows) md += `| ${r.sheet} | ${r.failed ? '실패' : r.errors} | ${r.seqOnly ?? '-'} | ${r.geoOcrOnly ?? '-'} | ${r.aiAlone ?? '-'} | ${r.homrAlone ?? '-'} | ${cats.map((k) => (r.byCategory ? r.byCategory[k] : '-')).join(' | ')} | ${r.suspects ? r.suspects.length : '-'} |\n`;
md += `\n**합계: 합치기 ${rows.reduce((a, r) => a + (r.errors || 0), 0)}개 / AI 혼자 ${rows.reduce((a, r) => a + (r.aiAlone || 0), 0)}개 / homr 혼자 ${rows.reduce((a, r) => a + (r.homrAlone || 0), 0)}개 (실패 ${rows.filter((r) => r.failed).length})**\n\n## 틀린 곳\n`;
for (const r of rows) {
  if (r.failed) { md += `- ${r.sheet}: 실패 — ${r.failed}\n`; continue; }
  for (const d of r.details || []) md += `- ${r.sheet} [${d.cat}] ${d.where}: 정답 \`${d.expected}\` / 결과 \`${d.actual}\`\n`;
  for (const sp of r.suspects || []) md += `  - (의심 표시) ${sp.index + 1}번째 마디: ${sp.why}\n`;
  for (const n of r.notes || []) md += `  - (참고) ${n}\n`;
  if (r.geo) md += `  - (위치) 줄 ${r.geo.systems}, 가사 글자 ${r.geo.lyricChars}개 중 ${r.geo.lyricPlaced}개 배치, 코드 ${r.geo.chordTokens}개 중 ${r.geo.chordPlaced}개 배치, 교정 ${r.geo.textFixes.length}건${r.geo.problems.length ? ', 문제: ' + r.geo.problems.slice(0, 4).join(' / ') : ''}\n`;
}
fs.writeFileSync('results/HYBRID-LATEST.md', md);
fs.writeFileSync(`results/hybrid-${path.basename(sheetsDir)}-${Date.now()}.json`, JSON.stringify(rows, null, 1));
console.log('\n' + md.split('## 틀린 곳')[0]);
