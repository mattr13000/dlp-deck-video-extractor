"""Rename a downloaded file, and follow the new name in the history and the job cards."""
from __future__ import annotations

from pathlib import Path

from dlp_deck.core.errors import AppError
from dlp_deck.core.state import STATE
from dlp_deck.files.access import is_servable
from dlp_deck.files.naming import sanitize_name, strip_ext


def rename_file(src: Path, name: str) -> Path:
    """Keeps the extension. Raises AppError when the file is not allowed or the name is taken."""
    if not is_servable(src):
        raise AppError("file_not_found", 404)
    new = sanitize_name(strip_ext(name.strip(), [src.suffix]))
    if not new:
        raise AppError("invalid_name")
    dst = src.with_name(new + src.suffix)
    if dst == src:
        return src
    if dst.exists() and dst.resolve() != src.resolve():   # same resolved path = case-only change
        raise AppError("name_taken", 409)
    try:
        src.rename(dst)
    except OSError as exc:
        raise AppError("rename_failed", 409, err=exc.strerror)
    with STATE.lock:
        old = str(src)
        for h in STATE.history:
            h["files"] = [str(dst) if f == old else f for f in h.get("files", [])]
        for j in STATE.jobs.values():
            j["files"] = [str(dst) if f == old else f for f in j.get("files", [])]
        STATE.save_history()
    return dst
