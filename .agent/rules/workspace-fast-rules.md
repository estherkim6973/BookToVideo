# BookToVideo Workspace Fast Rules

## Hardware & Environment
- **PC:** Intel Core i5-7200U (2C/4T), **8 GB RAM (~1.5 GB free)**, Intel HD Graphics 620.
- **OS / Shell:** Windows PowerShell **5.1** — never use `&&` or `||`; use `;` and check `$LASTEXITCODE`. Run scripts with `powershell -NoProfile -ExecutionPolicy Bypass -File ...` to skip broken user profile noise.
- **Node / npm:** Node v26.3.0 ESM (`"type": "module"`). Always invoke `npm.cmd` (not `npm`).
- **FFmpeg:** Portable FFmpeg 9.1 / FFprobe 9.1 in `tools/ffmpeg/` (not on global PATH).
- **Low-RAM Limits:** Never run `npm.cmd install` in `docs_site/` locally. Never run multi-input `2560x1440` `zoompan` FFmpeg graphs across 10+ images at once — always use chunked per-scene cached rendering in `scripts/render_video.mjs` (`-threads 2`, `concurrency=1`).

## Active Artifact Directory
- Use `C:\Users\minji\.gemini\antigravity\brain\e8a9f7f1-cc28-4870-b645-153c7441d357` for new artifacts/generated images. Copy generated images into `04_assets/images/...`.

## Secrets & Git Hygiene
- API keys live outside Google Drive in `C:\Users\minji\.booktovideo.env`. Never print secret values or commit `.env*`, OAuth JSONs, raw PDFs, `04_assets/`, `06_voice_and_bgm/`, `08_final_video/`, `tools/`, or `.cache/`.
- Shared utilities live in `scripts/lib/` (`env.mjs`, `media.mjs`, `srt.mjs`).

## Fast Commands
- `npm.cmd run doctor` — workspace health & cache report (<1s)
- `npm.cmd test` — unit tests for core utilities
- `npm.cmd run bgm:build` — synthesize copyright-free ambient BGM pads
- `npm.cmd run srt:sync` — build & validate audio-synced SRT subtitles
- `npm.cmd run pipeline:sonagi` / `npm.cmd run pipeline:heungbu` — full Yadam MP4 render + QA + YouTube dry-run/private upload
