"""Sending files: the UI (static/) and downloaded files (with Range requests, for the player)."""
from __future__ import annotations

import mimetypes
import re
from pathlib import Path
from urllib.parse import quote

from dlp_deck.core.settings import STATIC_DIR

# Explicit types: on Windows, mimetypes reads the registry, which can map .js to text/plain,
# and browsers refuse to run a module script served with the wrong type.
UI_TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
            ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
            ".ico": "image/x-icon", ".json": "application/json"}
CHUNK = 256 * 1024


def ui_file(route: str) -> Path | None:
    """static/ file for a URL path ("/" = index.html), never outside static/."""
    rel = "index.html" if route in ("/", "/index.html") else route.lstrip("/")
    try:
        path = (STATIC_DIR / rel).resolve()
    except (OSError, ValueError):
        return None
    if not path.is_relative_to(STATIC_DIR.resolve()) or not path.is_file() or path.suffix not in UI_TYPES:
        return None
    return path


def send_ui_file(h, path: Path) -> None:
    data = path.read_bytes()
    h.send_response(200)
    h.send_header("Content-Type", UI_TYPES[path.suffix])
    h.send_header("Content-Length", str(len(data)))
    h.send_header("Cache-Control", "no-cache")
    h.end_headers()
    h.wfile.write(data)


def parse_range(header: str | None, size: int) -> tuple[int, int] | None | bool:
    """(start, end) for a 'bytes=' header, None without one, False when it cannot be satisfied."""
    if not header or not (m := re.fullmatch(r"bytes=(\d*)-(\d*)", header.strip())) or not any(m.groups()):
        return None
    s, e = m.groups()
    if s:
        start, end = int(s), min(int(e), size - 1) if e else size - 1
    else:
        start, end = max(0, size - int(e)), size - 1
    if start > end or start >= size:
        return False
    return start, end


def send_download(h, path: Path, download: bool) -> None:
    """A downloaded file, inline (player) or as an attachment, honoring Range."""
    size = path.stat().st_size
    rng = parse_range(h.headers.get("Range"), size)
    if rng is False:
        h.send_response(416)
        h.send_header("Content-Range", f"bytes */{size}")
        h.end_headers()
        return
    start, end = rng or (0, size - 1)
    status = 206 if rng else 200
    ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    disp = "attachment" if download else "inline"
    h.send_response(status)
    h.send_header("Content-Type", ctype)
    h.send_header("Accept-Ranges", "bytes")
    h.send_header("Content-Length", str(end - start + 1))
    h.send_header("Content-Disposition", f"{disp}; filename*=UTF-8''{quote(path.name)}")
    if status == 206:
        h.send_header("Content-Range", f"bytes {start}-{end}/{size}")
    h.end_headers()
    try:
        with open(path, "rb") as f:
            f.seek(start)
            remaining = end - start + 1
            while remaining > 0:
                chunk = f.read(min(CHUNK, remaining))
                if not chunk:
                    break
                h.wfile.write(chunk)
                remaining -= len(chunk)
    except (BrokenPipeError, ConnectionResetError):
        pass
