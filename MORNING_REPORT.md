# BookToVideo 아침 보고서 (2026-12-21)

밤사이 추가 비용 **$0.00**으로 **최종 QA 검증 완료 MP4 영상 3편**, 문장별 칼싱크 렌더러 업그레이드, 그리고 **Ultra Cloud (\$100/월 크레딧) 연동 사전 점검**을 모두 마쳤습니다.

---

## 1. 최종 완성 영상 3편 (`08_final_video/`)

| 작품 · 버전 | 파일 | 컷 수 / 길이 / 용량 | 화질 / 오디오 / 자막 | 디코드 QA |
| :--- | :--- | :--- | :--- | :---: |
| **「소나기」 35mm 실사 영화판** *(신규)* | `08_final_video/sonagi_35mm_cinema_final.mp4` | **10컷** / **151.65초** / **22.3 MB** | 1280×720 24fps, Gemini `Aoede` + 빗소리 앰비언트 + 34큐 자막 | **PASS (0 errors)** |
| **「소나기」 수채화 야담판** | `08_final_video/sonagi_yadam_final.mp4` | **14컷** / **151.65초** / **28.9 MB** | 1280×720 24fps, Gemini `Aoede` + 빗소리 앰비언트 + 34큐 자막 | **PASS (0 errors)** |
| **「흥부전」 만화풍 칼싱크판** *(업그레이드)* | `08_final_video/heungbu_yadam_final.mp4` | **11컷** / **52.49초** / **13.1 MB** | 1280×720 24fps, Gemini `Puck` + 따뜻한 앰비언트 + 12큐 자막 | **PASS (0 errors)** |

### 검수 확인 사항 (`script-verifier` 전수 통과)
- 세 파일 모두 `ffmpeg -v error -i <mp4> -f null -` 전체 디코드 **오류 0건**
- 「흥부전」 `--scene-durations` 칼싱크 반영 검증 완료:
  - `8.0s`: 대문 밖 내쫓김 컷 ↔ *"흥부가 굶주린 식구들을 위해 쌀을 빌리러 갔다가,"*
  - `24.0s`: 제비 박씨 낙하 컷 ↔ *"다음 해 봄 제비는 고마움의 표시로 박씨 하나를 물어다 주었습니다."*
  - `46.0s`: 형제 화해 포옹 컷 ↔ *"결국 잘못을 빈 놀부를 흥부가 따뜻하게 안아 주며,"*
- 「소나기」 35mm 실사판: 기존 `sonagi_photo_01~05.jpg` + 신규 Kodak Vision3 35mm 실사 5컷(스웨터 정물, 조약돌 황혼, 먹구름 갈대, 개울 업기, 달빛 호두) 조합, `Malgun Gothic` 굵은 흰색 + 검은 테두리 자막 깨짐(`□□□`)·잘림 없음

---

## 2. 코드 업그레이드 & Ultra Cloud 사전 준비

- **`scripts/render_yadam_video.mjs`**: `--scene-durations "6.6,3.8,..."` 옵션 추가 + `%TEMP%` 안전 경로 렌더링 + Pass 4 디코드 무결성 게이트
- **`C:\Users\minji\.booktovideo.env`** (비밀 키 미수정/미출력, 기본값만 안전 추가):
  - `GOOGLE_CLOUD_PROJECT=gen-lang-client-0117686963`
  - `GOOGLE_CLOUD_LOCATION=us-central1`
  - `GEMINI_IMAGE_MODEL=gemini-3.1-flash-image`
  - `VEO_MODEL=veo-3.1-fast-generate-001`
- **과금 0원 `--dry-run` 검증 통과:**
  - `node scripts/stylize_photoreal_nanobanana.mjs --book heungbu --style korean_period_drama --dry-run` → 3장 ≈ **\$0.135**
  - `node scripts/generate_veo_clips.mjs --book sonagi --source photoreal --max-clips 1 --dry-run` → 1클립 × 4초 ≈ **\$0.60**

---

## 3. 아침에 바로 이어갈 다음 단계 (선택)

1. **새 대화 열기(Google Cloud 플러그인 활성화):** 이 기존 대화에는 Google Cloud 플러그인이 아직 로드되지 않았습니다. 새 대화에서 `git pull origin main` 후 **Veo 3.1 Fast 실제 움직이는 클립 1개(4초, 약 \$0.60)** 부터 테스트해 보세요.
2. **Gemini TTS 멀티보이스 나머지 라인 이어 뽑기:** 일일 무료 한도 초기화 후 아래 두 명령 실행 시 저장된 클립은 건너뛰고 이어서 생성됩니다.
   - `node scripts/generate_sonagi_drama_audio.mjs` (`015`~`023`번)
   - `node scripts/generate_multivoice_gemini.mjs all` (`006`~`023`번)
3. **YouTube 비공개 자동 업로드:** `C:\Users\minji\.booktovideo\youtube_client_secret.json` 배치 후 `node scripts/run_pipeline.mjs sonagi` 실행
