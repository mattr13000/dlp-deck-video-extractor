"""Partial files of unfinished downloads, and their journal (data/pending.json).

yt-dlp writes .part files and the streams to merge in a temp folder per job (paths.temp); only the
final file reaches the output folder. A job is journaled in pending.json while it may leave partial
files: a user cancel or an error keeps them until Resume or Delete, and so does a server stop
(closing the last page, crash): the job comes back as "interrupted" on the next start.
"""
from __future__ import annotations

import shutil
import time
from pathlib import Path

from dlp_deck.core.settings import PENDING_FILE, TMP_NAME
from dlp_deck.core.state import STATE
from dlp_deck.core.storage import write_json
from dlp_deck.core.system import hide_folder
from dlp_deck.downloads.job import new_job


def dir_size(path: Path) -> int:
    total = 0
    for f in path.rglob("*"):
        try:
            if f.is_file():
                total += f.stat().st_size
        except OSError:
            pass
    return total


def temp_size(job: dict) -> int:
    tmp = Path(job["_tmp"])
    return dir_size(tmp) if tmp.is_dir() else 0


def make_tmp(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    hide_folder(path.parent)   # .dlp-deck-tmp


def save_pending(job: dict, reason: str | None) -> None:
    """Journal the job. reason: None (running), "cancelled" or "error"."""
    with STATE.lock:
        STATE.pending[job["id"]] = {"id": job["id"], "url": job["url"], "title": job["title"],
                                    "options": job["options"], "tmp": job["_tmp"], "created": job["created"],
                                    "reason": reason}
        write_json(PENDING_FILE, STATE.pending)


def drop_pending(job: dict) -> None:
    """Delete the partial files and the journal entry."""
    shutil.rmtree(job["_tmp"], ignore_errors=True)
    with STATE.lock:
        if STATE.pending.pop(job["id"], None) is not None:
            write_json(PENDING_FILE, STATE.pending)


def restore_pending() -> None:
    """On start: jobs left with partial files come back as cards; orphan temp folders are removed."""
    with STATE.lock:
        for jid, entry in list(STATE.pending.items()):
            tmp = Path(entry.get("tmp") or "")
            size = dir_size(tmp) if entry.get("tmp") and tmp.is_dir() else 0
            if not size:
                if entry.get("tmp"):
                    shutil.rmtree(tmp, ignore_errors=True)
                del STATE.pending[jid]
                continue
            job = new_job(entry["url"], entry["options"], entry.get("title"), jid, entry["tmp"])
            job.update(status="interrupted", interrupted=entry.get("reason") or "stopped", temp_bytes=size,
                       created=entry.get("created") or time.time(), finished=time.time())
            STATE.jobs[jid] = job
        write_json(PENDING_FILE, STATE.pending)
        known = {Path(e["tmp"]).name for e in STATE.pending.values()}
    root = STATE.output_dir / TMP_NAME
    if root.is_dir():
        for d in root.iterdir():
            if d.name not in known:
                shutil.rmtree(d, ignore_errors=True)
        try:
            root.rmdir()   # only when empty
        except OSError:
            pass
