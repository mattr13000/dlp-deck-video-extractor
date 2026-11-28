"""POST /api/info: title, thumbnail, duration, resolutions, playlist, suggested file name."""
from __future__ import annotations

from dlp_deck import recovery
from dlp_deck.core.settings import SOCKET_TIMEOUT
from dlp_deck.core.state import RECOVERY
from dlp_deck.dependencies.js_runtimes import js_runtime_opts
from dlp_deck.downloads.heartbeat import QuietLogger
from dlp_deck.files.naming import suggest_name
from dlp_deck.recovery import ytdlp


def probe(url: str) -> dict:
    """Raises RecoveryFailed when no fix makes the site answer."""
    def attempt(extra: dict) -> dict:
        opts = {
            "quiet": True, "no_warnings": True, "skip_download": True,
            "extract_flat": "in_playlist", "noplaylist": False, "socket_timeout": SOCKET_TIMEOUT,
            "logger": QuietLogger(), **js_runtime_opts(), **extra,
        }
        with ytdlp().YoutubeDL(opts) as ydl:
            return recovery.extract(ydl, url, False, extra)

    info, strat, _ = RECOVERY.run(url, attempt)
    return summarize(info, url, strat.labels())


def summarize(info: dict, url: str, fixes: list[str]) -> dict:
    """yt-dlp info dict -> what the page shows."""
    is_playlist = info.get("_type") == "playlist"
    thumb = info.get("thumbnail")
    if not thumb and info.get("thumbnails"):
        thumb = info["thumbnails"][-1].get("url")
    heights = sorted({f["height"] for f in info.get("formats") or []
                      if f.get("height") and f.get("vcodec") not in (None, "none")}, reverse=True)
    return {
        "title": info.get("title") or url,
        "uploader": info.get("uploader") or info.get("channel"),
        "duration": info.get("duration"),
        "thumbnail": thumb,
        "site": info.get("extractor_key"),
        "is_playlist": is_playlist,
        "count": len(list(info.get("entries") or [])) if is_playlist else None,
        "heights": heights,
        "url": info.get("webpage_url") or url,
        "suggested_name": None if is_playlist else suggest_name(info),
        "recovery": fixes,    # fixes that were needed, e.g. ["impersonate"]
    }
