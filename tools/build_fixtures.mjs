// 시험용 정답 MusicXML 5곡 생성기
// 사용: node tools/build_fixtures.mjs  → tests/fixtures/answer_*.musicxml
// 토큰 문법: "C4/q", "F#4/8.", "Bb3/h~"(붙임줄 시작), "r/q"(쉼표), "[G/B]"(다음 음에 붙는 코드)
// 길이: w h q 8 16, 뒤에 '.' = 점음표. divisions=4 (4분음표=4)
import fs from 'node:fs';
import path from 'node:path';

const DIV = 4;
const DUR = { w: 16, h: 8, q: 4, '8': 2, '16': 1 };
const TYPE = { w: 'whole', h: 'half', q: 'quarter', '8': 'eighth', '16': '16th' };
const STEP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B']; // 샵 순서

function keyAlter(fifths, step) {
  const idx = STEP_ORDER.indexOf(step);
  if (fifths > 0) return idx < fifths ? 1 : 0;
  if (fifths < 0) return idx >= 7 + fifths ? -1 : 0;
  return 0;
}

function parsePitch(s) {
  const m = /^([A-G])(#|b|n)?(\d)$/.exec(s);
  if (!m) throw new Error('음높이 해석 실패: ' + s);
  const alter = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return { step: m[1], alter, octave: +m[3] };
}

const KINDS = {
  '': ['major', ''], m: ['minor', 'm'], '7': ['dominant', '7'], maj7: ['major-seventh', 'maj7'],
  m7: ['minor-seventh', 'm7'], sus4: ['suspended-fourth', 'sus4'], dim: ['diminished', 'dim'], aug: ['augmented', 'aug'],
};
function parseChord(s) {
  const [main, bass] = s.split('/');
  const m = /^([A-G])(#|b)?(.*)$/.exec(main);
  if (!m || !(m[3] in KINDS)) throw new Error('코드 해석 실패: ' + s);
  const r = { root: m[1], rootAlter: m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0, kind: KINDS[m[3]][0], text: KINDS[m[3]][1] };
  if (bass) {
    const b = /^([A-G])(#|b)?$/.exec(bass);
    if (!b) throw new Error('베이스 해석 실패: ' + s);
    r.bass = b[1]; r.bassAlter = b[2] === '#' ? 1 : b[2] === 'b' ? -1 : 0;
  }
  return r;
}

const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function harmonyXml(c) {
  let x = `<harmony><root><root-step>${c.root}</root-step>${c.rootAlter ? `<root-alter>${c.rootAlter}</root-alter>` : ''}</root>`;
  x += `<kind text="${c.text}">${c.kind}</kind>`;
  if (c.bass) x += `<bass><bass-step>${c.bass}</bass-step>${c.bassAlter ? `<bass-alter>${c.bassAlter}</bass-alter>` : ''}</bass>`;
  return x + '</harmony>';
}

export function buildSong(song) {
  const { title, fifths, beats, beatType, measures, verses } = song;
  const fullLen = (beats * 4 * DIV) / beatType;
  // 가사 배정 순서용 카운터
  const verseSyl = verses.map((v) => [...v.replace(/\s/g, '')]);
  let sylIdx = 0;
  let out = '';
  let tieOpen = false;
  measures.forEach((ms, mi) => {
    const num = song.pickup ? mi : mi + 1;
    const implicit = song.pickup && mi === 0 ? ' implicit="yes"' : '';
    out += `<measure number="${num}"${implicit}>`;
    if (mi === 0) {
      out += `<attributes><divisions>${DIV}</divisions><key><fifths>${fifths}</fifths><mode>major</mode></key>`;
      out += `<time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`;
    }
    const opt = ms.opt || {};
    if (opt.repeatStart || opt.ending) {
      out += `<barline location="left">`;
      if (opt.ending) out += `<ending number="${opt.ending}" type="start"/>`;
      if (opt.repeatStart) out += `<repeat direction="forward"/>`;
      out += `</barline>`;
    }
    if (opt.segno) out += `<direction placement="above"><direction-type><segno/></direction-type><sound segno="segno"/></direction>`;
    const accState = {}; // 이 마디에서 표시된 변화음
    let total = 0;
    let pendingChord = null;
    for (const tok of ms.notes.trim().split(/\s+/)) {
      if (tok.startsWith('[')) { pendingChord = parseChord(tok.slice(1, -1)); continue; }
      if (pendingChord) { out += harmonyXml(pendingChord); pendingChord = null; }
      const tieStart = tok.endsWith('~');
      const t = tieStart ? tok.slice(0, -1) : tok;
      const [p, d] = t.split('/');
      const dotted = d.endsWith('.');
      const base = dotted ? d.slice(0, -1) : d;
      if (!(base in DUR)) throw new Error(`길이 해석 실패: ${tok} (${title} ${num}마디)`);
      const dur = DUR[base] * (dotted ? 1.5 : 1);
      total += dur;
      if (p === 'r') {
        out += `<note><rest/><duration>${dur}</duration><voice>1</voice><type>${TYPE[base]}</type>${dotted ? '<dot/>' : ''}</note>`;
        continue;
      }
      const pi = parsePitch(p);
      const tieStop = tieOpen;
      tieOpen = tieStart;
      const keyA = pi.step + pi.octave in accState ? accState[pi.step + pi.octave] : keyAlter(fifths, pi.step);
      let accXml = '';
      if (pi.alter !== keyA) {
        const name = { '-1': 'flat', '0': 'natural', '1': 'sharp' }[pi.alter];
        accXml = `<accidental>${name}</accidental>`;
        accState[pi.step + pi.octave] = pi.alter;
      }
      out += `<note><pitch><step>${pi.step}</step>${pi.alter ? `<alter>${pi.alter}</alter>` : ''}<octave>${pi.octave}</octave></pitch>`;
      out += `<duration>${dur}</duration>`;
      if (tieStop) out += `<tie type="stop"/>`;
      if (tieStart) out += `<tie type="start"/>`;
      out += `<voice>1</voice><type>${TYPE[base]}</type>${dotted ? '<dot/>' : ''}${accXml}<stem>${pi.octave * 7 + 'CDEFGAB'.indexOf(pi.step) >= 34 ? 'down' : 'up'}</stem>`;
      if (tieStop || tieStart) {
        out += `<notations>${tieStop ? '<tied type="stop"/>' : ''}${tieStart ? '<tied type="start"/>' : ''}</notations>`;
      }
      if (!tieStop) {
        verseSyl.forEach((syl, vi) => {
          const s = syl[sylIdx];
          if (s === undefined) throw new Error(`가사 부족: ${title} ${vi + 1}절, ${sylIdx}번째`);
          if (s !== '_') out += `<lyric number="${vi + 1}"><syllabic>single</syllabic><text>${esc(s)}</text></lyric>`;
        });
        sylIdx++;
      }
      out += `</note>`;
    }
    const expect = song.pickup && mi === 0 ? song.pickup * DIV : (mi === measures.length - 1 && song.lastLen ? song.lastLen * DIV : fullLen);
    if (total !== expect) throw new Error(`박자 합계 오류: ${title} ${num}마디 = ${total}, 기대 ${expect}`);
    if (opt.fine) out += `<direction placement="above"><direction-type><words>Fine</words></direction-type><sound fine="yes"/></direction>`;
    if (opt.ds) out += `<direction placement="above"><direction-type><words>D.S. al Fine</words></direction-type><sound dalsegno="segno"/></direction>`;
    const isLast = mi === measures.length - 1;
    if (opt.repeatEnd || opt.endingStop || opt.fine || isLast) {
      out += `<barline location="right">`;
      out += `<bar-style>${opt.repeatEnd || isLast ? 'light-heavy' : opt.fine ? 'light-heavy' : 'regular'}</bar-style>`;
      if (opt.endingStop) out += `<ending number="${opt.endingStop}" type="${opt.repeatEnd ? 'stop' : 'discontinue'}"/>`;
      if (opt.repeatEnd) out += `<repeat direction="backward"/>`;
      out += `</barline>`;
    }
    out += `</measure>`;
  });
  verseSyl.forEach((syl, vi) => {
    if (syl.length !== sylIdx) throw new Error(`가사 개수 불일치: ${title} ${vi + 1}절 ${syl.length}개, 음표 ${sylIdx}개`);
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0"><work><work-title>${esc(title)}</work-title></work>
<identification><creator type="composer">codechange-studio 시험용</creator></identification>
<part-list><score-part id="P1"><part-name print-object="no">Voice</part-name></score-part></part-list>
<part id="P1">${out}</part></score-partwise>
`;
}

const M = (notes, opt) => ({ notes, opt });

export const SONGS = [
  {
    id: 'answer_01', title: '시험곡 1 맑은 아침', fifths: 1, beats: 4, beatType: 4,
    // 기본: 4분·2분·온음표, 쉼표, D/F#
    measures: [
      M('[G] G4/q B4/q D5/q B4/q'),
      M('[C] C5/q E5/q [G] D5/h'),
      M('[Em] B4/q G4/q [Am] A4/q C5/q'),
      M('[D] D5/h. r/q'),
      M('[G] G4/q B4/q [D/F#] A4/q F#4/q'),
      M('[Em] G4/q E4/q [C] E4/h'),
      M('[Am7] A4/q C5/q [D7] B4/q A4/q'),
      M('[G] G4/w'),
    ],
    verses: ['맑은아침해가떠오르니온세상이빛나네주님의사랑노래'],
  },
  {
    id: 'answer_02', title: '시험곡 2 은혜의 길', fifths: -1, beats: 3, beatType: 4, pickup: 1, lastLen: 2,
    // 못갖춘마디(앞·뒤), 3/4, 점음표·16분, 2절 가사, 멜리스마, 슬래시 코드
    measures: [
      M('C4/q'),
      M('[F] F4/h A4/8 F4/8'),
      M('[F] A4/h G4/q'),
      M('[Bb] F4/h [F/A] D4/q'),
      M('[C] C4/h C4/q'),
      M('[F] F4/h A4/8 F4/8'),
      M('[C/E] A4/h G4/8. A4/16'),
      M('[F] C5/h.'),
      M('[Dm] A4/q. C5/8 A4/q'),
      M('[Bb] C5/h A4/8 F4/8'),
      M('[F/C] A4/h G4/8 F4/8'),
      M('[C7] D4/h C4/q'),
      M('[F] F4/h'),
    ],
    verses: [
      '주의은혜놀라워라나를살리신사랑_길잃은나를찾으사집으로인도',
      '어둔밤지날때에도주님함께하시니_두려움없이나아가며늘찬양해',
    ],
  },
  {
    id: 'answer_03', title: '시험곡 3 산을 넘어', fifths: 2, beats: 4, beatType: 4,
    // 낮은 덧줄(G3·A3·B3), 마디 넘는 붙임줄, 16분음표, 세븐스 코드, C#
    measures: [
      M('[D] A3/q D4/q F#4/q A4/q'),
      M('[Bm7] B4/h A4/q F#4/q'),
      M('[Gmaj7] G4/q. F#4/8 E4/q D4/q'),
      M('[A7] E4/w~'),
      M('[A7] E4/h r/q A3/q'),
      M('[D/F#] D4/8 E4/8 F#4/q A4/q F#4/q'),
      M('[Em7] G4/16 F#4/16 E4/8 D4/q B3/q A3/q'),
      M('[A] A3/w'),
      M('[G] B3/q D4/q G4/q B4/q'),
      M('[D/A] A4/h. F#4/q'),
      M('[Em7] G4/8 F#4/8 E4/8 D4/8 E4/h'),
      M('[A7] C#4/q E4/q A4/h~'),
      M('[A7] A4/q G4/q F#4/q E4/q'),
      M('[Bm] D4/q. C#4/8 B3/h'),
      M('[Em7] G3/q B3/q [A7] C#4/q E4/q'),
      M('[D] D4/w'),
    ],
    verses: [['높은산을', '넘어서', '깊은골짜', '기', '로', '주님따라가', '리_라나는가', '네', '바람불어', '와도', '두렵지않은', '것은주', '님이함', '께하시', '니늘감사', '해'].join('')],
  },
  {
    id: 'answer_04', title: '시험곡 4 새벽빛', fifths: 0, beats: 4, beatType: 4,
    // 임시표(G# F# C# Ab Bb, 같은 마디 제자리표), 부속화음 E7 D7 A7, 빌린화음 Fm, 도돌이표 + 1·2번 괄호
    measures: [
      M('[C] E4/q G4/q C5/q B4/q', { repeatStart: true }),
      M('[E7] G#4/h B4/q D5/q'),
      M('[Am] C5/q B4/8 A4/8 [D7] F#4/q A4/q'),
      M('[G] G4/h [G7] F4/q D4/q'),
      M('[C] E4/q G4/q [A7] C#5/q A4/q'),
      M('[Dm] D5/h [Fm] Ab4/q F4/q'),
      M('[G7] B4/q D5/q F5/q D5/q', { ending: '1', endingStop: '1', repeatEnd: true }),
      M('[Bb] Bb4/q D5/q [G7] F4/q B4/q', { ending: '2', endingStop: '2' }),
      M('[C] C5/w'),
    ],
    verses: [['새벽빛이', '밝아와', '온땅위에가', '득하니', '모든만물', '노래하', '며춤추네', '주를높여', '라'].join('')],
  },
  {
    id: 'answer_05', title: '시험곡 5 하늘 높이', fifths: -3, beats: 4, beatType: 4,
    // 플랫 3개, 높은 덧줄(Ab5 Bb5 C6), 쉼표, sus4, 제자리표 A4, 세뇨·Fine·D.S. al Fine
    measures: [
      M('[Eb] Eb4/q G4/q Bb4/q Eb5/q'),
      M('[Ab/C] C5/h. r/q'),
      M('[Cm7] G5/q Eb5/q [Fm7] F5/q Ab5/q', { segno: true }),
      M('[Bbsus4] Bb5/h [Bb] Bb5/q r/q'),
      M('[Ab] C6/q Bb5/q Ab5/q G5/q'),
      M('[Eb/G] G5/h r/8 F5/8 Eb5/q'),
      M('[Bb7] D5/h. Eb5/q'),
      M('[Eb] Eb5/w', { fine: true }),
      M('[Ab] C5/q Ab4/q C5/q Eb5/q'),
      M('[Bb] D5/h Bb4/h'),
      M('[Gm7] Bb4/q. G4/8 [Cm] Eb5/q C5/q'),
      M('[F7] A4/q C5/q [Bb] F5/q D5/q'),
      M('[Bb7] Bb4/w', { ds: true }),
    ],
    verses: [['하늘높이', '올', '라가는찬', '양소', '리온땅가', '득퍼지', '는노', '래', '우리모두', '함께', '손을들어', '주를경배', '해'].join('')],
  },
];

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = path.resolve('tests/fixtures');
  fs.mkdirSync(dir, { recursive: true });
  for (const s of SONGS) {
    const xml = buildSong(s);
    fs.writeFileSync(path.join(dir, s.id + '.musicxml'), xml);
    console.log('만듦:', s.id, s.title, `${s.measures.length}마디`, `${xml.length}바이트`);
  }
}
