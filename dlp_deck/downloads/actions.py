"""What the page can do with downloads: start, cancel, resume, discard, clear."""
from __future__ import annotations

import threading
import time

from dlp_deck.core.errors import AppError
from dlp_deck.core.settings import MAX_URLS_PER_REQUEST
from dlp_deck.core.state import STATE
from dlp_deck.dependencies.installer import installs_running
from dlp_deck.downloads.job import ACTIVE, IN_PROGRESS, WITH_PARTIAL_FILES, new_job, public
from dlp_deck.downloads.options import validate_options
from dlp_deck.downloads.partial_files import drop_pending, temp_size
from dlp_deck.downloads.runner import run_job


def create_job(url: str, options: dict, title: str | None = None) -> dict:
    job = new_job(url, options, title)
    with STATE.lock:
        STATE.jobs[job["id"]] = job
    threading.Thread(target=run_job, args=(job,), daemon=True).start()
    return job


def start_downloads(body: dict) -> dict:
    """POST /api/download: one job per new link. A link already downloading in the same mode is skipped."""
    urls = body.get("urls") or [body.get("url")]
    urls = [str(u).strip() for u in urls if u and str(u).strip()]
    if not urls:
        raise AppError("missing_url")
    if len(urls) > 1:
        body.pop("filename", None)
    options = validate_options(body)
    title = body.get("title") if len(urls) == 1 else None
    with STATE.lock:   # never the same link twice at once: both would write the same file
        active = {(j["url"], j["options"]["mode"]) for j in STATE.jobs.values() if j["status"] in ACTIVE}
    fresh = [u for u in dict.fromkeys(urls) if (u, options["mode"]) not in active][:MAX_URLS_PER_REQUEST]
    if not fresh:
        raise AppError("already_running", 409)
    jobs = [public(create_job(u, options, title)) for u in fresh]
    return {"jobs": jobs, "skipped": len(urls) - len(fresh)}


def get_job(jid: str) -> dict:
    with STATE.lock:
        job = STATE.jobs.get(jid)
    if not job:
        raise AppError("unknown_job", 404)
    return job


def cancel_job(job: dict) -> None:
    job["_cancel"].set()
    if job["status"] == "queued":
        job["status"] = "cancelled"
    elif job["status"] not in ("done", "error", "cancelled"):
        job["cancelling"] = True   # yt-dlp only stops at its next progress report


def resume_job(job: dict) -> dict:
    """Start a cancelled, failed or interrupted job again, in the same temp folder: yt-dlp resumes its .part."""
    with STATE.lock:
        if job["status"] not in WITH_PARTIAL_FILES:
            raise AppError("job_running", 409)
        if any(j["url"] == job["url"] and j["options"]["mode"] == job["options"]["mode"] and j is not job
               and j["status"] in IN_PROGRESS for j in STATE.jobs.values()):
            raise AppError("already_running", 409)
        job.update(status="queued", cancelling=False, interrupted=None, error=None, error_code=None,
                   error_class=None, error_status=None, attempts=[], log=[], files=[], finished=None,
                   attempt=1, steps=[], recovery=None, progress=0.0, _cancel=threading.Event(),
                   _activity=time.time())
    threading.Thread(target=run_job, args=(job,), daemon=True).start()
    return job


def discard_job(job: dict) -> int:
    """Delete the job's partial files and its card. Returns the bytes freed."""
    with STATE.lock:
        if job["status"] not in WITH_PARTIAL_FILES + ("done",):
            raise AppError("job_running", 409)   # yt-dlp still writes there
        freed = temp_size(job)
        del STATE.jobs[job["id"]]
    drop_pending(job)
    return freed


def clear_finished() -> None:
    with STATE.lock:   # cards that still hold partial files stay until Resume or Delete
        for jid in [k for k, j in STATE.jobs.items()
                    if j["status"] in ("done", "error", "cancelled") and not j.get("temp_bytes")]:
            del STATE.jobs[jid]


def busy() -> bool:
    """Work that a stop would lose: downloads and installs in progress."""
    with STATE.lock:
        return any(j["status"] in ACTIVE for j in STATE.jobs.values()) or installs_running()
