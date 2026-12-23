"""Errors shown to the user, and cleanup of the error text coming from yt-dlp."""
from __future__ import annotations

import re

ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
ERROR_PREFIX = r"ERROR:\s*"


def _strip_error_prefix(value, *, repeated: bool) -> str:
    text = ANSI_RE.sub("", str(value))
    if repeated:
        return re.sub(rf"^(?:{ERROR_PREFIX})+", "", text.strip())
    return re.sub(rf"^{ERROR_PREFIX}", "", text).strip()


def clean_message(exc: BaseException) -> str:
    """Remove terminal colors and one error prefix from a recovery message."""
    return _strip_error_prefix(exc, repeated=False)


class AppError(Exception):
    """Error shown to the user: a key of core.i18n.MESSAGES, translated with the request language."""

    def __init__(self, key: str, status: int = 400, **kw) -> None:
        super().__init__(key)
        self.key, self.status, self.kw = key, status, kw


def clean_error(text) -> str:
    """yt-dlp error text without colors, 'ERROR:' prefix or 'please report this issue' tail."""
    text = _strip_error_prefix(text, repeated=True)
    text = re.split(r";\s*please report this issue", text, flags=re.I)[0]
    return text if len(text) <= 400 else text[:400] + "…"
