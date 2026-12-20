@echo off
chcp 65001 >nul
title BookToVideo Auto OCR Watcher
echo Starting BookToVideo background watcher for 01_raw_photos...
where pwsh >nul 2>nul
if %errorlevel%==0 (
    pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\watch_pipeline.ps1"
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\watch_pipeline.ps1"
)
pause
