"""Strategy: the fixes applied to one attempt, turned into yt-dlp options."""
from __future__ import annotations

from urllib.parse import urlparse

from dlp_deck.recovery.browsers import BROWSERS
from dlp_deck.recovery.plan import IMPERSONATE_TARGET


class Strategy:
    """What is added to the yt-dlp options for an attempt."""

    def __init__(self, impersonate: bool = False, cookies: str | None = None, generic: bool = False) -> None:
        self.impersonate, self.cookies, self.generic = impersonate, cookies, generic

    @classmethod
    def from_dict(cls, d: dict | None) -> "Strategy":
        d = d or {}
        cookies = d.get("cookies")
        return cls(bool(d.get("impersonate")), cookies if cookies in BROWSERS else None, bool(d.get("generic")))

    def to_dict(self) -> dict:
        return {"impersonate": self.impersonate, "cookies": self.cookies, "generic": self.generic}

    @property
    def plain(self) -> bool:
        return not (self.impersonate or self.cookies or self.generic)

    def labels(self) -> list[str]:
        """Shown by the UI, e.g. ["impersonate", "cookies:firefox"]."""
        out = []
        if self.impersonate:
            out.append("impersonate")
        if self.cookies:
            out.append(f"cookies:{self.cookies}")
        if self.generic:
            out.append("generic")
        return out

    def opts(self) -> dict:
        o: dict = {}
        if self.impersonate:
            from yt_dlp.networking.impersonate import ImpersonateTarget
            o["impersonate"] = ImpersonateTarget.from_str(IMPERSONATE_TARGET)
        if self.cookies:
            o["cookiesfrombrowser"] = (self.cookies, None, None, None)
        if self.generic:
            o["force_generic_extractor"] = True
        return o


def site_key(url: str) -> str:
    """Host without 'www.': the key of the per-site memory."""
    host = (urlparse(url).hostname or "").lower()
    return host[4:] if host.startswith("www.") else host
