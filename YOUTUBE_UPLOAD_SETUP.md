# YouTube Data API v3 업로드 설정 가이드

BookToVideo에서 완성된 MP4 영상과 한국어 SRT 자막을 **비공개(`private`) 상태**로 안전하게 자동 업로드하기 위한 설정 및 실행 안내입니다.

> **보안 원칙:** OAuth 클라이언트 시크릿(`youtube_client_secret.json`)과 토큰(`youtube_token.json`)은 **절대 Google Drive 동기화 폴더(`BookToVideo` 내부)나 Git 저장소에 두지 마세요.** 반드시 사용자 홈 폴더(Windows: `C:\Users\<사용자명>\.booktovideo\`, macOS/Linux: `~/.booktovideo/`) 같은 로컬 전용 경로에 보관합니다.

---

## 1. 왜 `private`(비공개)로 먼저 업로드해야 할까요?

- **저작권·Content ID 사전 점검:** 현대 문학 요약·해설이나 무료 BGM 사용 시에도 의도치 않은 저작권 클레임이 발생할 수 있습니다. 비공개로 올려 YouTube 스튜디오의 **검사(Checks)** 결과를 확인한 뒤 공개로 전환하면 안전합니다.
- **자막·썸네일·설명 최종 검수:** 자동 업로드된 SRT 자막 싱크, 제목, 챕터 타임스탬프, 썸네일을 실제 시청 화면에서 한 번 더 확인하고 공개할 수 있습니다.
- **API 감사 전 제한:** Google Cloud 프로젝트가 별도 YouTube API 감사를 통과하기 전까지는 업로드된 영상이 정책상 비공개로 유지되는 경우가 많으므로, 기본값을 `private`로 고정해 두는 것이 가장 안정적입니다.

---

## 2. Google Cloud Console 설정 절차

1. [Google Cloud Console](https://console.cloud.google.com/)에 업로드할 YouTube 채널 계정으로 로그인합니다.
2. 상단 프로젝트 선택 드롭다운 → **새 프로젝트** 생성 (예: `BookToVideo-Uploader`).
3. 왼쪽 메뉴 **API 및 서비스 → 라이브러리** 이동 → **`YouTube Data API v3`** 검색 → **사용(Enable)** 클릭.
4. **API 및 서비스 → OAuth 동의 화면** 설정:
   - 사용자 유형: **외부(External)** 선택 후 생성
   - 앱 이름(`BookToVideo Uploader`), 지원 이메일, 개발자 연락처 이메일 입력
   - **범위(Scopes):** 아래 두 권한을 추가합니다.
     - `https://www.googleapis.com/auth/youtube.upload` (필수 — 비공개 영상 업로드)
     - `https://www.googleapis.com/auth/youtube.force-ssl` (권장 — `--srt` 한국어 자막 자동 업로드)
   - **테스트 사용자(Test users):** 본인의 Google 계정 이메일을 반드시 추가 (게시 전 테스트 모드 필수)
5. **API 및 서비스 → 사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID** 선택:
   - 애플리케이션 유형: **데스크톱 앱(Desktop app)**
   - 이름: `BookToVideo Desktop Client`
   - 생성 후 **JSON 다운로드**
6. 내려받은 파일을 Google Drive **밖의 안전한 로컬 경로**로 이동하고 이름을 바꿉니다:
   ```text
   Windows:     C:\Users\<사용자명>\.booktovideo\youtube_client_secret.json
   macOS/Linux: ~/.booktovideo/youtube_client_secret.json
   ```

---

## 3. 원클릭 OAuth 로그인 및 인증 상태 확인

프로젝트 루트(`BookToVideo`) 디렉터리에서 아래 명령을 실행합니다. 별도 npm 패키지 설치 없이 Node.js 22 내장 기능만으로 동작합니다.

### ① 최초 1회 OAuth 로그인 (`--auth`)

```bash
node scripts/upload_youtube_private.mjs --auth
```

1. 스크립트가 임시 로컬 콜백 서버(`http://127.0.0.1:<임시포트>/oauth2callback`)를 열고 Google OAuth2 인증 URL을 터미널에 출력합니다.
2. 출력된 URL을 브라우저로 열어 업로드할 YouTube 채널 계정으로 로그인하고 권한을 승인합니다.
3. 승인이 끝나면 리프레시 토큰이 포함된 `youtube_token.json`이 Google Drive 외부 경로(`~/.booktovideo/youtube_token.json`, Windows 기준 `C:\Users\<사용자명>\.booktovideo\youtube_token.json`)에 자동 저장됩니다(POSIX 환경에서는 `0600` 권한 자동 적용).

### ② 인증·토큰 갱신 점검 (`--check-auth`)

영상을 업로드하지 않고 클라이언트 시크릿, 토큰 파일, 그리고 `refresh_token` 정상 작동 여부만 사전 검증합니다.

```bash
node scripts/upload_youtube_private.mjs --check-auth
```

---

## 4. 환경 변수(선택) 및 업로드 실행 방법

기본적으로 스크립트는 사용자 홈 디렉터리 아래 `.booktovideo` 폴더에서 인증 파일을 찾습니다. 다른 경로를 쓰려면 환경 변수를 지정하세요.

```powershell
# PowerShell (Windows)
$env:YOUTUBE_CLIENT_SECRET_PATH = "C:\Users\<사용자명>\.booktovideo\youtube_client_secret.json"
$env:YOUTUBE_TOKEN_PATH = "C:\Users\<사용자명>\.booktovideo\youtube_token.json"
```

```bash
# bash / zsh (macOS / Linux)
export YOUTUBE_CLIENT_SECRET_PATH="$HOME/.booktovideo/youtube_client_secret.json"
export YOUTUBE_TOKEN_PATH="$HOME/.booktovideo/youtube_token.json"
```

### ① 드라이런(업로드 시뮬레이션 — 네트워크 호출 없음)

```powershell
# PowerShell (프로젝트 루트 디렉터리에서 실행)
node scripts/upload_youtube_private.mjs `
  --file "08_final_video\sonagi_pilot.mp4" `
  --title "[소나기] 그날의 수숫단 아래, 서툴지만 가장 순수했던 기억" `
  --description "황순원 「소나기」 감성 요약·해설" `
  --tags "소나기,황순원,한국문학,북튜브" `
  --srt "07_subtitles\subtitles_sonagi_pilot.srt" `
  --dry-run
```

### ② 실제 비공개 업로드 + SRT 한국어 자막 자동 등록

액세스 토큰이 만료되었거나 만료 60초 이내라면 `refresh_token`으로 자동 갱신한 뒤 Resumable Upload로 MP4를 업로드하고, `--srt`가 지정되어 있으면 한국어(`ko`) 자막까지 이어서 등록합니다.

```powershell
# PowerShell (프로젝트 루트 디렉터리에서 실행)
node scripts/upload_youtube_private.mjs `
  --file "08_final_video\sonagi_pilot.mp4" `
  --title "[소나기] 그날의 수숫단 아래, 서툴지만 가장 순수했던 기억" `
  --description "황순원 「소나기」 감성 요약·해설" `
  --tags "소나기,황순원,한국문학,북튜브" `
  --srt "07_subtitles\subtitles_sonagi_pilot.srt"
```

```bash
# macOS / Linux (프로젝트 루트 디렉터리에서 실행)
node scripts/upload_youtube_private.mjs \
  --file "08_final_video/sonagi_pilot.mp4" \
  --title "[소나기] 그날의 수숫단 아래, 서툴지만 가장 순수했던 기억" \
  --description "황순원 「소나기」 감성 요약·해설" \
  --tags "소나기,황순원,한국문학,북튜브" \
  --srt "07_subtitles/subtitles_sonagi_pilot.srt"
```

> **참고:**
> - `--privacy` 옵션을 생략하면 항상 `private`로 업로드됩니다. YouTube 스튜디오에서 저작권 검사·자막 확인이 끝난 뒤 직접 `일부 공개(unlisted)` 또는 `공개(public)`로 변경하세요.
> - `--srt` 자막 업로드가 권한 부족(`youtube.force-ssl` 미승인 등)으로 실패하더라도 **이미 완료된 영상 업로드는 실패 처리되지 않으며** 경고 메시지만 출력됩니다. 이 경우 `--auth`로 다시 인증하거나 YouTube 스튜디오에서 자막을 수동 등록하세요.

---

## 5. 주의사항 및 쿼터

- **일일 쿼터:** YouTube Data API v3 무료 기본 할당량은 하루 10,000유닛이며, `videos.insert` 1회당 약 1,600유닛, `captions.insert` 1회당 약 400유닛을 사용합니다(영상+자막 기준 하루 약 5회 업로드 가능).
- **인증 파일 보호:** `youtube_client_secret.json`, `youtube_token.json`, `.booktovideo.env` 파일은 절대 외부에 공유하거나 채팅·문서에 붙여 넣지 마세요.
- **테스트 모드 리프레시 토큰 만료:** OAuth 동의 화면이 **테스트(Testing)** 상태인 경우 Google 정책상 리프레시 토큰이 7일 후 만료될 수 있습니다. `invalid_grant` 오류가 나면 `node scripts/upload_youtube_private.mjs --auth`를 다시 실행해 토큰을 갱신하세요.
