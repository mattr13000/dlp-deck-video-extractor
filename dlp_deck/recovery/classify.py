"""Sort a yt-dlp failure into an error class (see plan.py for what each class triggers)."""
from __future__ import annotations

import re

GEO_RE = re.compile(r"not available (in|from) your (country|location|region)|geo.?restrict|"
                    r"blocked in your country|uploader has not made this video available in your country", re.I)
LOGIN_RE = re.compile(r"sign in|log ?in|login required|logged.?in|account|authenticat|cookies|"
                      r"age.?restrict|confirm your age|age verification|inappropriate|members.?only|"
                      r"subscriber|premium|private video|this video is private", re.I)
INSTAGRAM_AUDIENCE_RE = re.compile(r"\[Instagram\][^\r\n]*can't be seen by certain audiences", re.I)
UNAVAILABLE_RE = re.compile(r"video unavailable|unavailable video|has been removed|been deleted|"
                            r"does not exist|no longer available|not available anymore|copyright|"
                            r"terminated|premieres? in|live event will begin|is not currently available|"
                            r"this content isn.t available", re.I)
NETWORK_RE = re.compile(r"timed? ?out|connection (reset|refused|aborted)|remote end closed|"
                        r"temporary failure|name resolution|getaddrinfo|network is unreachable|"
                        r"incompleteread|unable to connect|ssl|eof occurred|broken pipe|"
                        r"failed to resolve|no route to host", re.I)
DISK_RE = re.compile(r"no space left|errno 28|disk (is )?full|permission denied|access is denied|"
                     r"read-only file system|errno 13", re.I)
FFMPEG_RE = re.compile(r"ffmpeg|ffprobe|postprocessing|conversion failed", re.I)
EXTRACTOR_RE = re.compile(r"unable to extract|unable to download (json|api|webpage)|no video formats|"
                          r"requested format is not available|failed to parse|nsig|signature|"
                          r"unable to (parse|decode)|could not find|no formats found", re.I)
RATE_RE = re.compile(r"too many requests|rate.?limit", re.I)
BLOCKED_RE = re.compile(r"cloudflare|captcha|bot|forbidden|bad request|unauthorized|"
                        r"impersonat|access denied", re.I)


def error_chain(exc: BaseException | None) -> list[BaseException]:
    """The exception and everything it wraps (DownloadError.exc_info, ExtractorError.cause…)."""
    chain: list[BaseException] = []
    while exc is not None and exc not in chain and len(chain) < 10:
        chain.append(exc)
        nxt = None
        info = getattr(exc, "exc_info", None)
        if isinstance(info, tuple) and len(info) > 1 and isinstance(info[1], BaseException):
            nxt = info[1]
        cause = getattr(exc, "cause", None)
        if nxt is None or nxt is exc:
            nxt = cause if isinstance(cause, BaseException) else None
        exc = nxt or exc.__cause__ or exc.__context__
    return chain


def http_status(chain: list[BaseException]) -> int | None:
    for e in chain:
        if type(e).__name__ == "HTTPError":
            for attr in ("status", "code"):
                val = getattr(e, attr, None)
                if isinstance(val, int):
                    return val
    for e in chain:   # fallback on the message: "HTTP Error 400: Bad Request"
        m = re.search(r"HTTP Error (\d{3})", str(e))
        if m:
            return int(m.group(1))
    return None


def classify(exc: BaseException) -> tuple[str, int | None]:
    """(error class, HTTP status or None). Class names are by type name, not identity,
    so exceptions raised by a reloaded yt-dlp still match."""
    chain = error_chain(exc)
    names = {type(e).__name__ for e in chain}
    text = " | ".join(str(e) for e in chain)
    status = http_status(chain)

    if "Cancelled" in names:
        return "cancelled", status
    if "Stalled" in names:
        return "network", status
    if "GeoRestrictedError" in names or GEO_RE.search(text):
        return "geo", status
    if "UnsupportedError" in names or re.search(r"unsupported url", text, re.I):
        return "unsupported", status
    if status in (404, 410, 451):
        return "unavailable", status
    if status == 429 or RATE_RE.search(text):
        return "rate_limited", status
    if status in (None, 401, 403) and (LOGIN_RE.search(text) or INSTAGRAM_AUDIENCE_RE.search(text)):
        return "login", status
    if UNAVAILABLE_RE.search(text):
        return "unavailable", status
    if status in (400, 401, 403, 406, 412, 418):
        return "blocked", status
    if status is not None and status >= 500:
        return "network", status
    if DISK_RE.search(text):
        return "disk", status
    if "PostProcessingError" in names or FFMPEG_RE.search(text):
        return "ffmpeg", status
    if names & {"TransportError", "SSLError", "ProxyError", "TimeoutError", "ConnectionError",
                "IncompleteRead", "ContentTooShortError", "socket.timeout"} or NETWORK_RE.search(text):
        return "network", status
    if BLOCKED_RE.search(text):
        return "blocked", status
    if names & {"ExtractorError", "RegexNotFoundError"} or EXTRACTOR_RE.search(text):
        return "extractor", status
    return "unknown", status
