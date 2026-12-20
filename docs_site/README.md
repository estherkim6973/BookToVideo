# BookToVideo Documentation Site (Docusaurus)

BookToVideo 프로젝트의 운영 규칙, OCR 인덱스, 대본, 8~10분 기획안을 모아 보는 Docusaurus v3 문서 사이트입니다.

## 로컬 미리보기

> **Windows PowerShell 안내**: 실행 정책으로 `npm`이 차단되면 `npm.cmd`를 사용하세요.

```powershell
cd docs_site
npm.cmd install --no-audit --no-fund
npm.cmd start
```

브라우저에서 `http://localhost:3000`으로 접속하면 문서를 바로 볼 수 있습니다.

## 프로덕션 빌드 테스트

```powershell
cd docs_site
npm.cmd run build
npm.cmd run serve
```

## GitHub Pages 배포 방법

1. 이 폴더 루트(`BookToVideo/`)를 Git 저장소로 초기화하고 GitHub 저장소에 `main` 브랜치로 푸시합니다. (단, `.gitignore`에 따라 원본 스캔, 대용량 미디어, `.env` 파일은 제외됩니다.)
2. GitHub 저장소 **Settings → Pages → Build and deployment → Source**를 **GitHub Actions**로 변경합니다.
3. `docs_site/` 또는 `.github/workflows/deploy-docs.yml` 변경이 `main` 브랜치에 푸시되거나 Actions 탭에서 수동 실행(`workflow_dispatch`)하면 `.github/workflows/deploy-docs.yml`이 자동으로 빌드·배포합니다.
   - `docusaurus.config.js`가 `GITHUB_REPOSITORY` 환경변수를 읽어 `url`과 `baseUrl`을 자동 설정하므로 별도 수정 없이 동작합니다.

## 문서 갱신 방법

원본 문서(`PROJECT_RULES.md`, `02_ocr_text/README_INDEX.md`, `03_scripts/*.md`)를 수정한 경우 `docs_site/docs/`의 대응 파일에도 반영한 뒤 푸시하세요. (MDX 호환을 위해 HTML 줄바꿈 태그는 `<br />` 형식을 사용합니다.)
