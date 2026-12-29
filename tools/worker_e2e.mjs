// 처리기 전체 시험 (Firestore 에뮬레이터 안에서): 시험 사진을 대기열에 넣고 → 처리기 실행 → 만든 곡 채점 → 수정 요청 → 되돌림 기록 확인
// 사용: firebase emulators:exec --only firestore --project demo-ccs "node tools/worker_e2e.mjs tests/sheets/B/answer_01_b1_rotate.jpg"
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { ensureXml, parseMusicXml } from '../src/core/index.js';
import { compareScores } from '../src/core/score.js';

const img = process.argv[2] || 'tests/sheets/B/answer_01_b1_rotate.jpg';
initializeApp({ projectId: 'demo-ccs' });
const db = getFirestore();
await ensureXml();
const by = 'boonger235@gmail.com';
const buf = fs.readFileSync(img);
const job = db.collection('jobs').doc();
await job.set({ kind: 'read', status: 'queued', createdBy: by, createdAt: FieldValue.serverTimestamp(), title: '처리기 시험', mime: img.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg', parts: Math.ceil(buf.length / 900000) });
for (let i = 0, k = 0; i < buf.length; i += 900000, k++) await job.collection('parts').doc(String(k).padStart(3, '0')).set({ data: buf.subarray(i, i + 900000) });

const run = (env = {}) => { const r = spawnSync('node', ['tools/worker.mjs'], { stdio: 'inherit', env: { ...process.env, ...env }, timeout: 40 * 60 * 1000 }); return r.status; };
// 1) 한 번 묻고 한도가 끝난 상황 → 실패가 아니라 기다림 + 읽은 조각이 남아 있어야 함
run({ WORKER_CUT_AFTER: '1' });
const cutJob = (await job.get()).data();
const saved = (await job.collection('ai').get()).size;
console.log(`끊김 시험: ${cutJob.status} (queued여야 함), 저장된 조각 ${saved}개 (1이어야 함)`);
if (cutJob.status !== 'queued' || saved !== 1) process.exit(1);
// 2) 이어서 읽기
run();
let j = (await job.get()).data();
console.log(`읽기 작업: ${j.status} — ${j.message}`);
if (j.status !== 'done') process.exit(1);
const song = await db.collection('songs').doc(j.songId).get();
const id = (img.match(/answer_\d\d/) || [])[0];
if (id) {
  const g = compareScores(parseMusicXml(fs.readFileSync(`tests/fixtures/${id}.musicxml`, 'utf8')), parseMusicXml(song.get('xml')));
  console.log(`채점: 틀린 곳 ${g.total}개 ${JSON.stringify(g.count)} / 의심 마디 ${JSON.stringify(song.get('suspects'))} / 키 ${song.get('tonic')} ${song.get('mode')}`);
}
console.log(`조각 남음: ${(await job.collection('parts').get()).size}개, AI 답 조각 남음: ${(await job.collection('ai').get()).size}개 (둘 다 0이어야 함)`);

// 찬양팀 링크 하나 + 수정 요청: 2번째 마디 첫 코드를 바꿔 달라
await db.collection('shares').doc('e2e').set({ songId: j.songId, title: 't', tonic: 'A', mode: 'major', dir: 'nearest', xml: '<old/>', createdBy: by, createdAt: 1 });
const fix = db.collection('jobs').doc();
await fix.set({ kind: 'fix', status: 'queued', createdBy: by, createdAt: FieldValue.serverTimestamp(), songId: j.songId, measure: 2, request: '이 마디 첫 코드를 Em으로 바꿔 주세요' });
run();
const f = (await fix.get()).data();
console.log(`수정 작업: ${f.status} — ${f.message}`);
const hist = await db.collection('songs').doc(j.songId).collection('history').get();
const share = await db.collection('shares').doc('e2e').get();
console.log(`고친 기록 ${hist.size}개, 찬양팀 링크 갱신: ${share.get('xml') !== '<old/>'}`);
process.exit(f.status === 'done' && hist.size === 1 && share.get('xml') !== '<old/>' ? 0 : 1);
