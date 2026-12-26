// 공개 API
import { ensureXml, parseMusicXml, serialize } from './xml.js';
import { planTransposition, transposeDoc, UnsupportedError } from './transpose.js';
import { verifyTransposition } from './verify.js';

export { ensureXml, parseMusicXml, serialize, UnsupportedError };

/**
 * 키 바꾸기 + 검산. 검산 실패 시 ok:false (완성본으로 내보내면 안 됨)
 * @param {string} xmlText 원래 키 MusicXML
 * @param {string} targetTonic 'A', 'Bb', 'F#' ...
 * @param {'nearest'|'up'|'down'} direction
 */
export async function transposeXml(xmlText, targetTonic, direction = 'nearest') {
  await ensureXml();
  const orig = parseMusicXml(xmlText);
  const work = parseMusicXml(xmlText);
  const plan = planTransposition(work, targetTonic, direction);
  const stats = transposeDoc(work, plan.interval);
  const outText = serialize(work);
  // 검산은 다시 읽은 결과물로 한다 (저장될 문자열 그대로 검사)
  const check = verifyTransposition(orig, parseMusicXml(outText), plan.interval);
  return { ok: check.ok, xml: outText, plan, stats, check };
}

export { addBeams } from './beams.js';
