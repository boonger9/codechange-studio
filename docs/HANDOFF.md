---
title: "codechange-studio — AI 인수인계 문서"
updated: "2026-11-29 (한국 시간 오전 7시 기준)"
repo: "https://github.com/boonger9/codechange-studio (공개)"
owner: "이상후 목사 (대구우리교회) — GitHub boonger9"
status: "0단계 시험 진행 중 / 사이트 미개발"
read_with: "docs/설계서.md (v1.5), docs/test-log.md"
---

# codechange-studio — 다른 AI를 위한 인수인계 문서

## 0. 먼저 읽을 것

- 이 문서는 지금까지의 작업 상태를 **사실만** 정리한 것이다. 기준 문서는 `docs/설계서.md`(v1.5)이고, 시험 기록은 `docs/test-log.md`다. 셋이 다르면 **설계서 > 이 문서 > 다른 자료** 순으로 따른다.
- 사용자에게는 **한국어 존댓말**로 말한다. 설정·사용법은 **초등학생도 따라 할 만큼 쉽고 자세하게, 단계별로** 설명한다.
- **사용자는 악보를 읽지 못한다.** 악보 정답 확인, 채점, 음 판단을 사용자에게 맡기지 않는다. 정답을 아는 시험지로 프로그램이 자동 채점한다.
- 지켜야 할 것:
  - **운영비 0원.** 유료 API를 쓰지 않고 결제 수단을 연결하지 않는다.
  - **이미지 생성 AI로 악보를 그리지 않는다.**
  - 실행하지 않은 검사를 "완료"라고 쓰지 않는다.
  - API 키와 실제 악보는 저장소에 올리지 않는다. 직접 만든 시험곡은 예외다.
- 사용자의 요구: "최고의 결과, 무료, 조급하지 않게, 잘 검증하고 단계별로."

## 1. 무엇을 만드는가

**그림 악보(폰 사진·인터넷에서 받은 JPG/PNG/PDF·MusicXML)를 올리고 원하는 키를 고르면, 사람이 중간에 확인하지 않아도 정확히 조옮김된 완성본(멜로디+코드+가사 오선 악보)이 나오는 웹사이트.** 이상한 곳은 완성본에서 마디를 누르고 말로 "수정 요청"을 해서 고친다.

- 사용자: 이상후 목사 + 목사님이 **초청한 찬양인도자**(처음엔 1명). 공간은 하나이고 모든 곡을 함께 본다. 찬양팀은 로그인 없이 곡별 링크로 본다.
- 결과물: A4 인쇄·PDF, 폰·태블릿 화면.
- 1차 대상: 멜로디 한 줄 + 코드 + 한국어 가사(일반 CCM 찬양 악보).
- 예배 스튜디오(`boonger9/woori-studio`)와는 **완전히 별개**다. 그 저장소는 건드리지 않는다.
- 이전에 ChatGPT가 만든 `Score_Studio_AI_Handoff.md`는 이 설계로 대체되었다. 금지 규칙과 조옮김 계산 규칙만 설계서 §11에 계승했다.

## 2. 확정된 결정 (사용자 답변, 2026-11-28)

| 항목 | 결정 |
|---|---|
| 곡 공유 | 초청된 사람끼리 모든 곡 공유 (한 번 만든 곡은 키만 바꿔 재사용) |
| 대상 악보 | 멜로디 한 줄 + 코드 + 가사 |
| 완성본 모양 | 멜로디 + 코드 + 가사 오선 악보 |
| 의심 마디 | 화면에서만 작은 점으로 표시, 인쇄 시 숨김 |
| 찬양팀 링크 | 필요 (로그인 없이 그 곡 하나만) |
| 처리 시간 | 정확하면 한 곡 3~5분 괜찮음 |
| 결과물 | A4 인쇄·PDF + 폰·태블릿 화면 |
| 0단계 합격 기준 | 시험지에서 **틀린 곳 0개** |
| 이름 | `codechange-studio` (code = 화음 '코드'를 뜻함) |
| 수정 요청 | 초청된 누구나 가능, 기록이 남고 되돌리기 가능 |
| 올리는 방법 | ① 폰 카메라 ② 사진첩 ③ JPG·PNG ④ PDF(여러 쪽) ⑤ MusicXML(AI 없이 처리) |
| AI 붐빔 대응 | 대기열 + 자동 재시도 + 완성 알림, **시험을 통과한 모델만** 사용 |

## 3. 핵심 설계 원칙

1. **AI는 "보이는 것"만 적는다.** 조표 적용, 조옮김, 검산 같은 음악 이론 계산은 **프로그램**이 한다.
2. **키 바꾸기는 AI를 쓰지 않는다.** 자체 엔진으로 계산하고 별도 검산기로 다시 확인한다. AI는 새 악보를 처음 읽을 때만 쓴다.
3. **"합치기" 방식 (2026-11-29 시험 근거, 잠정):**
   - 음표·박자·붙임줄·조표·도돌이표는 **homr**(무료 오픈소스 악보 인식, 구글 미사용)가 읽는다.
   - 가사·코드·글자 기호(Fine, D.S.)·세뇨·1/2번 괄호는 **Gemini**(무료 API)가 읽는다.
   - 두 결과를 마디별로 정렬해 합친다. homr 마디의 박자가 틀리면 그 마디만 AI 읽기로 바꾸고 "의심"으로 표시한다.

## 4. 저장소 구조 (`boonger9/codechange-studio`)

| 경로 | 내용 | 상태 |
|---|---|---|
| `src/core/pitch.js` | 음높이·음정·조표 계산 | 완성 |
| `src/core/chord.js` | 코드 기호 읽기·표기·옮기기 (근음·베이스만 이동) | 완성 |
| `src/core/transpose.js` | **키 바꾸기 엔진** (조표·음표·코드 + 임시표 다시 계산, 이조악기는 안전 중단) | 완성 |
| `src/core/verify.js` | **독립 검산기** (MIDI 차이·음이름 칸·5도권 공식으로 따로 계산) | 완성 |
| `src/core/score.js` | **자동 채점기** (정렬 후 음높이·길이·가사·코드 등 11개 항목 오류 수) | 완성 |
| `src/core/model.js`, `xml.js`, `index.js` | MusicXML 정규화, 안전한 XML 읽기(엔티티·크기 차단), 공개 API `transposeXml()` | 완성 |
| `src/read/sheetjson.js` | AI가 쓰는 JSON 형식 ↔ MusicXML, `sanitizeSheet()` | 완성 |
| `src/read/imageprep.js` | P1 사진 다듬기: 품질 검사, 기울기 보정, 오선 줄(시스템)별 자르기 | 완성 (시험지 20장 모두 정확) |
| `src/read/prompts.js` | AI 지시문 (줄별·전체·재판정·비교). 코드에 아래 가사 글자 `syl` 포함 | 계속 개선 |
| `src/read/gemini.js` | Gemini 호출: 제한 시간, 모델 자동 선택·교체, 재시도, flash-lite 예비 | 완성 |
| `src/read/pipeline.js` | AI만으로 읽는 P1~P7 (줄별·전체 읽기 대조, 규칙 검사, 다시 그려 대조) | 완성 (합치기 방식이 우선 후보) |
| `src/read/merge.js` | **합치기** (homr + AI, 마디 정렬, 가사·코드 연결, 박자 틀린 마디 복구) | 1차 완성, 개선 중 |
| `src/read/renderNode.js` | Verovio + resvg로 조각 악보 PNG 그리기 | 완성 |
| `tests/fixtures/answer_01~05.musicxml` | 시험곡 5곡 정답 (직접 만든 곡·가사, 저작권 없음) | 완성 |
| `tests/sheets/A·A2·B·C` | 시험지: 깨끗한 그림 / PDF·데이터 / 망가뜨린 그림 15장 / 인쇄용 A4 PDF | 완성 (C 폰 사진은 아직) |
| `tests/unit/*.test.mjs` | 자동 테스트 **29개 모두 통과** (`npm test`) | 통과 |
| `tools/` | 시험지 생성, 그리기, 키 바꾸기 CLI, 0단계 실행기, 후보 비교 채점, 합치기 실행기, 가짜 AI | 완성 |
| `.github/workflows/stage0.yml` | AI만으로 읽기 시험 | 사용 중 |
| `.github/workflows/omr-compare.yml` | Audiveris·homr 비교 시험 | 사용 중 |
| `.github/workflows/hybrid.yml` | **합치기 시험** (homr 실행 → Gemini 줄별 읽기 → 합치기 → 채점) | 사용 중 |
| `results/` | 시험 결과 (Actions가 자동 기록). `HYBRID-LATEST.md`, `omr-compare.md`, `ai-cache/` | - |

## 5. 실행 환경과 제약

- **Claude 작업 공간은 GitHub 외 인터넷 접속이 막혀 있다.** 구글(Gemini) 접속이 안 되므로 AI 시험은 **GitHub Actions**에서 돌린다.
- 저장소 비밀값 `GEMINI_API_KEY`: 사용자가 등록 완료. AI Studio 프로젝트 이름은 `codechange-studio`이고, 무료 등급이다.
- **Gemini 무료 등급은 입력이 구글 제품 개선에 사용된다** (공식 가격 안내, 2026-11-28 확인). 시험곡은 문제없다. **실제 찬양 악보를 넣기 전에 사용자 결정이 필요하다.**
- 실행 방법:
  - `gh api -X POST repos/boonger9/codechange-studio/actions/workflows/<파일>.yml/dispatches -f ref=main -f 'inputs[...]=...'`
  - 결과는 저장소 `results/`에 커밋된다.
- 로컬 개발: `npm ci && npm test`. 시험지 다시 만들기는 `node tools/build_fixtures.mjs`. 그리기에는 `rsvg-convert`와 Leipzig 글꼴이 필요하다.

## 6. 시험 결과 요약 (자세한 내용은 `docs/test-log.md`)

**키 바꾸기:** 5곡 × 12키 × 3방향 = 180가지 경우 모두 검산 통과. 임시표·이명동음·슬래시 코드·G7(b9)·곡 중간 전조 테스트도 통과했다.

**AI만으로 읽기 (2026-11-28):**
- 정식 flash 모델(gemini-3.8/3.7/3.6/3.5-flash)은 503 "high demand"로 연결에 실패했다(한국 밤 12시).
- 예비 flash-lite로 시험곡 1을 읽은 결과 **31개 오류**였다. 음높이 23개는 4~5도 낮게 읽었고, 코드 위치 8개가 틀렸다. 가사·박자·코드 이름은 0개 오류.

**악보 인식 프로그램 비교 (구글 미사용):**

| 후보 | 깨끗한 5장 | 망가뜨린 15장 | 판단 |
|---|---|---|---|
| **homr** | 음높이·박자 0 | 음높이·박자·붙임줄·조표·마디 수 0, 음표 빠짐 1, 반복·기호 12 | **음표 담당 채택** |
| Audiveris 5.11 | 음높이 0, 길이 3, 기호 3 | 흐린 그림 5장 전부 실패 | 제외 |
| oemer | 실행 불가 (onnxruntime 충돌, CPU core dump) | 실행 불가 | 제외 |

**합치기 1회차 (깨끗한 5곡, homr + gemini-3.5-flash-lite):**
- 합계 **107개** 오류. AI 혼자는 291개, homr 혼자는 283개였다.
- 음높이·박자는 5곡 모두 0개.
- 남은 오류: **가사가 칸 밀림**(2·3·4번 곡)과 **코드 자리**(1번 곡 7개).
- 원인: 가벼운 AI가 음표 개수를 잘못 세서, 그 순서로 붙인 가사·코드가 밀린다.
- 합치기 단위 시험(AI를 완벽하다고 가정)에서는 homr 결과 20장 모두 0개였다(박자 틀린 마디 복구 포함).

**합치기 2회차 (2026-11-29, homr + gemini-3.6-flash + RapidOCR 한국어 글자 위치):**
- A계단 5곡 합계 107 → **3개**. 음높이·박자·코드 이름은 0. 남은 3개는 모두 AI 한글 오독(으→은, 렵→럽, 늘→느).
- 방식: homr=음표, AI=가사·코드 **내용**, RapidOCR=가사·코드 **위치 말뚝**. 순서 보존 정렬 + 말뚝 사이는 AI 글자로 채움 (`src/read/geoalign.js`).
- B계단 15장: **음높이·박자 15장 모두 0개**. 정식 모델로 읽은 6장은 가사·코드도 0개. 예비 flash-lite로 읽힌 11장은 가사·코드 오류 합계 194개 → 정식 모델로 다시 읽어야 함.
- 기울어진 사진은 homr·글자 인식 전에 `tools/deskew.mjs`로 바로 세운다.
- 기울어진 사진: 가사·코드 행을 위에서부터 순서로 줄에 배정, 코드-가사 짝은 기울기만큼 가로 보정, 인식이 줄 전체를 놓치면 AI 가사로 채움(음표 수가 같을 때만).

**사이트 첫 화면 (2026-11-29 배포):** https://boonger9.github.io/codechange-studio/
- `site/`(화면) + `tools/build_site.mjs`(src/core·Verovio·Leipzig 글꼴·시험곡을 `_site/`로 묶음) + `.github/workflows/pages.yml`(main에 push하면 자동 배포, Pages 소스는 GitHub Actions로 사용자가 켬).
- 되는 것: 시험곡 5곡, MusicXML 올리기(이 기기 localStorage에 저장), 키 바꾸기(검산 통과만 표시), 폰·화면 보기, A4 인쇄·PDF, MusicXML 내려받기.
- 아직: 사진·PDF 읽기 연결(서버 필요), 로그인·공유(Firebase), 수정 요청.
- 작업 공간에서는 github.io에 접속할 수 없다 → 로컬 `python3 -m http.server -d _site` + Playwright(google-chrome)로 시험한다.

**로그인·공유 (2026-12-01):**
- Firebase 프로젝트는 Gemini 키와 같은 GCP 프로젝트 `gen-lang-client-0398558715`(이름 codechange-studio, Spark 무료)이다. 계정의 프로젝트 한도 때문에 이렇게 정했다.
- 설정 상태: 구글 로그인 사용, 승인된 도메인 `boonger9.github.io`, Firestore Standard (default). 브라우저 키는 Firebase API 25개로 제한, Gemini 키는 Gemini API로만 제한(확인함).
- 관리자는 `boonger235@gmail.com`(규칙에 고정)이고, 초청 명단은 `access/members.emails`다. 곡은 `songs/{id}`(MusicXML 포함, 0.9MB 미만), 고친 기록은 `songs/{id}/history`.
- `firestore.rules`는 에뮬레이터 시험 11개가 모두 통과했다(`rules-test.yml`). **콘솔에 규칙을 붙여 넣는 일은 사용자가 한다**(서비스 계정 키 없음).
- 사이트: `site/fb-entry.js`를 esbuild로 묶어 `lib/fb.js`를 만들고, Firestore 오프라인 캐시를 쓴다. 작업 공간에서는 Firebase에 접속할 수 없으므로 로그인 실사용 시험은 사용자 기기에서만 가능하다.

**사진 올리기·처리기·찬양팀 링크·수정 요청 (2026-12-01 오전):**
- 사이트에서 사진을 긴 쪽 3000px 이하 JPEG로 줄이거나 PDF 그대로 받아, `jobs/{id}`(kind=read)와 `jobs/{id}/parts/{000..}`(0.9MB 조각, Bytes)로 올린다.
- 처리기 `tools/worker.mjs`: `.github/workflows/worker.yml`이 5분마다 실행하고, 대기열 확인(--check) 후 작업이 있을 때만 homr를 설치해 처리한다. 순서는 바로 세우기 → homr → RapidOCR → Gemini(`src/read/hybrid.js`) → 같은 키 조옮김 검산 → `songs` 저장(source=photo, suspects=의심 마디 번호) → 조각 삭제.
  - 사진 읽기는 정식 모델만 쓰고, 수정 요청은 lite도 허용한다. AI 한도 소진이나 붐빔이면 작업을 실패로 두지 않고 queued로 돌려 다음 실행에서 다시 시도한다(최대 30회).
  - 30분 넘게 working인 작업은 다시 queued로 돌린다.
  - 공개 저장소라 로그에 가사·코드·AI 응답을 남기지 않는다(aiLog 필터, 오류는 앞부분만).
- 수정 요청: 사이트에서 마디를 누르고 말로 요청하면 `jobs`(kind=fix, measure, request)가 생긴다. 처리기가 `fixPrompt`로 그 마디만 고치고, 박자가 바뀌었는데 요청에 박자 언급이 없으면 거부한다. 고치기 전 xml은 history에 남기고, 찬양팀 링크도 다시 옮긴다.
- 되돌리기는 사이트가 직접 한다(history 추가 + 곡 xml 교체 + 링크 갱신).
- 찬양팀 링크: `shares/{무작위 id}`(그 키로 옮긴 xml). 누구나 get만 가능하고, 주소는 `#/t/<id>`이다.
- 전체 시험 `worker-e2e.yml`(Firestore 에뮬레이터): 01 기울임 사진 → 119초, 틀린 곳 0개, 의심 7·8마디. 수정 요청(2마디 첫 코드 Em) 성공, 기록 1개, 링크 갱신 확인.
- 사용자가 할 일: `FIREBASE_SA` 비밀값(서비스 계정 키) 등록, 새 `firestore.rules` 게시(규칙 시험 16개 통과).
- 2026-12-01 08시경 GitHub Pages 배포가 GitHub 쪽 오류("Fetching artifact metadata failed")로 연속 실패해서 나중에 다시 배포한다.

**실제 사진·처리기 깨우기 (2026-12-01 저녁):**
- 실제 폰 사진(모니터 촬영) 시험곡 1을 처음 읽었을 때는 46개가 틀렸다. `preparePhoto`(3400px, 조명만 고르게)로 바꾼 뒤 **3개**가 되었다(test-log C계단). 사진 5장은 `tests/sheets/C_photos/`에 있다.
- GitHub 일정 실행(schedule)이 전혀 돌지 않는다 → 목사님 구글 계정의 Apps Script 웹 앱(`tools/apps-script/kick.gs`, GH_TOKEN 스크립트 속성 = fine-grained PAT, Actions RW, 저장소 1개, 만료 없음)으로 대신했다.
  - 사이트가 사진 올리기·수정 요청·다시 시도 때 `WORKER_KICK_URL`(site/firebase-config.js)을 부른다. 시험해 보니 9초 만에 worker.yml이 실행됐다.
  - 30분마다 실행하는 트리거는 사용자에게 추가를 안내했지만 확인하지 못했다(worker.yml 실행 기록으로 확인할 것).
- 12/1 오후 6시쯤 모든 정식 flash 모델이 하루 한도 소진 → C 사진 2~5와 B 남은 7장은 12/2 17:20에 시험한다(예약 작업 있음).

**12/2 상황:**
- Apps Script 30분 깨우기가 잘 돈다(worker.yml이 시간마다 2회 실행). GitHub schedule은 하루에 1회 정도만 돌았다.
- 구글 AI가 매우 불안정하다. 3.6-flash만 느리게 응답했고, 나머지는 무응답·503·하루 한도였다. C 사진 3~5번은 아직 시험하지 못했다.
- 실제 책 종이 악보 사진 결과(test-log): 조표는 AI 우선, 옆으로 찍은 사진은 자동으로 세운다. 두 곡이 함께 찍힌 사진은 잘라서 올리도록 안내한다.
- 다음: 목사님이 실제 사진을 사이트로 올리면 결과 화면 캡처를 받아 원본과 대조한다. C 3~5번과 B 남은 7장은 AI가 될 때 다시 돌린다.

## 7. 바로 다음 할 일 (순서대로)

1. **B계단 남은 7장(03 그림자, 04·05 전부)을 정식 모델로 다시 읽기**: `hybrid.yml`을 `sheets=tests/sheets/B, use_cache=yes, no_lite=yes`로 실행한다. 한도는 모델마다 하루 20회이고, 24시간 단위로 풀리는 것으로 보인다. 정식 모델로 읽은 B 8장은 0·0·0·0·9·0·3·4개다.
2. **가사 다시 읽기 + 다수결** 시험: A계단을 새로 호출(`lyricsReads` 생성)해서 남은 AI 오독 3개가 줄어드는지 본다. (현재 A 캐시에는 `lyricsReads`가 없다.)
3. **AI 호출 줄이기 설계**: 하루 20회/모델이면 A4 한 장(8~12회)은 모델당 하루 2곡 정도. 쪽 전체를 한 번에 읽기, 가사 다시 읽기는 의심 줄만 등을 시험한다.
4. A·A-2·B 모두 0개가 되면 사용자에게 **C계단**을 쉬운 말로 요청한다. `tests/sheets/C/print_5songs_A4.pdf`를 인쇄해서 폰으로 찍어 올리는 것이다(`tests/sheets/C_photos/`, 파일 이름에 `answer_0X` 포함).
5. D계단: 실제 「불을 내려 주소서」 원본 사진을 처리한다. 점수 없이 참고용으로 본다.
6. **homr·RapidOCR를 어디서 돌릴지 결정한다.** 후보는 오라클 무료 ARM 서버(사용자 보유, 오사카)와 비공개 저장소 Actions다. 실제 악보가 공개 저장소에 올라가면 안 된다. onnxruntime ARM 호환은 스모크 테스트가 필요하다. homr는 AGPL-3.0(판매하게 되면 재검토).
7. 설계서 v1.6 반영: 하이브리드 확정, 가사 붙여넣기를 교정 사전으로, 코드 표기 통일, 인도자용 버튼 수정 화면, 오라클 처리.
8. 그 뒤 1~4단계를 진행한다: 사이트(GitHub Pages + Firebase Firestore Spark + Apps Script), 수정 요청, 초청, 찬양팀 링크, 대기열·자동 재시도.

## 8. 주의할 점 (실제로 겪은 것)

- 최신 Gemini 모델은 붐빌 수 있다(503, 5분 넘는 무응답). `gemini.js`에 제한 시간과 모델 교체가 들어 있다.
- `gemini-2.5-flash`는 새 사용자에게 404, `gemini-omni-*`는 무료 한도가 0(429)이었다.
- homr와 oemer를 같은 파이썬 환경에 설치하면 onnxruntime 버전이 충돌한다. **venv를 분리**하고 homr에는 `onnxruntime`을 명시 설치한다.
- Verovio SVG를 PNG로 바꿀 때 Leipzig 글꼴이 없으면 코드의 ♯·♭가 네모로 나온다.
- 망가뜨린 시험지 만들기: ImageMagick 그라데이션은 8비트 줄무늬가 생긴다. 16비트 + 잡음으로 만들었다.
- 사진 다듬기: sharp로 회전하면 3채널이 되므로 `greyscale().extractChannel(0)`이 필요하다. 오선 찾기는 "얇은 선 강조"(위아래 이웃과의 차이) 방식이라 그림자에도 강하다.

## 9. 사용자와 일하는 방식

- 사용자는 기술 용어보다 **결과와 다음 할 일**을 원한다. 진행 상황은 짧고 쉬운 한국어로 알린다.
- 사용자 손이 필요한 일(설정 화면 등)은 **화면 순서대로 하나씩** 안내한다. 사용자가 화면 캡처로 확인을 요청하면 그 화면 기준으로 답한다.
- 완성 가능성 등은 **과장 없이** 말한다. 지금까지의 판단은 이렇다. "대부분의 곡이 바로 쓸 수 있게 나오고 가끔 수정 요청으로 고치는 도구"는 가능성이 높다. "모든 악보 100% 무오류"는 보장 불가다. 실제 시중 악보 시험이 진짜 관문이다.
