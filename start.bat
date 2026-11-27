@echo off
REM dlp-deck launcher — Windows
setlocal
cd /d "%~dp0"

if not exist .venv\Scripts\python.exe (
  py -3 -m venv .venv 2>nul || python -m venv .venv
  if errorlevel 1 ( echo Python 3 not found. Install it from python.org & pause & exit /b 1 )
)
REM Called directly (no activate): keeps working if the folder is moved or renamed
set "VPY=.venv\Scripts\python.exe"

REM Install dependencies on first run only -> offline afterwards
if not exist .venv\.installed (
  echo Installing dependencies...
  "%VPY%" -m pip install -q --upgrade pip
  "%VPY%" -m pip install -q -r requirements.txt && type nul > .venv\.installed
)

REM Missing ffmpeg / Deno can be installed from the app (Settings > Dependencies)
"%VPY%" server.py %*
pause
