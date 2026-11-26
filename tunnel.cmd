@echo off
cd /d "%~dp0"
title Simu Desk public tunnel
where bun >nul 2>nul || (echo Bun is not installed. Install it from https://bun.sh then run this again. & pause & exit /b 1)
if not exist node_modules call bun install
if /i "%~1"=="--cloudflared" (call bun run tunnel %*) else (call bun scripts/ngrok-update.ts --if-old & call bun run tunnel %*)
pause
