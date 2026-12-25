"""List media in the configured output folder without opening media tools."""
import os
import stat
from pathlib import Path

from dlp_deck.core.errors import AppError
from dlp_deck.core.settings import TMP_NAME
from dlp_deck.library import cache

VIDEO = {".mp4", ".mkv", ".webm", ".mov"}
JUNCTION = 0xA0000003   # Windows IO_REPARSE_TAG_MOUNT_POINT
AUDIO = {".mp3", ".m4a", ".opus", ".ogg", ".flac", ".wav", ".aac"}


def media_kind(path):
    if any(part.lower() == TMP_NAME for part in path.parts):
        return None
    suffix = path.suffix.lower()
    if suffix in VIDEO:
        return "video"
    if suffix in AUDIO:
        return "audio"
    return None


def _scan(root):
    folders = [root]
    while folders:
        folder = folders.pop()
        try:
            if folder != root and folder.resolve() != folder:
                continue
            with os.scandir(folder) as entries:
                for entry in entries:
                    try:
                        info = entry.stat(follow_symlinks=False)
                        # Junctions look like folders. Other reparse points can be plain cloud files.
                        if getattr(info, "st_reparse_tag", 0) == JUNCTION:
                            continue
                        path = Path(entry.path)
                        if stat.S_ISDIR(info.st_mode) and entry.name.lower() != TMP_NAME:
                            folders.append(path)
                        elif stat.S_ISREG(info.st_mode) and (kind := media_kind(path)):
                            version = cache.version(path, info)
                            duration, (width, height), preview_retry = cache.metadata(version)
                            yield {"path": str(path), "name": path.name, "kind": kind,
                                   "size": info.st_size, "modified": info.st_mtime,
                                   "version": version, "duration": duration, "width": width, "height": height,
                                   "preview_retry": preview_retry}
                    except OSError:
                        continue
        except OSError:
            if folder == root:
                raise


def scan(output_dir):
    try:
        return sorted(_scan(output_dir.resolve(strict=True)),
                      key=lambda item: (-item["modified"], item["path"]))
    except (OSError, RuntimeError) as exc:
        raise AppError("library_unavailable", 503) from exc
