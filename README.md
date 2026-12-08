# 한눈 업스케일러

사진을 올리면 브라우저 안에서 AI(Real-ESRGAN general-x4v3)가 2~4배로 선명하게 키워 주는 정적 웹앱입니다. 서버·가입·업로드 없음.

- 흐름: 사진 선택/드래그/붙여넣기 → 원본 미리보기 + 조건 선택(배율 2×/3×/4×, 확대 방식, 저장 형식) → 「업스케일 시작」 → 원본·결과 비교 → 다운로드. 조건을 바꾸고 다시 시작할 수 있어요(자동 업스케일 없음).
- AI: onnxruntime-web (WebGPU 우선, 없으면 WASM 멀티스레드) + 타일 처리(큰 사진도 메모리 안전) + 자체 검사
- 폴백: AI 로드 실패 / 기기가 느림(예상 120초 초과) / 큰 사진 → 고전 보간(Lanczos·바이큐빅·쌍선형 + 언샤프)
- 조건 선택 패널: 배율(결과 크기 표시·추천 표시), 확대 방식(AI/Lanczos/바이큐빅/쌍선형), 선명도(고전 방식일 때), 저장 형식

## 구조
```
index.html  style.css
src/app.js      UI·흐름
src/ai.js       ONNX 엔진, 타일링
src/classic.js  Lanczos 등 고전 보간
models/         realesr-general-x4v3.onnx (BSD-3, 4.9MB)
vendor/ort/     onnxruntime-web 1.23.2 (MIT)
_headers        COOP/COEP (WASM 멀티스레드용)
```
## 로컬 실행
`python3 serve.py 8765` → http://localhost:8765 (Netlify 등 배포 시 `_headers` 적용 필요)

모델 교체/추가는 `src/ai.js` 의 `MODEL_URL` 과 입출력 배율만 맞추면 됩니다.
