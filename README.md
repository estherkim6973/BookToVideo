# BookToVideo — 자동화 고전 문학 유튜브 제작 파이프라인 (v2.0)

책 촬영/스캔 PDF → 로컬 한국어 OCR → 스토리텔링 대본 → 통일 화풍 다중 컷(나노 바나나) → Gemini AI 음성(단일/멀티 스피커) → 앰비언트 BGM 합성 & 오디오 싱크 SRT → **청크 캐시 FFmpeg 자동 렌더링(「금이야담」 스타일)** → QA 무결성 검증 → YouTube 비공개 업로드까지 연결된 통합 파이프라인입니다.

> **저사양 PC 최적화 (Intel i5-7200U / 8GB RAM / Intel HD 620):** 씬별 SHA-256 콘텐츠 해시 캐시(`tools/.cache/scenes/`), 단일 FFmpeg 동시성(`-threads 2`), 비동기화 임시 폴더(`C:\Temp`) 조립 + 디코드 검증 후 원자적 복사 방식을 적용해 **재조립 시간을 약 3.7배 단축**하고 Google Drive 동기화 충돌을 차단했습니다.

## 빠른 실행 (npm.cmd)

```powershell
# 워크스페이스 상태·성능 진단 (<1초)
npm.cmd run doctor

# 핵심 유틸리티 단위 테스트 (7/7)
npm.cmd test

# 저작권 무료 앰비언트 BGM 합성 (소나기 빗소리+패드 / 흥부전 5음계 패드)
npm.cmd run bgm:build

# 오디오 실측 길이 기반 SRT 자막 자동 싱크 & 검증
npm.cmd run srt:sync

# 「금이야담」 스타일 최종 MP4 통합 파이프라인 실행
npm.cmd run pipeline:sonagi    # -> 08_final_video/sonagi_yadam_final.mp4 (수채화 12장면)
npm.cmd run pipeline:heungbu   # -> 08_final_video/heungbu_yadam_final.mp4 (만화풍 10장면)
npm.cmd run pipeline:all       # 두 작품 순차 실행

# Google Drive 유입 PDF 자동 감지·OCR 감시기 실행
npm.cmd run watch
```

Windows에서는 루트 폴더의 **`run_pipeline.bat`** 또는 **`start_watcher.bat`** 을 더블클릭해도 됩니다.

## 최종 출력물

- **`08_final_video/sonagi_yadam_final.mp4`** — 「소나기」 수채화 12장면(`xfade`), 빗소리+패드 BGM, `loudnorm`, 제목 카드, 하단 스크림 + 굵은 한글 자막(47개)
- **`08_final_video/heungbu_yadam_final.mp4`** — 「흥부전」 만화풍 10장면(`xfade`), 국악풍 5음계 BGM, `loudnorm`, 제목 카드, 하단 스크림 + 굵은 한글 자막(18개)
- **규격:** `1280x720`, `H.264 (yuv420p, TV range, -g 48)`, `AAC (48kHz, 160kbps)`, `+faststart`, `ffmpeg -v error` 무결성 통과

## 폴더 구조

```text
BookToVideo/
├── .agent/rules/           # 워크스페이스 빠른 실행 규칙 (workspace-fast-rules.md)
├── 01_raw_photos/          # Google Drive 자동 동기화 (스캔 PDF / 사진)
├── 02_ocr_text/            # 작품별 번호 폴더 (01_소나기/, 02_흥부전/)
├── 03_scripts/             # 유튜브 녹음용 대본 & 8~10분 기획안
├── 04_assets/              # 캐릭터 시트, 앰비언트 BGM, yadam_sonagi(12), yadam_heungbu(10)
├── 05_export_for_edit/     # Clipchamp / Canva 업로드용 패키지
├── 06_voice_and_bgm/       # Gemini AI 내레이션 & 캐릭터별 멀티 트랙 WAV
├── 07_subtitles/           # 오디오 싱크 & 검증 완료 SRT 자막 보관함
├── 08_final_video/         # 최종 렌더링 MP4 + 파이프라인 실행 리포트 JSON
├── docs_site/              # Docusaurus 문서 웹사이트 (GitHub Pages 자동 배포)
├── scripts/
│   ├── lib/                # 공용 모듈 (env.mjs, media.mjs, srt.mjs)
│   ├── tests/              # 단위 테스트 (core.test.mjs)
│   └── *.mjs / *.ps1       # OCR, 감시, BGM, 자막, TTS, 렌더링, YouTube 업로드
├── tools/                  # 포터블 FFmpeg 9.1 / FFprobe 9.1 및 씬 캐시 (Git 제외)
├── PROJECT_RULES.md        # 프로젝트 운영 규칙 · 저작권 · TTS 비교표
├── YADAM_STYLE_GUIDE.md    # 「금이야담」 벤치마크 제작 공식
└── ANIMATED_DRAMA_PIPELINE.md # 캐릭터 드라마 & 모션 API 구조도
```

## 핵심 스크립트

| 스크립트 | 역할 |
|---|---|
| `scripts/doctor.mjs` | Node/RAM/FFmpeg/API키 여부/에셋/캐시/Git 상태 빠른 진단 |
| `scripts/watch_pipeline.ps1` | PID 락파일·종료코드 검증·자동 번호 부여 포함 백그라운드 PDF 감시기 |
| `scripts/extract_pdf_images.mjs` | 스캔 PDF에서 JPEG 페이지 자동 추출 |
| `scripts/local_ocr.ps1` | Windows 기본 한국어(`ko`) OCR (`SoftwareBitmap` 메모리 해제 & 주기적 GC) |
| `scripts/generate_ambient_bgm.mjs` | FFmpeg 기반 저작권 무료 앰비언트 BGM 합성 |
| `scripts/build_synced_srt.mjs` | 오디오 실측 길이 기반 SRT 생성 및 비중첩 문법 검증 |
| `scripts/generate_tts_gemini.mjs` | Gemini AI 단일 내레이션 (`sonagi_full`, `heungbu_full`, `Retry-After` 백오프) |
| `scripts/generate_sonagi_drama_audio.mjs` | `multiSpeakerVoiceConfig` 배치 기반 소나기 멀티보이스 드라마 음성 |
| `scripts/render_video.mjs` | 씬별 해시 캐시 + `xfade` + 임시 폴더 안전 조립/디코드 검증 렌더러 |
| `scripts/upload_youtube_private.mjs` | YouTube Data API v3 OAuth2 루프백 + resumable 비공개 업로드(`--auth-only`, `--dry-run`) |
| `scripts/run_pipeline.mjs` | 전체 7단계 통합 오케스트레이터 & 엄격한 FFprobe QA 게이트 |

## 보안 안내

- `GEMINI_API_KEY` 등 비밀 키는 Google Drive 동기화 폴더 밖인 **`C:\Users\minji\.booktovideo.env`** 에 보관합니다.
- YouTube OAuth 자격 증명(`youtube_client_secret.json`, `youtube_token.json`)은 **`C:\Users\minji\.booktovideo\`** 에 보관합니다. ([YOUTUBE_UPLOAD_SETUP.md](./YOUTUBE_UPLOAD_SETUP.md))
- `.gitignore`가 모든 비밀 키, `04_assets/`, `06_voice_and_bgm/`, `08_final_video/`, `tools/`, `.cache/`를 자동 제외합니다.
