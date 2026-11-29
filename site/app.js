// 찬양 스튜디오 — 첫 화면 (시험판)
// 지금 되는 것: MusicXML 올리기 → 키 바꾸기(자체 엔진 + 검산) → 화면 보기 / A4 인쇄·PDF / MusicXML 내려받기
// 곧 연결할 것: 사진·PDF 악보 읽기, 초청 로그인·공유, 수정 요청
import { transposeXml, ensureXml, parseMusicXml } from './lib/core/index.js';
import { tonicOf } from './lib/core/pitch.js';

const $ = (s) => document.querySelector(s);
const MAJOR = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR = ['A', 'Bb', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'];
const pretty = (t) => t.replace('#', '♯').replace(/b$/, '♭');
const STORE = 'ccs.songs.v1';

// ---------- 저장 (이 기기 브라우저에만 저장. 공유는 로그인 연결 후) ----------
function loadSongs() {
  try { return JSON.parse(localStorage.getItem(STORE) || '[]'); } catch { return []; }
}
function saveSongs(list) {
  try { localStorage.setItem(STORE, JSON.stringify(list)); return true; } catch { return false; }
}

// ---------- 악보 정보 ----------
function songInfo(xml) {
  const doc = parseMusicXml(xml);
  const t = (tag) => { const e = doc.getElementsByTagName(tag)[0]; return e ? e.textContent.trim() : ''; };
  const keyEl = doc.getElementsByTagName('key')[0];
  if (!keyEl) throw new Error('악보에 조표 정보가 없어 원래 키를 알 수 없습니다.');
  const fifths = +((keyEl.getElementsByTagName('fifths')[0] || {}).textContent);
  const mode = ((keyEl.getElementsByTagName('mode')[0] || {}).textContent || 'major').trim() === 'minor' ? 'minor' : 'major';
  const tonic = tonicOf(fifths, mode);
  if (!tonic) throw new Error('조표를 읽을 수 없습니다.');
  return { title: t('work-title') || t('movement-title') || '', tonic, mode };
}
const keyLabel = (tonic, mode) => `${pretty(tonic)} ${mode === 'minor' ? '단조' : '장조'}`;

// ---------- Verovio (악보 그리기) — 처음 필요할 때 한 번만 불러옴 ----------
let tkPromise = null;
function toolkit() {
  if (!tkPromise) {
    tkPromise = (async () => {
      const [{ default: createModule }, { VerovioToolkit }] = await Promise.all([
        import('./lib/verovio/verovio-module.mjs'), import('./lib/verovio/verovio.mjs')]);
      return new VerovioToolkit(await createModule());
    })();
  }
  return tkPromise;
}
const BASE = { footer: 'none', header: 'auto', lyricSize: 4.0, lyricTopMinMargin: 7.0, spacingSystem: 14, spacingStaff: 12, breaks: 'auto', svgViewBox: true, scale: 45 };
const A4 = { ...BASE, pageWidth: 2100, pageHeight: 2970, pageMarginTop: 120, pageMarginBottom: 120, pageMarginLeft: 120, pageMarginRight: 120, adjustPageHeight: false };

async function renderScreen(xml, el) {
  const tk = await toolkit();
  const w = el.clientWidth || 800;
  // 폰은 한 줄에 마디가 적게, 큰 화면은 A4와 비슷하게
  const pageWidth = Math.max(850, Math.min(2100, Math.round(w * 2.4)));
  tk.setOptions({ ...BASE, pageWidth, pageHeight: 60000, pageMarginTop: 60, pageMarginBottom: 60, pageMarginLeft: 50, pageMarginRight: 50, adjustPageHeight: true });
  if (!tk.loadData(xml)) throw new Error('악보를 그리지 못했습니다.');
  const n = tk.getPageCount();
  el.innerHTML = '';
  for (let i = 1; i <= n; i++) { const d = document.createElement('div'); d.className = 'page'; d.innerHTML = tk.renderToSVG(i); el.appendChild(d); }
}
async function renderA4(xml, el) {
  const tk = await toolkit();
  tk.setOptions(A4);
  if (!tk.loadData(xml)) throw new Error('악보를 그리지 못했습니다.');
  el.innerHTML = '';
  for (let i = 1; i <= tk.getPageCount(); i++) { const d = document.createElement('div'); d.className = 'a4'; d.innerHTML = tk.renderToSVG(i); el.appendChild(d); }
}

// ---------- 화면 전환 ----------
const busy = (on, text = '악보를 그리는 중…') => { $('#busy').hidden = !on; $('#busy-text').textContent = text; };
function show(id) { document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== id; }); window.scrollTo(0, 0); }
function msg(el, text, err = false) { el.hidden = !text; el.textContent = text || ''; el.classList.toggle('err', err); }

let samples = [];
async function loadSamples() {
  if (samples.length) return samples;
  try { samples = await (await fetch('samples/index.json')).json(); } catch { samples = []; }
  return samples;
}

async function viewHome() {
  show('view-home');
  const mine = loadSongs();
  const ul = $('#my-songs');
  ul.innerHTML = '';
  $('#my-empty').hidden = mine.length > 0;
  for (const s of mine) ul.appendChild(songLi(`#/song/u/${s.id}`, s.title, keyLabel(s.tonic, s.mode)));
  const su = $('#sample-songs');
  su.innerHTML = '';
  for (const s of await loadSamples()) su.appendChild(songLi(`#/song/s/${s.id}`, s.title, keyLabel(s.tonic, s.mode)));
}
function songLi(href, title, key) {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = href;
  const t = document.createElement('span'); t.textContent = title || '(제목 없음)';
  const k = document.createElement('span'); k.className = 'k'; k.textContent = key;
  a.append(t, k); li.appendChild(a);
  return li;
}

// ---------- 곡 보기 ----------
let current = null; // { xml, info, target, shownXml, userId }
async function viewSong(kind, id) {
  show('view-song');
  msg($('#song-msg'), '');
  $('#score').innerHTML = '';
  let xml, title, userId = null;
  try {
    if (kind === 's') {
      const s = (await loadSamples()).find((x) => x.id === id);
      if (!s) throw new Error('시험곡을 찾지 못했습니다.');
      xml = await (await fetch(`samples/${s.file}`)).text(); title = s.title;
    } else {
      const s = loadSongs().find((x) => x.id === id);
      if (!s) throw new Error('곡을 찾지 못했습니다. (다른 기기·브라우저에서 올린 곡은 아직 보이지 않습니다)');
      xml = s.xml; title = s.title; userId = s.id;
    }
    const info = songInfo(xml);
    current = { xml, info, target: info.tonic, shownXml: xml, userId };
    $('#song-title').textContent = title || info.title || '(제목 없음)';
    $('#song-key').textContent = `원래 키: ${keyLabel(info.tonic, info.mode)}`;
    $('#btn-delete').hidden = !userId;
    drawKeys();
    await redraw();
  } catch (e) {
    msg($('#song-msg'), e.message, true);
  }
}
function drawKeys() {
  const box = $('#keys');
  box.innerHTML = '';
  for (const t of current.info.mode === 'minor' ? MINOR : MAJOR) {
    const b = document.createElement('button');
    b.textContent = pretty(t) + (current.info.mode === 'minor' ? 'm' : '');
    b.classList.toggle('on', t === current.target);
    b.classList.toggle('orig', t === current.info.tonic);
    b.onclick = () => { current.target = t; drawKeys(); redraw(); };
    box.appendChild(b);
  }
}
const dir = () => (document.querySelector('input[name=dir]:checked') || {}).value || 'nearest';
document.querySelectorAll('input[name=dir]').forEach((r) => r.addEventListener('change', () => current && redraw()));

async function redraw() {
  busy(true);
  try {
    let xml = current.xml;
    msg($('#song-msg'), '');
    if (current.target !== current.info.tonic) {
      const r = await transposeXml(current.xml, current.target, dir());
      if (!r.ok) {
        // 검산에서 문제가 나오면 틀린 악보를 보여 주지 않는다
        msg($('#song-msg'), `키를 바꾼 결과를 검산했더니 맞지 않는 곳이 있어 보여 드리지 않습니다. (${(r.check.errors || []).slice(0, 2).join(' / ')})`, true);
        busy(false);
        return;
      }
      xml = r.xml;
      const iv = r.plan.interval;
      msg($('#song-msg'), `${keyLabel(current.info.tonic, current.info.mode)} → ${keyLabel(current.target, current.info.mode)} (${iv.semitones > 0 ? '높게' : iv.semitones < 0 ? '낮게' : '같은 높이'}, 검산 통과)`);
    }
    current.shownXml = xml;
    await renderScreen(xml, $('#score'));
  } catch (e) {
    msg($('#song-msg'), e.message, true);
  }
  busy(false);
}

$('#btn-print').onclick = async () => {
  if (!current) return;
  busy(true, 'A4로 준비하는 중…');
  try {
    await renderA4(current.shownXml, $('#print-area'));
    busy(false);
    setTimeout(() => window.print(), 50);
  } catch (e) { busy(false); msg($('#song-msg'), e.message, true); }
};
$('#btn-xml').onclick = () => {
  if (!current) return;
  const name = `${($('#song-title').textContent || 'score').replace(/[\\/:*?"<>|]/g, '')}_${current.target}.musicxml`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([current.shownXml], { type: 'application/vnd.recordare.musicxml+xml' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$('#btn-delete').onclick = () => {
  if (!current || !current.userId) return;
  if (!confirm('이 곡을 이 기기에서 지울까요?')) return;
  saveSongs(loadSongs().filter((s) => s.id !== current.userId));
  location.hash = '#/';
};

// ---------- 올리기 ----------
document.querySelectorAll('#view-upload input[type=file]').forEach((inp) => {
  inp.addEventListener('change', async () => {
    const f = inp.files && inp.files[0];
    inp.value = '';
    if (!f) return;
    const box = $('#up-msg');
    if (inp.dataset.kind === 'image') {
      msg(box, `"${f.name}" — 사진·PDF 악보를 읽는 기능은 지금 마지막 시험 중이라 아직 이 화면에 연결되지 않았습니다. 연결되면 여기서 바로 처리됩니다. (MusicXML 파일은 지금 바로 됩니다)`);
      return;
    }
    if (/\.mxl$/i.test(f.name)) { msg(box, '압축된 MusicXML(.mxl)은 아직 지원하지 않습니다. 악보 프로그램에서 "압축하지 않은 MusicXML(.musicxml)"로 저장해 주세요.', true); return; }
    try {
      const xml = await f.text();
      const info = songInfo(xml);
      const title = $('#up-title').value.trim() || info.title || f.name.replace(/\.[^.]+$/, '');
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const list = loadSongs();
      list.unshift({ id, title, xml, tonic: info.tonic, mode: info.mode, created: new Date().toISOString() });
      if (!saveSongs(list)) throw new Error('이 기기의 저장 공간이 부족해 저장하지 못했습니다.');
      $('#up-title').value = '';
      location.hash = `#/song/u/${id}`;
    } catch (e) {
      msg(box, e.message, true);
    }
  });
});
document.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => { location.hash = b.dataset.go; }; });

// ---------- 주소(#) 따라 화면 열기 ----------
async function route() {
  const h = location.hash || '#/';
  let m;
  if (h === '#/upload') { show('view-upload'); msg($('#up-msg'), ''); }
  else if ((m = h.match(/^#\/song\/(s|u)\/([\w-]+)$/))) await viewSong(m[1], m[2]);
  else await viewHome();
}
await ensureXml();
window.addEventListener('hashchange', route);
route();
