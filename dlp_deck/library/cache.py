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
UPGRADE_RETRY_SECONDS = 60
# Restrict demuxers and protocols so disguised playlists cannot open other files.
SOURCE_OPTIONS = ["-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,mp3,ogg,flac,wav,aac"]
_slots = threading.BoundedSemaphore(LIBRARY_TOOL_WORKERS)
_lock = threading.Lock()
_active = set()
_metadata = OrderedDict()
_next_sweep = 0


def version(path, info):
    identity = (os.path.normcase(str(path)), info.st_size, info.st_mtime_ns)
    return hashlib.sha256(repr(identity).encode()).hexdigest()


def metadata(key):
    with _lock:
        seconds, dimensions, retry_at = _metadata.get(key, (None, (None, None), None))
    return seconds, dimensions, retry_at is not None and time.time() >= retry_at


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
    source = SOURCE_OPTIONS
    filename = str(path)
    seconds, cover, dimensions = _probe(source, filename)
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
            return seconds, image, dimensions
    return seconds, None, dimensions


def _probe(source, filename):
    """Return the duration, embedded cover index and real video dimensions."""
    found = _run("ffprobe", ["-v", "error", *source, "-show_entries",
                             "format=duration:stream=index,codec_type,width,height:stream_disposition=attached_pic",
                             "-of", "json", "-i", filename])
    try:
        data = json.loads(found or b"{}")
    except ValueError:
        data = {}
    try:
        seconds = float(data.get("format", {}).get("duration", "nan"))
    except (TypeError, ValueError):
        seconds = math.nan
    videos = [stream for stream in data.get("streams", []) if stream.get("codec_type") == "video"]
    cover = next((stream["index"] for stream in videos if stream.get("disposition", {}).get("attached_pic")), None)
    video = next((stream for stream in videos if not stream.get("disposition", {}).get("attached_pic")), {})
    dimensions = (video.get("width"), video.get("height"))
    return seconds if math.isfinite(seconds) and seconds >= 0 else None, cover, dimensions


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
    from dlp_deck.library import media_kind

    try:
        data = json.loads(target.read_text())
        image = base64.b64decode(data["image"]) if data["image"] else None
        seconds = data["duration"]
        dimensions = tuple(data.get("dimensions", (None, None)))
        retry_at = data.get("retry_at")
    except (OSError, ValueError, KeyError, TypeError):
        data = None
    if data is not None:
        try:
            os.utime(target)
        except OSError:
            pass
        if "dimensions" in data:
            return seconds, image, dimensions, retry_at
        # The in-memory deadline also covers a failed cache write.
        with _lock:
            _, _, memory_retry_at = _metadata.get(key, (None, (None, None), None))
        retry_at = memory_retry_at if memory_retry_at is not None else retry_at
        if retry_at is not None and time.time() < retry_at:
            return seconds, image, dimensions, retry_at

        if image or retry_at is not None:
            measured, _, dimensions = _probe(SOURCE_OPTIONS, str(path))
        else:
            measured, image, dimensions = _generate(path)
        if seconds is None:
            seconds = measured
        retry_at = None
        if media_kind(path) == "video" and not all(dimensions):
            retry_at = time.time() + UPGRADE_RETRY_SECONDS
    else:
        seconds, image, dimensions = _generate(path)
        retry_at = None

    record = {"duration": seconds, "image": base64.b64encode(image).decode() if image else None}
    if retry_at is None:
        record["dimensions"] = dimensions
    else:
        record["retry_at"] = retry_at
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        _write(target, record)
    except OSError:
        pass
    return seconds, image, dimensions, retry_at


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
        seconds, image, dimensions, retry_at = _preview(path, key)
        _sweep()
        with _lock:
            previous_seconds, previous_dimensions, _ = _metadata.get(key, (None, (None, None), None))
            _metadata[key] = (
                previous_seconds if seconds is None else seconds,
                dimensions if all(dimensions) else previous_dimensions,
                retry_at,
            )
            _metadata.move_to_end(key)
            if len(_metadata) > LIBRARY_DURATION_LIMIT:
                _metadata.popitem(last=False)
        return image
    finally:
        with _lock:
            _active.remove(key)
            _slots.release()
