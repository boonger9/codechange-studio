// 가짜 Gemini 서버: 저장된 읽기(results/ai-cache)를 그대로 돌려줌 → 무료 횟수를 쓰지 않고 처리기 전체를 시험
// 사용: node tools/fake_gemini.mjs results/ai-cache/answer_01_b1_rotate.json 8099
import http from 'node:http';
import fs from 'node:fs';
const cache = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
let sys = 0, line = 0;
const strip = ({ _sys, _sysEnd, ...m }) => m;
function answer(prompt, images) {
  const take = (key, one) => (prompt.includes(`{"${key}":[`) ? { [key]: Array.from({ length: images }, one) } : one());
  if (prompt.includes('MEASURE TO FIX: ')) {
    const measure = JSON.parse(/MEASURE TO FIX: (.*)/.exec(prompt)[1]);
    const c = measure.items.find((i) => i.chord !== undefined);
    if (c) c.chord = 'Em'; else measure.items.unshift({ chord: 'Em' });
    return { measure, note: '첫 코드를 Em으로 바꿈' };
  }
  if (prompt.includes('Transcribe this system')) return take('systems', () => { const k = sys++ % cache.systems; return { keySignature: cache.keySignature, time: cache.time, title: cache.title, measures: cache.measures.filter((m) => m._sys === k).map(strip) }; });
  if (prompt.includes('Read ONLY (1) the Korean lyric')) return take('lines', () => { const k = line++ % cache.systems; return { verses: cache.lyricsReads[k] }; });
  return { ok: true };
}
http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => { b += d; });
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify({ models: [{ name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] }] }));
    const parts = JSON.parse(b).contents[0].parts;
    const out = answer(parts[0].text, parts.length - 1);
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] }, finishReason: 'STOP' }] }));
  });
}).listen(+process.argv[3] || 8099, '127.0.0.1');
