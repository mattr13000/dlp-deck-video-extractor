"""Errors shown to the user, and cleanup of the error text coming from yt-dlp."""
from __future__ import annotations

import re

ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


class AppError(Exception):
    """Error shown to the user: a key of core.i18n.MESSAGES, translated with the request language."""

    def __init__(self, key: str, status: int = 400, **kw) -> None:
        super().__init__(key)
        self.key, self.status, self.kw = key, status, kw


def clean_error(text) -> str:
    """yt-dlp error text without colors, 'ERROR:' prefix or 'please report this issue' tail."""
    text = ANSI_RE.sub("", str(text)).strip()
    text = re.sub(r"^(ERROR:\s*)+", "", text)
    text = re.split(r";\s*please report this issue", text, flags=re.I)[0]
    return text if len(text) <= 400 else text[:400] + "…"
