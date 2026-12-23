"""Generate and cache one preview per media version, outside the application state lock."""
import base64
import hashlib
import json
import math
import os
import shutil
import subprocess
import tempfile
import threading
import time
from collections import OrderedDict

from dlp_deck.core.errors import AppError
from dlp_deck.core.settings import (
    LIBRARY_CACHE_DIR, LIBRARY_CACHE_MAX_AGE_SECONDS, LIBRARY_CACHE_SWEEP_SECONDS,
    LIBRARY_DURATION_LIMIT, LIBRARY_FRAME_MAX_SECONDS, LIBRARY_FRAME_POSITION, LIBRARY_THUMBNAIL_WIDTH,
    LIBRARY_TOOL_TIMEOUT_SECONDS, LIBRARY_TOOL_WORKERS,
)

CACHE_DIR = LIBRARY_CACHE_DIR
FORMATS = "mov,matroska,mp3,ogg,flac,wav,aac"
_slots = threading.BoundedSemaphore(LIBRARY_TOOL_WORKERS)
_lock = threading.Lock()
_active = set()
_durations = OrderedDict()
_next_sweep = 0


def version(path, info):
    identity = (os.path.normcase(str(path)), info.st_size, info.st_mtime_ns)
    return hashlib.sha256(repr(identity).encode()).hexdigest()


def duration(key):
    with _lock:
        return _durations.get(key)


def _run(tool, args):
    executable = shutil.which(tool)
    if not executable:
        return None
    try:
        result = subprocess.run(
            [executable, *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, timeout=LIBRARY_TOOL_TIMEOUT_SECONDS,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            check=True,
        )
        return result.stdout
    except (OSError, subprocess.SubprocessError):
        return None


def _generate(path):
    # Restrict demuxers as well as protocols so disguised playlists cannot open other files.
    source = ["-protocol_whitelist", "file", "-format_whitelist", FORMATS]
    filename = str(path)
    seconds, cover = _probe(source, filename)
    # The first frame is often black: take one a little later.
    start = min(seconds * LIBRARY_FRAME_POSITION, LIBRARY_FRAME_MAX_SECONDS) if seconds else 0
    attempts = [["-ss", f"{start:.3f}", *source, "-i", filename, "-map", "0:v:0"]]
    if cover is not None:
        attempts.insert(0, [*source, "-i", filename, "-map", f"0:{cover}"])
    for selection in attempts:
        image = _run("ffmpeg", ["-v", "error", "-nostdin", *selection, "-frames:v", "1",
                                "-vf", f"scale={LIBRARY_THUMBNAIL_WIDTH}:-2",
                                "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1"])
        if image:
            return seconds, image
    return seconds, None


def _probe(source, filename):
    """Return the duration and the index of the embedded cover, each None when unknown."""
    found = _run("ffprobe", ["-v", "error", *source, "-show_entries",
                             "format=duration:stream=index,codec_type:stream_disposition=attached_pic",
                             "-of", "json", "-i", filename])
    try:
        data = json.loads(found or b"{}")
        seconds = float(data.get("format", {}).get("duration", "nan"))
    except ValueError:
        return None, None
    cover = next((stream["index"] for stream in data.get("streams", [])
                  if stream.get("codec_type") == "video" and stream.get("disposition", {}).get("attached_pic")), None)
    return seconds if math.isfinite(seconds) and seconds >= 0 else None, cover


def _write(target, data):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", dir=CACHE_DIR, delete=False) as stream:
            temporary = stream.name
            json.dump(data, stream)
        os.replace(temporary, target)
    finally:
        if temporary and os.path.exists(temporary):
            os.unlink(temporary)


def _sweep():
    global _next_sweep
    now = time.time()
    if now < _next_sweep:
        return
    _next_sweep = now + LIBRARY_CACHE_SWEEP_SECONDS
    for entry in CACHE_DIR.glob("*"):   # temporary files left by a crash included
        try:
            if entry.stat().st_mtime < now - LIBRARY_CACHE_MAX_AGE_SECONDS:
                entry.unlink()
        except OSError:
            continue


def _preview(path, key):
    target = CACHE_DIR / (key + ".json")
    try:
        data = json.loads(target.read_text())
        os.utime(target)
        return data["duration"], base64.b64decode(data["image"]) if data["image"] else None
    except (OSError, ValueError, KeyError):
        seconds, image = _generate(path)
        try:
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            _write(target, {"duration": seconds, "image": base64.b64encode(image).decode() if image else None})
        except OSError:
            pass
        return seconds, image


def thumbnail(path):
    try:
        key = version(path, path.stat())
    except OSError as exc:
        raise AppError("file_not_found", 404) from exc
    with _lock:
        if key in _active or not _slots.acquire(blocking=False):
            raise AppError("library_preview_busy", 503)
        _active.add(key)
    try:
        seconds, image = _preview(path, key)
        _sweep()
        with _lock:
            _durations[key] = seconds
            _durations.move_to_end(key)
            if len(_durations) > LIBRARY_DURATION_LIMIT:
                _durations.popitem(last=False)
        return image
    finally:
        with _lock:
            _active.remove(key)
            _slots.release()
