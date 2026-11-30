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
