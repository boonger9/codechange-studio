// Gemini API 호출 (Node 18+·브라우저 공용 fetch). 키는 호출하는 쪽에서 넣어 줌 — 코드·저장소에 키 금지
// 2026-11-28 1차 시험에서 확인된 문제 대응:
//  - 최신 모델이 붐벼서 503(high demand) 반복, 일부 요청은 5분 넘게 응답 없음 → 요청마다 제한 시간 + 모델 자동 교체
const BASE = (typeof process !== 'undefined' && process.env.GEMINI_BASE) || 'https://generativelanguage.googleapis.com/v1beta'; // GEMINI_BASE = 시험용 가짜 서버

async function memoKey(prompt, images) {
  const buf = new TextEncoder().encode([prompt, ...images.map((i) => i.base64)].join('\n'));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}

export class GeminiClient {
  constructor({ apiKey, model = null, log = () => {}, minIntervalMs = 4500, timeoutMs = 150000, allowLite = true }) {
    this.allowLite = allowLite;
    if (!apiKey) throw new Error('Gemini API 키가 없습니다.');
    this.apiKey = apiKey;
    this.fixedModel = model;
    this.models = model ? [model] : null; // 후보 목록 (앞에서부터 사용)
    this.mi = 0;
    this.log = log;
    this.calls = 0;
    this.callsByModel = {};
    this.minIntervalMs = minIntervalMs;
    this.timeoutMs = timeoutMs;
    this.last = 0;
  }

  get model() { return this.models ? this.models[this.mi] : null; }

  async listModels() {
    const r = await this.fetchT(`${BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': this.apiKey } }, 30000);
    if (!r.ok) throw new Error(`모델 목록 실패 ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    return (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace(/^models\//, ''));
  }

  async fetchT(url, opt, ms) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), ms);
    try { return await fetch(url, { ...opt, signal: ac.signal }); } finally { clearTimeout(t); }
  }

  /** 후보: 이름에 flash가 있고 lite·image·tts·preview 등이 아닌 것, 버전 높은 순 */
  async candidates() {
    if (this.models) return this.models;
    const names = await this.listModels();
    const ver = (n) => (n.match(/(\d+(?:\.\d+)?)/) || [0, 0])[1] * 1;
    let pool = names.filter((n) => /flash/.test(n) && !/lite|image|tts|audio|live|embedding|preview|exp|thinking|omni/.test(n));
    if (!pool.length) pool = names.filter((n) => /flash/.test(n) && !/image|tts|audio|live|embedding/.test(n));
    pool.sort((a, b) => ver(b) - ver(a) || a.length - b.length);
    // 붐빌 때를 대비한 예비 후보: flash-lite (정확도는 시험으로 따로 확인)
    const lite = names.filter((n) => /flash-?lite/.test(n) && !/image|tts|audio|live|embedding|preview|exp/.test(n)).sort((a, b) => ver(b) - ver(a));
    if (this.allowLite) pool = [...pool, ...lite.filter((n) => !pool.includes(n))];
    if (!pool.length) throw new Error('쓸 수 있는 Gemini 모델을 찾지 못했습니다: ' + names.join(', '));
    this.models = pool;
    this.log(`모델 후보: ${pool.join(', ')}`);
    return pool;
  }

  /** 짧은 질문으로 답이 오는 모델 고르기 */
  async warmup() {
    const pool = await this.candidates();
    for (let i = 0; i < pool.length; i++) {
      const t0 = Date.now();
      try {
        const r = await this.fetchT(`${BASE}/models/${pool[i]}:generateContent`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with {"ok":true}' }] }], generationConfig: { responseMimeType: 'application/json' } }),
        }, 90000);
        if (!r.ok && r.status === 429) this.log(`  (한도 정보) ${(await r.clone().text()).match(/"quota[A-Za-z]*":\s*"?[^",}]+/g)?.join(' ') || ''}`);
        if (r.ok) { this.mi = i; this.log(`모델 선택: ${pool[i]} (응답 ${((Date.now() - t0) / 1000).toFixed(1)}초)`); return pool[i]; }
        this.log(`모델 ${pool[i]} 사용 불가 (${r.status}) ${(await r.text()).slice(0, 160).replace(/\s+/g, ' ')}`);
      } catch (e) { this.log(`모델 ${pool[i]} 응답 없음 (${e.name})`); }
    }
    throw new Error('지금 답하는 Gemini 모델이 없습니다. 잠시 뒤 다시 시도해 주세요.');
  }

  /** 다음 모델로. gone=true(하루 한도·없는 모델)면 다시 안 쓰고, 뒤가 없으면 앞에서 붐벼서 건너뛴 모델로 되돌아감 */
  switchModel(why, gone = false) {
    if (!this.models) return false;
    this.gone ||= new Set();
    if (gone) this.gone.add(this.model);
    const ok = (i) => !this.gone.has(this.models[i]);
    let next = this.models.findIndex((_, i) => i > this.mi && ok(i));
    if (next < 0 && gone) next = this.models.findIndex((_, i) => ok(i));
    if (next < 0) return false;
    this.mi = next;
    this.log(`모델 교체 → ${this.model} (${why})`);
    return true;
  }

  // 거절(503)·무응답도 하루 무료 횟수에서 빠짐 → 잇달아 6번이면 그만두고 나중에 이어 읽음 (2026-12-29: 40번 물어 답 1번)
  crowded() {
    this.streak = (this.streak || 0) + 1;
    if (this.streak >= 6) { this.streak = 0; throw new Error('구글 AI가 붐벼서 지금 답하는 모델이 없습니다.'); }
  }

  /** prompt + 이미지들 → JSON 객체 */
  // memo({ get(key), set(key, 값) })가 있으면 이미 받은 답을 다시 씀 → 한 곡을 읽다 하루 한도가 끝나도 다음 날 이어서 읽음
  async json(prompt, images = [], opt = {}) {
    if (!this.memo) return this.request(prompt, images, opt);
    const key = await memoKey(prompt, images);
    this.served ||= new Set();
    // 같은 실행에서 같은 질문을 또 하면 앞 답이 못 쓸 답이었다는 뜻 → 새로 물음
    if (!this.served.has(key)) {
      this.served.add(key);
      const old = await Promise.resolve(this.memo.get(key)).catch(() => null);
      if (old) { this.log('  저장해 둔 답을 다시 씀'); return old; }
    }
    const v = await this.request(prompt, images, opt);
    await Promise.resolve(this.memo.set(key, v, this.model)).catch(() => {});
    return v;
  }

  async request(prompt, images = [], { temperature = 0 } = {}) {
    if (!this.models) await this.warmup();
    const parts = [{ text: prompt }];
    for (const img of images) parts.push({ inline_data: { mime_type: img.mime || 'image/png', data: img.base64 } });
    const body = JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { temperature, responseMimeType: 'application/json' } });
    let failsOnModel = 0;
    for (let attempt = 0; attempt < 12; attempt++) {
      const wait = this.last + this.minIntervalMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.last = Date.now();
      this.calls++;
      this.callsByModel[this.model] = (this.callsByModel[this.model] || 0) + 1;
      const t0 = Date.now();
      let r, text;
      try {
        r = await this.fetchT(`${BASE}/models/${this.model}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey }, body }, this.timeoutMs);
        text = await r.text();
      } catch (e) {
        failsOnModel++;
        this.crowded();
        this.log(`  응답 없음 ${Math.round((Date.now() - t0) / 1000)}초 (${e.name}) — 재시도`);
        if (failsOnModel >= 2 && this.switchModel('응답 없음 반복')) failsOnModel = 0;
        continue;
      }
      const sec = Math.round((Date.now() - t0) / 1000);
      if (r.status === 404 && this.switchModel('모델 없음(404)', true)) { failsOnModel = 0; continue; }
      if (r.status === 429) {
        const q = (text.match(/"quotaMetric":\s*"([^"]+)"|"quotaId":\s*"([^"]+)"|"quotaValue":\s*"?(\d+)/g) || []).join(' ');
        this.log(`  429 한도: ${q || text.slice(0, 160).replace(/\s+/g, ' ')}`);
        if (/per.?day|PerDay|daily/i.test(text)) {
          if (this.switchModel('이 모델의 하루 한도 소진', true)) { failsOnModel = 0; continue; }
          throw new Error('오늘의 무료 사용량을 다 썼습니다 (하루 한도).');
        }
        this.log(`  분당 한도 — 30초 대기`);
        await new Promise((res) => setTimeout(res, 30000));
        continue;
      }
      if (r.status >= 500) {
        failsOnModel++;
        this.crowded();
        this.log(`  ${r.status} (${sec}초) ${text.slice(0, 80).replace(/\s+/g, ' ')}`);
        if (failsOnModel >= 2 && this.switchModel(`${r.status} 반복`)) { failsOnModel = 0; continue; }
        await new Promise((res) => setTimeout(res, Math.min(30000, 5000 * 2 ** (failsOnModel - 1))));
        continue;
      }
      if (!r.ok) throw new Error(`Gemini 오류 ${r.status}: ${text.slice(0, 300)}`);
      const j = JSON.parse(text);
      const out = (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
      if (!out) {
        this.log(`  빈 응답 (${j.candidates?.[0]?.finishReason || '?'}) — 재시도`);
        continue;
      }
      try {
        const parsed = parseJsonLoose(out);
        this.streak = 0;
        this.log(`  AI ${this.calls}회째 ${this.model} ${sec}초`);
        return parsed;
      } catch (e) {
        this.log(`  JSON 아님 — 재시도: ${out.slice(0, 80)}`);
        continue;
      }
    }
    throw new Error('Gemini 호출이 계속 실패했습니다.');
  }
}

export function parseJsonLoose(text) {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch { /* 아래에서 다시 시도 */ }
  const s = t.indexOf('{'), e = t.lastIndexOf('}');
  if (s >= 0 && e > s) return JSON.parse(t.slice(s, e + 1));
  throw new Error('JSON을 읽을 수 없는 응답: ' + t.slice(0, 200));
}
