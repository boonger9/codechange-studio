// 데이터베이스 보안 규칙 시험 (Firestore 에뮬레이터 필요: npx firebase emulators:exec --only firestore "node --test tests/rules/rules.test.mjs")
import { test, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs } from 'firebase/firestore';

let env;
const ADMIN = 'boonger235@gmail.com';
const MEMBER = 'leader@example.com';
const STRANGER = 'someone@example.com';
const as = (email, verified = true) => env.authenticatedContext(email.replace(/\W/g, '_'), { email, email_verified: verified }).firestore();
const song = (by, extra = {}) => ({ title: '시험곡', tonic: 'G', mode: 'major', xml: '<score-partwise/>', createdBy: by, createdAt: 1, ...extra });

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-ccs', firestore: { rules: fs.readFileSync('firestore.rules', 'utf8') } });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'access/members'), { emails: [MEMBER] });
    await setDoc(doc(ctx.firestore(), 'songs/s1'), song(MEMBER));
  });
});

test('로그인 안 한 사람: 아무것도 못 봄', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, 'songs/s1')));
  await assertFails(getDocs(collection(db, 'songs')));
  await assertFails(getDoc(doc(db, 'access/members')));
});

test('초청 안 된 계정: 못 보고 못 올림', async () => {
  const db = as(STRANGER);
  await assertFails(getDoc(doc(db, 'songs/s1')));
  await assertFails(getDocs(collection(db, 'songs')));
  await assertFails(setDoc(doc(db, 'songs/x'), song(STRANGER)));
  await assertFails(getDoc(doc(db, 'access/members')));
});

test('메일 인증 안 된 계정: 관리자 주소여도 막힘', async () => {
  const db = as(ADMIN, false);
  await assertFails(getDocs(collection(db, 'songs')));
});

test('초청된 사람: 곡 목록 보기·올리기·자기 곡 지우기', async () => {
  const db = as(MEMBER);
  await assertSucceeds(getDocs(collection(db, 'songs')));
  await assertSucceeds(setDoc(doc(db, 'songs/s2'), song(MEMBER)));
  await assertSucceeds(deleteDoc(doc(db, 'songs/s2')));
  await assertSucceeds(getDoc(doc(db, 'access/members')));
});

test('초청된 사람: 남의 이름으로 올리기·초청 명단 고치기 불가', async () => {
  const db = as(MEMBER);
  await assertFails(setDoc(doc(db, 'songs/s3'), song(ADMIN)));
  await assertFails(setDoc(doc(db, 'access/members'), { emails: [MEMBER, STRANGER] }));
});

test('초청된 사람: 남이 올린 곡은 고칠 수 있지만(수정 요청) 지울 수는 없음', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'songs/a1'), song(ADMIN)); });
  const db = as(MEMBER);
  await assertSucceeds(updateDoc(doc(db, 'songs/a1'), { title: '고친 제목', updatedBy: MEMBER }));
  await assertFails(updateDoc(doc(db, 'songs/a1'), { createdBy: MEMBER }));
  await assertFails(deleteDoc(doc(db, 'songs/a1')));
});

test('관리자: 초청 명단 고치기, 아무 곡이나 지우기', async () => {
  const db = as(ADMIN);
  await assertSucceeds(setDoc(doc(db, 'access/members'), { emails: [MEMBER, STRANGER] }));
  await assertSucceeds(deleteDoc(doc(db, 'songs/s1')));
});

test('관리자: 처음 명단이 없어도 만들 수 있음', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await deleteDoc(doc(ctx.firestore(), 'access/members')); });
  const db = as(ADMIN);
  await assertSucceeds(getDocs(collection(db, 'songs')));
  await assertSucceeds(setDoc(doc(db, 'access/members'), { emails: [MEMBER] }));
});

test('잘못된 곡 자료는 거부 (빈 제목 아닌 큰 자료, 이상한 칸)', async () => {
  const db = as(MEMBER);
  await assertFails(setDoc(doc(db, 'songs/b1'), song(MEMBER, { xml: 'x'.repeat(900001) })));
  await assertFails(setDoc(doc(db, 'songs/b2'), song(MEMBER, { hack: true })));
  await assertFails(setDoc(doc(db, 'songs/b3'), song(MEMBER, { mode: 'dorian' })));
});

test('고친 기록: 추가만 되고 고치거나 지울 수 없음', async () => {
  const db = as(MEMBER);
  await assertSucceeds(setDoc(doc(db, 'songs/s1/history/h1'), { by: MEMBER, xml: '<a/>', note: '3마디 코드' }));
  await assertFails(setDoc(doc(db, 'songs/s1/history/h1'), { by: MEMBER, xml: '<b/>' }));
  await assertFails(deleteDoc(doc(db, 'songs/s1/history/h1')));
});

test('다른 곳은 모두 막힘', async () => {
  await assertFails(setDoc(doc(as(ADMIN), 'other/x'), { a: 1 }));
});

const job = (by, extra = {}) => ({ kind: 'read', status: 'queued', createdBy: by, createdAt: 1, title: '새 곡', mime: 'image/jpeg', parts: 1, ...extra });

test('사진 올리기: 초청된 사람만 작업·조각 추가, 조각은 아무도 못 읽음', async () => {
  const { Bytes } = await import('firebase/firestore');
  const db = as(MEMBER);
  await assertSucceeds(setDoc(doc(db, 'jobs/j1'), job(MEMBER)));
  await assertSucceeds(setDoc(doc(db, 'jobs/j1/parts/000'), { data: Bytes.fromUint8Array(new Uint8Array(1000)) }));
  await assertFails(getDoc(doc(db, 'jobs/j1/parts/000')));
  await assertFails(setDoc(doc(as(STRANGER), 'jobs/j2'), job(STRANGER)));
  await assertFails(setDoc(doc(db, 'jobs/j3'), job(MEMBER, { status: 'done' })));
  await assertFails(setDoc(doc(db, 'jobs/j4'), job(ADMIN)));
  await assertSucceeds(getDoc(doc(db, 'jobs/j1')));
});

test('사진 조각: 남의 작업에 추가 불가, 너무 큰 조각 불가', async () => {
  const { Bytes } = await import('firebase/firestore');
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'jobs/a1'), job(ADMIN)); });
  const db = as(MEMBER);
  await assertFails(setDoc(doc(db, 'jobs/a1/parts/000'), { data: Bytes.fromUint8Array(new Uint8Array(10)) }));
  await setDoc(doc(db, 'jobs/m1'), job(MEMBER));
  await assertFails(setDoc(doc(db, 'jobs/m1/parts/000'), { data: Bytes.fromUint8Array(new Uint8Array(960000)) }));
});

test('작업: 실패한 것만 다시 대기로 돌릴 수 있음, 완료 상태로 바꾸기 불가', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'jobs/f1'), job(MEMBER, { status: 'failed', message: '실패' }));
    await setDoc(doc(ctx.firestore(), 'jobs/w1'), job(MEMBER, { status: 'working' }));
  });
  const db = as(MEMBER);
  await assertSucceeds(updateDoc(doc(db, 'jobs/f1'), { status: 'queued', message: '' }));
  await assertFails(updateDoc(doc(db, 'jobs/w1'), { status: 'done' }));
});

test('찬양팀 링크: 로그인 없이 그 한 곡은 보지만 목록은 못 봄, 만들기는 초청된 사람만', async () => {
  const share = (by) => ({ songId: 's1', title: '시험곡', tonic: 'A', mode: 'major', dir: 'nearest', xml: '<x/>', createdBy: by, createdAt: 1 });
  await assertSucceeds(setDoc(doc(as(MEMBER), 'shares/t1'), share(MEMBER)));
  const anon = env.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(anon, 'shares/t1')));
  await assertFails(getDocs(collection(anon, 'shares')));
  await assertFails(setDoc(doc(anon, 'shares/t2'), share(MEMBER)));
  await assertFails(setDoc(doc(as(STRANGER), 'shares/t3'), share(STRANGER)));
  await assertSucceeds(getDocs(collection(as(MEMBER), 'shares')));
});

test('사진으로 만든 곡(의심 마디·작업 번호 포함)도 고칠 수 있음', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'songs/p1'), song(MEMBER, { source: 'photo', suspects: [3, 7], jobId: 'j1' })); });
  await assertSucceeds(updateDoc(doc(as(MEMBER), 'songs/p1'), { xml: '<y/>', updatedBy: MEMBER }));
});
