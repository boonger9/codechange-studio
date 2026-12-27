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
