@echo off
chcp 65001 >nul
title BookToVideo Unified Pipeline
cd /d "%~dp0"
set BOOK=%1
if "%BOOK%"=="" set BOOK=sonagi_yadam
echo Running unified pipeline for: %BOOK%
node scripts\run_pipeline.mjs %BOOK%
pause
