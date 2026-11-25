@echo off
cd /d "%~dp0"
title Simu Desk live showcase
where bun >nul 2>nul || (echo Bun is not installed. Install it from https://bun.sh then run this again. & pause & exit /b 1)
call bun install
call bun run showcase %*
pause
