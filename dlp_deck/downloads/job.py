"""The job record: one download, as stored in STATE.jobs and sent to the page.

Keys starting with "_" are internal (thread event, temp folder, stall bookkeeping) and never sent.
"""
from __future__ import annotations

import threading
import time
import uuid

from dlp_deck.core.settings import TMP_NAME
from dlp_deck.core.state import STATE

# Statuses: queued -> starting -> downloading -> processing -> done
#           (+ retrying / updating during recovery; error, cancelled, interrupted at the end)
RUNNING = ("queued", "starting", "downloading", "processing",       # anything not finished yet,
           "retrying", "updating")                                   # recovery included
WITH_PARTIAL_FILES = ("cancelled", "error", "interrupted")            # can be resumed or discarded


def new_job(url: str, options: dict, title: str | None = None, jid: str | None = None,
            tmp: str | None = None) -> dict:
    jid = jid or uuid.uuid4().hex[:10]
    return {
        "id": jid, "url": url, "title": title or url, "current": None,
        "options": options, "status": "queued", "stage": None, "progress": 0.0,
        "speed": None, "eta": None, "total": None, "item": None,
        "files": [], "error": None, "error_code": None, "log": [],
        "attempt": 1, "steps": [], "attempts": [], "recovery": None, "error_class": None, "error_status": None,
        "created": time.time(), "finished": None, "cancelling": False, "temp_bytes": 0, "interrupted": None,
        "_cancel": threading.Event(), "_activity": time.time(),
        "_tmp": tmp or str(STATE.output_dir / TMP_NAME / jid),
    }


def public(job: dict) -> dict:
    """The job as the page sees it."""
    with STATE.lock:   # a worker may be adding keys
        return {k: v for k, v in job.items() if not k.startswith("_")}
