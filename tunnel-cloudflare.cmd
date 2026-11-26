@echo off
cd /d "%~dp0"
title Simu Desk public tunnel (cloudflared)
where bun >nul 2>nul || (echo Bun is not installed. Install it from https://bun.sh then run this again. & pause & exit /b 1)
if not exist node_modules call bun install
call bun run tunnel --cloudflared %*
pause
