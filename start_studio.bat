@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo [BookToVideo] 자동화 파이프라인 웹 스튜디오를 시작합니다...
start "" http://127.0.0.1:3456
node web/server.mjs
pause
