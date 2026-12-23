"""Recovery: call an attempt until it works, applying the next useful fix after each failure."""
from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Callable

from dlp_deck.recovery.browsers import BROWSERS, first_readable_browser
from dlp_deck.recovery.classify import classify
from dlp_deck.recovery.errors import RecoveryFailed
from dlp_deck.recovery.plan import (COOKIE_CACHE_TTL, FINAL, FIXES_BY_CLASS, IMPERSONATE_TARGET, MAX_ATTEMPTS,
                                    NETWORK_BACKOFF, RATE_LIMIT_WAIT)
from dlp_deck.recovery.site_memory import SiteMemory
from dlp_deck.recovery.strategy import Strategy
from dlp_deck.recovery.updater import YtdlpUpdater
from dlp_deck.recovery.ytdlp_loader import clean_message, ytdlp


class Recovery(SiteMemory, YtdlpUpdater):
    """
    read_json / write_json: storage helpers (core/storage.py).
    config: callable returning the current settings (auto_cookies, cookies_browser, auto_update).
    """

    def __init__(self, data_dir: Path, read_json: Callable, write_json: Callable, config: Callable[[], dict]) -> None:
        self.sites_file = data_dir / "sites.json"
        self.update_file = data_dir / "update.json"
        self._read, self._write, self._config = read_json, write_json, config
        self.lock = threading.RLock()
        self.sites: dict[str, dict] = read_json(self.sites_file, {})   # site memory (site_memory.py)
        self.generation = 0                      # bumped each time yt-dlp is reloaded (updater.py)
        self._cond = threading.Condition()
        self._active = 0                         # yt-dlp calls in flight
        self._updating = False
        self._update_lock = threading.Lock()
        self._impersonate_ok: bool | None = None
        self._cookie_cache: tuple[float, str | None] | None = None

    # ── what this machine can do ──
    def impersonate_available(self) -> bool:
        """curl_cffi installed and usable by yt-dlp (cached until the next reload)."""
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
        wanted = self._config().get("cookies_browser") or "auto"
        if self._cookie_cache and time.time() - self._cookie_cache[0] < COOKIE_CACHE_TTL \
                and (wanted == "auto" or self._cookie_cache[1] == wanted):
            return self._cookie_cache[1]
        found = first_readable_browser(BROWSERS if wanted == "auto" else [wanted])
        self._cookie_cache = (time.time(), found)
        return found

    # ── main loop ──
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
                with self.gate():   # after a possible wait: the options hold objects of the loaded yt-dlp
                    generation = self.generation
                    result = attempt(strat.opts())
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
        for step in FIXES_BY_CLASS.get(cls, ()):
            if step in tried:
                continue
            tried.add(step)
            if step == "impersonate":
                if strat.impersonate:
                    continue
                with self.gate():
                    available = self.impersonate_available()
                if not available:
                    continue
                strat.impersonate = True
                on_event("step", step=step, cls=cls)
                return True
            if step == "cookies":
                if strat.cookies or not cfg.get("auto_cookies", True):
                    continue
                on_event("step", step="cookies_search", cls=cls)
                with self.gate():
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
