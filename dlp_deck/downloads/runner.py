"""run_job: one download from start to finish, in its own thread."""
from __future__ import annotations

import os
import shutil
import time
from pathlib import Path
from threading import Event

from dlp_deck import recovery
from dlp_deck.core.errors import clean_error
from dlp_deck.core.state import RECOVERY, STATE
from dlp_deck.downloads.heartbeat import QuietLogger
from dlp_deck.downloads.options import build_ytdlp_opts, job_dir
from dlp_deck.downloads.partial_files import drop_pending, make_tmp, save_pending, temp_size
from dlp_deck.downloads.progress import make_pp_hook, make_progress_hook, recovery_events, reset_attempt
from dlp_deck.files.naming import unique_stem
from dlp_deck.playlists import import_download
from dlp_deck.recovery import RecoveryFailed, ytdlp


def collect_files(info: dict | None) -> list[str]:
    """Final files yt-dlp produced (playlists included) that are really on disk."""
    if not info:
        return []
    files: list[str] = []
    for rd in info.get("requested_downloads") or []:
        if rd.get("filepath"):
            files.append(rd["filepath"])
    for entry in info.get("entries") or []:
        files += collect_files(entry)
    return [f for f in dict.fromkeys(files) if os.path.exists(f)]


def run_job(job: dict, cancel: Event) -> None:
    with STATE.slots:
        with STATE.lock:
            if (STATE.jobs.get(job["id"]) is not job or job["_cancel"] is not cancel
                    or cancel.is_set() or job["status"] != "queued"):
                return
            job["status"] = "starting"
        try:
            _prepare(job)
            (info, files), strat, _ = RECOVERY.run(job["url"], _attempt_fn(job), on_event=recovery_events(job),
                                                  cancelled=cancel.is_set)
        except RecoveryFailed as exc:
            with STATE.lock:
                _failed(job, exc)
                _finish(job)
        except Exception as exc:  # outside yt-dlp (folder creation…)
            with STATE.lock:
                job["status"] = "cancelled" if cancel.is_set() else "error"
                job["error"] = clean_error(exc)
                _finish(job)
        else:
            with STATE.lock:
                _succeeded(job, info, files, strat)
                _finish(job)
                _import_playlist(job, info)


def _import_playlist(job: dict, info: dict | None) -> None:
    if job["status"] != "done" or not job["options"].get("playlist"):
        return
    try:
        if info and info.get("_type") == "playlist":
            import_download(info, job["url"], job["files"])
    except Exception:
        # The download and its history are already committed.
        job["warning"] = "playlist_import_failed"


def _prepare(job: dict) -> None:
    STATE.output_dir.mkdir(parents=True, exist_ok=True)
    if job["options"].get("filename") and not job["options"].get("name_fixed"):
        with STATE.lock:   # fixed once: a resume must find the same .part names
            job["options"]["filename"] = unique_stem(job_dir(job["options"]), job["options"]["filename"])
            job["options"]["name_fixed"] = True
    make_tmp(Path(job["_tmp"]))
    save_pending(job, None)   # still there after a hard stop -> "interrupted" on next start


def _attempt_fn(job: dict):
    """One yt-dlp run with the recovery's extra options; returns (info, files)."""
    has_ffmpeg = shutil.which("ffmpeg") is not None
    hooks = {"progress_hooks": [make_progress_hook(job)], "postprocessor_hooks": [make_pp_hook(job)],
             "logger": QuietLogger(job)}

    def attempt(extra: dict):
        reset_attempt(job)
        with ytdlp().YoutubeDL({**build_ytdlp_opts(job, has_ffmpeg, hooks), **extra}) as ydl:
            info = recovery.extract(ydl, job["url"], True, extra)
        files = collect_files(info)
        if not files and not job["_cancel"].is_set():
            with STATE.lock:
                errors = [e["msg"] for e in job["log"]
                          if e["level"] == "error" and e.get("attempt") == job["attempt"]]
            # nothing produced: hand the last error to the recovery, it decides what to try next
            raise recovery.AttemptError(errors[-1] if errors else "")
        return info, files
    return attempt


def _succeeded(job: dict, info: dict | None, files: list[str], strat) -> None:
    with STATE.lock:
        job["files"], job["steps"], job["recovery"] = files, strat.labels(), None
        if info and info.get("title") and job["title"] == job["url"]:
            job["title"] = info["title"].encode("utf-8", errors="ignore").decode("utf-8")
        if job["_cancel"].is_set():
            job["status"] = "cancelled"
        else:
            job["status"] = "done"
            job["progress"] = 100.0
            if any(e["level"] == "error" and e.get("attempt") == job["attempt"] for e in job["log"]):
                job["error_code"] = "partial_fail"   # playlist: some items failed


def _failed(job: dict, exc: RecoveryFailed) -> None:
    with STATE.lock:
        job["recovery"] = None
        if exc.cls == "cancelled" or job["_cancel"].is_set():
            job["status"] = "cancelled"
        elif isinstance(exc.original, recovery.AttemptError) and not str(exc.original):
            job["status"], job["error_code"] = "error", "no_file"
        else:
            job["status"] = "error"
            job["error"] = clean_error(exc.original)
            job["error_class"], job["error_status"] = exc.cls, exc.status


def _finish(job: dict) -> None:
    """Whatever happened: keep or drop the partial files, record a success in the history."""
    with STATE.lock:
        job["finished"] = time.time()
        job["speed"] = job["eta"] = job["stage"] = None
        if job["title"] == job["url"] and job.get("current"):
            job["title"] = job["current"]
    size = temp_size(job) if job["status"] != "done" else 0
    if size:   # cancel or failure: keep the partial files until Resume or Delete
        reason = "cancelled" if job["status"] == "cancelled" else "error"
        with STATE.lock:
            job["temp_bytes"], job["interrupted"] = size, reason
        save_pending(job, reason)
    else:
        job["temp_bytes"] = 0   # a card without partial files can be cleared
        drop_pending(job)
    if job["status"] == "done":
        STATE.add_history({
            "id": job["id"], "title": job["title"], "url": job["url"],
            "mode": job["options"]["mode"], "files": job["files"], "date": job["finished"],
        })
