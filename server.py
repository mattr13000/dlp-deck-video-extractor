#!/usr/bin/env python3
"""
dlp-deck — video extractor: a local tool to grab videos and music from a link.

Entry point kept at the root for the launchers (start.bat / start.sh) and the hub.
The code lives in dlp_deck/ (see dlp_deck/__init__.py for the map).

Usage: python server.py [--port 8765] [--no-browser] [--replace] [--allow-origin http://localhost:3000]
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
# site_fixes/ holds yt-dlp extractor plugins that patch sites still broken upstream
sys.path.insert(0, str(ROOT / "site_fixes"))

try:
    import yt_dlp  # noqa: F401  (always used through recovery.ytdlp(): it can be reloaded)
except ImportError:
    sys.exit("yt-dlp is not installed. Run: pip install -r requirements.txt")

from dlp_deck.main import main  # noqa: E402

if __name__ == "__main__":
    main()
