"""The API, route by route. Each function returns the JSON answer, or (answer, HTTP status).

GET /file (downloaded files) and the UI files are streamed by handler.py; /api/health, /api/events,
/api/restart, /api/shutdown and /api/busy come from localserver.py.
"""
from __future__ import annotations

import os
import re
from pathlib import Path

from dlp_deck.analysis.probe import probe
from dlp_deck.core.errors import AppError, clean_error
from dlp_deck.core.state import RECOVERY, STATE
from dlp_deck.core.system import open_path
from dlp_deck.dependencies.installer import setup_status, start_install
from dlp_deck.downloads import actions
from dlp_deck.downloads.job import public
from dlp_deck.files.access import is_servable
from dlp_deck.files.delete import delete_file
from dlp_deck.files.rename import rename_file
from dlp_deck.library import scan
from dlp_deck.playlists import list_playlists, mutate
from dlp_deck.recovery import RecoveryFailed
from dlp_deck.web.status import app_status, update_config


# ── GET ──

def get_setup(_query):
    with STATE.lock:
        return setup_status()


def get_jobs(_query):
    with STATE.lock:
        return sorted((public(j) for j in STATE.jobs.values()), key=lambda j: -j["created"])


def get_history(_query):
    with STATE.lock:
        return [dict(h, exists=[os.path.exists(f) for f in h.get("files", [])]) for h in STATE.history]


def get_library(_query):
    with STATE.lock:
        output_dir = STATE.output_dir
    return scan(output_dir)


GET_ROUTES = {
    "/api/library": get_library,
    "/api/playlists": lambda _query: list_playlists(),
    "/api/status": lambda _query: app_status(),
    "/api/setup": get_setup,
    "/api/jobs": get_jobs,
    "/api/history": get_history,
}


# ── POST: analysis & downloads ──

def post_info(body):
    url = str(body.get("url", "")).strip()
    if not url:
        raise AppError("missing_url")
    try:
        return probe(url)
    except RecoveryFailed as exc:
        return {"error": clean_error(exc.original), "code": "recovery_failed", "error_class": exc.cls,
                "status": exc.status, "attempts": exc.attempts}, 422


def post_download(body):
    return actions.start_downloads(body)


def job_action(jid: str, action: str):
    """POST /api/jobs/<id>/cancel | resume | discard"""
    job = actions.get_job(jid)
    if action == "cancel":
        actions.cancel_job(job)
        return {"ok": True}
    if action == "resume":
        return {"job": public(actions.resume_job(job))}
    return {"ok": True, "freed": actions.discard_job(job)}


def post_clear_jobs(_body):
    actions.clear_finished()
    return {"ok": True}


def post_clear_history(_body):
    with STATE.lock:
        STATE.history.clear()
        STATE.save_history()
    return {"ok": True}


# ── POST: files ──

def post_rename(body):
    warnings = []
    dst = rename_file(Path(str(body.get("path", ""))), str(body.get("name", "")), warnings=warnings)
    return {"path": str(dst), **({"warning": warnings[0]} if warnings else {})}


def post_delete(body):
    warning = delete_file(Path(str(body.get("path", ""))))
    return {"ok": True, **({"warning": warning} if warning else {})}


def post_open(body):
    """Reveal a downloaded file, or open the output folder."""
    target = body.get("path")
    if target:
        path = Path(target)
        if not is_servable(path):
            raise AppError("file_not_found", 403)
        open_path(path, reveal=True)
    else:
        STATE.output_dir.mkdir(parents=True, exist_ok=True)
        open_path(STATE.output_dir)
    return {"ok": True}


# ── POST: settings, dependencies, yt-dlp ──

def post_install(body):
    try:
        index = int(body.get("option", 0))
    except (TypeError, ValueError):
        raise AppError("unknown_option")
    return {"ok": True, "job": start_install(str(body.get("tool", "")), index)}


def post_forget_sites(_body):
    RECOVERY.forget_sites()
    return {"ok": True}


def post_update(_body):
    res = RECOVERY.update(nightly=True, full=True)
    if res is None:
        raise AppError("ytdlp_busy", 409)
    return {**res, "restart": res["changed"] and not res["reloaded"]}


POST_ROUTES = {
    "/api/info": post_info,
    "/api/download": post_download,
    "/api/jobs/clear": post_clear_jobs,
    "/api/history/clear": post_clear_history,
    "/api/rename": post_rename,
    "/api/delete": post_delete,
    "/api/playlists": mutate,
    "/api/open": post_open,
    "/api/config": update_config,
    "/api/setup/install": post_install,
    "/api/sites/clear": post_forget_sites,
    "/api/update": post_update,
}
JOB_ROUTE = re.compile(r"/api/jobs/([0-9a-f]+)/(cancel|resume|discard)")


def find_post(route: str):
    """The function answering a POST route, or None."""
    if route in POST_ROUTES:
        return POST_ROUTES[route]
    if m := JOB_ROUTE.fullmatch(route):
        return lambda _body: job_action(m.group(1), m.group(2))
    return None
