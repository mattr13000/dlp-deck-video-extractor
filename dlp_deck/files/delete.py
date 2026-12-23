"""Move a downloaded file to the recycle bin, and drop it from the playlists and the job cards."""
from __future__ import annotations

from pathlib import Path

from dlp_deck.core.errors import AppError
from dlp_deck.core.state import STATE
from dlp_deck.core.system import move_to_trash
from dlp_deck.files.access import is_servable
from dlp_deck.playlists import forget_file, path_key


def delete_file(path: Path) -> str | None:
    """Returns the key of a warning when the file is gone but the playlists could not be updated."""
    if not path.is_absolute() or not is_servable(path):
        raise AppError("file_not_found", 404)
    try:
        move_to_trash(path)
    except OSError as exc:
        raise AppError("trash_failed", 409) from exc
    with STATE.lock:   # the history keeps its entry and shows the file as deleted
        for job in STATE.jobs.values():
            job["files"] = [f for f in job.get("files", []) if path_key(f) != path_key(path)]
        try:
            forget_file(str(path))
        except AppError as exc:
            return exc.key
    return None
