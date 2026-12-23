"""Rename a downloaded file, and follow the new name in the history and the job cards."""
from __future__ import annotations

from pathlib import Path

from dlp_deck.core.errors import AppError
from dlp_deck.core.state import STATE
from dlp_deck.files.access import is_servable
from dlp_deck.files.naming import sanitize_name, strip_ext
from dlp_deck.playlists import follow_rename, path_key


def rename_file(src: Path, name: str, *, warnings: list[str] | None = None) -> Path:
    """Rename the file and serialize the corresponding history and playlist changes."""
    with STATE.lock:
        return _rename_file(src, name, warnings)


def _rename_file(src: Path, name: str, warnings: list[str] | None) -> Path:
    """Keeps the extension. Raises AppError when the file is not allowed or the name is taken."""
    if not is_servable(src):
        raise AppError("file_not_found", 404)
    new = sanitize_name(strip_ext(name.strip(), [src.suffix]))
    if not new:
        raise AppError("invalid_name")
    dst = src.with_name(new + src.suffix)
    if str(dst) == str(src):
        return src
    if dst.exists() and dst.resolve() != src.resolve():   # same resolved path = case-only change
        raise AppError("name_taken", 409)
    try:
        src.rename(dst)
    except OSError as exc:
        raise AppError("rename_failed", 409, err=exc.strerror)
    old = path_key(src)
    for entry in [*STATE.history, *STATE.jobs.values()]:
        entry["files"] = [str(dst) if path_key(f) == old else f for f in entry.get("files", [])]
    STATE.save_history()
    try:
        follow_rename(str(src), str(dst))
    except AppError as exc:
        if warnings is not None:
            warnings.append(exc.key)
    return dst
