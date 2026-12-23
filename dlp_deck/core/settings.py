"""Application paths, defaults, user-facing limits, and allowed options."""
from __future__ import annotations

import os
import sys
from pathlib import Path

# ── paths ──
APP_DIR = Path(__file__).resolve().parents[2]          # repository root (server.py, start.bat…)
PACKAGE_DIR = APP_DIR / "dlp_deck"
STATIC_DIR = APP_DIR / "static"
# DLP_DECK_DATA_DIR lets the tests run with their own config / history / journal
DATA_DIR = Path(os.environ.get("DLP_DECK_DATA_DIR") or APP_DIR / "data")
CONFIG_FILE = DATA_DIR / "config.json"
HISTORY_FILE = DATA_DIR / "history.json"
PLAYLISTS_FILE = DATA_DIR / "playlists.json"
PENDING_FILE = DATA_DIR / "pending.json"               # jobs whose partial files are kept, so they can be resumed
INSTALLERS_FILE = PACKAGE_DIR / "dependencies" / "installers.json"
TMP_NAME = ".dlp-deck-tmp"                             # in the output folder: one subfolder of partial files per job

# ── server ──
DEFAULT_PORT = 8765
CONNECTION_BACKLOG = 128  # connections waiting to be accepted: one page opens dozens of files at once
MAX_BODY = 1_000_000  # request body in bytes
REPO = "mattr13000/dlp-deck-video-extractor"

# ── dependency installation ──
INSTALL_TIMEOUT = 900  # seconds, even if the command goes silent
INSTALL_LOG_LIMIT = 200

# ── downloads ──
MAX_HISTORY = 300
DOWNLOAD_LOG_LIMIT = 40
WATCHDOG_INTERVAL = 5  # seconds
DOWNLOAD_RETRIES = 5
FRAGMENT_RETRIES = 5
CONCURRENT_FRAGMENT_DOWNLOADS = 4
MAX_PARALLEL = 2
MAX_URLS_PER_REQUEST = 50
SOCKET_TIMEOUT = 30      # seconds without data before yt-dlp gives up on a connection
SOFT_STALL = 120         # download running but no new bytes for this long -> retry
HARD_STALL = 240         # no sign of life at all from yt-dlp for this long -> retry

# ── allowed download options (anything else falls back to the default) ──
VIDEO_QUALITIES = ["best", "2160", "1440", "1080", "720", "480", "360"]
VIDEO_CONTAINERS = ["mp4", "mkv", "webm"]
AUDIO_FORMATS = ["mp3", "m4a", "opus", "flac", "wav", "best"]
AUDIO_QUALITIES = ["0", "320", "256", "192", "128"]

# ── platform ──
OS_KEY = "windows" if sys.platform.startswith("win") else "darwin" if sys.platform == "darwin" else "linux"
LANGS = ("en", "fr")

# Library previews
LIBRARY_CACHE_DIR = DATA_DIR / "library"
LIBRARY_CACHE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60
LIBRARY_CACHE_SWEEP_SECONDS = 60 * 60
LIBRARY_DURATION_LIMIT = 8192
LIBRARY_TOOL_TIMEOUT_SECONDS = 10
LIBRARY_TOOL_WORKERS = 2
LIBRARY_THUMBNAIL_WIDTH = 384
LIBRARY_FRAME_POSITION = 0.1       # share of the video, when it has no embedded cover
LIBRARY_FRAME_MAX_SECONDS = 30
