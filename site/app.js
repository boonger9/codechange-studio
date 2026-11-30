// 찬양 스튜디오 (시험판)
// 되는 것: 구글 로그인 + 초청 명단, 곡 공유(Firestore), MusicXML 올리기, 키 바꾸기(자체 엔진 + 검산),
//          화면 보기, A4 인쇄·PDF, MusicXML 내려받기, 초청 관리(관리자)
// 곧 연결할 것: 사진·PDF 악보 읽기, 찬양팀 링크, 수정 요청
import { transposeXml, ensureXml, parseMusicXml } from './lib/core/index.js';
import { tonicOf } from './lib/core/pitch.js';
import { firebaseConfig } from './firebase-config.js';
import * as fb from './lib/fb.js';

const $ = (s) => document.querySelector(s);
const MAJOR = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR = ['A', 'Bb', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'];
const ADMIN = 'boonger235@gmail.com';
const pretty = (t) => t.replace('#', '♯').replace(/b$/, '♭');
const keyLabel = (tonic, mode) => `${pretty(tonic)} ${mode === 'minor' ? '단조' : '장조'}`;

// ---------- Firebase ----------
const app = fb.initializeApp(firebaseConfig);
const auth = fb.getAuth(app);
let db;
try { db = fb.initializeFirestore(app, { localCache: fb.persistentLocalCache() }); } // 예배 중 인터넷이 끊겨도 본 곡은 열림
catch { db = fb.initializeFirestore(app, {}); }

const state = { user: null, member: false, admin: false, songs: [], unsub: null, ready: false };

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

// ---------- Verovio (악보 그리기) ----------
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
  const pageWidth = Math.max(850, Math.min(2100, Math.round(w * 2.4)));
  tk.setOptions({ ...BASE, pageWidth, pageHeight: 60000, pageMarginTop: 60, pageMarginBottom: 60, pageMarginLeft: 50, pageMarginRight: 50, adjustPageHeight: true });
  if (!tk.loadData(xml)) throw new Error('악보를 그리지 못했습니다.');
  el.innerHTML = '';
  for (let i = 1; i <= tk.getPageCount(); i++) { const d = document.createElement('div'); d.className = 'page'; d.innerHTML = tk.renderToSVG(i); el.appendChild(d); }
}
async function renderA4(xml, el) {
  const tk = await toolkit();
  tk.setOptions(A4);
  if (!tk.loadData(xml)) throw new Error('악보를 그리지 못했습니다.');
  el.innerHTML = '';
  for (let i = 1; i <= tk.getPageCount(); i++) { const d = document.createElement('div'); d.className = 'a4'; d.innerHTML = tk.renderToSVG(i); el.appendChild(d); }
}

// ---------- 공통 ----------
const busy = (on, text = '악보를 그리는 중…') => { $('#busy').hidden = !on; $('#busy-text').textContent = text; };
function show(id) { document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== id; }); window.scrollTo(0, 0); }
function msg(el, text, err = false) { el.hidden = !text; el.textContent = text || ''; el.classList.toggle('err', err); }
function li(href, title, right, sub) {
  const l = document.createElement('li');
  const a = document.createElement('a');
  a.href = href;
  const t = document.createElement('span');
  t.textContent = title || '(제목 없음)';
  if (sub) { const s = document.createElement('div'); s.className = 'by'; s.textContent = sub; t.appendChild(s); }
  const k = document.createElement('span'); k.className = 'k'; k.textContent = right;
  a.append(t, k); l.appendChild(a);
  return l;
}
const friendly = (e) => {
  const c = (e && e.code) || '';
  if (c.includes('permission-denied')) return '권한이 없습니다. 초청된 계정인지 확인해 주세요.';
  if (c.includes('unavailable') || c.includes('network')) return '인터넷 연결을 확인해 주세요.';
  if (c.includes('popup-closed') || c.includes('cancelled-popup')) return '로그인 창이 닫혔습니다. 다시 눌러 주세요.';
  if (c.includes('unauthorized-domain')) return '이 주소에서는 로그인이 허용되지 않았습니다. (Firebase 승인된 도메인 확인 필요)';
  return (e && e.message) || String(e);
};

// ---------- 로그인 ----------
$('#btn-login').onclick = async () => {
  const p = new fb.GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  $('#login-msg').textContent = '';
  try { await fb.signInWithPopup(auth, p); }
  catch (e) {
    if (String(e.code).includes('popup-blocked')) { await fb.signInWithRedirect(auth, p); return; }
    $('#login-msg').textContent = friendly(e);
  }
};
$('#btn-switch').onclick = async () => { await fb.signOut(auth); $('#btn-login').click(); };
$('#btn-logout').onclick = async () => { await fb.signOut(auth); location.hash = '#/'; };
fb.getRedirectResult(auth).catch((e) => { $('#login-msg').textContent = friendly(e); });

fb.onAuthStateChanged(auth, async (user) => {
  if (state.unsub) { state.unsub(); state.unsub = null; }
  state.user = user; state.member = false; state.admin = false; state.songs = [];
  $('#me').hidden = !user;
  $('#me-email').textContent = user ? user.email : '';
  if (user) {
    state.admin = (user.email || '').toLowerCase() === ADMIN && user.emailVerified;
    // 초청 확인: 곡 목록을 읽을 수 있으면 초청된 사람 (목록은 실시간으로 갱신)
    try {
      const q = fb.query(fb.collection(db, 'songs'), fb.orderBy('createdAt', 'desc'));
      await new Promise((resolve, reject) => {
        state.unsub = fb.onSnapshot(q, (snap) => {
          state.songs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          state.member = true;
          if (!location.hash || location.hash === '#/') drawHome();
          resolve();
        }, reject);
      });
    } catch (e) {
      state.member = false;
      if (!String(e.code).includes('permission-denied')) console.warn(e);
    }
  }
  state.ready = true;
  route();
});

// ---------- 첫 화면 ----------
let samples = [];
async function loadSamples() {
  if (samples.length) return samples;
  try { samples = await (await fetch('samples/index.json')).json(); } catch { samples = []; }
  return samples;
}
function drawHome() {
  const u = state.user;
  $('#login-box').hidden = !!u || !state.ready;
  $('#denied-box').hidden = !(u && !state.member);
  $('#denied-email').textContent = u ? u.email : '';
  $('#member-box').hidden = !(u && state.member);
  $('#admin-links').hidden = !state.admin;
  const ul = $('#my-songs');
  ul.innerHTML = '';
  for (const s of state.songs) ul.appendChild(li(`#/song/f/${s.id}`, s.title, keyLabel(s.tonic, s.mode), s.createdBy ? s.createdBy.split('@')[0] : ''));
  $('#my-empty').hidden = state.songs.length > 0;
  $('#song-count').textContent = state.songs.length ? `${state.songs.length}곡` : '';
}
async function viewHome() {
  show('view-home');
  drawHome();
  const su = $('#sample-songs');
  su.innerHTML = '';
  for (const s of await loadSamples()) su.appendChild(li(`#/song/s/${s.id}`, s.title, keyLabel(s.tonic, s.mode)));
}

// ---------- 초청 관리 ----------
async function viewInvite() {
  show('view-invite');
  msg($('#inv-msg'), '');
  $('#inv-list').innerHTML = '';
  if (!state.admin) { msg($('#inv-msg'), '목사님(관리자) 계정만 쓸 수 있는 화면입니다.', true); return; }
  try {
    const snap = await fb.getDoc(fb.doc(db, 'access/members'));
    drawInvites(snap.exists() ? snap.data().emails || [] : []);
  } catch (e) { msg($('#inv-msg'), friendly(e), true); }
}
function drawInvites(emails) {
  const ul = $('#inv-list');
  ul.innerHTML = '';
  const me = document.createElement('li'); me.className = 'inv';
  const a = document.createElement('span'); a.textContent = ADMIN;
  const k = document.createElement('span'); k.className = 'k'; k.textContent = '관리자';
  me.append(a, k); ul.appendChild(me);
  for (const e of emails) {
    const l = document.createElement('li'); l.className = 'inv';
    const t = document.createElement('span'); t.textContent = e;
    const b = document.createElement('button'); b.className = 'danger'; b.textContent = '초청 취소';
    b.onclick = async () => {
      if (!confirm(`${e} 님의 초청을 취소할까요?`)) return;
      try { await fb.setDoc(fb.doc(db, 'access/members'), { emails: fb.arrayRemove(e), updatedAt: fb.serverTimestamp() }, { merge: true }); await viewInvite(); }
      catch (er) { msg($('#inv-msg'), friendly(er), true); }
    };
    l.append(t, b); ul.appendChild(l);
  }
}
$('#btn-inv-add').onclick = async () => {
  const e = $('#inv-email').value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { msg($('#inv-msg'), '메일 주소를 정확히 적어 주세요. (예: leader@gmail.com)', true); return; }
  try {
    await fb.setDoc(fb.doc(db, 'access/members'), { emails: fb.arrayUnion(e), updatedAt: fb.serverTimestamp() }, { merge: true });
    $('#inv-email').value = '';
    await viewInvite();
    msg($('#inv-msg'), `${e} 님을 초청했습니다. 사이트 주소를 알려 드리고, 그 메일의 구글 계정으로 로그인하시면 됩니다.`);
  } catch (er) { msg($('#inv-msg'), friendly(er), true); }
};

// ---------- 곡 보기 ----------
let current = null; // { xml, info, target, shownXml, songId, createdBy }
async function viewSong(kind, id) {
  show('view-song');
  msg($('#song-msg'), '');
  $('#score').innerHTML = '';
  $('#btn-delete').hidden = true;
  try {
    let xml, title, songId = null, createdBy = null;
    if (kind === 's') {
      const s = (await loadSamples()).find((x) => x.id === id);
      if (!s) throw new Error('시험곡을 찾지 못했습니다.');
      xml = await (await fetch(`samples/${s.file}`)).text(); title = s.title;
    } else {
      if (!state.member) throw new Error(state.user ? '초청된 계정만 볼 수 있는 곡입니다.' : '로그인해 주세요.');
      const snap = await fb.getDoc(fb.doc(db, 'songs', id));
      if (!snap.exists()) throw new Error('곡을 찾지 못했습니다. 지워졌을 수 있습니다.');
      const d = snap.data();
      xml = d.xml; title = d.title; songId = id; createdBy = d.createdBy;
    }
    const info = songInfo(xml);
    current = { xml, info, target: info.tonic, shownXml: xml, songId, createdBy };
    $('#song-title').textContent = title || info.title || '(제목 없음)';
    $('#song-key').textContent = `원래 키: ${keyLabel(info.tonic, info.mode)}`;
    const mine = state.user && createdBy && state.user.email.toLowerCase() === createdBy;
    $('#btn-delete').hidden = !(songId && (state.admin || mine));
    drawKeys();
    await redraw();
  } catch (e) {
    msg($('#song-msg'), friendly(e), true);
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
    msg($('#song-msg'), friendly(e), true);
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
  } catch (e) { busy(false); msg($('#song-msg'), friendly(e), true); }
};
$('#btn-xml').onclick = () => {
  if (!current) return;
  const name = `${($('#song-title').textContent || 'score').replace(/[\\/:*?"<>|]/g, '')}_${current.target}.musicxml`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([current.shownXml], { type: 'application/vnd.recordare.musicxml+xml' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$('#btn-delete').onclick = async () => {
  if (!current || !current.songId) return;
  if (!confirm('이 곡을 지울까요? 초청된 모든 분의 목록에서 사라집니다.')) return;
  try { await fb.deleteDoc(fb.doc(db, 'songs', current.songId)); location.hash = '#/'; }
  catch (e) { msg($('#song-msg'), friendly(e), true); }
};

// ---------- 올리기 ----------
document.querySelectorAll('#view-upload input[type=file]').forEach((inp) => {
  inp.addEventListener('change', async () => {
    const f = inp.files && inp.files[0];
    inp.value = '';
    if (!f) return;
    const box = $('#up-msg');
    if (!state.member) { msg(box, '초청된 계정으로 로그인해야 올릴 수 있습니다.', true); return; }
    if (inp.dataset.kind === 'image') {
      msg(box, `"${f.name}" — 사진·PDF 악보를 읽는 기능은 지금 마지막 시험 중이라 아직 이 화면에 연결되지 않았습니다. 연결되면 여기서 바로 처리됩니다. (MusicXML 파일은 지금 바로 됩니다)`);
      return;
    }
    if (/\.mxl$/i.test(f.name)) { msg(box, '압축된 MusicXML(.mxl)은 아직 지원하지 않습니다. 악보 프로그램에서 "압축하지 않은 MusicXML(.musicxml)"로 저장해 주세요.', true); return; }
    busy(true, '올리는 중…');
    try {
      const xml = await f.text();
      if (xml.length >= 900000) throw new Error('파일이 너무 큽니다(0.9MB 이하만 가능).');
      const info = songInfo(xml);
      const title = ($('#up-title').value.trim() || info.title || f.name.replace(/\.[^.]+$/, '')).slice(0, 200);
      const ref = await fb.addDoc(fb.collection(db, 'songs'), {
        title, xml, tonic: info.tonic, mode: info.mode, source: 'musicxml',
        createdBy: state.user.email.toLowerCase(), createdAt: fb.serverTimestamp(),
      });
      $('#up-title').value = '';
      busy(false);
      location.hash = `#/song/f/${ref.id}`;
    } catch (e) {
      busy(false);
      msg(box, friendly(e), true);
    }
  });
});
document.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => { location.hash = b.dataset.go; }; });

// ---------- 주소(#) 따라 화면 열기 ----------
async function route() {
  const h = location.hash || '#/';
  let m;
  if (h === '#/upload') { show('view-upload'); msg($('#up-msg'), state.member ? '' : '초청된 계정으로 로그인해야 올릴 수 있습니다.', !state.member); }
  else if (h === '#/invite') await viewInvite();
  else if ((m = h.match(/^#\/song\/(s|f)\/([\w-]+)$/))) { if (m[1] === 's' || state.ready) await viewSong(m[1], m[2]); }
  else await viewHome();
}
await ensureXml();
window.addEventListener('hashchange', route);
route();
