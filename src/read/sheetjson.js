// "AI가 본 그대로" 적는 JSON 형식 ↔ MusicXML
// 원칙: AI는 보이는 것만 적는다 (오선 위 자리, 보이는 임시표). 조표·임시표 규칙 계산은 프로그램이 한다.
//
// {
//   "title": "곡 제목",
//   "keySignature": { "sharps": 0, "flats": 3 },        // 조표에 보이는 샵·플랫 개수
//   "time": "4/4",
//   "measures": [
//     { "repeatStart": false, "repeatEnd": false, "ending": null|"1"|"2",
//       "barEnd": "normal"|"double"|"final", "segno": false, "coda": false,
//       "texts": ["Fine"],                               // 오선 위 글자 (Fine, D.S. al Fine 등)
//       "items": [
//         { "chord": "D/F#" },                           // 다음 음표 위에 적힌 코드
//         { "pos": "F4", "acc": "", "dur": "q", "tie": false, "lyrics": ["가", "나"] },
//         { "rest": "8." }
//       ] }
//   ]
// }
// pos = 높은음자리표 기준 오선 위 자리(음이름+옥타브, 임시표 무시), acc = 음표 앞에 보이는 임시표 "#","b","n","##","bb" 또는 ""
// dur = w h q 8 16 32 (+ "t" 셋잇단, + "." 점) 예: "8t" = 셋잇단 8분음표, tie = 다음 음으로 붙임줄이 이어지면 true, lyrics = 절 순서대로, 없으면 ""

import { keyAlter } from '../core/pitch.js';
import { parseChordSymbol, readHarmony } from '../core/chord.js';

const DIV = 24; // 4분음표=24 → 32분음표·셋잇단 대비
const DUR = { w: 96, h: 48, q: 24, '8': 12, '16': 6, '32': 3 };
const TYPE = { w: 'whole', h: 'half', q: 'quarter', '8': 'eighth', '16': '16th', '32': '32nd' };
const TYPE_REV = Object.fromEntries(Object.entries(TYPE).map(([k, v]) => [v, k]));
const ACC = { '': null, '#': 1, b: -1, n: 0, '##': 2, bb: -2 };
const ACC_NAME = { '-2': 'flat-flat', '-1': 'flat', 0: 'natural', 1: 'sharp', 2: 'double-sharp' };
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function durTicks(code) {
  const m = /^(w|h|q|8|16|32)(t?)(\.*)$/.exec(String(code).trim());
  if (!m) throw new Error(`알 수 없는 길이 "${code}"`);
  const base = m[1], tuplet = !!m[2], dots = m[3].length;
  let d = DUR[base], add = DUR[base];
  for (let i = 0; i < dots; i++) { add /= 2; d += add; }
  if (tuplet) d = (d * 2) / 3; // 셋잇단: 3개가 2개 자리
  return { d, base, dots, tuplet };
}

function chordXml(sym) {
  const c = parseChordSymbol(sym);
  if (c.nc) return '<harmony><kind text="N.C.">none</kind></harmony>';
  let x = `<harmony><root><root-step>${c.root.step}</root-step>${c.root.alter ? `<root-alter>${c.root.alter}</root-alter>` : ''}</root><kind>${c.kind}</kind>`;
  if (c.bass) x += `<bass><bass-step>${c.bass.step}</bass-step>${c.bass.alter ? `<bass-alter>${c.bass.alter}</bass-alter>` : ''}</bass>`;
  for (const d of c.degrees) x += `<degree><degree-value>${d.value}</degree-value><degree-alter>${d.alter}</degree-alter><degree-type>${d.type}</degree-type></degree>`;
  return x + '</harmony>';
}

/** AI가 준 JSON 정리: 필요한 칸이 빠진 항목은 버리고 기록 (프로그램이 멈추지 않게) */
export function sanitizeSheet(sheet) {
  // 음표 없이 코드만 있는 마디 = 앞 마디의 긴 음 위 코드를 따로 뗀 것 → 앞 마디로 합침 (주님은 신실하고 22마디)
  const kept = [];
  for (const m of sheet.measures || []) {
    const its = m && Array.isArray(m.items) ? m.items : null, prev = kept[kept.length - 1];
    const only = its && its.length && its.every((i) => i && typeof i.chord === 'string');
    const sung = only && prev && Array.isArray(prev.items) ? prev.items.filter((i) => i && i.chord === undefined) : [];
    if (sung.length === 1 && /^[wh]/.test(sung[0].dur || sung[0].rest || '')) {
      const k = prev.items.indexOf(sung[0]);
      kept[kept.length - 1] = { ...prev, barEnd: m.barEnd || prev.barEnd, repeatEnd: prev.repeatEnd || m.repeatEnd, items: [...prev.items.slice(0, k), ...its, ...prev.items.slice(k)] };
    } else kept.push(m);
  }
  if (sheet.measures) sheet = { ...sheet, measures: kept };
  const dropped = [];
  const ok = (code) => typeof code === 'string' && /^(w|h|q|8|16|32)t?\.*$/.test(code.trim());
  const measures = (sheet.measures || []).filter((m) => m && typeof m === 'object').map((m, i) => {
    // AI가 한 칸에 코드 둘을 적은 것('Dsus D') 나누기
    const flat = (Array.isArray(m.items) ? m.items : []).flatMap((it) => {
      const parts = it && typeof it.chord === 'string' ? it.chord.trim().split(/\s+/) : [];
      return parts.length > 1 && parts.every((p) => /^[A-G]/.test(p)) ? parts.map((chord) => ({ ...it, chord })) : [it];
    });
    const items = flat.filter((it) => {
      if (!it || typeof it !== 'object') { dropped.push({ index: i, why: '항목 형식 이상' }); return false; }
      if (it.chord !== undefined) {
        if (typeof it.chord !== 'string' || !it.chord.trim()) return false;
        // ♭·♯·△ 같은 특수 문자를 표준 표기로 (AI가 그림 그대로 적는 경우)
        it.chord = it.chord.trim().replace(/♭/g, 'b').replace(/♯/g, '#').replace(/[△Δ]7?/g, 'maj7').replace(/\s+/g, '');
        return true;
      }
      if (it.rest !== undefined) { if (ok(it.rest)) { it.rest = it.rest.trim(); return true; } dropped.push({ index: i, why: `쉼표 길이 "${it.rest}"` }); return false; }
      if (typeof it.pos === 'string' && /^[A-G]\d$/.test(it.pos.trim()) && ok(it.dur)) {
        it.pos = it.pos.trim(); it.dur = it.dur.trim();
        if (Array.isArray(it.lyrics)) it.lyrics = it.lyrics.map(cleanSyllable);
        return true;
      }
      dropped.push({ index: i, why: `음표 칸 빠짐 (${JSON.stringify(it).slice(0, 60)})` });
      return false;
    });
    return { ...m, items };
  });
  const out = { ...sheet, measures };
  if (Array.isArray(sheet.lyricsReads)) out.lyricsReads = sheet.lyricsReads.map((sys) => (sys || []).map((v) => (v || []).map(cleanSyllable).filter(Boolean)));
  return { sheet: out, dropped };
}

// 가사 자리의 줄표(—, -, ㅡ, _, ~)는 '앞 글자를 늘여 부름' 표시일 뿐 글자가 아님 → 빈칸
// (2026-12-05 임재: AI가 '—'·'ㅡ'를 글자로 적어 뒤 가사가 한 칸씩 밀림)
const DASH_ONLY = /^[\s\-‐-―_~·.ㅡ…]+$/u;
export function cleanSyllable(t) {
  const x = String(t == null ? '' : t).trim().replace(/^[\-‐-―_~ㅡ]+|[\-‐-―_~ㅡ]+$/gu, '');
  return DASH_ONLY.test(x) ? '' : x;
}

/** 시트 JSON → MusicXML. 문제가 있으면 issues에 담아 돌려줌 (조용히 고치지 않음) */
export function sheetToMusicXml(sheet) {
  const issues = [];
  const ks = sheet.keySignature || {};
  const fifths = (ks.sharps || 0) - (ks.flats || 0);
  if (ks.sharps && ks.flats) issues.push({ where: '조표', msg: '샵과 플랫이 동시에 있음' });
  const [beats, beatType] = String(sheet.time || '4/4').split('/').map(Number);
  const full = (beats * 4 * DIV) / beatType;
  const ms = sheet.measures || [];
  // 중간에 박자표가 바뀌는 마디(m.time) → 마디마다 한 마디 길이
  const barLen = (t) => { const [b, u] = String(t).split('/').map(Number); return (b * 4 * DIV) / u; };
  let curFull = full;
  const fulls = ms.map((m) => { if (m.time) curFull = barLen(m.time); return curFull; });
  const lens = ms.map((m) => (m.items || []).filter((i) => !i.chord).reduce((s, i) => s + durTicks(i.rest || i.dur).d, 0));
  const pickup = ms.length > 1 && lens[0] > 0 && lens[0] < full;
  // 줄이 바뀌며 둘로 갈라진 마디: 두 조각을 더해 한 마디가 되면 정상
  const splitBars = new Set();
  for (let i = 0; i + 1 < ms.length; i++) if (!splitBars.has(i) && lens[i] < fulls[i] && lens[i] > 0 && lens[i + 1] > 0 && lens[i] + lens[i + 1] === fulls[i]) { splitBars.add(i); splitBars.add(i + 1); }
  let out = '';
  let pendingTie = null; // 이전 음의 실제 음높이 (붙임줄 이어받기)
  // 1·2번 괄호 묶음 계산: 괄호가 끝나는 마디에서 stop/discontinue 결정
  const endingRun = ms.map((m, i) => m.ending && (i === ms.length - 1 || ms[i + 1].ending !== m.ending));
  const endingStart = ms.map((m, i) => m.ending && (i === 0 || ms[i - 1].ending !== m.ending));
  ms.forEach((m, i) => {
    const num = pickup ? i : i + 1;
    const where = `${num}마디`;
    out += `<measure number="${num}"${pickup && i === 0 ? ' implicit="yes"' : ''}>`;
    if (i === 0) {
      out += `<attributes><divisions>${DIV}</divisions><key><fifths>${fifths}</fifths><mode>major</mode></key>`;
      out += `<time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`;
    } else if (m.time) {
      const [b, u] = String(m.time).split('/');
      out += `<attributes><time><beats>${+b}</beats><beat-type>${+u}</beat-type></time></attributes>`;
    }
    if (m.repeatStart || endingStart[i]) {
      out += '<barline location="left">';
      if (endingStart[i]) out += `<ending number="${esc(m.ending)}" type="start"/>`;
      if (m.repeatStart) out += '<repeat direction="forward"/>';
      out += '</barline>';
    }
    if (m.segno) out += '<direction placement="above"><direction-type><segno/></direction-type><sound segno="segno"/></direction>';
    if (m.coda) out += '<direction placement="above"><direction-type><coda/></direction-type><sound coda="coda"/></direction>';
    const state = {};
    let pendingChords = [];
    let total = 0;
    let tup = null; // 진행 중인 셋잇단 묶음 { sum, unit }
    for (const it of m.items || []) {
      if (it.chord) {
        try { pendingChords.push(chordXml(it.chord)); } catch (e) { issues.push({ index: i, where, msg: `코드 "${it.chord}" 해석 불가` }); }
        continue;
      }
      const { d, base, dots, tuplet } = durTicks(it.rest || it.dur);
      // 긴 음(2분음표 이상) 하나 위에 코드가 여러 개면 음 길이를 고르게 나눠 놓음(offset). 짧은 음이면 마지막 코드만
      // (2026-12-25 열어주소서 6마디: 온음표 위 F/C → Dm/C)
      if (pendingChords.length > 1 && d < 2 * DIV) pendingChords = pendingChords.slice(-1);
      pendingChords.forEach((x, k) => {
        // 온음표 위 세 코드 = 1·3·4박 (Dsus–D 마침에서 흔한 모양)
        const even = d === 4 * DIV && pendingChords.length === 3 ? [0, 2, 3][k] * DIV : (d * k) / pendingChords.length;
        const off = d >= pendingChords.length * DIV ? Math.round(even / DIV) * DIV : Math.round(even); // 박 머리에 맞춤 (점2분음표 위 두 코드 = 1박·3박)
        out += off ? x.replace('</harmony>', `<offset>${off}</offset></harmony>`) : x;
      });
      pendingChords = [];
      total += d;
      const typeXml = `<type>${TYPE[base]}</type>${'<dot/>'.repeat(dots)}`;
      let tupStart = false, tupStop = false;
      if (tuplet) {
        if (!tup) { tup = { sum: 0, unit: DUR[base] }; tupStart = true; }
        tup.unit = Math.min(tup.unit, DUR[base]);
        tup.sum += d;
        if (tup.sum >= tup.unit * 2 && tup.sum % (tup.unit * 2) === 0) { tupStop = true; tup = null; }
      } else if (tup) { issues.push({ index: i, where, msg: '셋잇단 묶음이 덜 끝남' }); tup = null; }
      const tmXml = tuplet ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : '';
      const tupXml = (tupStart ? '<tuplet type="start" bracket="yes"/>' : '') + (tupStop ? '<tuplet type="stop"/>' : '');
      if (it.rest) {
        out += `<note><rest/><duration>${d}</duration><voice>1</voice>${typeXml}${tmXml}${tupXml ? `<notations>${tupXml}</notations>` : ''}</note>`;
        pendingTie = null;
        continue;
      }
      const pm = /^([A-G])(\d)$/.exec(it.pos || '');
      if (!pm) { issues.push({ index: i, where, msg: `음 자리 "${it.pos}" 해석 불가` }); continue; }
      const step = pm[1], octave = +pm[2];
      const key = step + octave;
      const shown = ACC[it.acc || ''];
      if (shown === undefined) issues.push({ index: i, where, msg: `임시표 "${it.acc}" 해석 불가` });
      let alter;
      const ties = pendingTie ? [pendingTie, ...(pendingTie.low || [])] : [];
      const tieFrom = ties.find((q) => q.on !== false && q.step === step && q.octave === octave);
      const tieStop = !!tieFrom;
      if (shown !== null && shown !== undefined) { alter = shown; state[key] = shown; }
      else if (tieStop) alter = tieFrom.alter; // 마디를 넘어 이어진 음은 앞 음 그대로
      else alter = key in state ? state[key] : keyAlter(fifths, step);
      if (pendingTie && pendingTie.on && !tieStop) issues.push({ index: i, where, msg: '붙임줄 다음 음의 높이가 다름' });
      const tieStart = !!it.tie;
      const keyA = key in state && shown === null ? state[key] : keyAlter(fifths, step);
      out += `<note><pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch><duration>${d}</duration>`;
      if (tieStop) out += '<tie type="stop"/>';
      if (tieStart) out += '<tie type="start"/>';
      out += `<voice>1</voice>${typeXml}`;
      if (shown !== null && shown !== undefined) out += `<accidental>${ACC_NAME[shown]}</accidental>`;
      out += tmXml;
      if (tieStop || tieStart || tupXml) out += `<notations>${tieStop ? '<tied type="stop"/>' : ''}${tieStart ? '<tied type="start"/>' : ''}${tupXml}</notations>`;
      (it.lyrics || []).forEach((ly, vi) => {
        if (ly && (!tieStop || it.tieSyl)) out += `<lyric number="${vi + 1}"><syllabic>single</syllabic><text>${esc(ly)}</text></lyric>`;
      });
      out += '</note>';
      // 겹친 음(화음): 맨 위 음 아래에 쌓인 음들 — 길이는 맨 위 음과 같음 (2026-12-26 전주 화음)
      const lowTies = [];
      for (const q of it.low || []) {
        const qm = /^([A-G])(\d)$/.exec(q.pos || '');
        if (!qm) { issues.push({ index: i, where, msg: `음 자리 "${q.pos}" 해석 불가` }); continue; }
        const qk = q.pos, qs = ACC[q.acc || ''];
        const qf = ties.find((z) => z.on !== false && z.step === qm[1] && z.octave === +qm[2]);
        let qa;
        if (qs !== null && qs !== undefined) { qa = qs; state[qk] = qs; } else if (qf) qa = qf.alter; else qa = qk in state ? state[qk] : keyAlter(fifths, qm[1]);
        out += `<note><chord/><pitch><step>${qm[1]}</step>${qa ? `<alter>${qa}</alter>` : ''}<octave>${qm[2]}</octave></pitch><duration>${d}</duration>${qf ? '<tie type="stop"/>' : ''}${q.tie ? '<tie type="start"/>' : ''}<voice>1</voice>${typeXml}${qs !== null && qs !== undefined ? `<accidental>${ACC_NAME[qs]}</accidental>` : ''}${tmXml}${qf || q.tie ? `<notations>${qf ? '<tied type="stop"/>' : ''}${q.tie ? '<tied type="start"/>' : ''}</notations>` : ''}</note>`;
        if (q.tie) lowTies.push({ step: qm[1], octave: +qm[2], alter: qa });
      }
      pendingTie = tieStart || lowTies.length ? { step, octave, alter, on: tieStart, low: lowTies } : null;
      void keyA;
    }
    if (pendingChords.length) issues.push({ index: i, where, msg: '마디 끝에 음표 없는 코드' });
    const isPickup = pickup && i === 0;
    const isLast = i === ms.length - 1;
    if (!isPickup && !(isLast && pickup) && total !== fulls[i] && !splitBars.has(i)) issues.push({ index: i, where, msg: `박자 합계 ${total / DIV}박 (기대 ${fulls[i] / DIV}박)`, kind: 'meter' });
    if (isLast && pickup && total + lens[0] !== full && total !== full) issues.push({ index: i, where, msg: `마지막 마디 ${total / DIV}박 + 못갖춘마디 ${lens[0] / DIV}박 ≠ ${full / DIV}박`, kind: 'meter' });
    for (const t of m.texts || []) {
      const s = String(t).trim().replace(/^(?:q|♩|J|\u{1D15F})\s*=\s*(\d{2,3})$/iu, '♩=$1'); // 빠르기: 'q = 65' → ♩=65
      if (!s) continue;
      let sound = '';
      if (/^fine$/i.test(s)) sound = '<sound fine="yes"/>';
      else if (/^D\.\s?S\./i.test(s)) sound = '<sound dalsegno="segno"/>';
      else if (/^D\.\s?C\./i.test(s)) sound = '<sound dacapo="yes"/>';
      out += `<direction placement="above"><direction-type><words>${esc(s)}</words></direction-type>${sound}</direction>`;
    }
    const style = m.barEnd === 'final' ? 'light-heavy' : m.barEnd === 'double' ? 'light-light' : m.repeatEnd ? 'light-heavy' : null;
    if (style || m.repeatEnd || endingRun[i]) {
      out += '<barline location="right">';
      out += `<bar-style>${style || 'regular'}</bar-style>`;
      if (endingRun[i]) out += `<ending number="${esc(m.ending)}" type="${m.repeatEnd ? 'stop' : 'discontinue'}"/>`;
      if (m.repeatEnd) out += '<repeat direction="backward"/>';
      out += '</barline>';
    }
    out += '</measure>';
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0"><work><work-title>${esc(sheet.title || '')}</work-title></work>
<part-list><score-part id="P1"><part-name print-object="no">Voice</part-name></score-part></part-list>
<part id="P1">${out}</part></score-partwise>
`;
  return { xml, issues };
}

/** MusicXML(정규화 데이터) → 시트 JSON. 시험용 '완벽한 읽기' 흉내와 P6 비교에 사용 */
// forceTreble: 멜로디 악보는 항상 높은음자리표 — 음표 프로그램이 장식 음자리표를 낮은음자리표(F)로 잘못 보면
// 그 줄의 음이 '낮은음자리표 기준'으로 계산돼 10도 이상 낮아진다(실제 책 사진, 2026-12-04). 오선 위치 그대로 높은음자리표로 다시 읽음
const CLEF_SHIFT = { 'F4': 12, 'C3': 6, 'C4': 8, 'G2': 0 };
const STEPS7 = 'CDEFGAB';
function shiftPos(step, octave, k) { const i = STEPS7.indexOf(step) + 7 * octave + k; return STEPS7[((i % 7) + 7) % 7] + Math.floor(i / 7); }

export function musicXmlToSheet(doc, { forceTreble = false } = {}) {
  const LET = (el, tag) => { const c = el.getElementsByTagName(tag)[0]; return c ? c.textContent.trim() : null; };
  const part = doc.getElementsByTagName('part')[0];
  const sheet = { title: LET(doc, 'work-title') || '', keySignature: { sharps: 0, flats: 0 }, time: '4/4', measures: [] };
  let divisions = 1;
  let clefShift = 0;
  const REV = Object.fromEntries(Object.entries(DUR).map(([k, v]) => [v, k]));
  for (const m of Array.from(part.getElementsByTagName('measure'))) {
    const mj = { repeatStart: false, repeatEnd: false, ending: null, barEnd: 'normal', segno: false, coda: false, texts: [], items: [] };
    for (const el of Array.from(m.childNodes).filter((n) => n.nodeType === 1)) {
      if (el.nodeName === 'attributes') {
        if (LET(el, 'divisions')) divisions = +LET(el, 'divisions');
        const f = LET(el, 'fifths');
        if (f !== null && sheet.measures.length === 0) sheet.keySignature = { sharps: Math.max(0, +f), flats: Math.max(0, -f) };
        if (LET(el, 'beats')) { const t = `${LET(el, 'beats')}/${LET(el, 'beat-type')}`; if (sheet.measures.length === 0) sheet.time = t; else mj.time = t; }
        const clef = el.getElementsByTagName('clef')[0];
        if (clef && forceTreble) {
          const k = `${LET(clef, 'sign')}${LET(clef, 'line') || ''}`;
          clefShift = CLEF_SHIFT[k] ?? 0;
          if (clefShift) sheet.clefFixed = (sheet.clefFixed || 0) + 1;
        }
      } else if (el.nodeName === 'barline') {
        if (el.getElementsByTagName('repeat')[0]?.getAttribute('direction') === 'forward') mj.repeatStart = true;
        if (el.getElementsByTagName('repeat')[0]?.getAttribute('direction') === 'backward') mj.repeatEnd = true;
        const e = el.getElementsByTagName('ending')[0];
        if (e) mj.ending = e.getAttribute('number');
        const st = LET(el, 'bar-style');
        if ((el.getAttribute('location') || 'right') === 'right' && st === 'light-heavy' && !mj.repeatEnd) mj.barEnd = 'final';
        if (st === 'light-light') mj.barEnd = 'double';
      } else if (el.nodeName === 'direction') {
        if (el.getElementsByTagName('segno').length) mj.segno = true;
        if (el.getElementsByTagName('coda').length) mj.coda = true;
        for (const w of Array.from(el.getElementsByTagName('words'))) mj.texts.push(w.textContent.trim());
      } else if (el.nodeName === 'harmony') {
        const k = el.getElementsByTagName('kind')[0];
        if (k && k.textContent.trim() === 'none') { mj.items.push({ chord: 'N.C.' }); continue; }
        mj.items.push({ chord: readHarmony(el).symbol });
      } else if (el.nodeName === 'note') {
        if (el.getElementsByTagName('grace').length) continue; // 꾸밈음은 길이가 없음
        const isLow = el.getElementsByTagName('chord').length > 0;
        const d = Math.round((+LET(el, 'duration') * 24) / divisions);
        const dots = el.getElementsByTagName('dot').length;
        const tm = el.getElementsByTagName('time-modification')[0];
        const isTrip = tm && LET(tm, 'actual-notes') === '3' && LET(tm, 'normal-notes') === '2';
        let base = isTrip ? (d * 3) / 2 : d;
        if (dots === 1) base = (base * 2) / 3;
        if (dots === 2) base = (base * 4) / 7;
        let b = REV[base];
        if (!b) b = TYPE_REV[LET(el, 'type')] || 'q'; // 길이 계산이 안 맞으면 그려진 모양을 믿음
        const code = b + (isTrip ? 't' : '') + '.'.repeat(dots);
        if (el.getElementsByTagName('rest').length) { mj.items.push({ rest: code }); continue; }
        const accEl = el.getElementsByTagName('accidental')[0];
        const accMap = { sharp: '#', flat: 'b', natural: 'n', 'double-sharp': '##', 'flat-flat': 'bb' };
        const lyrics = [];
        for (const ly of Array.from(el.getElementsByTagName('lyric'))) lyrics[+(ly.getAttribute('number') || 1) - 1] = LET(ly, 'text');
        const note = {
          pos: clefShift ? shiftPos(LET(el, 'step'), +LET(el, 'octave'), clefShift) : LET(el, 'step') + LET(el, 'octave'),
          acc: accEl ? accMap[accEl.textContent.trim()] || '' : '',
          dur: code,
          tie: Array.from(el.getElementsByTagName('tie')).some((t) => t.getAttribute('type') === 'start'),
          lyrics: Array.from(lyrics, (x) => x || ''),
        };
        // 붙임줄로 이어진 음인데 글자가 있으면 일부러 넣은 것(어떤 절만 새 글자) → 다시 써도 지키기
        if (lyrics.some(Boolean) && Array.from(el.getElementsByTagName('tie')).some((t) => t.getAttribute('type') === 'stop')) note.tieSyl = true;
        const prev = mj.items[mj.items.length - 1];
        if (isLow && prev && prev.pos) { // 화음: 맨 위 음이 가락, 나머지는 low
          const rank = (p) => +p.pos.slice(1) * 7 + 'CDEFGAB'.indexOf(p.pos[0]);
          const all = [prev, ...(prev.low || []), note].map((p) => ({ pos: p.pos, acc: p.acc, tie: !!p.tie }))
            .filter((p, k, L) => L.findIndex((z) => z.pos === p.pos) === k).sort((p, q) => rank(q) - rank(p));
          Object.assign(prev, all[0]);
          if (all.length > 1) prev.low = all.slice(1);
          prev.lyrics = Array.from({ length: Math.max(prev.lyrics.length, note.lyrics.length) }, (_, k) => prev.lyrics[k] || note.lyrics[k] || '');
        } else mj.items.push(note);
      }
    }
    sheet.measures.push(mj);
  }
  // 중간 박자표 변경 정리: 그림에서 읽은 악보(forceTreble)는 마디 길이가 정말 그 박자와 맞을 때만 믿음
  let cur = sheet.time;
  for (const m of sheet.measures) {
    if (!m.time) continue;
    const [b, u] = m.time.split('/').map(Number);
    const len = m.items.reduce((s, i) => s + (i.chord !== undefined ? 0 : durTicks(i.rest || i.dur).d), 0);
    if (m.time === cur || (forceTreble && m.time !== sheet.time && len !== (b * 4 * DIV) / u)) delete m.time; else cur = m.time;
  }
  return sheet;
}
