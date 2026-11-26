@echo off
cd /d "%~dp0"
title Simu Desk - stop local servers
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-local.ps1"
echo.
pause
