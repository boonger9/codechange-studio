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
