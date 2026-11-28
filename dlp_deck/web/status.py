"""GET /api/status and POST /api/config: environment, versions and the user's settings."""
from __future__ import annotations

import platform
import shutil
from pathlib import Path

from dlp_deck import recovery
from dlp_deck.core.errors import AppError
from dlp_deck.core.i18n import OS_LANG
from dlp_deck.core.settings import OS_KEY
from dlp_deck.core.state import RECOVERY, STATE
from dlp_deck.dependencies.js_runtimes import find_js_runtimes

RECOVERY_KEYS = ("auto_update", "auto_cookies", "cookies_browser")


def app_status() -> dict:
    try:
        import yt_dlp_ejs  # noqa: F401
        ejs = True
    except ImportError:
        ejs = False
    return {
        "ytdlp": recovery.ytdlp_version(),
        "ffmpeg": shutil.which("ffmpeg"),
        "js_runtimes": find_js_runtimes(),
        "ejs": ejs,
        "python": platform.python_version(),
        "os": OS_KEY,
        "os_lang": OS_LANG,
        "output_dir": str(STATE.output_dir),
        "impersonate": RECOVERY.impersonate_available(),
        "browsers": recovery.BROWSERS,
        "recovery": {k: STATE.config[k] for k in RECOVERY_KEYS},
        "sites": len(RECOVERY.sites),
        "last_auto_update": RECOVERY.last_auto_update() or None,
    }


def update_config(body: dict) -> dict:
    """Any of output_dir, auto_update, auto_cookies, cookies_browser. Returns the new status."""
    changes: dict = {}
    if "output_dir" in body:
        out = str(body.get("output_dir") or "").strip()
        if not out:
            raise AppError("missing_folder")
        path = Path(out).expanduser()
        path.mkdir(parents=True, exist_ok=True)
        changes["output_dir"] = str(path.resolve())
    for key in ("auto_update", "auto_cookies"):
        if key in body:
            changes[key] = bool(body[key])
    if "cookies_browser" in body:
        browser = str(body["cookies_browser"])
        if browser != "auto" and browser not in recovery.BROWSERS:
            raise AppError("invalid_browser")
        changes["cookies_browser"] = browser
    with STATE.lock:
        STATE.config.update(changes)
        STATE.save_config()
    return app_status()
