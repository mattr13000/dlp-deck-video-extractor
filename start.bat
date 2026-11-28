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

REM Install dependencies on first run, or when requirements.txt changes -> offline afterwards
fc /b requirements.txt .venv\.installed >nul 2>&1
if errorlevel 1 (
  echo Installing dependencies...
  "%VPY%" -m pip install -q --upgrade pip
  "%VPY%" -m pip install -q -r requirements.txt && copy /y requirements.txt .venv\.installed >nul
  REM Optional: browser impersonation for sites that block scripts (no package on some platforms)
  "%VPY%" -m pip install -q "yt-dlp[curl-cffi]" || echo curl_cffi unavailable: browser impersonation disabled.
)

REM Missing ffmpeg / Deno can be installed from the app (Settings > Dependencies)
REM Exit code 3 = restart asked from the page: start again with the new code, without a new browser tab
set LOCALSERVER_SUPERVISED=1
set "ARGS=%*"
:run
"%VPY%" server.py %ARGS%
if errorlevel 4 goto end
if errorlevel 3 ( set "ARGS=%* --no-browser" & goto run )
:end
if errorlevel 1 pause
