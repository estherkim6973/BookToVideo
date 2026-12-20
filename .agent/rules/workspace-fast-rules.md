# BookToVideo Workspace Fast Rules

## Hardware & Environment
- **PC:** Intel Core i5-7200U (2C/4T), **8 GB RAM (~1.5-2.0 GB free)**, Intel HD Graphics 620.
- **ExecutionPolicy & Encoding:** `CurrentUser` ExecutionPolicy is **`RemoteSigned`** (no `PSSecurityException`, plain `npm` and `.ps1` scripts work directly). Both PowerShell 5.1 and PowerShell 7 profiles set **UTF-8 no-BOM** defaults so Korean text prints cleanly without mojibake.
- **Shells & Tools in User `PATH`:**
  - `pwsh` (PowerShell 7 portable, `C:\Users\minji\AppData\Local\Programs\pwsh`) — supports `&&` / `||`
  - `bash` (Git Bash, `C:\Program Files\Git\bin`)
  - `ffmpeg` / `ffprobe` (9.1, `C:\Users\minji\Documents\BookToVideo\tools\ffmpeg`)
  - `gh` (GitHub CLI, `C:\Users\minji\AppData\Local\Programs\gh`)
  - Note: Always respect PowerShell 5.1 syntax (`;`) if running inside legacy `powershell.exe`.
- **Node / npm:** Node v26.3.0 ESM (`"type": "module"`). Plain `npm` works now (and `npm.cmd` also works).
- **Low-RAM Limits:** Never run `npm install` in `docs_site/` locally. Never run multi-input `2560x1440` `zoompan` FFmpeg graphs across 10+ images at once — always use chunked per-scene cached rendering in `scripts/render_video.mjs` (`-threads 2`, `concurrency=1`).

## Active Artifact Directory
- Use `C:\Users\minji\.gemini\antigravity\brain\e8a9f7f1-cc28-4870-b645-153c7441d357` for new artifacts/generated images. Copy generated images into `04_assets/images/...`.

## Secrets & Git Hygiene
- API keys live outside Google Drive in `C:\Users\minji\.booktovideo.env`. Never print secret values or commit `.env*`, OAuth JSONs, raw PDFs, `04_assets/`, `06_voice_and_bgm/`, `08_final_video/`, `tools/`, or `.cache/`.
- Shared utilities live in `scripts/lib/` (`env.mjs`, `media.mjs`, `srt.mjs`).

## Fast Commands & Profile Shortcuts
- `btv` — jump to `c:\Users\minji\Documents\BookToVideo`
- `btv-doctor` / `npm run doctor` — workspace health & cache report (<1s)
- `btv-test` / `npm test` — unit tests for core utilities
- `btv-sonagi` / `npm run pipeline:sonagi` — full 12-scene Sonagi Yadam MP4 + QA + YouTube dry-run/private upload
- `btv-heungbu` / `npm run pipeline:heungbu` — full 10-scene Heungbu Yadam MP4 + QA + YouTube dry-run/private upload
- `npm run bgm:build` — synthesize copyright-free ambient BGM pads
- `npm run srt:sync` — build & validate audio-synced SRT subtitles
