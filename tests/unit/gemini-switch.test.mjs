import test from 'node:test';
import assert from 'node:assert/strict';
import { GeminiClient } from '../../src/read/gemini.js';
test('하루 한도를 다 쓰면 앞에서 건너뛴 모델로 되돌아가고, 모두 다 쓰면 멈춤', () => {
  const c = new GeminiClient({ apiKey: 'x' });
  c.models = ['a', 'b', 'c']; c.mi = 1;
  assert.equal(c.switchModel('한도', true), true); assert.equal(c.model, 'c');
  assert.equal(c.switchModel('503'), false); assert.equal(c.model, 'c');
  assert.equal(c.switchModel('한도', true), true); assert.equal(c.model, 'a');
  assert.equal(c.switchModel('한도', true), false);
});
test('읽다 끊긴 곡: 저장해 둔 답은 다시 묻지 않고, 같은 실행에서 또 물으면 새로 물음', async () => {
  const store = new Map(), memo = { get: async (k) => store.get(k), set: async (k, v) => { store.set(k, v); } };
  let n = 0;
  const make = () => { const c = new GeminiClient({ apiKey: 'x' }); c.memo = memo; c.request = async () => ({ n: ++n }); return c; };
  const a = make();
  assert.equal((await a.json('질문', [{ base64: 'AA' }])).n, 1);
  const b = make();
  assert.equal((await b.json('질문', [{ base64: 'AA' }])).n, 1);
  assert.equal((await b.json('질문', [{ base64: 'BB' }])).n, 2);
  assert.equal((await b.json('질문', [{ base64: 'AA' }])).n, 3);
});
test('확대 읽기 중 한도가 끝나면: strict는 오류로 알리고, 아니면 넘어감', async () => {
  const { addLyricsReads } = await import('../../src/read/hybrid.js');
  const sharp = (await import('sharp')).default;
  const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#fff' } }).png().toBuffer();
  const client = { model: 'a', json: async () => { throw new Error('오늘의 무료 사용량을 다 썼습니다 (하루 한도).'); } };
  await assert.rejects(addLyricsReads(png, {}, client, { systems: [png], strict: true }), /하루 한도/);
  assert.equal((await addLyricsReads(png, {}, client, { systems: [png] })).lyricsReads, undefined);
});
test('붐빔(503)이 잇달아 6번이면 그만둠 — 무료 횟수 아끼기', async () => {
  const c = new GeminiClient({ apiKey: 'x', minIntervalMs: 0 });
  c.models = ['a', 'b', 'c', 'd']; c.mi = 0;
  let n = 0;
  c.fetchT = async () => { n++; throw Object.assign(new Error('x'), { name: 'AbortError' }); };
  await assert.rejects(c.json('질문'), /답하는 모델이 없/);
  assert.equal(n, 6);
});
