// Gemini API 호출 (Node 18+·브라우저 공용 fetch). 키는 호출하는 쪽에서 넣어 줌 — 코드·저장소에 키 금지
const BASE = 'https://generativelanguage.googleapis.com/v1beta';

export class GeminiClient {
  constructor({ apiKey, model = null, log = () => {}, minIntervalMs = 4500 }) {
    if (!apiKey) throw new Error('Gemini API 키가 없습니다.');
    this.apiKey = apiKey;
    this.model = model;
    this.log = log;
    this.calls = 0;
    this.minIntervalMs = minIntervalMs; // 무료 등급 분당 한도 보호
    this.last = 0;
  }

  async listModels() {
    const r = await fetch(`${BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': this.apiKey } });
    if (!r.ok) throw new Error(`모델 목록 실패 ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    return (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace(/^models\//, ''));
  }

  /** 모델을 지정하지 않으면: 이름에 flash가 들어가고 lite·image·tts·preview가 아닌 것 중 버전이 가장 높은 것 */
  async pickModel() {
    if (this.model) return this.model;
    const names = await this.listModels();
    const ver = (n) => (n.match(/(\d+(?:\.\d+)?)/) || [0, 0])[1] * 1;
    const ok = names.filter((n) => /flash/.test(n) && !/lite|image|tts|audio|live|embedding|preview|exp|thinking/.test(n));
    const pool = ok.length ? ok : names.filter((n) => /flash/.test(n) && !/image|tts|audio|live|embedding/.test(n));
    pool.sort((a, b) => ver(b) - ver(a) || a.length - b.length);
    if (!pool.length) throw new Error('쓸 수 있는 Gemini 모델을 찾지 못했습니다: ' + names.join(', '));
    this.model = pool[0];
    this.log(`모델 자동 선택: ${this.model} (후보: ${pool.slice(0, 5).join(', ')})`);
    return this.model;
  }

  /** prompt + 이미지들 → JSON 객체 */
  async json(prompt, images = [], { temperature = 0 } = {}) {
    const model = await this.pickModel();
    const parts = [{ text: prompt }];
    for (const img of images) parts.push({ inline_data: { mime_type: img.mime || 'image/png', data: img.base64 } });
    const body = { contents: [{ role: 'user', parts }], generationConfig: { temperature, responseMimeType: 'application/json' } };
    for (let attempt = 0; attempt < 6; attempt++) {
      const wait = this.last + this.minIntervalMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.last = Date.now();
      this.calls++;
      const r = await fetch(`${BASE}/models/${model}:generateContent`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey }, body: JSON.stringify(body),
      });
      if (r.status === 429 || r.status >= 500) {
        const t = await r.text();
        const backoff = Math.min(60000, 5000 * 2 ** attempt);
        this.log(`재시도 ${attempt + 1} (${r.status}) ${backoff / 1000}초 대기: ${t.slice(0, 160)}`);
        if (r.status === 429 && /per day|PerDay|daily/i.test(t)) throw new Error('오늘의 무료 사용량을 다 썼습니다 (하루 한도).');
        await new Promise((res) => setTimeout(res, backoff));
        continue;
      }
      if (!r.ok) throw new Error(`Gemini 오류 ${r.status}: ${(await r.text()).slice(0, 300)}`);
      const j = await r.json();
      const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      if (!text) throw new Error('Gemini 응답이 비었습니다: ' + JSON.stringify(j).slice(0, 300));
      return parseJsonLoose(text);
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
