@echo off
title BookToVideo Auto OCR Watcher
echo Starting BookToVideo background watcher for 01_raw_photos...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\watch_pipeline.ps1"
pause
