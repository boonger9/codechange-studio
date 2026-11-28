# codechange-studio

그림 악보(사진·PDF)를 올리고 원하는 키를 고르면, 정확하게 조옮김된 완성본 악보를 만들어 주는 초청제 웹사이트.

- 설계서: [`docs/설계서.md`](docs/설계서.md) — 모든 작업의 기준
- 현재 단계: **0단계 시험** (AI가 악보를 얼마나 정확히 읽는지, 정답을 아는 시험지로 자동 채점)

## 폴더

| 폴더 | 내용 |
|---|---|
| `src/core/` | 키 바꾸기 엔진, 독립 검산기, 자동 채점기 (AI 사용 안 함) |
| `src/read/` | 사진 다듬기(P1), AI 지시문, 읽기 순서(P1~P7), AI가 본 것을 적는 JSON ↔ MusicXML |
| `tests/fixtures/` | 시험곡 5곡 정답 데이터 (직접 만든 곡, 저작권 문제 없음) |
| `tests/sheets/` | 시험지: A 깨끗한 그림 / A2 PDF·데이터 파일 / B 망가뜨린 그림 / C 인쇄용 PDF·폰 사진 |
| `tools/` | 시험지 만들기, 그리기, 0단계 실행기, 가짜 AI(배관 시험용) |
| `results/` | 0단계 시험 결과 보고서 (Actions가 기록) |

## 명령

```bash
npm ci
npm test                                   # 자동 테스트 (AI 사용 안 함)
node tools/transpose_cli.mjs 입력.musicxml A down 출력.musicxml   # 키 바꾸기 + 검산
GEMINI_API_KEY=... node tools/stage0.mjs --stage A               # 0단계 시험 (AI 사용)
```

## 원칙

- AI는 "보이는 것"만 적는다. 조표 적용·조옮김·검산은 프로그램이 한다.
- 이미지 생성 AI로 악보를 그리지 않는다. 확인하지 않은 것을 완료라고 하지 않는다.
- 악보 파일·API 키는 저장소에 올리지 않는다 (시험용 자작곡 제외).
- 악보 그리기: [Verovio](https://www.verovio.org) (LGPLv3, 수정 없이 사용)
