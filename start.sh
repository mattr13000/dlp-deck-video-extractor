#!/usr/bin/env bash
# dlp-deck launcher — macOS / Linux
set -e
cd "$(dirname "$0")"

PY=python3
command -v python3 >/dev/null 2>&1 || PY=python
command -v "$PY" >/dev/null 2>&1 || { echo "Python 3 not found. Install it from python.org (or: brew install python)."; exit 1; }

[ -x .venv/bin/python ] || "$PY" -m venv .venv
VPY=.venv/bin/python   # called directly (no activate): keeps working if the folder is moved or renamed

# Install dependencies on first run only (or when requirements.txt changes) -> offline afterwards
if [ ! -f .venv/.installed ] || [ requirements.txt -nt .venv/.installed ]; then
  echo "Installing dependencies…"
  "$VPY" -m pip install -q --upgrade pip
  "$VPY" -m pip install -q -r requirements.txt && touch .venv/.installed
  # Optional: browser impersonation for sites that block scripts (no package on some platforms)
  "$VPY" -m pip install -q "yt-dlp[curl-cffi]" || echo "curl_cffi unavailable: browser impersonation disabled."
fi

# Missing ffmpeg / Deno can be installed from the app (Settings > Dependencies)
# Exit code 3 = restart asked from the page: start again with the new code, without a new browser tab
export LOCALSERVER_SUPERVISED=1
code=0
"$VPY" server.py "$@" || code=$?
while [ "$code" -eq 3 ]; do
  code=0
  "$VPY" server.py "$@" --no-browser || code=$?
done
exit "$code"
