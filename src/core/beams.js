// 8분·16분음표 꼬리를 박 단위로 묶기 — 그릴 때만 쓴다(저장하는 악보는 그대로).
// 이미 묶음이 있거나 성부가 여럿인(backup) 악보는 손대지 않는다.
const LEVEL = { eighth: 1, '16th': 2, '32nd': 3 };

export function addBeams(xml) {
  // G2 코드: 그리는 프로그램이 'G(2)'로 찍으므로 원래 표기대로 (그릴 때만)
  xml = xml.replace(/<harmony\b[\s\S]*?<\/harmony>/g, (h) => (/<kind>major<\/kind>/.test(h) && /<degree-value>2<\/degree-value>\s*<degree-alter>0<\/degree-alter>\s*<degree-type>add</.test(h) && h.match(/<degree>/g).length === 1
    ? h.replace('<kind>major</kind>', '<kind text="2">major</kind>').replace(/<degree>[\s\S]*?<\/degree>/, '') : h));
  if (/<beam[\s>]/.test(xml) || /<backup[\s>]/.test(xml)) return xml;
  let div = 1, beats = 4, type = 4, first = true;
  return xml.replace(/<measure\b[\s\S]*?<\/measure>/g, (m) => {
    const num = (re) => { const x = re.exec(m); return x ? +x[1] : null; };
    div = num(/<divisions>(\d+)</) || div;
    beats = num(/<beats>(\d+)</) || beats;
    type = num(/<beat-type>(\d+)</) || type;
    const NOTE = /<note\b[\s\S]*?<\/note>/g;
    const notes = [...m.matchAll(NOTE)].map((x) => {
      const s = x[0];
      const skip = /<grace\b|<chord\s*\/>/.test(s);
      return { skip, dur: skip ? 0 : +((/<duration>([\d.]+)</.exec(s) || [])[1] || 0), rest: /<rest\b/.test(s), lv: LEVEL[(/<type>([^<]+)</.exec(s) || [])[1]] || 0, beams: [] };
    });
    const full = (beats * 4 * div) / type;
    const total = notes.reduce((a, n) => a + n.dur, 0);
    // 묶는 단위: 6/8·9/8·12/8은 점4분음표, 나머지는 4분음표
    const unit = type === 8 && beats % 3 === 0 ? (3 * div) / 2 : div;
    let t = first && total < full ? full - total : 0; // 못갖춘마디는 뒤를 맞춤
    first = false;
    const groups = [];
    let cur = null;
    for (const n of notes) {
      if (n.skip) continue;
      const g = Math.floor(t / unit + 1e-6);
      if (n.rest || !n.lv) cur = null;
      else if (cur && cur.g === g) cur.list.push(n);
      else { cur = { g, list: [n] }; groups.push(cur); }
      t += n.dur;
    }
    for (const { list } of groups) {
      if (list.length < 2) continue;
      for (let lv = 1; lv <= 3; lv++) list.forEach((n, i) => {
        if (n.lv < lv) return;
        const p = i > 0 && list[i - 1].lv >= lv, x = i + 1 < list.length && list[i + 1].lv >= lv;
        n.beams.push(`<beam number="${lv}">${p && x ? 'continue' : x ? 'begin' : p ? 'end' : i ? 'backward hook' : 'forward hook'}</beam>`);
      });
    }
    let k = 0;
    return m.replace(NOTE, (s) => {
      const b = notes[k++].beams.join('');
      if (!b) return s;
      const at = s.search(/<(notations|lyric|play|listen)\b/);
      return at < 0 ? s.replace(/<\/note>$/, b + '</note>') : s.slice(0, at) + b + s.slice(at);
    });
  });
}
