"""Access to yt-dlp. Always go through ytdlp(): the package can be reloaded after an update."""
from __future__ import annotations

import importlib
import re

ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


def ytdlp():
    """Current yt-dlp package (it can be reloaded after an update)."""
    return importlib.import_module("yt_dlp")


def ytdlp_version() -> str:
    return importlib.import_module("yt_dlp.version").__version__


def clean_message(exc: BaseException) -> str:
    """Error text without terminal colors or the 'ERROR:' prefix."""
    return re.sub(r"^ERROR:\s*", "", ANSI_RE.sub("", str(exc))).strip()


def extract(ydl, url: str, download: bool, extra: dict):
    """extract_info honoring the generic-extractor fix: extract_info() ignores the
    force_generic_extractor option (only YoutubeDL.download() reads it), ie_key does not."""
    return ydl.extract_info(url, download=download,
                            ie_key="Generic" if extra.get("force_generic_extractor") else None)


def unwrap_import_patches() -> dict:
    """yt-dlp wraps urllib3's _PERCENT_RE when it is imported. Re-importing it would wrap the
    wrapper, which breaks .sub() ('Urllib3PercentREOverride' object has no attribute 'sub').
    Unwraps it and returns what to put back if the re-import fails."""
    try:
        import urllib3.util.url as uurl
    except ImportError:
        return {}
    saved = {}
    for name in ("_PERCENT_RE", "PERCENT_RE"):
        pat = getattr(uurl, name, None)
        if pat is None:
            continue
        saved[name] = pat
        while type(pat).__name__ == "Urllib3PercentREOverride":
            pat = pat.re
        setattr(uurl, name, pat)
    return {"module": uurl, "attrs": saved} if saved else {}
