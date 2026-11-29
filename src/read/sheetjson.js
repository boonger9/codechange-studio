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
// dur = w h q 8 16 32 (+ "." 점), tie = 다음 음으로 붙임줄이 이어지면 true, lyrics = 절 순서대로, 없으면 ""

import { keyAlter } from '../core/pitch.js';
import { parseChordSymbol, readHarmony } from '../core/chord.js';

const DIV = 24; // 4분음표=24 → 32분음표·셋잇단 대비
const DUR = { w: 96, h: 48, q: 24, '8': 12, '16': 6, '32': 3 };
const TYPE = { w: 'whole', h: 'half', q: 'quarter', '8': 'eighth', '16': '16th', '32': '32nd' };
const ACC = { '': null, '#': 1, b: -1, n: 0, '##': 2, bb: -2 };
const ACC_NAME = { '-2': 'flat-flat', '-1': 'flat', 0: 'natural', 1: 'sharp', 2: 'double-sharp' };
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function durTicks(code) {
  const dots = (code.match(/\.+$/) || [''])[0].length;
  const base = code.replace(/\.+$/, '');
  if (!(base in DUR)) throw new Error(`알 수 없는 길이 "${code}"`);
  let d = DUR[base], add = DUR[base];
  for (let i = 0; i < dots; i++) { add /= 2; d += add; }
  return { d, base, dots };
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
  const dropped = [];
  const ok = (code) => typeof code === 'string' && /^(w|h|q|8|16|32)\.*$/.test(code.trim());
  const measures = (sheet.measures || []).filter((m) => m && typeof m === 'object').map((m, i) => {
    const items = (Array.isArray(m.items) ? m.items : []).filter((it) => {
      if (!it || typeof it !== 'object') { dropped.push({ index: i, why: '항목 형식 이상' }); return false; }
      if (it.chord !== undefined) {
        if (typeof it.chord !== 'string' || !it.chord.trim()) return false;
        // ♭·♯·△ 같은 특수 문자를 표준 표기로 (AI가 그림 그대로 적는 경우)
        it.chord = it.chord.trim().replace(/♭/g, 'b').replace(/♯/g, '#').replace(/[△Δ]7?/g, 'maj7').replace(/\s+/g, '');
        return true;
      }
      if (it.rest !== undefined) { if (ok(it.rest)) { it.rest = it.rest.trim(); return true; } dropped.push({ index: i, why: `쉼표 길이 "${it.rest}"` }); return false; }
      if (typeof it.pos === 'string' && /^[A-G]\d$/.test(it.pos.trim()) && ok(it.dur)) { it.pos = it.pos.trim(); it.dur = it.dur.trim(); return true; }
      dropped.push({ index: i, why: `음표 칸 빠짐 (${JSON.stringify(it).slice(0, 60)})` });
      return false;
    });
    return { ...m, items };
  });
  return { sheet: { ...sheet, measures }, dropped };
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
  const lens = ms.map((m) => (m.items || []).filter((i) => !i.chord).reduce((s, i) => s + durTicks(i.rest || i.dur).d, 0));
  const pickup = ms.length > 1 && lens[0] > 0 && lens[0] < full;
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
    let pendingChord = null;
    let total = 0;
    for (const it of m.items || []) {
      if (it.chord) {
        try { pendingChord = chordXml(it.chord); } catch (e) { issues.push({ index: i, where, msg: `코드 "${it.chord}" 해석 불가` }); }
        continue;
      }
      if (pendingChord) { out += pendingChord; pendingChord = null; }
      const { d, base, dots } = durTicks(it.rest || it.dur);
      total += d;
      const typeXml = `<type>${TYPE[base]}</type>${'<dot/>'.repeat(dots)}`;
      if (it.rest) {
        out += `<note><rest/><duration>${d}</duration><voice>1</voice>${typeXml}</note>`;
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
      const tieStop = pendingTie && pendingTie.step === step && pendingTie.octave === octave;
      if (shown !== null && shown !== undefined) { alter = shown; state[key] = shown; }
      else if (tieStop) alter = pendingTie.alter; // 마디를 넘어 이어진 음은 앞 음 그대로
      else alter = key in state ? state[key] : keyAlter(fifths, step);
      if (pendingTie && !tieStop) issues.push({ index: i, where, msg: '붙임줄 다음 음의 높이가 다름' });
      const tieStart = !!it.tie;
      const keyA = key in state && shown === null ? state[key] : keyAlter(fifths, step);
      out += `<note><pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch><duration>${d}</duration>`;
      if (tieStop) out += '<tie type="stop"/>';
      if (tieStart) out += '<tie type="start"/>';
      out += `<voice>1</voice>${typeXml}`;
      if (shown !== null && shown !== undefined) out += `<accidental>${ACC_NAME[shown]}</accidental>`;
      if (tieStop || tieStart) out += `<notations>${tieStop ? '<tied type="stop"/>' : ''}${tieStart ? '<tied type="start"/>' : ''}</notations>`;
      (it.lyrics || []).forEach((ly, vi) => {
        if (ly && !tieStop) out += `<lyric number="${vi + 1}"><syllabic>single</syllabic><text>${esc(ly)}</text></lyric>`;
      });
      out += '</note>';
      pendingTie = tieStart ? { step, octave, alter } : null;
      void keyA;
    }
    if (pendingChord) issues.push({ index: i, where, msg: '마디 끝에 음표 없는 코드' });
    const isPickup = pickup && i === 0;
    const isLast = i === ms.length - 1;
    if (!isPickup && !(isLast && pickup) && total !== full) issues.push({ index: i, where, msg: `박자 합계 ${total / DIV}박 (기대 ${full / DIV}박)`, kind: 'meter' });
    if (isLast && pickup && total + lens[0] !== full && total !== full) issues.push({ index: i, where, msg: `마지막 마디 ${total / DIV}박 + 못갖춘마디 ${lens[0] / DIV}박 ≠ ${full / DIV}박`, kind: 'meter' });
    for (const t of m.texts || []) {
      const s = String(t).trim();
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
export function musicXmlToSheet(doc) {
  const LET = (el, tag) => { const c = el.getElementsByTagName(tag)[0]; return c ? c.textContent.trim() : null; };
  const part = doc.getElementsByTagName('part')[0];
  const sheet = { title: LET(doc, 'work-title') || '', keySignature: { sharps: 0, flats: 0 }, time: '4/4', measures: [] };
  let divisions = 1;
  const REV = Object.fromEntries(Object.entries(DUR).map(([k, v]) => [v, k]));
  for (const m of Array.from(part.getElementsByTagName('measure'))) {
    const mj = { repeatStart: false, repeatEnd: false, ending: null, barEnd: 'normal', segno: false, coda: false, texts: [], items: [] };
    for (const el of Array.from(m.childNodes).filter((n) => n.nodeType === 1)) {
      if (el.nodeName === 'attributes') {
        if (LET(el, 'divisions')) divisions = +LET(el, 'divisions');
        const f = LET(el, 'fifths');
        if (f !== null && sheet.measures.length === 0) sheet.keySignature = { sharps: Math.max(0, +f), flats: Math.max(0, -f) };
        if (LET(el, 'beats')) sheet.time = `${LET(el, 'beats')}/${LET(el, 'beat-type')}`;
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
        const d = Math.round((+LET(el, 'duration') * 24) / divisions);
        const dots = el.getElementsByTagName('dot').length;
        let base = d;
        if (dots === 1) base = (d * 2) / 3;
        if (dots === 2) base = (d * 4) / 7;
        const code = REV[base] + '.'.repeat(dots);
        if (el.getElementsByTagName('rest').length) { mj.items.push({ rest: code }); continue; }
        const accEl = el.getElementsByTagName('accidental')[0];
        const accMap = { sharp: '#', flat: 'b', natural: 'n', 'double-sharp': '##', 'flat-flat': 'bb' };
        const lyrics = [];
        for (const ly of Array.from(el.getElementsByTagName('lyric'))) lyrics[+(ly.getAttribute('number') || 1) - 1] = LET(ly, 'text');
        mj.items.push({
          pos: LET(el, 'step') + LET(el, 'octave'),
          acc: accEl ? accMap[accEl.textContent.trim()] || '' : '',
          dur: code,
          tie: Array.from(el.getElementsByTagName('tie')).some((t) => t.getAttribute('type') === 'start'),
          lyrics: Array.from(lyrics, (x) => x || ''),
        });
      }
    }
    sheet.measures.push(mj);
  }
  return sheet;
}
