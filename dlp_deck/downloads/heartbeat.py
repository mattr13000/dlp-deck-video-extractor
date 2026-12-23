"""Is yt-dlp still alive? Cancel and stall detection while a download runs.

yt-dlp cannot be stopped from outside: every hook and log call goes through beat(), which raises
inside yt-dlp when the job was cancelled or the watchdog flagged it as stalled.
"""
from __future__ import annotations

import time

from dlp_deck.core.errors import clean_error
from dlp_deck.core.settings import DOWNLOAD_LOG_LIMIT, HARD_STALL, WATCHDOG_INTERVAL
from dlp_deck.core.state import STATE
from dlp_deck.recovery import Stalled


class Cancelled(Exception):
    pass


def beat(job: dict) -> None:
    """Sign of life from yt-dlp. Raises when the job was cancelled or the watchdog saw a stall."""
    job["_activity"] = time.time()
    if job["_cancel"].is_set():
        raise Cancelled()
    if job.get("_stalled"):
        job["_stalled"] = False
        raise Stalled("no activity")


class QuietLogger:
    """Collects yt-dlp warnings/errors into the job instead of printing them.
    Its debug/info calls are also the job's heartbeat, and the place where a cancel or a
    stall interrupts yt-dlp even when no download progress is reported (page extraction)."""

    def __init__(self, job: dict | None = None) -> None:
        self.job = job

    def debug(self, text: str) -> None:
        if self.job is not None:
            beat(self.job)

    def info(self, text: str) -> None:
        self.debug(text)

    def warning(self, text: str) -> None:
        self._push("warning", text)

    def error(self, text: str) -> None:
        self._push("error", text)

    def _push(self, level: str, text: str) -> None:
        if self.job is None:
            return
        with STATE.lock:
            self.job["log"].append({"level": level, "msg": clean_error(text), "attempt": self.job.get("attempt", 1)})
            del self.job["log"][:-DOWNLOAD_LOG_LIMIT]


def watchdog() -> None:
    """Thread: flags jobs where yt-dlp shows no sign of life; the next heartbeat raises Stalled.
    Post-processing (ffmpeg) is left alone: converting a long file can be silent for a while."""
    while True:
        time.sleep(WATCHDOG_INTERVAL)
        now = time.time()
        with STATE.lock:
            for job in STATE.jobs.values():
                if job["status"] in ("starting", "downloading") and now - job.get("_activity", now) > HARD_STALL:
                    job["_stalled"] = True
                    job["_activity"] = now
