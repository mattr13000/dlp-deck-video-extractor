"""File names: valid on every OS, free of title noise, never overwriting an existing file."""
from __future__ import annotations

import re
from pathlib import Path

WIN_RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}
# Common noise in titles: (Official Video), [Clip officiel], (Lyrics), (Audio), [HD]…
JUNK_RE = re.compile(
    r"\s*[\(\[][^\)\]]*\b(official|officiel(le)?|video|vid[ée]o|clip|lyrics?|paroles|audio|"
    r"visuali[sz]er|hd|hq|4k|mv)\b[^\)\]]*[\)\]]", re.I)


def sanitize_name(name: str) -> str:
    """File name (without extension) that is valid on Windows, macOS and Linux."""
    name = str(name or "")
    name = name.replace(":", " -").replace('"', "'")
    name = re.sub(r"[/\\|]", "-", name)
    name = re.sub(r"[\x00-\x1f<>?*]", "", name)
    name = re.sub(r"\s+", " ", name).strip().strip(".").strip()
    name = name.encode("utf-8")[:180].decode("utf-8", "ignore").rstrip(" .")
    if name.split(".")[0].upper() in WIN_RESERVED:
        name = "_" + name
    return name


def suggest_name(info: dict) -> str:
    """'Artist - Track' when the site gives both, else the title without its noise."""
    artist = info.get("artist") or (info.get("artists") or [None])[0]
    track = info.get("track")
    base = f"{artist} - {track}" if artist and track else (info.get("title") or "")
    cleaned = JUNK_RE.sub("", base).strip(" -_")
    return sanitize_name(cleaned or base) or "file"


def strip_ext(name: str, exts) -> str:
    low = name.lower()
    for ext in exts:
        if ext and low.endswith("." + ext.lower().lstrip(".")):
            return name[: -len(ext.lstrip(".")) - 1]
    return name


def unique_stem(folder: Path, stem: str) -> str:
    """Append (2), (3)… if a file already uses this name (any extension)."""
    try:
        taken = {p.stem.lower() for p in folder.iterdir() if p.is_file()}
    except FileNotFoundError:
        return stem
    if stem.lower() not in taken:
        return stem
    i = 2
    while f"{stem} ({i})".lower() in taken:
        i += 1
    return f"{stem} ({i})"
