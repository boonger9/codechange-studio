// XML 읽기·쓰기 (브라우저: 내장 DOMParser / Node: @xmldom/xmldom)
let ParserImpl = globalThis.DOMParser;
let SerializerImpl = globalThis.XMLSerializer;

export async function ensureXml() {
  if (!ParserImpl) {
    const x = await import('@xmldom/xmldom');
    ParserImpl = x.DOMParser;
    SerializerImpl = x.XMLSerializer;
  }
}

const MAX_BYTES = 5 * 1024 * 1024;

/** 안전하게 MusicXML 읽기: 크기 제한, 엔티티 선언 거부, 루트 확인 */
export function parseMusicXml(text) {
  if (!ParserImpl) throw new Error('ensureXml()을 먼저 호출해야 함');
  if (typeof text !== 'string' || text.length === 0) throw new Error('빈 파일입니다.');
  if (text.length > MAX_BYTES) throw new Error('파일이 너무 큽니다 (5MB 초과).');
  if (/<!ENTITY/i.test(text)) throw new Error('안전하지 않은 XML(엔티티 선언)이라 열 수 없습니다.');
  let errors = [];
  const parser = new ParserImpl({ onError: (lvl, msg) => { if (lvl !== 'warning') errors.push(msg); } });
  let doc;
  try {
    doc = parser.parseFromString(text, 'application/xml');
  } catch (e) {
    throw new Error('MusicXML 형식이 깨져 있습니다: ' + String(e.message || e).slice(0, 120));
  }
  const perr = doc.getElementsByTagName('parsererror')[0];
  if (perr || errors.length) throw new Error('MusicXML 형식이 깨져 있습니다: ' + (errors[0] || perr.textContent).slice(0, 120));
  const root = doc.documentElement;
  if (!root || root.nodeName !== 'score-partwise') {
    throw new Error(root && root.nodeName === 'score-timewise' ? 'score-timewise 형식은 아직 지원하지 않습니다.' : 'MusicXML 악보 파일이 아닙니다.');
  }
  return doc;
}

export function serialize(doc) {
  return new SerializerImpl().serializeToString(doc);
}

export const kids = (el, tag) => Array.from(el.childNodes).filter((n) => n.nodeType === 1 && (!tag || n.nodeName === tag));
export const kid = (el, tag) => kids(el, tag)[0] || null;
export const txt = (el, tag) => {
  const k = kid(el, tag);
  return k ? k.textContent.trim() : null;
};
