@echo off
cd /d "%~dp0"
title KeyPath
if not exist ".venv\Scripts\python.exe" (
  echo KeyPath isn't set up yet. Double-click Setup.bat first.
  pause
  exit /b 1
)
rem keep the YouTube downloader current (YouTube changes often); quiet and quick
.venv\Scripts\python.exe -m pip install -q -U yt-dlp >nul 2>nul
.venv\Scripts\python.exe server.py
if errorlevel 1 pause
