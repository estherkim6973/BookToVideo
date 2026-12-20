# BookToVideo — 자동화 고전 문학 유튜브 제작 파이프라인

> 🌐 **웹 스튜디오:** https://estherkim6973.github.io/BookToVideo/  
> 📚 **프로젝트 문서:** https://estherkim6973.github.io/BookToVideo/docs/

책 촬영/스캔 PDF → 로컬 한국어 OCR → 스토리텔링 대본 → 통일된 화풍 삽화(나노 바나나) → Gemini AI 음성(단일/멀티 캐릭터) → 자막 자동 동기화 & FFmpeg MP4 렌더링 → QA 검증 → YouTube 비공개 업로드까지 연결된 통합 파이프라인입니다.

## 한 번에 실행하기

```powershell
# 소나기 통합 파이프라인 실행 (MP4 생성 + QA + YouTube dry-run/private 업로드)
node scripts/run_pipeline.mjs sonagi

# 흥부전 통합 파이프라인 실행
node scripts/run_pipeline.mjs heungbu

# 두 작품 모두 실행
node scripts/run_pipeline.mjs all
```

Windows에서는 루트 폴더의 **`run_pipeline.bat`** 을 더블클릭해도 됩니다.

## 폴더 구조

```text
BookToVideo/
├── 01_raw_photos/          # Google Drive 자동 동기화 (스캔 PDF / 사진)
├── 02_ocr_text/            # 작품별 번호 폴더 (01_소나기/, 02_흥부전/)
├── 03_scripts/             # 유튜브 녹음용 대본 & 8~10분 기획안
├── 04_assets/images/       # 나노 바나나 통일 화풍 삽화
├── 05_export_for_edit/     # Clipchamp / Canva 업로드용 패키지
├── 06_voice_and_bgm/       # Gemini AI 내레이션 & 캐릭터별 멀티 트랙 WAV
├── 07_subtitles/           # 검증된 SRT 자막 보관함
├── 08_final_video/         # 최종 렌더링 MP4 + 파이프라인 실행 리포트 JSON
├── docs_site/              # Docusaurus 문서 웹사이트 (GitHub Pages 자동 배포)
├── scripts/                # 자동화 스크립트 모음
├── tools/ffmpeg/           # 포터블 FFmpeg / FFprobe (Git 제외)
└── PROJECT_RULES.md        # 프로젝트 운영 규칙 · 저작권 · TTS 비교표
```

## 핵심 스크립트

| 스크립트 | 역할 |
|---|---|
| `scripts/watch_pipeline.ps1` | `01_raw_photos/` 백그라운드 감시 → 새 PDF 자동 분리 & 로컬 한국어 OCR (`start_watcher.bat`) |
| `scripts/extract_pdf_images.mjs` | 스캔 PDF에서 JPEG 페이지 자동 추출 |
| `scripts/local_ocr.ps1` | API 키 없는 Windows 기본 한국어(`ko`) OCR |
| `scripts/generate_tts_gemini.mjs` | Gemini AI 단일 내레이션 음성 생성 (`sonagi_full`, `heungbu_full`) |
| `scripts/generate_multivoice_gemini.mjs` | 등장인물별 고정 보이스 멀티 트랙 WAV + `TRACK_LIST.csv` 생성 |
| `scripts/render_video.mjs` | FFmpeg 자동 MP4 렌더링 (Ken Burns 줌인/아웃 + 한글 자막 번인) |
| `scripts/upload_youtube_private.mjs` | YouTube Data API v3 업로드 (`private` 기본값, `--dry-run` 지원) |
| `scripts/run_pipeline.mjs` | 전체 단계 통합 오케스트레이터 |
| `scripts/render_yadam_video.mjs` | 저사양(8GB RAM) 전용 「금이야담」 스타일 4패스 MP4 렌더러 (`%TEMP%` 안전 경로 + 디코드 검증 게이트 + 빗소리/따뜻한 앰비언트) |
| `scripts/build_synced_srt.mjs` | 오디오 실측 길이/타이밍 기반 한글 자동 줄바꿈(최대 24자/줄 × 2줄) SRT 빌더 |
| `scripts/generate_video_clip_fal.mjs` | fal.ai Image-to-Video 클립 변환 스크립트 (`--dry-run` 지원) |

## 추가 제작 가이드 문서

- [`YADAM_STYLE_GUIDE.md`](./YADAM_STYLE_GUIDE.md) — 「금이야담」(`GVB0cn2HcE8`) 스타일 벤치마크 공식
- [`ANIMATED_MOTION_API_GUIDE.md`](./ANIMATED_MOTION_API_GUIDE.md) — Image-to-Video / 립싱크 API 비교 및 연동 가이드
- [`ANIMATED_DRAMA_PIPELINE.md`](./ANIMATED_DRAMA_PIPELINE.md) — 배경·인물 분리 및 캐릭터 드라마 파이프라인 구조도

## 보안 안내

- `GEMINI_API_KEY`는 Google Drive 동기화 폴더 밖인 **`C:\Users\minji\.booktovideo.env`** 에 보관합니다.
- YouTube OAuth 자격 증명(`client_secret.json`)은 **`C:\Users\minji\.booktovideo\`** 에 보관합니다. ([YOUTUBE_UPLOAD_SETUP.md](./YOUTUBE_UPLOAD_SETUP.md))
- `.gitignore`가 모든 비밀 키, 원본 스캔본, 대용량 미디어, `tools/`를 자동 제외합니다.
