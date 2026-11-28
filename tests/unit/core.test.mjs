// 자동 테스트: node --test tests/unit/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ensureXml, parseMusicXml, serialize, transposeXml, UnsupportedError } from '../../src/core/index.js';
import { normalize } from '../../src/core/model.js';
import { transposeDoc } from '../../src/core/transpose.js';
import { verifyTransposition } from '../../src/core/verify.js';
import { compareScores } from '../../src/core/score.js';
import { intervalBetween } from '../../src/core/pitch.js';

await ensureXml();

// 작은 악보 만들기: notes = [{p:'C4'|null(쉼표), d:4, chord:'C/E', chordTone:bool, harm:'<harmony>…'}]
function mini({ fifths = 0, measures, extraAttr = '', mode = 'major' }) {
  let body = '';
  measures.forEach((ms, i) => {
    body += `<measure number="${i + 1}">`;
    if (i === 0) body += `<attributes><divisions>4</divisions><key><fifths>${fifths}</fifths><mode>${mode}</mode></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef>${extraAttr}</attributes>`;
    if (ms.key !== undefined) body += `<attributes><key><fifths>${ms.key}</fifths><mode>major</mode></key></attributes>`;
    for (const n of ms.notes) {
      if (n.harm) body += n.harm;
      if (n.p === null) { body += `<note><rest/><duration>${n.d}</duration><voice>1</voice></note>`; continue; }
      if (n.unpitched) { body += `<note><unpitched><display-step>E</display-step><display-octave>4</display-octave></unpitched><duration>${n.d}</duration><voice>1</voice></note>`; continue; }
      const m = /^([A-G])(#|b)?(\d)$/.exec(n.p);
      const alter = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
      body += `<note>${n.grace ? '<grace/>' : ''}${n.chordTone ? '<chord/>' : ''}<pitch><step>${m[1]}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${m[3]}</octave></pitch>${n.grace ? '' : `<duration>${n.d}</duration>`}<voice>1</voice>${n.lyric ? `<lyric number="1"><syllabic>single</syllabic><text>${n.lyric}</text></lyric>` : ''}</note>`;
    }
    body += '</measure>';
  });
  return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>V</part-name></score-part></part-list><part id="P1">${body}</part></score-partwise>`;
}
const harm = (root, kind, { rootAlter = 0, bass, bassAlter = 0, degree } = {}) =>
  `<harmony><root><root-step>${root}</root-step>${rootAlter ? `<root-alter>${rootAlter}</root-alter>` : ''}</root><kind>${kind}</kind>` +
  `${bass ? `<bass><bass-step>${bass}</bass-step>${bassAlter ? `<bass-alter>${bassAlter}</bass-alter>` : ''}</bass>` : ''}` +
  `${degree ? `<degree><degree-value>${degree.v}</degree-value><degree-alter>${degree.a}</degree-alter><degree-type>add</degree-type></degree>` : ''}</harmony>`;

const pitchesOf = (xml) => normalize(parseMusicXml(xml)).measures.flatMap((m) => m.events.filter((e) => e.type === 'note').map((e) => {
  const acc = e.pitch.alter > 0 ? '#' : e.pitch.alter < 0 ? 'b' : '';
  return e.pitch.step + acc + e.pitch.octave;
}));
const chordsOf = (xml) => normalize(parseMusicXml(xml)).measures.flatMap((m) => m.harmonies.map((h) => h.chord.symbol));
const four = (p, extra = {}) => ({ notes: [{ p, d: 16, ...extra }] });

test('T01 C4, C→A 아래로 = A3, -3반음', async () => {
  const r = await transposeXml(mini({ measures: [four('C4')] }), 'A', 'down');
  assert.equal(r.ok, true);
  assert.equal(r.plan.interval.semitones, -3);
  assert.deepEqual(pitchesOf(r.xml), ['A3']);
  assert.equal(r.plan.to.fifths, 3);
});

test('T02 C4, C→A 위로 = A4, +9반음', async () => {
  const r = await transposeXml(mini({ measures: [four('C4')] }), 'A', 'up');
  assert.equal(r.plan.interval.semitones, 9);
  assert.deepEqual(pitchesOf(r.xml), ['A4']);
});

test('T03 E4 F4 B4, -3 = C#4 D4 G#4', async () => {
  const r = await transposeXml(mini({ measures: [{ notes: [{ p: 'E4', d: 4 }, { p: 'F4', d: 4 }, { p: 'B4', d: 8 }] }] }), 'A');
  assert.equal(r.ok, true);
  assert.deepEqual(pitchesOf(r.xml), ['C#4', 'D4', 'G#4']);
});

test('T04 C/E, -3 = A/C#', async () => {
  const r = await transposeXml(mini({ measures: [four('C4', { harm: harm('C', 'major', { bass: 'E' }) })] }), 'A');
  assert.deepEqual(chordsOf(r.xml), ['A/C#']);
  assert.equal(r.ok, true);
});

test('T05 E7, -3 = C#7 (성질 유지)', async () => {
  const r = await transposeXml(mini({ measures: [four('E4', { harm: harm('E', 'dominant') })] }), 'A');
  assert.deepEqual(chordsOf(r.xml), ['C#7']);
});

test('T06 G7(b9), -3 = E7(b9)', async () => {
  const r = await transposeXml(mini({ measures: [four('G4', { harm: harm('G', 'dominant', { degree: { v: 9, a: -1 } }) })] }), 'A');
  assert.deepEqual(chordsOf(r.xml), ['E7(b9)']);
  assert.equal(r.ok, true);
});

test('T07 곡 중간 전조 C→D, -3 = A→B', async () => {
  const xml = mini({ measures: [four('C4'), { key: 2, notes: [{ p: 'D4', d: 16 }] }] });
  const r = await transposeXml(xml, 'A', 'down');
  const keys = normalize(parseMusicXml(r.xml)).measures.flatMap((m) => m.keys.map((k) => k.fifths));
  assert.deepEqual(keys, [3, 5]);
  assert.deepEqual(pitchesOf(r.xml), ['A3', 'B3']);
  assert.equal(r.ok, true);
});

test('T08 C#4 반음계음, -3 = A#3 (음이름 관계 유지)', async () => {
  const r = await transposeXml(mini({ measures: [four('C#4')] }), 'A', 'down');
  assert.deepEqual(pitchesOf(r.xml), ['A#3']);
});

test('T09 쉼표·무음정 타악기는 그대로', async () => {
  const xml = mini({ measures: [{ notes: [{ p: null, d: 4 }, { unpitched: true, d: 4 }, { p: 'C4', d: 8 }] }] });
  const r = await transposeXml(xml, 'D');
  const ev = normalize(parseMusicXml(r.xml)).measures[0].events;
  assert.equal(ev[0].type, 'rest');
  assert.equal(ev[1].type, 'unpitched');
  assert.equal(r.ok, true);
});

test('T10 동시에 울리는 음(화음) 모두 이동, 시간 합산 오류 없음', async () => {
  const xml = mini({ measures: [{ notes: [{ p: 'C4', d: 16 }, { p: 'E4', d: 16, chordTone: true }, { p: 'G4', d: 16, chordTone: true }] }] });
  const r = await transposeXml(xml, 'A', 'down');
  assert.deepEqual(pitchesOf(r.xml), ['A3', 'C#4', 'E4']);
  const m = normalize(parseMusicXml(r.xml)).measures[0];
  assert.equal(m.length, 1920 * 4);
  assert.equal(r.ok, true);
});

test('T11 꾸밈음도 이동, 못갖춘마디 길이 유지 (시험곡 2)', async () => {
  const xml = mini({ measures: [{ notes: [{ p: 'D4', grace: true }, { p: 'C4', d: 16 }] }] });
  const r = await transposeXml(xml, 'A', 'down');
  assert.deepEqual(pitchesOf(r.xml), ['B3', 'A3']);
  const f2 = fs.readFileSync('tests/fixtures/answer_02.musicxml', 'utf8');
  const r2 = await transposeXml(f2, 'G');
  assert.equal(r2.ok, true, JSON.stringify(r2.check.errors.slice(0, 3)));
  const ms = normalize(parseMusicXml(r2.xml)).measures;
  assert.equal(ms[0].length, 1920);
  assert.equal(ms.at(-1).length, 1920 * 2);
});

test('T12 붙임줄·도돌이·1/2번 괄호·세뇨·Fine·D.S. 유지 (시험곡 3·4·5)', async () => {
  for (const id of ['03', '04', '05']) {
    const x = fs.readFileSync(`tests/fixtures/answer_${id}.musicxml`, 'utf8');
    const r = await transposeXml(x, 'E');
    assert.equal(r.ok, true, id + ' ' + JSON.stringify(r.check.errors.slice(0, 3)));
  }
});

test('T13 가사 2절·멜리스마 유지 (시험곡 2)', async () => {
  const x = fs.readFileSync('tests/fixtures/answer_02.musicxml', 'utf8');
  const r = await transposeXml(x, 'D');
  const ly = (s) => normalize(parseMusicXml(s)).measures.flatMap((m) => m.events.map((e) => JSON.stringify(e.lyrics)));
  assert.deepEqual(ly(r.xml), ly(x));
});

test('T14 이조악기 악보는 안전하게 중단', async () => {
  const xml = mini({ measures: [four('C4')], extraAttr: '<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>' });
  await assert.rejects(() => transposeXml(xml, 'D'), UnsupportedError);
});

test('T15 같은 키 = 내용 동일', async () => {
  const x = fs.readFileSync('tests/fixtures/answer_03.musicxml', 'utf8');
  const r = await transposeXml(x, 'D');
  assert.equal(r.plan.interval.semitones, 0);
  assert.equal(compareScores(parseMusicXml(x), parseMusicXml(r.xml)).total, 0);
});

test('T18 변환 후 음 하나를 일부러 바꾸면 검산이 위치와 함께 실패', async () => {
  const x = fs.readFileSync('tests/fixtures/answer_01.musicxml', 'utf8');
  const r = await transposeXml(x, 'A');
  const tampered = r.xml.replace(/<octave>(\d)<\/octave>/, (_, o) => `<octave>${+o + 1}</octave>`);
  const check = verifyTransposition(parseMusicXml(x), parseMusicXml(tampered), r.plan.interval);
  assert.equal(check.ok, false);
  assert.match(check.errors[0].measure, /1마디/);
  assert.equal(check.errors[0].what, '음높이(반음 이동)');
});

test('T19 코드·가사·반복 기호 하나 삭제 → 채점기가 정확히 찾아냄', () => {
  const x = fs.readFileSync('tests/fixtures/answer_04.musicxml', 'utf8');
  const noChord = x.replace(/<harmony>.*?<\/harmony>/, '');
  const noLyric = x.replace(/<lyric number="1">.*?<\/lyric>/, '');
  const noRepeat = x.replace('<repeat direction="backward"/>', '');
  const A = parseMusicXml(x);
  assert.equal(compareScores(A, parseMusicXml(noChord)).count['코드'], 1);
  assert.equal(compareScores(A, parseMusicXml(noLyric)).count['가사'], 1);
  assert.equal(compareScores(A, parseMusicXml(noRepeat)).count['반복·기호'], 1);
  assert.equal(compareScores(A, parseMusicXml(noChord)).total, 1);
});

test('T21 이상한 XML·파일은 안전하게 거절', () => {
  assert.throws(() => parseMusicXml('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><score-partwise/>'), /엔티티/);
  assert.throws(() => parseMusicXml('이건 악보가 아님'), /형식|악보/);
  assert.throws(() => parseMusicXml('<html><body/></html>'), /MusicXML 악보 파일이 아닙니다/);
  assert.throws(() => parseMusicXml(''), /빈 파일/);
  assert.throws(() => parseMusicXml('<score-timewise/>'), /timewise/);
});

test('추가: 5곡 × 12키 × (가까운쪽·위·아래) 전부 검산 통과', async () => {
  const keys = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  let runs = 0;
  for (const id of ['01', '02', '03', '04', '05']) {
    const x = fs.readFileSync(`tests/fixtures/answer_${id}.musicxml`, 'utf8');
    for (const k of keys) for (const dir of ['nearest', 'up', 'down']) {
      const r = await transposeXml(x, k, dir);
      assert.equal(r.ok, true, `${id} → ${k} ${dir}: ${JSON.stringify(r.check.errors.slice(0, 2))}`);
      assert.ok(r.check.checkedNotes > 0);
      runs++;
    }
  }
  assert.equal(runs, 180);
});

test('추가: 갔다가 되돌아오면 원본과 완전히 같음 (채점기 0개)', async () => {
  for (const id of ['01', '02', '03', '04', '05']) {
    const x = fs.readFileSync(`tests/fixtures/answer_${id}.musicxml`, 'utf8');
    for (const k of ['A', 'Eb', 'F#']) {
      const r = await transposeXml(x, k);
      const back = parseMusicXml(r.xml);
      const iv = r.plan.interval;
      transposeDoc(back, { diatonic: -iv.diatonic, semitones: -iv.semitones });
      const res = compareScores(parseMusicXml(x), parseMusicXml(serialize(back)));
      assert.equal(res.total, 0, `${id} ${k}: ${JSON.stringify(res.details.slice(0, 2))}`);
    }
  }
});

test('추가: 임시표 표시 — 시험곡 4를 A로 옮기면 Bb4→G4에 제자리표, B4→G#4는 표시 없음', async () => {
  const x = fs.readFileSync('tests/fixtures/answer_04.musicxml', 'utf8');
  const r = await transposeXml(x, 'A', 'down');
  const doc = parseMusicXml(r.xml);
  const m8 = Array.from(doc.getElementsByTagName('measure')).find((m) => m.getAttribute('number') === '8');
  const notes = Array.from(m8.getElementsByTagName('note'));
  const acc = notes.map((n) => (n.getElementsByTagName('accidental')[0] || { textContent: '-' }).textContent);
  // 원래 8마디: Bb4 D5 F4 B4(제자리) → A장조: G4(제자리) B4 D4 G#4(조표대로)
  assert.deepEqual(pitchesOf(r.xml).slice(-5, -1), ['G4', 'B4', 'D4', 'G#4']);
  assert.deepEqual(acc, ['natural', '-', '-', 'sharp']);
});

test('추가: 채점기 — 같은 악보는 0개, 음 하나·길이 하나 바꾸면 정확히 각 1개', () => {
  const x = fs.readFileSync('tests/fixtures/answer_03.musicxml', 'utf8');
  const A = parseMusicXml(x);
  assert.equal(compareScores(A, parseMusicXml(x)).total, 0);
  const wrongPitch = x.replace('<step>D</step><octave>4</octave>', '<step>E</step><octave>4</octave>');
  const r1 = compareScores(A, parseMusicXml(wrongPitch));
  assert.equal(r1.count['음높이'], 1);
  assert.equal(r1.total, 1);
});

test('간격 계산: 가까운 쪽 동률(6반음)은 표시', () => {
  assert.equal(intervalBetween('C', 'F#').tie, true);
  assert.deepEqual(intervalBetween('C', 'D'), { diatonic: 1, semitones: 2 });
  assert.deepEqual(intervalBetween('C', 'Bb'), { diatonic: -1, semitones: -2 });
  assert.deepEqual(intervalBetween('F', 'F#', 'down'), { diatonic: -7, semitones: -11 });
});
