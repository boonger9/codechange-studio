// 찬양 스튜디오 — 처리기 깨우기 (Google Apps Script)
// 사이트에서 사진을 올리거나 수정 요청을 하면 이 주소를 부르고, 이 스크립트가 GitHub의 처리기를 바로 실행시킨다.
// 30분마다 한 번씩도 실행해서, 구글 AI가 붐벼 기다리던 작업을 다시 시도하게 한다.
// 필요한 설정: 프로젝트 설정 → 스크립트 속성 → GH_TOKEN (GitHub 토큰, Actions 읽기·쓰기 권한만)
const REPO = 'boonger9/codechange-studio';

function doGet() { return out_(kick_()); }
function doPost() { return out_(kick_()); }
function kick() { kick_(); } // 시간 트리거용

function kick_() {
  const cache = CacheService.getScriptCache();
  if (cache.get('recent')) return 'skip'; // 1분 30초 안에 두 번 부르면 한 번만
  cache.put('recent', '1', 90);
  const token = PropertiesService.getScriptProperties().getProperty('GH_TOKEN');
  if (!token) return 'no-token';
  const r = UrlFetchApp.fetch('https://api.github.com/repos/' + REPO + '/actions/workflows/worker.yml/dispatches', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
    payload: JSON.stringify({ ref: 'main' }),
    muteHttpExceptions: true,
  });
  return String(r.getResponseCode()); // 204 = 성공
}

function out_(s) { return ContentService.createTextOutput(s); }
