# BookToVideo — Google Cloud 중심 자동화 아키텍처 (Ultra 월 \$100 크레딧 활용)

> **핵심 방향:** 8GB RAM 로컬 PC에 부담을 주지 않고, **사진 촬영·업로드부터 OCR → Nano Banana 실사화 → Veo 3.1 움직이는 영상 → Gemini AI TTS → FFmpeg 렌더링 → 유튜브 업로드**까지 전 과정을 **Google Cloud**에서 자동 실행합니다.

---

## 전체 클라우드 아키텍처

```mermaid
flowchart LR
  User["스마트폰 / PC 브라우저\n(카메라 촬영 · 스타일 선택 · OK 승인)"] --> CR["Google Cloud Run\n(BookToVideo Studio + FFmpeg + Poppler)"]
  CR --> GCS["Cloud Storage (GCS)\n원본 사진 · 실사 스틸 · Veo 클립 · 최종 MP4"]
  CR --> VAI["Vertex AI (Ultra 월 $100 크레딧)\n• Gemini OCR & 대본\n• Nano Banana 35mm 실사 변환\n• Veo 3.1 움직이는 영상\n• Gemini 2.5 AI TTS"]
  CR --> SM["Secret Manager\nYouTube OAuth · API 키 안전 보관"]
  CR --> YT["YouTube Data API v3\n비공개 자동 업로드 + 한글 SRT 자막"]
```

---

## 기존 로컬 방식 vs 클라우드 중심 방식

| 단계 | 기존 (8GB RAM PC) | 클라우드 중심 (Google Cloud) |
| :--- | :--- | :--- |
| **웹 스튜디오 실행** | PC 켜고 `start_studio.bat` 수동 실행 | **Cloud Run** 24시간 상시 실행 (폰에서도 바로 접속) |
| **사진·PDF 저장** | Google Drive 동기화 (`.git` 잠금 충돌 위험) | **Cloud Storage (GCS)** 버킷 직접 업로드 ([`cloud_storage_sync.mjs`](scripts/cloud_storage_sync.mjs)) |
| **PDF 추출 · OCR** | 로컬 PowerShell / 메모리 부족 위험 | Cloud Run 컨테이너 내 `pdftoppm` + Vertex AI Gemini Vision |
| **이미지 실사화** | 수동 다운로드/복사 | **Vertex AI Nano Banana** ([`stylize_photoreal_nanobanana.mjs`](scripts/stylize_photoreal_nanobanana.mjs)) |
| **움직이는 영상** | 정지 사진 줌인만 가능 | **Vertex AI Veo 3.1 Fast** ([`generate_veo_clips.mjs`](scripts/generate_veo_clips.mjs)) |
| **AI 음성 & 렌더링** | 로컬 CPU 100% 과부하 | **Gemini 2.5 AI TTS + Cloud Run FFmpeg** (`2 vCPU / 4GiB`) |
| **보안 / 시크릿** | 로컬 `.env` 파일 관리 | **Cloud Secret Manager** + Google 로그인 보호 |

---

## 크레딧 절약 단계별 로드맵 (천천히 안전하게 확장!)

> **기본 원칙:** 처음부터 Veo를 여러 컷 돌리지 않고, **월 \$1~\$5 수준**으로 검증한 뒤 반응이 좋을 때만 단계적으로 늘립니다. (안 쓰는 크레딧은 최대 12개월 누적 유지)

| 단계 | 월 예상 소모 | 운영 방식 |
| :--- | :---: | :--- |
| **1단계 (지금 시작 · 초절약 파일럿)** | **\$1 ~ \$3 / 월** | • Cloud Run `min-instances=0`, `max-instances=1`, `2Gi` (안 쓸 때 **\$0**)<br>• 이미지 실사화 1장 테스트(`--max 1`, ~\$0.045) → 5장 완성(~\$0.23)<br>• Veo 3.1 Fast **핵심 1컷 × 4초만 시범 생성**(`--max-clips 1 --duration 4`, **~\$0.60 ≈ 840원**) |
| **2단계 (검증 후 소량 제작 · 월 3~5편)** | **\$5 ~ \$15 / 월** | • 일반 대화 컷: **Nano Banana 실사 스틸 + FFmpeg 줌/자막** (거의 무료)<br>• 하이라이트 1~2컷만 Veo 4초 클립 혼합 (편당 약 **\$1.50 ≈ 2,100원**) |
| **3단계 (본격 자동화 · 월 15~20편)** | **\$35 ~ \$65 / 월** | • 책당 핵심 2~3컷 Veo + 전 장면 실사화 + 자동 유튜브 업로드 (Ultra \$100 크레딧 내 여유) |

- **코드 안전장치 기본 탑재**:
  - `generate_veo_clips.mjs`: 기본 **`--max-clips 1 --duration 4 --budget-cap 2.0`** (실수로 수십 달러 과금되는 일 원천 차단)
  - `stylize_photoreal_nanobanana.mjs`: 기본 **`--budget-cap 1.0`** + 이미 생성된 이미지는 자동 재사용(중복 과금 방지)
  - Google Cloud Billing에서 **월 예산 알림(\$5 / \$15 / \$50)**을 함께 켜 두는 것을 권장합니다.

---

## Cloud Run 초절약 배포 절차 (결제 연결 후)

1. **결제 계정(Ultra 크레딧) 연결**  
   - https://console.cloud.google.com/billing/linkedaccount?project=gen-lang-client-0117686963&utm_source=antigravity
2. **필수 Google Cloud API 활성화** (1회):
   ```bash
   gcloud services enable \
     run.googleapis.com \
     cloudbuild.googleapis.com \
     artifactregistry.googleapis.com \
     aiplatform.googleapis.com \
     storage.googleapis.com \
     secretmanager.googleapis.com \
     --project="gen-lang-client-0117686963" --quiet
   ```
3. **Cloud Run 초절약 배포** (`min-instances=0`으로 유휴 과금 \$0, `Dockerfile`에 `ffmpeg`, `poppler-utils`, `fonts-noto-cjk` 내장):
   ```bash
   CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy booktovideo-studio \
     --project="gen-lang-client-0117686963" \
     --source . \
     --run-upload \
     --region="us-east1" \
     --min-instances="0" \
     --max-instances="1" \
     --memory="2Gi" \
     --cpu="1" \
     --timeout="600" \
     --set-env-vars="GOOGLE_CLOUD_PROJECT=gen-lang-client-0117686963,GOOGLE_CLOUD_LOCATION=us-central1" \
     --labels="managed-by=antigravity" \
     --quiet
   ```
   *(접근 제어는 개인 크레딧 보호를 위해 Firebase Auth 로그인 또는 `--no-allow-unauthenticated` 비공개 구성 권장)*
