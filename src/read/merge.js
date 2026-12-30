// 합치기: 음표·박자·붙임줄·조표 = 악보 인식 프로그램(homr) / 가사·코드·글자 기호 = AI
// 2026-11-29 후보 비교 결과에 근거: homr는 망가뜨린 시험지 15장에서도 음높이·박자 0오류, AI(가벼운 모델)는 가사·코드 이름 0오류.
import { parseChordSymbol } from '../core/chord.js';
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
const STEPS = 'CDEFGAB';
const stepIdx = (pos) => { const m = /^([A-G])(-?\d)$/.exec(pos || ''); return m ? STEPS.indexOf(m[1]) + 7 * +m[2] : null; };
const fromIdx = (k) => STEPS[((k % 7) + 7) % 7] + Math.floor(k / 7);

/**
 * 오선 위치 어긋남 바로잡기: 음표 프로그램이 장식 음자리표 등으로 오선을 잘못 잡으면
 * 한 줄의 모든 음이 같은 칸 수만큼 밀린다(실제 책 사진에서 3도 낮게, 2026-12-04).
 * 짝지은 마디에서 음표 수가 같은 것끼리 AI와 칸 차이를 모아, 대부분 같은 차이면 그 줄 전체를 옮긴다.
 */
function correctStaffOffset(out, ai, pairs, notes) {
  const sysOf = [];
  let k = 0;
  out.measures.forEach((m, i) => { sysOf[i] = k; if (m._sysEnd) k++; });
  const diffs = new Map(); // 줄 → 칸 차이들
  for (const [oi, a] of pairs) {
    const on = out.measures[oi].items.filter(isNote), an = ((ai.measures[a] || {}).items || []).filter(isNote);
    if (!on.length || on.length !== an.length) continue;
    on.forEach((n, j) => {
      const d1 = stepIdx(n.pos), d2 = stepIdx(an[j].pos);
      if (d1 === null || d2 === null) return;
      if (!diffs.has(sysOf[oi])) diffs.set(sysOf[oi], []);
      diffs.get(sysOf[oi]).push(d2 - d1);
    });
  }
  const all = [...diffs.values()].flat();
  const mode = (arr) => { const c = new Map(); for (const v of arr) c.set(v, (c.get(v) || 0) + 1); return [...c.entries()].sort((x, y) => y[1] - x[1])[0] || [0, 0]; };
  for (const [sys, arr] of diffs) {
    let [shift, cnt] = mode(arr);
    // 이 줄 표본이 적으면 곡 전체 경향을 씀
    if (arr.length < 6) { const [gs, gc] = mode(all); if (gc >= 8 && gc >= all.length * 0.6) { shift = gs; cnt = arr.filter((v) => v === gs).length; } else continue; }
    else if (cnt < arr.length * 0.6) continue;
    if (!shift || Math.abs(shift) > 8) continue;
    out.measures.forEach((m, i) => {
      if (sysOf[i] !== sys) return;
      for (const it of m.items) if (isNote(it)) { const d = stepIdx(it.pos); if (d !== null) it.pos = fromIdx(d + shift); }
    });
    notes.push(`${sys + 1}번째 줄 음 위치를 ${shift > 0 ? '+' : ''}${shift}칸 바로잡음 (AI와 ${cnt}/${arr.length}음 일치하는 차이)`);
  }
}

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
    else {
      // 음표 프로그램이 읽은 마디 길이가 어느 박자표에 더 많이 맞는지 보고 고름 (박자표 글자만 잘못 읽는 일이 있음)
      const fits = (t) => out.measures.filter((m) => measureLen(m) === (len(t) * 24)).length;
      if (fits(ai.time) > fits(omr.time)) { out.time = ai.time; notes.push(`박자표 AI 기준 (${omr.time} → ${ai.time}, 마디 길이 ${fits(ai.time)}개 일치)`); }
      else notes.push(`박자표 불일치 (음표 프로그램 ${omr.time}, AI ${ai.time})`);
    }
  }
  if ((ai.measures || []).length !== out.measures.length) notes.push(`마디 수 불일치 (음표 프로그램 ${out.measures.length}, AI ${(ai.measures || []).length}) — 정렬해서 합침`);

  // 맨 앞의 '쉼표만 있는 마디'를 AI가 안 읽었으면 음표 프로그램의 착각(장식 음자리표 등) → 지움
  const allRest = (m) => m && m.items.length && m.items.every((it) => it.rest !== undefined || it.chord !== undefined);
  const firstAi = (ai.measures || [])[0];
  if (out.measures.length > 1 && allRest(out.measures[0]) && firstAi && (firstAi.items || []).some(isNote)) {
    out.measures.shift();
    notes.push('맨 앞 쉼표 마디를 지움 (AI 읽기에 없음)');
  }
  const pairs = alignMeasures(out.measures, ai.measures || []);
  correctStaffOffset(out, ai, pairs, notes);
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
  let full = (beats * 4 * 24) / beatType;
  let curBar = full;
  const fulls = out.measures.map((m) => { if (m.time) { const [b, u] = m.time.split('/').map(Number); curBar = (b * 4 * 24) / u; } return curBar; });
  const lastIdx = out.measures.length - 1;
  for (const [oi, ai_] of pairs) {
    full = fulls[oi];
    const om = out.measures[oi];
    const am = ai.measures[ai_];
    // 1) 박자 길이 비교 (음표 수·길이가 다르면 의심)
    const oNotes = om.items.filter(isNote).length;
    const aNotes = (am.items || []).filter(isNote).length;
    const oLen = measureLen(om), aLen = measureLen(am);
    // 줄이 바뀌며 갈라진 마디(3.5박 + 0.5박)와 못갖춘마디를 채우는 끝 마디는 짧은 것이 맞음 (2026-12-26 드라이브 악보)
    const nextM = out.measures[oi + 1], prevM = out.measures[oi - 1];
    const splitBar = oLen < full && ((nextM && oLen + measureLen(nextM) === full) || (prevM && oLen + measureLen(prevM) === full) || (!nextM && oLen + measureLen(out.measures[0]) === full));
    if (!splitBar && (oLen !== aLen || oNotes !== aNotes)) {
      // 복구: 음표 프로그램 쪽 마디 박자가 틀리고(못갖춘마디 제외) AI 쪽은 맞으면 → 이 마디는 AI 읽기로 바꿔 끼움
      const edge = oi === 0 || oi === lastIdx;
      // AI 마디가 정말 같은 마디인지(음높이가 비슷한지) 확인 — 마디 짝이 밀렸으면 엉뚱한 음으로 바뀜 (사진 5번, 2026-12-04)
      const oi_ = om.items.filter(isNote).map((n) => stepIdx(n.pos)), ai_s = (am.items || []).filter(isNote).map((n) => stepIdx(n.pos));
      const lcs = (() => { const D = Array.from({ length: oi_.length + 1 }, () => new Array(ai_s.length + 1).fill(0)); for (let x = 1; x <= oi_.length; x++) for (let y = 1; y <= ai_s.length; y++) D[x][y] = oi_[x - 1] === ai_s[y - 1] ? D[x - 1][y - 1] + 1 : Math.max(D[x - 1][y], D[x][y - 1]); return D[oi_.length][ai_s.length]; })();
      const similar = lcs >= Math.ceil(Math.min(oi_.length, ai_s.length) * 0.75);
      if (!edge && oLen !== full && aLen === full && similar) {
        om.items = structuredClone((am.items || []).filter((it) => it.chord === undefined));
        for (const it of om.items) if (isNote(it)) it.lyrics = [];
        suspects.push({ index: oi, why: `음표 프로그램이 이 마디 박자를 틀리게 읽어 AI 읽기로 대체 (${oNotes}개→${aNotes}개)`, replaced: true });
      } else if (oLen !== full && aLen === full && Math.abs((ai.measures || []).length - out.measures.length) <= 1 && (() => {
        // 길이만 옮겨 심기: 음·쉼표 순서가 똑같으면 AI의 길이 + 음표 프로그램의 음높이
        // (2026-12-09 열어주소서: homr는 음높이가 맞고 점4분음표를 4분으로, AI는 길이가 맞고 음높이가 3도 틀림)
        const oSeq = om.items.filter((it) => it.chord === undefined), aSeq = (am.items || []).filter((it) => it.chord === undefined);
        return oSeq.length === aSeq.length && oSeq.every((it, k) => isNote(it) === isNote(aSeq[k]));
      })()) {
        const oSeq = om.items.filter((it) => it.chord === undefined), aSeq = (am.items || []).filter((it) => it.chord === undefined);
        oSeq.forEach((it, k) => { if (isNote(it)) it.dur = aSeq[k].dur; else it.rest = aSeq[k].rest; });
        suspects.push({ index: oi, why: '음표 프로그램이 이 마디 길이를 틀리게 읽어 AI의 길이로 바꿈(음높이는 그대로)', replaced: true });
      } else {
        suspects.push({ index: oi, why: `음표 프로그램과 AI의 음표 수·길이가 다름 (${oNotes}개/${aNotes}개)` });
      }
    }
    // 1-1b) 음표 프로그램이 놓친 임시표: 리듬이 같은 마디에서 AI가 임시표를 봤고, 그 음이 바로 그 자리 코드의 구성음이 될 때만
    //       (2026-12-25 열어주소서 8마디: C+7 위의 G#)
    {
      const KIND = { augmented: [0, 4, 8], 'augmented-seventh': [0, 4, 8, 10], major: [0, 4, 7], minor: [0, 3, 7], dominant: [0, 4, 7, 10], 'major-seventh': [0, 4, 7, 11], 'minor-seventh': [0, 3, 7, 10], diminished: [0, 3, 6], 'diminished-seventh': [0, 3, 6, 9], 'half-diminished': [0, 3, 6, 10] };
      const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
      const oN = om.items.filter(isNote), aN = (am.items || []).filter(isNote);
      if (oN.length === aN.length && oN.every((n, k) => n.dur === aN[k].dur)) {
        let k = -1, tones = null;
        for (const it of am.items || []) {
          if (it.chord !== undefined) { try { const c = parseChordSymbol(it.chord); tones = KIND[c.kind] ? KIND[c.kind].map((x) => (x + PC[c.root.step] + c.root.alter + 12) % 12) : null; } catch { tones = null; } continue; }
          if (!isNote(it)) continue;
          k++;
          const acc = { '#': 1, b: -1 }[it.acc];
          if (!acc || oN[k].acc || !tones) continue;
          const pc = PC[oN[k].pos[0]];
          if (tones.includes((pc + acc + 12) % 12) && !tones.includes(pc)) { oN[k].acc = it.acc; oN[k - 1] && oN[k - 1].pos === oN[k].pos && (oN[k - 1].tie = false); notes.push(`${oi + 1}번째 마디: AI가 본 임시표 ${it.acc}를 넣음 (${it.pos}, 코드음)`); }
        }
      }
    }
    // 1-2) 붙임줄 바로잡기: 음표가 같은데 음표 프로그램만 붙임줄을 보고, AI는 붙임줄 없이 다음 음에 가사를 적었으면
    //      붙임줄이 아님(이음줄·잡티) — 붙임줄 끝 음에는 새 가사가 올 수 없다 (2026-12-05 임재 10마디)
    {
      const oN = om.items.filter(isNote), aN = (am.items || []).filter(isNote);
      // 리듬이 달라도, 음 수가 같고 다른 붙임줄은 모두 일치하며 homr에만 하나 더 있으면 같은 판단 (임재 10마디)
      const extraTies = oN.length === aN.length ? oN.filter((n, k) => !!n.tie && !aN[k].tie).length : 9;
      const aiOnlyTies = oN.length === aN.length ? oN.filter((n, k) => !n.tie && !!aN[k].tie).length : 9;
      const sharedTies = oN.length === aN.length ? oN.filter((n, k) => !!n.tie && !!aN[k].tie).length : 0;
      if (oN.length === aN.length && (oN.every((n, k) => n.dur === aN[k].dur) || (extraTies === 1 && aiOnlyTies === 0 && sharedTies >= 1))) {
        for (let k = 0; k + 1 < oN.length; k++) {
          if (oN[k].tie && !aN[k].tie && ((aN[k + 1].lyrics || []).some((x) => String(x || '').trim()))) {
            oN[k].tie = false;
            notes.push(`${oi + 1}번째 마디: AI 읽기(가사 있음)에 따라 붙임줄 지움`);
          }
        }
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
    om._endingHomrOnly = !am.ending && !!om.ending;
    om.ending = am.ending || om.ending || null;
    om.repeatStart = !!(am.repeatStart || om.repeatStart);
    om.repeatEnd = !!(am.repeatEnd || om.repeatEnd);
    // 끝 세로줄: 줄(시스템)의 마지막 마디에 있는 '끝/겹세로줄'은 줄바꿈을 잘못 본 경우가 많음
    //  → 곡의 마지막 마디이거나, Fine이 함께 있거나, 도돌이표가 있을 때만 인정
    const hasFine = (om.texts || []).some((t) => /^fine$/i.test(String(t).trim()));
    const isLast = oi === lastIdx;
    const sysEnd = am._sysEnd === true || om._sysEnd === true;
    // 줄 끝의 겹세로줄은 다음 마디에서 박자표가 바뀌거나 새 구역(Verse·Chorus…)이 시작될 때만 인정
    const nextA = ai.measures[ai.measures.indexOf(am) + 1], nextO = out.measures[oi + 1];
    const newPart = !!(nextO && nextO.time) || !!om.time || [...((nextA && nextA.texts) || []), ...((nextO && nextO.texts) || [])].some((t) => /^\W*(intro|verse|chorus|bridge|interlude|outro|ending|tag|pre-?chorus)\b/i.test(String(t).trim()));
    const want = am.barEnd && am.barEnd !== 'normal' ? am.barEnd : (om.barEnd || 'normal');
    om.barEnd = isLast ? 'final' : (want !== 'normal' && (!sysEnd || hasFine || (want === 'double' && newPart))) ? want : 'normal';
    if (!!am.repeatEnd !== !!om.repeatEnd || !!am.repeatStart !== !!om.repeatStart) {
      notes.push(`${oi + 1}번째 마디 도돌이표 판단이 서로 다름`);
    }
  }
  // 짝을 못 찾은 AI 마디의 구역 이름(Verse·Chorus…)은 바로 뒤 짝 있는 마디로 옮겨 살림
  const paired = new Map(pairs.map(([o, x]) => [x, o]));
  ai.measures.forEach((am, x) => {
    if (paired.has(x)) return;
    const labels = (am.texts || []).filter((t) => /^(intro|verse|chorus|bridge|interlude|outro|ending|tag|pre-?chorus)\b/i.test(String(t).trim()));
    let k = x + 1;
    while (k < ai.measures.length && !paired.has(k)) k++;
    if (labels.length && paired.has(k)) { const om = out.measures[paired.get(k)]; om.texts = [...new Set([...labels, ...(om.texts || [])])]; }
  });
  // 음표 프로그램만 본 1·2번 괄호는 도돌이표나 다른 번호 괄호가 이어질 때만 인정 (2026-12-25 열어주소서 9마디 헛 괄호)
  out.measures.forEach((m, i) => {
    if (m._endingHomrOnly) {
      let j = i;
      while (j + 1 < out.measures.length && out.measures[j + 1].ending === m.ending) j++;
      const next = out.measures[j + 1], prev = out.measures[i - 1];
      const ok = out.measures.slice(i, j + 1).some((x) => x.repeatEnd) || (next && next.ending) || (prev && prev.ending);
      if (!ok) { notes.push(`${i + 1}번째 마디: 도돌이표 없는 ${m.ending}번 괄호 지움`); for (let k = i; k <= j; k++) if (out.measures[k]._endingHomrOnly) out.measures[k].ending = null; }
    }
  });
  for (const m of out.measures) delete m._endingHomrOnly;
  return { sheet: out, suspects, notes, pairs };
}
