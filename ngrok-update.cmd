@echo off
title Update ngrok
cd /d "%~dp0"
bun scripts/ngrok-update.ts
pause
