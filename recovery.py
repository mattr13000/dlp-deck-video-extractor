"""
Automatic recovery for yt-dlp failures.

When an attempt fails, the error is sorted into a class (blocked, login, network…) and the
next useful fix for that class is tried:

    browser impersonation  ->  browser cookies  ->  yt-dlp nightly update  ->  generic extractor

Network errors are simply retried with a growing delay. Errors no fix can help with
(video removed, geo-blocked, unsupported site…) stop at once with a clear class.

What worked is remembered per site (data/sites.json), so the next link from that site
starts with it. yt-dlp is always imported through `ytdlp()`, because a nightly update
reloads the package while the server keeps running.
"""
from __future__ import annotations

import importlib
import importlib.metadata
import re
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Callable
from urllib.parse import urlparse

# ───────────────────────────── settings ─────────────────────────────

STEPS = ("impersonate", "cookies", "update", "generic")
# Fixes worth trying for each error class, in order. Classes missing here are final.
RECOVERY = {
    "blocked": ("impersonate", "cookies", "update", "generic"),
    "login": ("cookies", "impersonate"),
    "rate_limited": ("impersonate", "cookies"),
    "extractor": ("update", "impersonate", "generic"),
    "unknown": ("impersonate", "cookies", "update", "generic"),
}
FINAL = ("unavailable", "geo", "unsupported", "ffmpeg", "disk", "cancelled")
MAX_ATTEMPTS = 7
NETWORK_BACKOFF = (3, 10)          # seconds before each network retry (2 retries)
RATE_LIMIT_WAIT = 20               # seconds to wait once on HTTP 429
UPDATE_INTERVAL = 24 * 3600        # automatic nightly update: at most once a day
UPDATE_IDLE_TIMEOUT = 120          # wait this long for other downloads to finish before updating
COOKIE_CACHE_TTL = 600             # browser cookie detection is cached for 10 min
IMPERSONATE_TARGET = "chrome"

OS_KEY = "windows" if sys.platform.startswith("win") else "darwin" if sys.platform == "darwin" else "linux"
# Firefox first: its cookies stay readable while it is open. Recent Chrome versions on
# Windows encrypt cookies in a way yt-dlp cannot read, so it comes late there.
BROWSERS = {
    "windows": ["firefox", "edge", "brave", "opera", "vivaldi", "chrome", "chromium"],
    "darwin": ["firefox", "chrome", "brave", "edge", "safari", "opera", "vivaldi", "chromium"],
    "linux": ["firefox", "chrome", "chromium", "brave", "edge", "opera", "vivaldi"],
}[OS_KEY]


def ytdlp():
    """Current yt-dlp package (it can be reloaded after an update)."""
    return importlib.import_module("yt_dlp")


def ytdlp_version() -> str:
    return importlib.import_module("yt_dlp.version").__version__


ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


def clean_message(exc: BaseException) -> str:
    """Error text without terminal colors or the 'ERROR:' prefix."""
    return re.sub(r"^ERROR:\s*", "", ANSI_RE.sub("", str(exc))).strip()


def extract(ydl, url: str, download: bool, extra: dict):
    """extract_info honoring the generic-extractor fix: extract_info() ignores the
    force_generic_extractor option (only YoutubeDL.download() reads it), ie_key does not."""
    return ydl.extract_info(url, download=download,
                            ie_key="Generic" if extra.get("force_generic_extractor") else None)


def _unwrap_import_patches() -> dict:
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


class Stalled(Exception):
    """Raised from hooks when a download stops moving."""


class AttemptError(Exception):
    """An attempt that produced nothing, with the last yt-dlp error message."""


class RecoveryFailed(Exception):
    def __init__(self, original: BaseException, cls: str, status: int | None, attempts: list[dict]) -> None:
        super().__init__(str(original))
        self.original, self.cls, self.status, self.attempts = original, cls, status, attempts


# ───────────────────────────── classification ─────────────────────────────

GEO_RE = re.compile(r"not available (in|from) your (country|location|region)|geo.?restrict|"
                    r"blocked in your country|uploader has not made this video available in your country", re.I)
LOGIN_RE = re.compile(r"sign in|log ?in|login required|logged.?in|account|authenticat|cookies|"
                      r"age.?restrict|confirm your age|age verification|inappropriate|members.?only|"
                      r"subscriber|premium|private video|this video is private", re.I)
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
    if LOGIN_RE.search(text) and status in (None, 401, 403):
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


# ───────────────────────────── strategy ─────────────────────────────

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
    host = (urlparse(url).hostname or "").lower()
    return host[4:] if host.startswith("www.") else host


# ───────────────────────────── recovery engine ─────────────────────────────

class Recovery:
    """
    read_json / write_json: storage helpers from the server.
    config: callable returning the current settings (auto_cookies, cookies_browser, auto_update).
    """

    def __init__(self, data_dir: Path, read_json: Callable, write_json: Callable, config: Callable[[], dict]) -> None:
        self.sites_file = data_dir / "sites.json"
        self.update_file = data_dir / "update.json"
        self._read, self._write, self._config = read_json, write_json, config
        self.lock = threading.RLock()
        self.sites: dict[str, dict] = read_json(self.sites_file, {})
        self.generation = 0                      # bumped each time yt-dlp is reloaded
        self._cond = threading.Condition()
        self._active = 0                         # yt-dlp calls in flight
        self._updating = False
        self._update_lock = threading.Lock()
        self._impersonate_ok: bool | None = None
        self._cookie_cache: tuple[float, str | None] | None = None

    # --- site memory ---
    def remembered(self, url: str) -> Strategy:
        with self.lock:
            return Strategy.from_dict(self.sites.get(site_key(url)))

    def remember(self, url: str, strat: Strategy) -> None:
        # The generic extractor is a per-link last resort: it is never remembered for a site.
        strat = Strategy(strat.impersonate, strat.cookies)
        key = site_key(url)
        if not key:
            return
        with self.lock:
            if strat.plain:
                if key not in self.sites:
                    return
                del self.sites[key]
            else:
                self.sites[key] = {**strat.to_dict(), "date": time.time()}
            self._write(self.sites_file, self.sites)

    def forget_sites(self) -> None:
        with self.lock:
            self.sites.clear()
            self._write(self.sites_file, self.sites)

    # --- capabilities ---
    def impersonate_available(self) -> bool:
        if self._impersonate_ok is None:
            try:
                yd = ytdlp()
                from yt_dlp.networking.impersonate import ImpersonateTarget
                with yd.YoutubeDL({"quiet": True, "no_warnings": True,
                                   "impersonate": ImpersonateTarget.from_str(IMPERSONATE_TARGET)}):
                    pass
                self._impersonate_ok = True
            except Exception:
                self._impersonate_ok = False
        return self._impersonate_ok

    def cookie_browser(self) -> str | None:
        """First browser whose cookies can actually be read (cached)."""
        cfg = self._config()
        wanted = cfg.get("cookies_browser") or "auto"
        if self._cookie_cache and time.time() - self._cookie_cache[0] < COOKIE_CACHE_TTL \
                and (wanted == "auto" or self._cookie_cache[1] == wanted):
            return self._cookie_cache[1]
        found = None
        candidates = BROWSERS if wanted == "auto" else [wanted]
        try:
            from yt_dlp.cookies import YDLLogger, extract_cookies_from_browser
        except ImportError:
            return None
        for browser in candidates:
            try:
                jar = extract_cookies_from_browser(browser, logger=YDLLogger())
                if len(jar):
                    found = browser
                    break
            except Exception:
                continue
        self._cookie_cache = (time.time(), found)
        return found

    # --- yt-dlp update ---
    def last_auto_update(self) -> float:
        return float(self._read(self.update_file, {}).get("last_auto") or 0)

    def update(self, nightly: bool = True, full: bool = False) -> dict:
        """pip upgrade, then hot reload if the version changed.
        full=False: yt-dlp + yt-dlp-ejs only, no dependencies (safe while modules are loaded)."""
        before = ytdlp_version()
        if full:
            cmd = [sys.executable, "-m", "pip", "install", "-U", "yt-dlp[default]", "yt-dlp[curl-cffi]"]
        else:
            cmd = [sys.executable, "-m", "pip", "install", "-U", "--no-deps", "yt-dlp", "yt-dlp-ejs"]
        if nightly:
            cmd.insert(4, "--pre")
        kwargs: dict = {"capture_output": True, "text": True, "timeout": 300}
        if OS_KEY == "windows":
            kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
        try:
            res = subprocess.run(cmd, **kwargs)
            ok, output = res.returncode == 0, (res.stdout + res.stderr).strip()
        except (OSError, subprocess.SubprocessError) as exc:
            ok, output = False, str(exc)
        changed = reloaded = False
        if ok:
            try:
                changed = importlib.metadata.version("yt-dlp") != before
            except Exception:
                changed = False
            # Reload only when nothing else uses yt-dlp; otherwise a restart picks it up.
            if changed and self._active == 0:
                reloaded = self.reload()
        return {"ok": ok, "changed": changed, "reloaded": reloaded, "before": before, "after": ytdlp_version(),
                "output": "\n".join(output.splitlines()[-6:])}

    def reload(self) -> bool:
        """Re-import yt-dlp from disk. Running YoutubeDL objects keep the old classes."""
        saved = {k: v for k, v in sys.modules.items() if k.split(".")[0] in ("yt_dlp", "yt_dlp_ejs", "yt_dlp_plugins")}
        for k in saved:
            del sys.modules[k]
        patches = _unwrap_import_patches()
        importlib.invalidate_caches()
        try:
            importlib.import_module("yt_dlp")   # re-applies its urllib3 patch once, on the unwrapped object
        except Exception:
            sys.modules.update(saved)   # broken install: keep the version already loaded
            for name, val in patches.get("attrs", {}).items():
                setattr(patches["module"], name, val)
            return False
        self.generation += 1
        self._impersonate_ok = None
        return True

    def auto_update(self, since_generation: int) -> bool:
        """Automatic nightly update during recovery. True if a newer yt-dlp is now loaded."""
        with self._update_lock:
            if self.generation != since_generation:     # another download already updated it
                return True
            if time.time() - self.last_auto_update() < UPDATE_INTERVAL:
                return False
            with self._cond:   # only update when nothing else is using yt-dlp
                if not self._cond.wait_for(lambda: self._active == 0, timeout=UPDATE_IDLE_TIMEOUT):
                    return False
                self._updating = True
            try:
                self._write(self.update_file, {"last_auto": time.time()})
                result = self.update(nightly=True)
                self._write(self.update_file, {"last_auto": time.time(), "result": result})
            finally:
                with self._cond:
                    self._updating = False
                    self._cond.notify_all()
            return self.generation != since_generation

    @contextmanager
    def gate(self):
        with self._cond:
            self._cond.wait_for(lambda: not self._updating)
            self._active += 1
        try:
            yield
        finally:
            with self._cond:
                self._active -= 1
                self._cond.notify_all()

    # --- main loop ---
    def run(self, url: str, attempt: Callable[[dict], object], *,
            on_event: Callable[..., None] = lambda *a, **k: None,
            cancelled: Callable[[], bool] = lambda: False,
            sleep: Callable[[float], None] = time.sleep):
        """
        Call attempt(extra_opts) until it succeeds or nothing is left to try.
        Returns (result, strategy, attempts). Raises RecoveryFailed.
        on_event(kind, **data): "attempt" (n, steps), "failed" (n, steps, cls, status, error),
        "wait" (seconds, cls), "step" (step, cls, browser).
        """
        cfg = self._config()
        strat = self.remembered(url)
        if strat.cookies and not cfg.get("auto_cookies", True):
            strat.cookies = None
        tried = {label.split(":")[0] for label in strat.labels()}
        attempts: list[dict] = []
        net_retries = rate_waits = 0
        specific = None   # last failure from the site's own extractor: more telling than the generic one

        def failed(exc, cls, status):
            if strat.generic and specific and cls not in ("cancelled", "network"):
                exc, cls, status = specific
            return RecoveryFailed(exc, cls, status, attempts)

        def wait(seconds: float) -> bool:
            end = time.time() + seconds
            while time.time() < end:
                if cancelled():
                    return False
                sleep(min(0.5, max(0.0, end - time.time())))
            return not cancelled()

        for n in range(1, MAX_ATTEMPTS + 1):
            on_event("attempt", n=n, steps=strat.labels())
            generation = self.generation
            try:
                extra = strat.opts()
                with self.gate():
                    result = attempt(extra)
            except Exception as exc:
                cls, status = classify(exc)
                if cancelled():
                    cls = "cancelled"
                attempts.append({"n": n, "steps": strat.labels(), "cls": cls, "status": status,
                                 "error": clean_message(exc)[:300]})
                on_event("failed", **attempts[-1])
                if not strat.generic:
                    specific = (exc, cls, status)
                if cls in FINAL or n == MAX_ATTEMPTS:
                    raise failed(exc, cls, status) from exc

                if cls == "network":
                    if net_retries < len(NETWORK_BACKOFF):
                        delay = NETWORK_BACKOFF[net_retries]
                        net_retries += 1
                        on_event("wait", seconds=delay, cls=cls)
                        if wait(delay):
                            continue
                        raise RecoveryFailed(exc, "cancelled", status, attempts) from exc
                    raise failed(exc, cls, status) from exc

                if cls == "rate_limited" and rate_waits == 0:
                    rate_waits += 1
                    on_event("wait", seconds=RATE_LIMIT_WAIT, cls=cls)
                    if wait(RATE_LIMIT_WAIT):
                        continue
                    raise RecoveryFailed(exc, "cancelled", status, attempts) from exc

                if not self._next_step(cls, strat, tried, generation, on_event, exc):
                    raise failed(exc, cls, status) from exc
                if cancelled():
                    raise RecoveryFailed(exc, "cancelled", status, attempts) from exc
            else:
                self.remember(url, strat)
                return result, strat, attempts
        raise AssertionError("unreachable")

    def _next_step(self, cls: str, strat: Strategy, tried: set[str], generation: int,
                   on_event: Callable, exc: BaseException) -> bool:
        """Apply the next useful fix to strat. False if nothing is left."""
        cfg = self._config()
        for step in RECOVERY.get(cls, ()):
            if step in tried:
                continue
            tried.add(step)
            if step == "impersonate":
                if strat.impersonate or not self.impersonate_available():
                    continue
                strat.impersonate = True
                on_event("step", step=step, cls=cls)
                return True
            if step == "cookies":
                if strat.cookies or not cfg.get("auto_cookies", True):
                    continue
                on_event("step", step="cookies_search", cls=cls)
                browser = self.cookie_browser()
                if not browser:
                    continue
                strat.cookies = browser
                on_event("step", step=step, cls=cls, browser=browser)
                return True
            if step == "update":
                if not cfg.get("auto_update", True):
                    continue
                on_event("step", step=step, cls=cls)
                if self.auto_update(generation):
                    return True
                continue
            if step == "generic":
                # pointless when the generic extractor is the one that failed
                if strat.generic or "[generic]" in str(exc):
                    continue
                strat.generic = True
                on_event("step", step=step, cls=cls)
                return True
        return False
