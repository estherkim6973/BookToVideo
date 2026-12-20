# Google Drive 분리 설정 가이드 (`DRIVE_SYNC_SETUP.md`)

BookToVideo 프로젝트의 **코드 저장소(`.git/`, `scripts/`, `tools/`)는 로컬 디스크에 두고**, Google Drive에는 오직 **`01_raw_photos/`(스캔 원본)** 와 **`08_final_video/`(최종 완성 영상)** 만 동기화하도록 분리하는 안전 가이드입니다.

---

## 1. 왜 `.git/`과 `tools/`를 Google Drive 밖으로 빼야 하나요?

전체 `BookToVideo` 폴더를 Google Drive 동기화 폴더 안에 그대로 두면 다음과 같은 심각한 문제가 발생합니다.

| 문제 영역 | 원인 | 실제 증상 |
| :--- | :--- | :--- |
| **Git 저장소 손상 위험** | Google Drive 데스크톱이 `.git/index`, `.git/HEAD`, `.git/objects/`의 수많은 작은 파일을 실시간으로 잠그고 동기화 | `fatal: Unable to create '.git/index.lock'`, `index (1)` 충돌 사본 생성, 커밋 이력 깨짐 및 푸시 오류 |
| **저사양 PC(8GB RAM) 극심한 버벅임** | `tools/ffmpeg/`(100MB+ 바이너리), `node_modules/`, `.git/objects/` 수백~수천 개 파일에 대해 Drive 프로세스가 상시 해시 검사·네트워크 동기화 수행 | Intel i5-7200U / 8GB RAM 노트북에서 디스크·CPU 사용률 급등, 팬 소음, 렌더링·편집 중 메모리 부족 |
| **불필요한 클라우드 용량 낭비 & 보안** | 임시 렌더링 파일, 로컬 바이너리, 로그 파일이 매번 클라우드에 업로드됨 | 동기화 대기열 정체, 로컬 설정 파일이 의도치 않게 외부에 동기화될 위험 |

### 권장 구조 (분리 후)

```text
[로컬 전용 — Google Drive 동기화 안 함]
C:\Users\<사용자명>\Projects\BookToVideo\
├── .git/                    # Git 이력 (충돌 없음, 빠름)
├── tools/ffmpeg/            # 포터블 FFmpeg (Drive 업로드 없음)
├── scripts/                 # 자동화 스크립트
├── web/                     # 로컬 웹 스튜디오
├── books.json               # 작품 레지스트리
├── 02_ocr_text/             # OCR 결과 텍스트
├── 03_scripts/              # 대본
├── 04_assets/               # 삽화 에셋
├── 05_export_for_edit/      # 편집 패키지
├── 06_voice_and_bgm/        # TTS 음성 트랙
└── 07_subtitles/            # SRT 자막

[Google Drive 동기화 전용 — 스마트폰/PC 간 필요한 폴더만]
G:\내 드라이브\BookToVideo\
├── 01_raw_photos/           # 스마트폰 촬영/스캔 PDF 유입 (BOOKTOVIDEO_RAW_DIR)
└── 08_final_video/          # 최종 MP4 영상 & 리포트 공유 (BOOKTOVIDEO_FINAL_DIR)
```

---

## 2. 3단계 안전 분리 절차

제공되는 `scripts/setup_drive_separation.ps1` 스크립트는 **기본값이 `-DryRun`(미리보기)** 이며, **`-Apply`를 명시적으로 붙이기 전까지 어떠한 파일도 복사·수정·삭제하지 않습니다.** 또한 원본 Google Drive 폴더의 파일도 자동으로 삭제하지 않으므로 안전하게 검증 후 정리할 수 있습니다.

### 1단계: Dry-Run 미리보기 실행 (변경 없음)

현재 프로젝트 폴더에서 PowerShell을 열고 아래 명령으로 이동 경로와 설정 계획을 먼저 확인합니다.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup_drive_separation.ps1
```

Google Drive 폴더 경로를 직접 지정하려면 `-DriveSyncRoot` 옵션을 함께 전달합니다.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup_drive_separation.ps1 `
  -TargetRepo "$env:USERPROFILE\Projects\BookToVideo" `
  -DriveSyncRoot "G:\내 드라이브\BookToVideo" `
  -Mode Env
```

> **연결 방식(`-Mode`) 선택 가이드**
> - **`-Mode Env` (권장, 관리자 권한 불필요)**: `%USERPROFILE%\.booktovideo.env` 파일에 `BOOKTOVIDEO_RAW_DIR` 및 `BOOKTOVIDEO_FINAL_DIR` 환경변수를 기록합니다. `scripts/book_registry.mjs`, `scripts/run_pipeline.mjs`, `web/server.mjs`, `scripts/watch_pipeline.ps1`가 이 경로를 자동으로 사용합니다.
> - **`-Mode Junction`**: 로컬 폴더의 `01_raw_photos`와 `08_final_video`를 Windows Directory Junction으로 Google Drive 폴더에 투명하게 연결합니다. 탐색기에서도 기존 경로처럼 보입니다.
> - **`-Mode Both`**: `.booktovideo.env` 설정과 Directory Junction을 모두 적용합니다.

### 2단계: `-Apply` 옵션으로 실제 분리 적용

1단계 미리보기 출력의 경로가 모두 맞는지 확인한 뒤 `-Apply`를 붙여 실행합니다.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup_drive_separation.ps1 `
  -TargetRepo "$env:USERPROFILE\Projects\BookToVideo" `
  -DriveSyncRoot "G:\내 드라이브\BookToVideo" `
  -Mode Env `
  -Apply
```

실행 시 수행되는 작업:
1. 현재 저장소를 `C:\Users\<사용자명>\Projects\BookToVideo`로 안전 복사 (`robocopy`, `.tmp.drivedownload`·`.tmp.driveupload` 및 대용량 미디어 폴더 제외, 원본 유지).
2. Google Drive 쪽 `01_raw_photos`와 `08_final_video` 폴더가 없으면 생성.
3. `%USERPROFILE%\.booktovideo.env` 기존 파일 백업(`.booktovideo.env.bak`) 후 `BOOKTOVIDEO_RAW_DIR`·`BOOKTOVIDEO_FINAL_DIR` 항목만 안전하게 병합(기존 `GEMINI_API_KEY`는 그대로 보존).
4. 새 로컬 폴더에서 `git status` 및 `node scripts/run_pipeline.mjs --list` 자동 검증.

### 3단계: 새 로컬 폴더 정상 확인 후 Google Drive 중복 정리

아래 **3절 검증 체크리스트**를 모두 통과한 뒤에, Google Drive 폴더(`G:\내 드라이브\BookToVideo\`) 안의 불필요한 중복 파일만 정리합니다.

1. 이제부터는 항상 **`%USERPROFILE%\Projects\BookToVideo`** 에서 작업합니다. (바탕화면 바로가기가 있다면 대상 경로를 새 폴더의 `start_studio.bat` / `run_pipeline.bat` / `start_watcher.bat`으로 수정하세요.)
2. 새 로컬 폴더에서 `git status`와 `git log -n 3`가 정상임을 확인합니다.
3. Google Drive 폴더(`G:\내 드라이브\BookToVideo\`)에는 **`01_raw_photos/`** 와 **`08_final_video/`** 만 남기고, Google Drive 안의 옛 `.git/`·`tools/`·코드 사본은 삭제하거나 Drive 동기화 대상에서 제외합니다.

> **주의**: 2단계 완료 직후 바로 원본을 지우지 말고, 새 로컬 폴더에서 최소 한 번 파이프라인 조회(`--list`)와 `git status`를 확인한 뒤 정리하세요.

---

## 3. 분리 완료 검증 체크리스트

새 로컬 폴더(`%USERPROFILE%\Projects\BookToVideo`)에서 PowerShell을 열고 아래 4가지를 순서대로 확인합니다.

### (1) Git 저장소 무결성 확인

```powershell
cd "$env:USERPROFILE\Projects\BookToVideo"
git status
git log -n 3 --oneline
```

- `index.lock` 오류나 충돌 파일 없이 정상 출력되어야 합니다.

### (2) 파이프라인 경로 및 작품 레지스트리 확인

```powershell
node scripts/run_pipeline.mjs --list
```

출력 상단에 다음과 같이 표시되면 정상입니다.

```text
원본 사진 폴더 (RAW):   G:\내 드라이브\BookToVideo\01_raw_photos [env]
최종 영상 폴더 (FINAL): G:\내 드라이브\BookToVideo\08_final_video [env]
Google Drive 분리 상태: 분리됨 (안전)
```

### (3) 웹 스튜디오 상태 API 확인

```powershell
node web/server.mjs
```

브라우저 또는 별도 터미널에서 `http://127.0.0.1:3456/api/status`를 열었을 때 `environment` 항목이 다음과 같아야 합니다.

```json
{
  "driveSeparated": true,
  "rawDir": "G:\\내 드라이브\\BookToVideo\\01_raw_photos",
  "finalDir": "G:\\내 드라이브\\BookToVideo\\08_final_video",
  "gitInsideDriveWarning": false
}
```

### (4) Google Drive 양방향 동기화 실전 테스트

1. **유입 테스트 (`01_raw_photos`)**: 스마트폰 Google Drive 앱에서 `BookToVideo/01_raw_photos/`에 테스트 사진 1장을 올린 뒤, 로컬 PC에서 `http://127.0.0.1:3456/api/status`의 `rawPhotosCount`가 1 증가하는지 확인합니다.
2. **웹 업로드 테스트**: 웹 스튜디오에서 사진 1장을 업로드하면 Google Drive의 `01_raw_photos/`에 즉시 저장되는지 확인합니다.
3. **결과물 공유 테스트 (`08_final_video`)**: 파이프라인 실행 시 최종 `.mp4`와 `*_pipeline_report.json`이 Google Drive의 `08_final_video/`에 저장되고 스마트폰에서도 보이는지 확인합니다.

---

## 4. 수동 설정 예시 (`~/.booktovideo.env`)

스크립트 없이 직접 설정하고 싶다면 `%USERPROFILE%\.booktovideo.env` (Linux/macOS는 `~/.booktovideo.env`) 파일에 아래 두 줄을 추가하면 됩니다.

```env
GEMINI_API_KEY=your_gemini_api_key
BOOKTOVIDEO_RAW_DIR=G:\내 드라이브\BookToVideo\01_raw_photos
BOOKTOVIDEO_FINAL_DIR=G:\내 드라이브\BookToVideo\08_final_video
```

> - 환경변수(`process.env.BOOKTOVIDEO_RAW_DIR`, `BOOKTOVIDEO_FINAL_DIR`)가 설정되어 있으면 `.booktovideo.env`보다 우선 적용됩니다.
> - 두 값을 비우거나 지우면 자동으로 저장소 기본 경로(`<ROOT>/01_raw_photos`, `<ROOT>/08_final_video`)로 복원됩니다.

---

## 5. 자주 묻는 질문 / 문제 해결

- **Google Drive 드라이브 문자가 `G:`에서 `H:`로 바뀌었어요.**
  - `%USERPROFILE%\.booktovideo.env`에서 `G:\`를 `H:\`로 수정하거나 `setup_drive_separation.ps1 -DriveSyncRoot "H:\내 드라이브\BookToVideo" -Mode Env -Apply`를 다시 실행하면 됩니다.
- **기존 `.booktovideo.env`에 있던 `GEMINI_API_KEY`가 사라지나요?**
  - 아니요. 스크립트는 기존 키와 주석을 그대로 유지하고 `BOOKTOVIDEO_RAW_DIR`·`BOOKTOVIDEO_FINAL_DIR` 두 줄만 갱신하며, 수정 전 `.booktovideo.env.bak` 백업 파일도 자동으로 남깁니다.
- **원래 상태로 되돌리고 싶어요 (롤백).**
  - `.booktovideo.env.bak`을 `.booktovideo.env`로 되돌리거나 두 환경변수 줄을 삭제하면 즉시 로컬 기본 경로로 돌아옵니다.
