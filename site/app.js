// 찬양 스튜디오 (시험판)
// 되는 것: 구글 로그인 + 초청 명단, 곡 공유(Firestore), MusicXML 올리기, 키 바꾸기(자체 엔진 + 검산),
//          화면 보기, A4 인쇄·PDF, MusicXML 내려받기, 초청 관리(관리자)
// 곧 연결할 것: 사진·PDF 악보 읽기, 찬양팀 링크, 수정 요청
import { transposeXml, addBeams, ensureXml, parseMusicXml } from './lib/core/index.js';
import { tonicOf } from './lib/core/pitch.js';
import { firebaseConfig, WORKER_KICK_URL } from './firebase-config.js';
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

const state = { user: null, member: false, admin: false, songs: [], jobs: [], unsub: null, unsubJobs: null, ready: false };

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
// 가사끼리 겹치지 않게 (2026-12-26 측정: 겹침 16곳 → 넓은 화면·A4 0곳, 폰 1곳). 폰은 간격을 넓히면 줄 수가 두 배가 되어 글자를 조금 줄인다
const WIDE = { lyricSize: 4.0, spacingLinear: 0.35, spacingNonLinear: 0.6 };
const PHONE = { lyricSize: 3.4, spacingLinear: 0.25, spacingNonLinear: 0.6 };
const A4 = { ...BASE, ...WIDE, pageWidth: 2100, pageHeight: 2970, pageMarginTop: 120, pageMarginBottom: 120, pageMarginLeft: 120, pageMarginRight: 120, adjustPageHeight: false };

async function renderScreen(xml, el) {
  const tk = await toolkit();
  const w = el.clientWidth || 800;
  const pageWidth = Math.max(850, Math.min(2100, Math.round(w * 2.4)));
  tk.setOptions({ ...BASE, ...(pageWidth < 1500 ? PHONE : WIDE), pageWidth, pageHeight: 60000, pageMarginTop: 60, pageMarginBottom: 60, pageMarginLeft: 50, pageMarginRight: 50, adjustPageHeight: true });
  if (!tk.loadData(addBeams(xml))) throw new Error('악보를 그리지 못했습니다.');
  el.innerHTML = '';
  for (let i = 1; i <= tk.getPageCount(); i++) { const d = document.createElement('div'); d.className = 'page'; d.innerHTML = tk.renderToSVG(i); el.appendChild(d); }
}
async function renderA4(xml, el) {
  const tk = await toolkit();
  tk.setOptions(A4);
  if (!tk.loadData(addBeams(xml))) throw new Error('악보를 그리지 못했습니다.');
  el.innerHTML = '';
  for (let i = 1; i <= tk.getPageCount(); i++) { const d = document.createElement('div'); d.className = 'a4'; d.innerHTML = tk.renderToSVG(i); el.appendChild(d); }
}

// 처리기 깨우기 (실패해도 30분마다 저절로 돎)
function kickWorker() { try { fetch(WORKER_KICK_URL, { method: 'GET', mode: 'no-cors' }).catch(() => {}); } catch { /* 무시 */ } }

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
  if (state.unsubJobs) { state.unsubJobs(); state.unsubJobs = null; }
  state.user = user; state.member = false; state.admin = false; state.songs = []; state.jobs = [];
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
    if (state.member) {
      // 읽는 중·실패한 사진 악보 (실시간)
      const jq = fb.query(fb.collection(db, 'jobs'), fb.where('status', 'in', ['queued', 'working', 'failed']));
      state.unsubJobs = fb.onSnapshot(jq, (snap) => {
        state.jobs = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((j) => j.kind === 'read' || j.createdBy === state.user.email.toLowerCase())
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        if (!location.hash || location.hash === '#/') drawJobs();
      }, () => {});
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
  drawJobs();
}
const JOB_ST = { queued: '기다리는 중', working: '처리 중', failed: '실패' };
function drawJobs() {
  const jobs = state.jobs.filter((j) => j.kind === 'read');
  $('#jobs-box').hidden = !(state.member && jobs.length);
  const ul = $('#jobs');
  ul.innerHTML = '';
  for (const j of jobs) {
    const l = document.createElement('li');
    l.className = `job ${j.status}`;
    const t = document.createElement('div'); t.textContent = `${j.title || '제목 없는 악보'} — ${JOB_ST[j.status] || j.status}`;
    const st = document.createElement('div'); st.className = 'st';
    st.textContent = j.message || (j.status === 'queued' ? '곧 읽기 시작합니다. (1~2분 안에 시작, 읽는 데 3~10분)' : '');
    l.append(t, st);
    const mine = j.createdBy === state.user.email.toLowerCase();
    if (j.status === 'failed' || mine || state.admin) {
      const box = document.createElement('div'); box.className = 'actions';
      if (j.status === 'failed') {
        const r = document.createElement('button'); r.textContent = '다시 시도';
        r.onclick = () => fb.updateDoc(fb.doc(db, 'jobs', j.id), { status: 'queued', message: '다시 기다리는 중입니다.' }).then(kickWorker).catch((e) => alert(friendly(e)));
        box.appendChild(r);
      }
      if ((mine || state.admin) && j.status !== 'working') {
        const d = document.createElement('button'); d.className = 'danger'; d.textContent = '취소';
        d.onclick = () => { if (confirm('이 악보 읽기를 취소할까요?')) fb.deleteDoc(fb.doc(db, 'jobs', j.id)).catch((e) => alert(friendly(e))); };
        box.appendChild(d);
      }
      l.appendChild(box);
    }
    ul.appendChild(l);
  }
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
let unsubSong = null, unsubHist = null, unsubFix = null;
function stopSongWatch() { for (const u of [unsubSong, unsubHist, unsubFix]) if (u) u(); unsubSong = unsubHist = unsubFix = null; }
async function viewSong(kind, id) {
  show('view-song');
  stopSongWatch();
  msg($('#song-msg'), '');
  $('#score').innerHTML = '';
  for (const b of ['#btn-delete', '#btn-share', '#share-box', '#fix-box', '#fix-hint', '#hist-box']) $(b).hidden = true;
  try {
    if (kind === 's') {
      const s = (await loadSamples()).find((x) => x.id === id);
      if (!s) throw new Error('시험곡을 찾지 못했습니다.');
      await openSong({ xml: await (await fetch(`samples/${s.file}`)).text(), title: s.title });
      return;
    }
    if (!state.member) throw new Error(state.user ? '초청된 계정만 볼 수 있는 곡입니다.' : '로그인해 주세요.');
    let first = true;
    // 곡이 고쳐지면(수정 요청·되돌리기) 화면도 바로 바뀜
    unsubSong = fb.onSnapshot(fb.doc(db, 'songs', id), async (snap) => {
      if (!snap.exists()) { msg($('#song-msg'), '곡을 찾지 못했습니다. 지워졌을 수 있습니다.', true); return; }
      const d = snap.data();
      if (!first && current && current.xml === d.xml) return;
      const keep = !first && current ? { target: current.target } : null;
      first = false;
      await openSong({ xml: d.xml, title: d.title, songId: id, createdBy: d.createdBy, suspects: d.suspects || [] }, keep);
    }, (e) => msg($('#song-msg'), friendly(e), true));
    unsubHist = fb.onSnapshot(fb.query(fb.collection(db, 'songs', id, 'history'), fb.orderBy('at', 'desc')), (snap) => drawHistory(id, snap.docs), () => {});
  } catch (e) {
    msg($('#song-msg'), friendly(e), true);
  }
}
async function openSong({ xml, title, songId = null, createdBy = null, suspects = [] }, keep = null) {
  const info = songInfo(xml);
  current = { xml, info, target: keep && keep.target ? keep.target : info.tonic, shownXml: xml, songId, createdBy, suspects };
  $('#song-title').textContent = title || info.title || '(제목 없음)';
  $('#song-key').textContent = `원래 키: ${keyLabel(info.tonic, info.mode)}`;
  const mine = state.user && createdBy && state.user.email.toLowerCase() === createdBy;
  $('#btn-delete').hidden = !(songId && (state.admin || mine));
  $('#btn-share').hidden = !songId;
  $('#fix-hint').hidden = !songId;
  drawKeys();
  await redraw();
}

// ---------- 악보 위 표시: 의심 마디 점(화면에만), 마디 누르면 수정 요청 ----------
function decorateScore() {
  if (!current || !current.songId) return;
  const ms = [...$('#score').querySelectorAll('g.measure')];
  const sus = new Set(current.suspects || []);
  ms.forEach((g, i) => {
    g.addEventListener('click', () => openFix(i + 1, g));
    if (!sus.has(i + 1)) return;
    const staff = g.querySelector('g.staff') || g;
    try {
      const b = staff.getBBox();
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', b.x + 120); c.setAttribute('cy', b.y - 120); c.setAttribute('r', 55);
      c.setAttribute('fill', '#e8892b'); c.setAttribute('class', 'suspect');
      g.appendChild(c);
    } catch { /* 표시 못 해도 괜찮음 */ }
  });
}
let fixMeasure = 0;
function openFix(n, g) {
  if (!state.member || !current || !current.songId) return;
  document.querySelectorAll('#score g.measure.sel').forEach((x) => x.classList.remove('sel'));
  g.classList.add('sel');
  fixMeasure = n;
  $('#fix-title').textContent = `${n}번째 마디 고치기`;
  $('#fix-text').value = '';
  $('#fix-box').hidden = false;
  $('#fix-box').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('#fix-text').focus();
}
$('#btn-fix-cancel').onclick = () => { $('#fix-box').hidden = true; document.querySelectorAll('#score g.measure.sel').forEach((x) => x.classList.remove('sel')); };
$('#btn-fix-send').onclick = async () => {
  const text = $('#fix-text').value.trim();
  if (!text) { $('#fix-text').focus(); return; }
  try {
    const ref = fb.doc(fb.collection(db, 'jobs'));
    await fb.setDoc(ref, { kind: 'fix', status: 'queued', createdBy: state.user.email.toLowerCase(), createdAt: fb.serverTimestamp(), songId: current.songId, measure: fixMeasure, request: text.slice(0, 1000) });
    kickWorker();
    $('#fix-box').hidden = true;
    msg($('#song-msg'), `${fixMeasure}번째 마디 수정 요청을 보냈습니다. 5~10분 안에 고쳐지고 화면이 저절로 바뀝니다.`);
    if (unsubFix) unsubFix();
    unsubFix = fb.onSnapshot(ref, (snap) => {
      const j = snap.data();
      if (!j) return;
      if (j.status === 'done') { msg($('#song-msg'), j.message || '고쳤습니다.'); unsubFix(); unsubFix = null; }
      else if (j.status === 'failed') { msg($('#song-msg'), j.message || '고치지 못했습니다.', true); unsubFix(); unsubFix = null; }
      else if (j.message) msg($('#song-msg'), j.message);
    });
  } catch (e) { msg($('#song-msg'), friendly(e), true); }
};

// ---------- 고친 기록·되돌리기 ----------
function drawHistory(songId, docs) {
  $('#hist-box').hidden = !docs.length;
  const ul = $('#hist');
  ul.innerHTML = '';
  for (const d of docs.slice(0, 30)) {
    const h = d.data();
    const l = document.createElement('li'); l.className = 'hist';
    const t = document.createElement('span');
    const when = h.at && h.at.toDate ? h.at.toDate().toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    t.textContent = `${when} · ${(h.by || '').split('@')[0]} · ${h.note || ''}`;
    const b = document.createElement('button'); b.textContent = '이 고침 전으로 되돌리기';
    b.onclick = async () => {
      if (!confirm('이 고침을 하기 전 상태로 되돌릴까요? (되돌린 것도 기록에 남습니다)')) return;
      try {
        const me = state.user.email.toLowerCase();
        const cur = await fb.getDoc(fb.doc(db, 'songs', songId));
        await fb.setDoc(fb.doc(fb.collection(db, 'songs', songId, 'history')), { by: me, at: fb.serverTimestamp(), xml: cur.data().xml, note: `되돌림 (${h.note || ''})`.slice(0, 300) });
        await fb.updateDoc(fb.doc(db, 'songs', songId), { xml: h.xml, updatedBy: me, updatedAt: fb.serverTimestamp() });
        await refreshShares(songId, h.xml);
      } catch (e) { msg($('#song-msg'), friendly(e), true); }
    };
    l.append(t, b); ul.appendChild(l);
  }
}

// ---------- 찬양팀 링크 ----------
const teamUrl = (id) => `${location.origin}${location.pathname}#/t/${id}`;
$('#btn-share').onclick = async () => {
  if (!current || !current.songId) return;
  busy(true, '링크를 만드는 중…');
  try {
    const me = state.user.email.toLowerCase();
    // 같은 곡·같은 키 링크가 이미 있으면 그것을 씀
    const ex = await fb.getDocs(fb.query(fb.collection(db, 'shares'), fb.where('songId', '==', current.songId)));
    let id = (ex.docs.find((d) => d.data().tonic === current.target && d.data().dir === dir()) || {}).id;
    if (!id) {
      const ref = fb.doc(fb.collection(db, 'shares'));
      await fb.setDoc(ref, { songId: current.songId, title: $('#song-title').textContent.slice(0, 200), tonic: current.target, mode: current.info.mode, dir: dir(), xml: current.shownXml, createdBy: me, createdAt: fb.serverTimestamp() });
      id = ref.id;
    }
    $('#share-url').value = teamUrl(id);
    $('#share-box').hidden = false;
    busy(false);
    if (navigator.share) navigator.share({ title: $('#song-title').textContent, text: `${$('#song-title').textContent} (${keyLabel(current.target, current.info.mode)})`, url: teamUrl(id) }).catch(() => {});
  } catch (e) { busy(false); msg($('#song-msg'), friendly(e), true); }
};
$('#btn-copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('#share-url').value); $('#btn-copy').textContent = '복사됨'; setTimeout(() => { $('#btn-copy').textContent = '복사'; }, 1500); }
  catch { $('#share-url').select(); }
};
async function refreshShares(songId, xml) {
  const ex = await fb.getDocs(fb.query(fb.collection(db, 'shares'), fb.where('songId', '==', songId)));
  for (const d of ex.docs) {
    const s = d.data();
    const r = await transposeXml(xml, s.tonic, s.dir || 'nearest');
    if (r.ok) await fb.updateDoc(d.ref, { xml: r.xml, updatedAt: fb.serverTimestamp() });
  }
}

// ---------- 찬양팀 보기 (로그인 없이) ----------
let teamXml = null;
async function viewTeam(id) {
  show('view-team');
  stopSongWatch();
  msg($('#team-msg'), '');
  $('#team-score').innerHTML = '';
  busy(true);
  try {
    let first = true;
    unsubSong = fb.onSnapshot(fb.doc(db, 'shares', id), async (snap) => {
      if (!snap.exists()) { busy(false); msg($('#team-msg'), '링크가 없어졌거나 주소가 틀렸습니다. 찬양인도자에게 다시 받아 주세요.', true); return; }
      const d = snap.data();
      if (!first && d.xml === teamXml) return;
      first = false;
      teamXml = d.xml;
      $('#team-title').textContent = d.title;
      $('#team-key').textContent = keyLabel(d.tonic, d.mode);
      document.title = `${d.title} — 찬양 스튜디오`;
      await renderScreen(d.xml, $('#team-score'));
      busy(false);
    }, (e) => { busy(false); msg($('#team-msg'), friendly(e), true); });
  } catch (e) { busy(false); msg($('#team-msg'), friendly(e), true); }
}
$('#btn-team-print').onclick = async () => {
  if (!teamXml) return;
  busy(true, 'A4로 준비하는 중…');
  try { await renderA4(teamXml, $('#print-area')); busy(false); setTimeout(() => window.print(), 50); }
  catch (e) { busy(false); msg($('#team-msg'), friendly(e), true); }
};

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
    decorateScore();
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

// ---------- 사진·PDF → 읽기 대기열 ----------
const PART = 900000;
async function imageBytes(file) {
  if (/pdf/i.test(file.type) || /\.pdf$/i.test(file.name)) {
    if (file.size > 12 * 1024 * 1024) throw new Error('PDF가 너무 큽니다(12MB 이하).');
    return { bytes: new Uint8Array(await file.arrayBuffer()), mime: 'application/pdf' };
  }
  // 사진: 방향 바로잡고 긴 쪽 3000px 이하 JPEG로 줄임 (글자가 뭉개지지 않을 만큼)
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('이 사진 형식은 열 수 없습니다. JPG나 PNG로 올려 주세요. (아이폰 HEIC는 "가장 호환성 높은 형식"으로 찍거나 스크린샷으로 올려 주세요)'); }
  const k = Math.min(1, 3000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  if (Math.min(c.width, c.height) < 900) throw new Error('사진이 너무 작습니다. 악보가 화면에 꽉 차게 다시 찍어 주세요.');
  const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/jpeg' };
}
async function uploadForReading(file, title) {
  const { bytes, mime } = await imageBytes(file);
  const n = Math.ceil(bytes.length / PART);
  if (n > 20) throw new Error('파일이 너무 큽니다.');
  const ref = fb.doc(fb.collection(db, 'jobs'));
  await fb.setDoc(ref, { kind: 'read', status: 'queued', createdBy: state.user.email.toLowerCase(), createdAt: fb.serverTimestamp(), title: (title || '').slice(0, 200), mime, parts: n });
  for (let i = 0; i < n; i++) {
    await fb.setDoc(fb.doc(db, 'jobs', ref.id, 'parts', String(i).padStart(3, '0')), { data: fb.Bytes.fromUint8Array(bytes.subarray(i * PART, (i + 1) * PART)) });
  }
  kickWorker();
}

// ---------- 올리기 ----------
document.querySelectorAll('#view-upload input[type=file]').forEach((inp) => {
  inp.addEventListener('change', async () => {
    const f = inp.files && inp.files[0];
    inp.value = '';
    if (!f) return;
    const box = $('#up-msg');
    if (!state.member) { msg(box, '초청된 계정으로 로그인해야 올릴 수 있습니다.', true); return; }
    if (inp.dataset.kind === 'image') {
      busy(true, '사진을 올리는 중…');
      try {
        await uploadForReading(f, $('#up-title').value.trim());
        $('#up-title').value = '';
        busy(false);
        location.hash = '#/';
      } catch (e) { busy(false); msg(box, friendly(e), true); }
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
  if ((m = h.match(/^#\/t\/([\w-]+)$/))) { $('.top').classList.add('team'); await viewTeam(m[1]); return; }
  $('.top').classList.remove('team');
  if (!/^#\/song\//.test(h)) stopSongWatch();
  if (h === '#/upload') { show('view-upload'); msg($('#up-msg'), state.member ? '' : '초청된 계정으로 로그인해야 올릴 수 있습니다.', !state.member); }
  else if (h === '#/invite') await viewInvite();
  else if ((m = h.match(/^#\/song\/(s|f)\/([\w-]+)$/))) { if (m[1] === 's' || state.ready) await viewSong(m[1], m[2]); }
  else await viewHome();
}
await ensureXml();
window.addEventListener('hashchange', route);
route();
