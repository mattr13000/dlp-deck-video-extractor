"""yt-dlp hooks and recovery events -> the job fields the page shows (progress, speed, stage…)."""
from __future__ import annotations

import time

from dlp_deck.core.settings import SOFT_STALL
from dlp_deck.core.state import STATE
from dlp_deck.downloads.heartbeat import beat
from dlp_deck.downloads.partial_files import save_pending
from dlp_deck.recovery import Stalled

# yt-dlp post-processor -> stage code (translated by the UI)
PP_STAGES = {
    "Merger": "merge",
    "FFmpegMerger": "merge",
    "FFmpegExtractAudio": "convert",
    "FFmpegMetadata": "metadata",
    "EmbedThumbnail": "cover",
    "FFmpegThumbnailsConvertor": "thumbnail",
}


def make_progress_hook(job: dict):
    def hook(d: dict) -> None:
        beat(job)
        info = d.get("info_dict") or {}
        named = False
        with STATE.lock:
            if info.get("title"):
                job["current"] = info["title"]
                if job["title"] == job["url"] and not job["options"]["playlist"]:
                    job["title"], named = info["title"], True   # the card (and its journal entry) gets a real name
            idx = info.get("playlist_index")
            n = info.get("n_entries") or info.get("playlist_count")
            if idx and n:
                job["item"] = f"{idx}/{n}"
            if d["status"] == "downloading":
                _downloading(job, d)
            elif d["status"] == "finished":
                job["progress"] = 100.0
                job["speed"] = job["eta"] = None
        if named:
            save_pending(job, None)
    return hook


def _downloading(job: dict, d: dict) -> None:
    job["status"] = "downloading"
    job["stage"] = None
    total = d.get("total_bytes") or d.get("total_bytes_estimate")
    done = d.get("downloaded_bytes") or 0
    now = time.time()
    if done > job.get("_bytes", -1) or not job.get("_bytes_t"):
        job["_bytes"], job["_bytes_t"] = done, now
    elif now - job["_bytes_t"] > SOFT_STALL:   # hooks still called, but no new bytes
        job["_bytes_t"] = None
        raise Stalled(f"no data for {SOFT_STALL}s")
    job["progress"] = round(done * 100 / total, 1) if total else None
    job["speed"] = d.get("speed")
    job["eta"] = d.get("eta")
    job["total"] = total


def make_pp_hook(job: dict):
    def hook(d: dict) -> None:
        if d["status"] == "started" and d.get("postprocessor") in PP_STAGES:
            with STATE.lock:
                job["status"] = "processing"
                job["stage"] = PP_STAGES[d["postprocessor"]]
    return hook


def recovery_events(job: dict):
    """Recovery progress (see Recovery.run on_event) -> job fields shown by the UI."""
    def on_event(kind: str, **d) -> None:
        with STATE.lock:
            job["_activity"] = time.time()
            if kind == "attempt":
                job["attempt"], job["steps"], job["recovery"] = d["n"], d["steps"], None
                job["status"] = "starting"
            elif kind == "failed":
                job["attempts"].append(d)
            elif kind == "wait":
                job["status"] = "retrying"
                job["recovery"] = {"action": "wait", "cls": d["cls"], "seconds": d["seconds"],
                                   "until": time.time() + d["seconds"]}
            elif kind == "step":
                job["status"] = "updating" if d["step"] == "update" else "retrying"
                job["recovery"] = {"action": d["step"], "cls": d["cls"], "browser": d.get("browser")}
    return on_event


def reset_attempt(job: dict) -> None:
    """Before each attempt: progress back to zero, stall bookkeeping cleared."""
    with STATE.lock:
        job.update(progress=0.0, speed=None, eta=None, total=None, stage=None, item=None,
                   _activity=time.time(), _stalled=False, _bytes=-1, _bytes_t=None)
