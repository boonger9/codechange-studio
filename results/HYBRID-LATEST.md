# 합치기 시험 — tests/sheets/B — 2026-11-29T07:40:12.757Z

- 모델: gemini-3.6-flash, gemini-3.5-flash
- AI 호출: 22회

| 시험지 | 최종 틀린 곳 | 순서 기반 | 위치(글자인식만) | AI 혼자 | homr 혼자 | 음높이 | 길이 | 쉼표 | 붙임줄 | 가사 | 코드 | 코드 위치 | 음표 빠짐·추가 | 조표·박자표 | 마디 수 | 반복·기호 | 의심 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| answer_01_b1_rotate.jpg | 6 | 0 | 7 | 29 | 38 | 0 | 0 | 0 | 0 | 5 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| answer_01_b2_blur.png | 1 | 1 | 2 | 20 | 38 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| answer_01_b3_shadow.jpg | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_02_b1_rotate.jpg | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_02_b2_blur.png | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_02_b3_shadow.jpg | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_03_b1_rotate.jpg | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_03_b2_blur.png | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_03_b3_shadow.jpg | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_04_b1_rotate.jpg | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_04_b2_blur.png | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_04_b3_shadow.jpg | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_05_b1_rotate.jpg | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_05_b2_blur.png | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |
| answer_05_b3_shadow.jpg | 실패 | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - |

**합계: 합치기 7개 / AI 혼자 49개 / homr 혼자 76개 (실패 13)**

## 틀린 곳
- answer_01_b1_rotate.jpg [가사] 7마디 1절: 정답 `의` / 결과 `(없음)`
- answer_01_b1_rotate.jpg [가사] 7마디 1절: 정답 `사` / 결과 `(없음)`
- answer_01_b1_rotate.jpg [가사] 7마디 1절: 정답 `랑` / 결과 `(없음)`
- answer_01_b1_rotate.jpg [가사] 7마디 1절: 정답 `노` / 결과 `(없음)`
- answer_01_b1_rotate.jpg [가사] 8마디 1절: 정답 `래` / 결과 `(없음)`
- answer_01_b1_rotate.jpg [코드 위치] 3마디: 정답 `3마디 3박` / 결과 `3마디 4박`
  - (위치) 줄 2, 가사 글자 25개 중 19개 배치, 코드 13개 중 13개 배치, 교정 0건
- answer_01_b2_blur.png [가사] 2마디 1절: 정답 `떠` / 결과 `띠`
  - (위치) 줄 2, 가사 글자 24개 중 24개 배치, 코드 9개 중 9개 배치, 교정 6건
- answer_01_b3_shadow.jpg: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_02_b1_rotate.jpg: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_02_b2_blur.png: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_02_b3_shadow.jpg: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_03_b1_rotate.jpg: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_03_b2_blur.png: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_03_b3_shadow.jpg: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_04_b1_rotate.jpg: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_04_b2_blur.png: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_04_b3_shadow.jpg: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_05_b1_rotate.jpg: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_05_b2_blur.png: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
- answer_05_b3_shadow.jpg: 실패 — Gemini 오류 404: {
  "error": {
    "code": 404,
    "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-
