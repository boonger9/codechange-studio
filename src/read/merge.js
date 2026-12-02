// 합치기: 음표·박자·붙임줄·조표 = 악보 인식 프로그램(homr) / 가사·코드·글자 기호 = AI
// 2026-11-29 후보 비교 결과에 근거: homr는 망가뜨린 시험지 15장에서도 음높이·박자 0오류, AI(가벼운 모델)는 가사·코드 이름 0오류.
import { durTicks } from './sheetjson.js';

const isNote = (it) => it && it.pos !== undefined;
const isEvent = (it) => it && (it.pos !== undefined || it.rest !== undefined);

function onsets(items) {
  const out = [];
  let t = 0;
  for (const it of items) {
    if (!isEvent(it)) continue;
    out.push({ it, t });
    t += durTicks(it.rest || it.dur).d;
  }
  return { list: out, total: t };
}

/** AI 마디 안 코드들을 [{t, chord}]로 (코드 다음 음표의 시작 박) */
function chordsWithOnset(items) {
  const res = [];
  let t = 0;
  let pending = [];
  for (const it of items) {
    if (it.chord !== undefined) { pending.push({ chord: it.chord, syl: it.syl }); continue; }
    if (!isEvent(it)) continue;
    for (const c of pending) res.push({ t, ...c });
    pending = [];
    t += durTicks(it.rest || it.dur).d;
  }
  for (const c of pending) res.push({ t, ...c, dangling: true });
  return res;
}

/** 가사가 붙는 음 = 쉼표가 아니고 붙임줄로 이어받은 음이 아닌 것 */
function lyricSlots(items, prevTieOpen) {
  const slots = [];
  let tieOpen = prevTieOpen;
  for (const it of items) {
    if (!isEvent(it)) continue;
    if (!isNote(it)) { tieOpen = false; continue; }
    if (!tieOpen) slots.push(it);
    tieOpen = !!it.tie;
  }
  return { slots, tieOpen };
}

const measureLen = (m) => onsets(m.items || []).total;

/** 마디 정렬: 개수가 같으면 그대로, 다르면 길이·음표 수로 정렬 */
function alignMeasures(A, B) {
  if (A.length === B.length) return A.map((_, i) => [i, i]);
  const sig = (m) => `${measureLen(m)}|${(m.items || []).filter(isNote).length}`;
  const n = A.length, k = B.length;
  const D = Array.from({ length: n + 1 }, (_, i) => Array(k + 1).fill(0).map((__, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= k; j++) {
    D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (sig(A[i - 1]) === sig(B[j - 1]) ? 0 : 0.6));
  }
  const pairs = [];
  let i = n, j = k;
  while (i > 0 && j > 0) {
    const sub = D[i - 1][j - 1] + (sig(A[i - 1]) === sig(B[j - 1]) ? 0 : 0.6);
    if (D[i][j] === sub) { pairs.push([i - 1, j - 1]); i--; j--; }
    else if (D[i][j] === D[i - 1][j] + 1) i--;
    else j--;
  }
  return pairs.reverse();
}

/**
 * @param {object} omr  musicXmlToSheet(homr 결과)
 * @param {object} ai   AI 줄별 읽기 결과를 이은 시트 {keySignature,time,measures}
 * @returns {{sheet, suspects: Array<{index, why}>, notes: string[]}}
 */
export function mergeSheets(omr, ai) {
  const suspects = [];
  const notes = [];
  const out = structuredClone(omr);
  out.title = ai.title || '';
  // 조표·박자표: 음표 프로그램 기준, AI와 다르면 기록
  const ks = (x) => (x ? `${x.sharps || 0}/${x.flats || 0}` : '?');
  // 실제 책 악보 사진에서 homr가 조표(샵 4개)를 통째로 놓치는 일이 있었다(2026-12-02).
  // AI가 여러 줄에서 같은 조표를 읽었으면 AI 쪽을 따른다 (음표는 '오선 위치'로 저장돼 있어 조표만 바꾸면 음높이가 맞춰짐)
  const votes = (ai.keyVotes || (ai.keySignature ? [ai.keySignature] : [])).map(ks);
  const top = votes.length ? votes.sort((a, b) => votes.filter((v) => v === b).length - votes.filter((v) => v === a).length)[0] : null;
  const agree = top ? votes.filter((v) => v === top).length : 0;
  if (top && top !== ks(omr.keySignature)) {
    if (agree >= Math.max(1, Math.ceil(votes.length * 0.6))) {
      const [sh, fl] = top.split('/').map(Number);
      out.keySignature = { sharps: sh, flats: fl };
      notes.push(`조표 AI 기준으로 바꿈 (음표 프로그램 ${ks(omr.keySignature)} → AI ${top}, ${agree}/${votes.length}줄 일치)`);
    } else notes.push(`조표 불일치 (음표 프로그램 ${ks(omr.keySignature)}, AI ${votes.join(',')})`);
  }
  // 박자표: 길이가 같은 표기(2/2 ↔ 4/4)는 AI가 본 표기로
  if (ai.time && ai.time !== omr.time) {
    const len = (t) => { const [b, u] = String(t).split('/').map(Number); return (b * 4) / u; };
    if (len(ai.time) === len(omr.time)) { out.time = ai.time; notes.push(`박자표 표기 AI 기준 (${omr.time} → ${ai.time})`); }
    else notes.push(`박자표 불일치 (음표 프로그램 ${omr.time}, AI ${ai.time})`);
  }
  if ((ai.measures || []).length !== out.measures.length) notes.push(`마디 수 불일치 (음표 프로그램 ${out.measures.length}, AI ${(ai.measures || []).length}) — 정렬해서 합침`);

  const pairs = alignMeasures(out.measures, ai.measures || []);
  const matched = new Set(pairs.map(([o]) => o));
  out.measures.forEach((_, i) => { if (!matched.has(i)) suspects.push({ index: i, why: 'AI가 읽은 마디와 짝을 찾지 못함 (가사·코드 없음)' }); });

  // 원래 음표 쪽 가사·코드 비우기
  for (const m of out.measures) {
    m.items = m.items.filter((it) => it.chord === undefined);
    for (const it of m.items) if (isNote(it)) it.lyrics = [];
  }

  let tieO = false, tieA = false;
  const tieStateO = [], tieStateA = [];
  out.measures.forEach((m) => { tieStateO.push(tieO); tieO = lyricSlots(m.items, tieO).tieOpen; });
  (ai.measures || []).forEach((m) => { tieStateA.push(tieA); tieA = lyricSlots(m.items || [], tieA).tieOpen; });

  const [beats, beatType] = String(out.time || ai.time || '4/4').split('/').map(Number);
  const full = (beats * 4 * 24) / beatType;
  const lastIdx = out.measures.length - 1;
  for (const [oi, ai_] of pairs) {
    const om = out.measures[oi];
    const am = ai.measures[ai_];
    // 1) 박자 길이 비교 (음표 수·길이가 다르면 의심)
    const oNotes = om.items.filter(isNote).length;
    const aNotes = (am.items || []).filter(isNote).length;
    const oLen = measureLen(om), aLen = measureLen(am);
    if (oLen !== aLen || oNotes !== aNotes) {
      // 복구: 음표 프로그램 쪽 마디 박자가 틀리고(못갖춘마디 제외) AI 쪽은 맞으면 → 이 마디는 AI 읽기로 바꿔 끼움
      const edge = oi === 0 || oi === lastIdx;
      if (!edge && oLen !== full && aLen === full) {
        om.items = structuredClone((am.items || []).filter((it) => it.chord === undefined));
        for (const it of om.items) if (isNote(it)) it.lyrics = [];
        suspects.push({ index: oi, why: `음표 프로그램이 이 마디 박자를 틀리게 읽어 AI 읽기로 대체 (${oNotes}개→${aNotes}개)`, replaced: true });
      } else {
        suspects.push({ index: oi, why: `음표 프로그램과 AI의 음표 수·길이가 다름 (${oNotes}개/${aNotes}개)` });
      }
    }
    // 2) 가사: 가사 자리 순서대로
    const oSlots = lyricSlots(om.items, tieStateO[oi]).slots;
    const aSlots = lyricSlots(am.items || [], tieStateA[ai_]).slots;
    if (oSlots.length !== aSlots.length && aSlots.some((x) => (x.lyrics || []).some(Boolean))) {
      suspects.push({ index: oi, why: `가사 자리 수가 다름 (${oSlots.length}/${aSlots.length})` });
    }
    oSlots.forEach((it, k) => { if (aSlots[k]) it.lyrics = [...(aSlots[k].lyrics || [])]; });
    // 3) 코드: AI에서 코드가 시작하는 박을 구해, 같은 박에 시작하는 음표(없으면 가장 가까운 앞 음표) 앞에 넣기
    const ch = chordsWithOnset(am.items || []);
    const on = onsets(om.items).list;
    const inserts = [];
    let cursor = 0; // 가사 글자로 찾을 때 앞에서부터 차례로
    for (const c of ch) {
      // 1순위: 코드 아래 가사 글자로 찾기 (AI가 가사는 정확히 읽음)
      if (c.syl) {
        const k = oSlots.findIndex((it, idx) => idx >= cursor && (it.lyrics || [])[0] === c.syl);
        if (k >= 0) { inserts.push({ before: oSlots[k], chord: c.chord }); cursor = k + 1; continue; }
      }
      // 2순위: 박 위치로 찾기
      let target = on.find((x) => x.t === c.t);
      if (!target) {
        target = [...on].reverse().find((x) => x.t <= c.t) || on[0];
        suspects.push({ index: oi, why: `코드 ${c.chord} 자리를 정확히 못 찾음` });
      }
      if (target) inserts.push({ before: target.it, chord: c.chord });
    }
    const items = [];
    for (const it of om.items) {
      for (const ins of inserts.filter((x) => x.before === it)) items.push({ chord: ins.chord });
      items.push(it);
    }
    om.items = items;
    // 4) 글자 기호·반복: 글자(Fine, D.S.)·세뇨·코다·1/2번 괄호·끝 세로줄은 AI, 도돌이표는 둘 중 하나라도 보이면
    om.texts = [...(am.texts || [])];
    om.segno = !!am.segno || !!om.segno;
    om.coda = !!am.coda || !!om.coda;
    om.ending = am.ending || om.ending || null;
    om.repeatStart = !!(am.repeatStart || om.repeatStart);
    om.repeatEnd = !!(am.repeatEnd || om.repeatEnd);
    // 끝 세로줄: 줄(시스템)의 마지막 마디에 있는 '끝/겹세로줄'은 줄바꿈을 잘못 본 경우가 많음
    //  → 곡의 마지막 마디이거나, Fine이 함께 있거나, 도돌이표가 있을 때만 인정
    const hasFine = (om.texts || []).some((t) => /^fine$/i.test(String(t).trim()));
    const isLast = oi === lastIdx;
    const sysEnd = am._sysEnd === true || om._sysEnd === true;
    const want = am.barEnd && am.barEnd !== 'normal' ? am.barEnd : (om.barEnd || 'normal');
    om.barEnd = isLast ? 'final' : (want !== 'normal' && (!sysEnd || hasFine)) ? want : 'normal';
    if (!!am.repeatEnd !== !!om.repeatEnd || !!am.repeatStart !== !!om.repeatStart) {
      notes.push(`${oi + 1}번째 마디 도돌이표 판단이 서로 다름`);
    }
  }
  return { sheet: out, suspects, notes, pairs };
}
