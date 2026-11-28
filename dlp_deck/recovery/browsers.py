"""Browsers whose cookies can be borrowed when a site blocks or asks to log in."""
from __future__ import annotations

from dlp_deck.core.settings import OS_KEY

# Firefox first: its cookies stay readable while it is open. Recent Chrome versions on
# Windows encrypt cookies in a way yt-dlp cannot read, so it comes late there.
BROWSERS = {
    "windows": ["firefox", "edge", "brave", "opera", "vivaldi", "chrome", "chromium"],
    "darwin": ["firefox", "chrome", "brave", "edge", "safari", "opera", "vivaldi", "chromium"],
    "linux": ["firefox", "chrome", "chromium", "brave", "edge", "opera", "vivaldi"],
}[OS_KEY]


def first_readable_browser(candidates: list[str]) -> str | None:
    """First browser in candidates whose cookie store yt-dlp can read and that holds cookies."""
    try:
        from yt_dlp.cookies import YDLLogger, extract_cookies_from_browser
    except ImportError:
        return None
    for browser in candidates:
        try:
            if len(extract_cookies_from_browser(browser, logger=YDLLogger())):
                return browser
        except Exception:
            continue
    return None
