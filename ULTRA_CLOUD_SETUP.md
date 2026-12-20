# Google AI Ultra 월 \$100 크레딧 · Nano Banana + Veo 3.1 연동 가이드

Google AI Ultra 구독에 포함된 **월 \$100 Google Cloud / Gemini API 크레딧**을 `BookToVideo` 자동화 파이프라인에 연결해,  
**수채화/책 이미지 → 35mm 실사 사진(Nano Banana) → 살아 움직이는 실사 영상(Veo 3.1)**까지 한 번에 자동 생성하는 가이드입니다.

---

## 1. 1회 초기 설정 (Google Cloud 결제 크레딧 연결)

1. **Google AI Studio에서 Ultra 월 크레딧 청구**  
   - https://aistudio.google.com/learn/claim-google-ai-plan-credits-in-ai-studio
2. **Google Cloud 프로젝트(`gen-lang-client-0117686963`)에 결제 계정(Ultra 크레딧) 연결**  
   - https://console.cloud.google.com/billing/linkedaccount?project=gen-lang-client-0117686963&utm_source=antigravity
3. **Vertex AI API 활성화** (결제 연결 후 1회 실행):
   ```bash
   gcloud services enable aiplatform.googleapis.com --project="gen-lang-client-0117686963" --quiet
   ```
4. **로컬 환경파일(`~/.booktovideo.env`)에 프로젝트 ID 기록** (API 키/토큰은 절대 Git에 커밋 금지):
   ```dotenv
   GOOGLE_CLOUD_PROJECT=gen-lang-client-0117686963
   GOOGLE_CLOUD_LOCATION=us-central1
   GEMINI_IMAGE_MODEL=gemini-3.1-flash-image
   VEO_MODEL=veo-3.1-fast-generate-001
   ```

---

## 2. 자동화 실행 명령어 (로컬 PC / 로컬 에이전트 공통)

### ① 최신 코드 동기화 (`git pull`)
```bash
git pull origin main
node --test tests/test_*.mjs
```

### ② Nano Banana 실사 사진 변환 (이미지 → 35mm 영화 스틸컷)
- 이미 「소나기」 5컷 실사 버전(`web/assets/sonagi_photo_01..05.jpg`)은 저장소에 기본 포함되어 있습니다.
- 새 책이나 「흥부전」 등을 실사화할 때:
  ```bash
  # 1) 예상 비용·파일 목록 사전 확인 (과금 0원)
  node scripts/stylize_photoreal_nanobanana.mjs --book heungbu --style korean_period_drama --dry-run

  # 2) 실제 Vertex AI(Ultra 크레딧)로 변환 실행
  node scripts/stylize_photoreal_nanobanana.mjs --book heungbu --style korean_period_drama --backend vertex --project gen-lang-client-0117686963
  ```

### ③ Google Veo 3.1 Image-to-Video (실사 스틸 → 움직이는 `.mp4` 클립)
```bash
# 1) 예상 비용 확인 (기본 안전장치: 최대 3클립 × 6초)
node scripts/generate_veo_clips.mjs --book sonagi --source photoreal --max-clips 3 --dry-run

# 2) 실제 Veo 3.1 Fast 클립 생성 (04_assets/clips/sonagi/ 저장)
node scripts/generate_veo_clips.mjs --book sonagi --source photoreal --max-clips 3 --project gen-lang-client-0117686963
```

---

## 3. 월 \$100 Ultra 크레딧 예산 가이드 (참고)

| 단계 | 모델 | 단가(예시) | 책 1편 (5장 + 핵심 3컷 Veo) | 월 \$100 크레딧 제작 가능량 |
| :--- | :--- | :--- | :--- | :--- |
| **실사 사진 변환** | `gemini-3.1-flash-image` (Nano Banana 2) | 약 \$0.045 / 장 | 5장 ≈ **\$0.23** (약 320원) | **400+ 편** |
| **움직이는 영상 (I2V)** | `veo-3.1-fast-generate-001` (720p) | 약 \$0.15 / 초 | 3컷 × 6초 ≈ **\$2.70** (약 3,800원) | **약 35편 / 월** |
| **AI 자연음성 TTS** | `gemini-2.5-flash-preview-tts` | 매우 저렴 | 1편 ≈ **\$0.02 미만** | 무제한 수준 |

> **추천 전략:** 수동 명장면 실험은 **Gemini 앱 & Google Flow 크레딧**으로 테스트하고, 반복 제작되는 책 파이프라인은 위 스크립트로 **월 \$100 Google Cloud 크레딧** 안에서 자동 실행하세요!
