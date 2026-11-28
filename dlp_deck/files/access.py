"""Which files the page may play, download, rename or reveal."""
from __future__ import annotations

from pathlib import Path

from dlp_deck.core.state import STATE


def is_servable(path: Path) -> bool:
    """Only files inside the output folder, or produced by a download (history)."""
    try:
        rp = path.resolve()
    except OSError:
        return False
    if not rp.is_file():
        return False
    base = STATE.output_dir.resolve()
    return rp.is_relative_to(base) or str(path) in STATE.known_files()
