#!/usr/bin/env python3
"""
dlp-deck — video extractor: a local tool to grab videos and music from a link.

Backend: yt-dlp (+ ffmpeg for merging / conversion, + Deno or Node 22+ for YouTube).
Failed downloads are retried automatically with the fixes from recovery.py.
The UI is served locally on http://127.0.0.1:8765 — no external resources, no CDN.

Usage: python server.py [--port 8765] [--no-browser] [--replace] [--allow-origin http://localhost:3000]
"""
from __future__ import annotations

import argparse
import json
import locale
import mimetypes
import os
import platform
import re
import shlex
import shutil
import subprocess
import sys
import threading
import time
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse

APP_DIR = Path(__file__).resolve().parent
# site_fixes/ holds yt-dlp extractor plugins that patch sites still broken upstream
sys.path.insert(0, str(APP_DIR / "site_fixes"))

try:
    import yt_dlp  # noqa: F401  (always used through recovery.ytdlp(): it can be reloaded)
except ImportError:
    sys.exit("yt-dlp is not installed. Run: pip install -r requirements.txt")

import localserver
import recovery
from recovery import RecoveryFailed, Stalled, ytdlp, ytdlp_version

STATIC_DIR = APP_DIR / "static"
DATA_DIR = APP_DIR / "data"
INSTALLERS_FILE = APP_DIR / "installers.json"
CONFIG_FILE = DATA_DIR / "config.json"
HISTORY_FILE = DATA_DIR / "history.json"
PENDING_FILE = DATA_DIR / "pending.json"   # jobs whose partial files are kept, so they can be resumed
TMP_NAME = ".dlp-deck-tmp"                 # in the output folder: one subfolder of partial files per job
MAX_HISTORY = 300
MAX_PARALLEL = 2
SOCKET_TIMEOUT = 30      # seconds without data before yt-dlp gives up on a connection
SOFT_STALL = 120         # download running but no new bytes for this long -> retry
HARD_STALL = 240         # no sign of life at all from yt-dlp for this long -> retry

VIDEO_QUALITIES = ["best", "2160", "1440", "1080", "720", "480", "360"]
VIDEO_CONTAINERS = ["mp4", "mkv", "webm"]
AUDIO_FORMATS = ["mp3", "m4a", "opus", "flac", "wav", "best"]
AUDIO_QUALITIES = ["0", "320", "256", "192", "128"]
JS_RUNTIMES = {"deno": "deno", "node": "node", "bun": "bun", "quickjs": "qjs"}  # yt-dlp key -> binary
LANGS = ("en", "fr")

ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
OS_KEY = "windows" if sys.platform.startswith("win") else "darwin" if sys.platform == "darwin" else "linux"


# ───────────────────────────── i18n ─────────────────────────────

def detect_os_lang() -> str:
    """UI language of the operating system, reduced to one of LANGS (fallback: en)."""
    code = ""
    try:
        if OS_KEY == "windows":
            import ctypes
            code = locale.windows_locale.get(ctypes.windll.kernel32.GetUserDefaultUILanguage(), "")
        elif OS_KEY == "darwin":
            out = subprocess.run(["defaults", "read", "-g", "AppleLanguages"],
                                 capture_output=True, text=True, timeout=3).stdout
            m = re.search(r"([a-zA-Z]{2})[-_\"]", out)
            code = m.group(1) if m else ""
        if not code:
            code = next((os.environ[v] for v in ("LC_ALL", "LC_MESSAGES", "LANGUAGE", "LANG")
                         if os.environ.get(v)), "")
        if not code:
            code = locale.getlocale()[0] or ""
    except Exception:
        pass
    code = code.lower()
    return next((lang for lang in LANGS if code.startswith(lang)), "en")


OS_LANG = detect_os_lang()

# Messages produced by the server itself. Download/job messages are sent as codes and
# translated by the UI; yt-dlp's own errors are passed through as-is (English).
MESSAGES = {
    "host_refused": {"en": "Host refused", "fr": "Host refusé"},
    "origin_refused": {"en": "Origin refused", "fr": "Origine refusée"},
    "bad_content_type": {"en": "Content-Type application/json expected", "fr": "Content-Type application/json attendu"},
    "too_large": {"en": "Request too large", "fr": "Requête trop grosse"},
    "not_found": {"en": "Not found", "fr": "Introuvable"},
    "missing_url": {"en": "Missing URL", "fr": "URL manquante"},
    "already_running": {"en": "Already downloading", "fr": "Déjà en cours de téléchargement"},
    "unknown_job": {"en": "Unknown task", "fr": "Tâche inconnue"},
    "file_not_found": {"en": "File not found or not allowed", "fr": "Fichier introuvable ou non autorisé"},
    "invalid_name": {"en": "Invalid name", "fr": "Nom invalide"},
    "name_taken": {"en": "A file with this name already exists", "fr": "Un fichier porte déjà ce nom"},
    "rename_failed": {"en": "Could not rename (file open?): {err}", "fr": "Renommage impossible (fichier ouvert ?) : {err}"},
    "missing_folder": {"en": "Missing folder", "fr": "Dossier manquant"},
    "unknown_tool": {"en": "Unknown tool", "fr": "Outil inconnu"},
    "unknown_option": {"en": "Unknown install option", "fr": "Option d'installation inconnue"},
    "unavailable": {"en": "Not available here (missing: {missing})", "fr": "Pas disponible ici (manque : {missing})"},
    "job_running": {"en": "This download is still running", "fr": "Ce téléchargement tourne encore"},
    "install_running": {"en": "Installation already running", "fr": "Installation déjà en cours"},
    "invalid_browser": {"en": "Unknown browser", "fr": "Navigateur inconnu"},
    # console
    "ready": {"en": "dlp-deck ready at {url}", "fr": "dlp-deck prêt sur {url}"},
    "missing": {"en": "MISSING", "fr": "ABSENT"},
    "output": {"en": "Output", "fr": "Sortie"},
    "stop": {"en": "Stops by itself when its last page is closed (or Ctrl+C)",
             "fr": "S'arrête tout seul à la fermeture de sa dernière page (ou Ctrl+C)"},
    "bye": {"en": "Bye.", "fr": "À plus."},
}


def msg(key: str, lang: str = OS_LANG, **kw) -> str:
    entry = MESSAGES.get(key, {})
    return (entry.get(lang) or entry.get("en") or key).format(**kw)


class AppError(Exception):
    """Error shown to the user, translated with the request language."""

    def __init__(self, key: str, status: int = 400, **kw) -> None:
        super().__init__(key)
        self.key, self.status, self.kw = key, status, kw


# ───────────────────────────── storage ─────────────────────────────

def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        return default


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


class State:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        # Subfolder names are picked from the OS language on first run, then kept,
        # so switching the UI language never scatters files across folders.
        fr = OS_LANG == "fr"
        downloads = Path.home() / "Downloads"
        legacy = downloads / "Extracteur"   # output folder of versions released before the rename
        self.config = {
            "output_dir": str(legacy if legacy.is_dir() else downloads / "dlp-deck"),
            "video_dir": "Vidéos" if fr else "Videos",
            "audio_dir": "Musique" if fr else "Music",
            # automatic recovery (see recovery.py)
            "auto_update": True,          # nightly yt-dlp update when a site breaks, max once a day
            "auto_cookies": True,         # retry with the browser's cookies when a site blocks
            "cookies_browser": "auto",
        }
        stored = read_json(CONFIG_FILE, {})
        self.config.update(stored)
        if stored.keys() != self.config.keys():
            self.save_config()
        self.history: list[dict] = read_json(HISTORY_FILE, [])
        self.jobs: dict[str, dict] = {}
        self.pending: dict[str, dict] = read_json(PENDING_FILE, {})
        self.slots = threading.Semaphore(MAX_PARALLEL)

    @property
    def output_dir(self) -> Path:
        return Path(self.config["output_dir"]).expanduser()

    def save_config(self) -> None:
        write_json(CONFIG_FILE, self.config)

    def add_history(self, entry: dict) -> None:
        with self.lock:
            self.history.insert(0, entry)
            del self.history[MAX_HISTORY:]
            write_json(HISTORY_FILE, self.history)

    def known_files(self) -> set[str]:
        with self.lock:
            files = {f for h in self.history for f in h.get("files", [])}
            files |= {f for j in self.jobs.values() for f in j.get("files", [])}
        return files


STATE = State()
RECOVERY = recovery.Recovery(DATA_DIR, read_json, write_json, lambda: STATE.config)


# ───────────────────────────── environment ─────────────────────────────

def refresh_path() -> None:
    """Reload PATH so a tool installed while the server runs is found without a restart."""
    parts = os.environ.get("PATH", "").split(os.pathsep)
    if OS_KEY == "windows":
        try:
            import winreg
            for root, key in ((winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
                              (winreg.HKEY_CURRENT_USER, "Environment")):
                try:
                    with winreg.OpenKey(root, key) as k:
                        parts += os.path.expandvars(winreg.QueryValueEx(k, "Path")[0]).split(os.pathsep)
                except OSError:
                    pass
        except ImportError:
            pass
        local = os.environ.get("LOCALAPPDATA", "")
        extra = [os.path.join(local, "Microsoft", "WinGet", "Links"), str(Path.home() / "scoop" / "shims"),
                 str(Path.home() / ".deno" / "bin")]
    else:
        extra = [str(Path.home() / ".deno" / "bin"), "/opt/homebrew/bin", "/usr/local/bin",
                 str(Path.home() / ".local" / "bin")]
    parts += [p for p in extra if p and os.path.isdir(p)]
    os.environ["PATH"] = os.pathsep.join(dict.fromkeys(p for p in parts if p))


_node_cache: dict[str, bool] = {}


def node_ok(path: str) -> bool:
    """yt-dlp only accepts Node 22 and later."""
    if path not in _node_cache:
        try:
            out = subprocess.run([path, "--version"], capture_output=True, text=True, timeout=5).stdout
            _node_cache[path] = int(out.strip().lstrip("v").split(".")[0]) >= 22
        except (OSError, ValueError, subprocess.SubprocessError):
            _node_cache[path] = False
    return _node_cache[path]


def find_js_runtimes() -> dict[str, str]:
    found = {}
    for name, binary in JS_RUNTIMES.items():
        path = shutil.which(binary)
        if path and (name != "node" or node_ok(path)):
            found[name] = path
    return found


def tools_status() -> dict:
    try:
        import yt_dlp_ejs  # noqa: F401
        ejs = True
    except ImportError:
        ejs = False
    return {
        "ytdlp": ytdlp_version(),
        "ffmpeg": shutil.which("ffmpeg"),
        "js_runtimes": find_js_runtimes(),
        "ejs": ejs,
        "python": platform.python_version(),
        "os": OS_KEY,
        "os_lang": OS_LANG,
        "output_dir": str(STATE.output_dir),
        "impersonate": RECOVERY.impersonate_available(),
        "browsers": recovery.BROWSERS,
        "recovery": {k: STATE.config[k] for k in ("auto_update", "auto_cookies", "cookies_browser")},
        "sites": len(RECOVERY.sites),
        "last_auto_update": RECOVERY.last_auto_update() or None,
    }


def js_runtime_opts() -> dict:
    found = {name: {"path": p} for name, p in find_js_runtimes().items()}
    return {"js_runtimes": found} if found else {}


def clean_error(text) -> str:
    text = ANSI_RE.sub("", str(text)).strip()
    text = re.sub(r"^(ERROR:\s*)+", "", text)
    text = re.split(r";\s*please report this issue", text, flags=re.I)[0]
    return text if len(text) <= 400 else text[:400] + "…"


class QuietLogger:
    """Collects yt-dlp warnings/errors into the job instead of printing them.
    Its debug/info calls are also the job's heartbeat, and the place where a cancel or a
    stall interrupts yt-dlp even when no download progress is reported (page extraction)."""

    def __init__(self, job: dict | None = None) -> None:
        self.job = job

    def debug(self, text: str) -> None:
        if self.job is not None:
            beat(self.job)

    def info(self, text: str) -> None:
        self.debug(text)

    def warning(self, text: str) -> None:
        self._push("warning", text)

    def error(self, text: str) -> None:
        self._push("error", text)

    def _push(self, level: str, text: str) -> None:
        if self.job is None:
            return
        with STATE.lock:
            self.job["log"].append({"level": level, "msg": clean_error(text), "attempt": self.job.get("attempt", 1)})
            del self.job["log"][:-40]


# ───────────────────────────── file names ─────────────────────────────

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


def job_dir(options: dict) -> Path:
    # Separate subfolders: otherwise the source file of an audio extraction can share its name
    # with a video downloaded earlier, and ffmpeg would delete that video after converting.
    key = "audio_dir" if options["mode"] == "audio" else "video_dir"
    return STATE.output_dir / STATE.config[key]


# ───────────────────────────── URL analysis ─────────────────────────────

def probe(url: str) -> dict:
    def attempt(extra: dict) -> dict:
        opts = {
            "quiet": True, "no_warnings": True, "skip_download": True,
            "extract_flat": "in_playlist", "noplaylist": False, "socket_timeout": SOCKET_TIMEOUT,
            "logger": QuietLogger(), **js_runtime_opts(), **extra,
        }
        with ytdlp().YoutubeDL(opts) as ydl:
            return recovery.extract(ydl, url, False, extra)

    info, strat, _ = RECOVERY.run(url, attempt)

    is_playlist = info.get("_type") == "playlist"
    thumb = info.get("thumbnail")
    if not thumb and info.get("thumbnails"):
        thumb = info["thumbnails"][-1].get("url")
    heights = sorted({f["height"] for f in info.get("formats") or []
                      if f.get("height") and f.get("vcodec") not in (None, "none")}, reverse=True)
    return {
        "title": info.get("title") or url,
        "uploader": info.get("uploader") or info.get("channel"),
        "duration": info.get("duration"),
        "thumbnail": thumb,
        "site": info.get("extractor_key"),
        "is_playlist": is_playlist,
        "count": len(list(info.get("entries") or [])) if is_playlist else None,
        "heights": heights,
        "url": info.get("webpage_url") or url,
        "suggested_name": None if is_playlist else suggest_name(info),
        "recovery": strat.labels(),    # fixes that were needed, e.g. ["impersonate"]
    }


# ───────────────────────────── partial files ─────────────────────────────
# yt-dlp writes .part files and the streams to merge in a temp folder per job (paths.temp); only the
# final file reaches the output folder. A job is journaled in pending.json while it may leave partial
# files: a user cancel or an error keeps them until Resume or Delete, and so does a server stop
# (closing the last page, crash): the job comes back as "interrupted" on the next start.

def dir_size(path: Path) -> int:
    total = 0
    for f in path.rglob("*"):
        try:
            if f.is_file():
                total += f.stat().st_size
        except OSError:
            pass
    return total


def make_tmp(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    if OS_KEY == "windows":   # hidden, like a dot folder elsewhere
        try:
            import ctypes
            ctypes.windll.kernel32.SetFileAttributesW(str(path.parent), 0x2)
        except (OSError, AttributeError):
            pass


def save_pending(job: dict, reason: str | None) -> None:
    with STATE.lock:
        STATE.pending[job["id"]] = {"id": job["id"], "url": job["url"], "title": job["title"],
                                    "options": job["options"], "tmp": job["_tmp"], "created": job["created"],
                                    "reason": reason}
        write_json(PENDING_FILE, STATE.pending)


def drop_pending(job: dict) -> None:
    shutil.rmtree(job["_tmp"], ignore_errors=True)
    with STATE.lock:
        if STATE.pending.pop(job["id"], None) is not None:
            write_json(PENDING_FILE, STATE.pending)


def restore_pending() -> None:
    """On start: jobs left with partial files come back as cards; orphan temp folders are removed."""
    with STATE.lock:
        for jid, entry in list(STATE.pending.items()):
            tmp = Path(entry.get("tmp") or "")
            size = dir_size(tmp) if entry.get("tmp") and tmp.is_dir() else 0
            if not size:
                if entry.get("tmp"):
                    shutil.rmtree(tmp, ignore_errors=True)
                del STATE.pending[jid]
                continue
            job = new_job(entry["url"], entry["options"], entry.get("title"), jid, entry["tmp"])
            job.update(status="interrupted", interrupted=entry.get("reason") or "stopped", temp_bytes=size,
                       created=entry.get("created") or time.time(), finished=time.time())
            STATE.jobs[jid] = job
        write_json(PENDING_FILE, STATE.pending)
        known = {Path(e["tmp"]).name for e in STATE.pending.values()}
    root = STATE.output_dir / TMP_NAME
    if root.is_dir():
        for d in root.iterdir():
            if d.name not in known:
                shutil.rmtree(d, ignore_errors=True)
        try:
            root.rmdir()   # only when empty
        except OSError:
            pass


# ───────────────────────────── downloads ─────────────────────────────

class Cancelled(Exception):
    pass


def beat(job: dict) -> None:
    """Sign of life from yt-dlp. Raises when the job was cancelled or the watchdog saw a stall."""
    job["_activity"] = time.time()
    if job["_cancel"].is_set():
        raise Cancelled()
    if job.get("_stalled"):
        job["_stalled"] = False
        raise Stalled("no activity")


def build_opts(job: dict, has_ffmpeg: bool) -> dict:
    o = job["options"]
    if o["playlist"]:
        tmpl = "%(playlist_title,playlist_id|Playlist).120B/%(playlist_index&{} - |)s%(title).150B.%(ext)s"
    elif o.get("filename"):
        tmpl = o["filename"].replace("%", "%%") + ".%(ext)s"   # % is special in yt-dlp templates
    else:
        tmpl = "%(title).180B [%(id)s].%(ext)s"

    opts: dict = {
        "paths": {"home": str(job_dir(o)), "temp": job["_tmp"]},
        "outtmpl": tmpl,
        "noplaylist": not o["playlist"],
        "windowsfilenames": True,
        "quiet": True, "no_warnings": False, "noprogress": True,
        "retries": 5, "fragment_retries": 5, "socket_timeout": SOCKET_TIMEOUT,
        "concurrent_fragment_downloads": 4,
        "ignoreerrors": "only_download" if o["playlist"] else False,
        "progress_hooks": [make_progress_hook(job)],
        "postprocessor_hooks": [make_pp_hook(job)],
        "logger": QuietLogger(job),
        **js_runtime_opts(),
    }
    pps: list[dict] = []

    if o["mode"] == "video":
        q = o["quality"]
        sort = ["res" if q == "best" else f"res:{q}"]
        container = o["container"]
        if container == "mp4":
            sort += ["vcodec:h264", "acodec:aac"]      # QuickTime / native player compatibility
        elif container == "webm":
            sort += ["vcodec:vp9", "acodec:opus"]
        opts["format_sort"] = sort
        if has_ffmpeg:
            opts["format"] = "bv*+ba/b"
            opts["merge_output_format"] = "webm/mkv" if container == "webm" else container
            pps.append({"key": "FFmpegMetadata", "add_metadata": True})
            if o["embed_thumbnail"] and container in ("mp4", "mkv"):
                opts["writethumbnail"] = True
                pps.append({"key": "FFmpegThumbnailsConvertor", "format": "jpg", "when": "before_dl"})
                pps.append({"key": "EmbedThumbnail", "already_have_thumbnail": False})
        else:
            opts["format"] = "b"  # pre-merged stream: no merging possible without ffmpeg
    else:
        if has_ffmpeg:
            fmt = o["audio_format"]
            opts["format"] = "ba/b"
            pps.append({"key": "FFmpegExtractAudio", "preferredcodec": fmt,
                        "preferredquality": o["audio_quality"]})
            pps.append({"key": "FFmpegMetadata", "add_metadata": True})
            if o["embed_thumbnail"] and fmt in ("mp3", "m4a", "opus", "flac"):
                opts["writethumbnail"] = True
                pps.append({"key": "FFmpegThumbnailsConvertor", "format": "jpg", "when": "before_dl"})
                pps.append({"key": "EmbedThumbnail", "already_have_thumbnail": False})
        else:
            opts["format"] = "ba[ext=m4a]/ba/b"  # no conversion possible without ffmpeg

    opts["postprocessors"] = pps
    return opts


# yt-dlp post-processor -> stage code (translated by the UI)
PP_STAGES = {
    "Merger": "merge",
    "FFmpegMerger": "merge",
    "FFmpegExtractAudio": "convert",
    "FFmpegMetadata": "metadata",
    "EmbedThumbnail": "cover",
    "FFmpegThumbnailsConvertor": "thumbnail",
}


def make_progress_hook(job: dict):
    def hook(d: dict) -> None:
        beat(job)
        info = d.get("info_dict") or {}
        named = False
        with STATE.lock:
            if info.get("title"):
                job["current"] = info["title"]
                if job["title"] == job["url"] and not job["options"]["playlist"]:
                    job["title"], named = info["title"], True   # the card (and its journal entry) gets a real name
            idx = info.get("playlist_index")
            n = info.get("n_entries") or info.get("playlist_count")
            if idx and n:
                job["item"] = f"{idx}/{n}"
            if d["status"] == "downloading":
                job["status"] = "downloading"
                job["stage"] = None
                total = d.get("total_bytes") or d.get("total_bytes_estimate")
                done = d.get("downloaded_bytes") or 0
                now = time.time()
                if done > job.get("_bytes", -1) or not job.get("_bytes_t"):
                    job["_bytes"], job["_bytes_t"] = done, now
                elif now - job["_bytes_t"] > SOFT_STALL:
                    job["_bytes_t"] = None
                    raise Stalled(f"no data for {SOFT_STALL}s")
                job["progress"] = round(done * 100 / total, 1) if total else None
                job["speed"] = d.get("speed")
                job["eta"] = d.get("eta")
                job["total"] = total
            elif d["status"] == "finished":
                job["progress"] = 100.0
                job["speed"] = job["eta"] = None
        if named:
            save_pending(job, None)
    return hook


def make_pp_hook(job: dict):
    def hook(d: dict) -> None:
        if d["status"] == "started" and d.get("postprocessor") in PP_STAGES:
            with STATE.lock:
                job["status"] = "processing"
                job["stage"] = PP_STAGES[d["postprocessor"]]
    return hook


def collect_files(info: dict | None) -> list[str]:
    if not info:
        return []
    files: list[str] = []
    for rd in info.get("requested_downloads") or []:
        if rd.get("filepath"):
            files.append(rd["filepath"])
    for entry in info.get("entries") or []:
        files += collect_files(entry)
    return [f for f in dict.fromkeys(files) if os.path.exists(f)]


def job_events(job: dict):
    """Recovery progress -> job fields shown by the UI."""
    def on_event(kind: str, **d) -> None:
        with STATE.lock:
            job["_activity"] = time.time()
            if kind == "attempt":
                job["attempt"], job["steps"], job["recovery"] = d["n"], d["steps"], None
                job["status"] = "starting"
            elif kind == "failed":
                job["attempts"].append(d)
            elif kind == "wait":
                job["status"] = "retrying"
                job["recovery"] = {"action": "wait", "cls": d["cls"], "seconds": d["seconds"],
                                   "until": time.time() + d["seconds"]}
            elif kind == "step":
                job["status"] = "updating" if d["step"] == "update" else "retrying"
                job["recovery"] = {"action": d["step"], "cls": d["cls"], "browser": d.get("browser")}
    return on_event


def reset_attempt(job: dict) -> None:
    with STATE.lock:
        job.update(progress=0.0, speed=None, eta=None, total=None, stage=None, item=None,
                   _activity=time.time(), _stalled=False, _bytes=-1, _bytes_t=None)


def run_job(job: dict) -> None:
    with STATE.slots:
        if job["_cancel"].is_set():
            job["status"] = "cancelled"
            return
        with STATE.lock:
            job["status"] = "starting"
        has_ffmpeg = shutil.which("ffmpeg") is not None

        def attempt(extra: dict):
            reset_attempt(job)
            with ytdlp().YoutubeDL({**build_opts(job, has_ffmpeg), **extra}) as ydl:
                info = recovery.extract(ydl, job["url"], True, extra)
            files = collect_files(info)
            if not files and not job["_cancel"].is_set():
                with STATE.lock:
                    errors = [e["msg"] for e in job["log"]
                              if e["level"] == "error" and e.get("attempt") == job["attempt"]]
                # nothing produced: hand the last error to the recovery, it decides what to try next
                raise recovery.AttemptError(errors[-1] if errors else "")
            return info, files

        try:
            STATE.output_dir.mkdir(parents=True, exist_ok=True)
            if job["options"].get("filename") and not job["options"].get("name_fixed"):
                with STATE.lock:   # fixed once: a resume must find the same .part names
                    job["options"]["filename"] = unique_stem(job_dir(job["options"]), job["options"]["filename"])
                    job["options"]["name_fixed"] = True
            make_tmp(Path(job["_tmp"]))
            save_pending(job, None)   # still there after a hard stop -> "interrupted" on next start
            (info, files), strat, _ = RECOVERY.run(job["url"], attempt, on_event=job_events(job),
                                                  cancelled=job["_cancel"].is_set)
            with STATE.lock:
                job["files"], job["steps"], job["recovery"] = files, strat.labels(), None
                if info and info.get("title") and job["title"] == job["url"]:
                    job["title"] = info["title"]
                if job["_cancel"].is_set():
                    job["status"] = "cancelled"
                else:
                    job["status"] = "done"
                    job["progress"] = 100.0
                    if any(e["level"] == "error" and e.get("attempt") == job["attempt"] for e in job["log"]):
                        job["error_code"] = "partial_fail"
        except RecoveryFailed as exc:
            with STATE.lock:
                job["recovery"] = None
                if exc.cls == "cancelled" or job["_cancel"].is_set():
                    job["status"] = "cancelled"
                elif isinstance(exc.original, recovery.AttemptError) and not str(exc.original):
                    job["status"], job["error_code"] = "error", "no_file"
                else:
                    job["status"] = "error"
                    job["error"] = clean_error(exc.original)
                    job["error_class"], job["error_status"] = exc.cls, exc.status
        except Exception as exc:  # outside yt-dlp (folder creation…)
            with STATE.lock:
                job["status"] = "cancelled" if job["_cancel"].is_set() else "error"
                job["error"] = clean_error(exc)
        finally:
            with STATE.lock:
                job["finished"] = time.time()
                job["speed"] = job["eta"] = job["stage"] = None
                if job["title"] == job["url"] and job.get("current"):
                    job["title"] = job["current"]
            size = dir_size(Path(job["_tmp"])) if job["status"] != "done" and Path(job["_tmp"]).is_dir() else 0
            if size:   # cancel or failure: keep the partial files until Resume or Delete
                reason = "cancelled" if job["status"] == "cancelled" else "error"
                with STATE.lock:
                    job["temp_bytes"], job["interrupted"] = size, reason
                save_pending(job, reason)
            else:
                drop_pending(job)
            if job["status"] == "done":
                STATE.add_history({
                    "id": job["id"], "title": job["title"], "url": job["url"],
                    "mode": job["options"]["mode"], "files": job["files"], "date": job["finished"],
                })


def watchdog() -> None:
    """Flags jobs where yt-dlp shows no sign of life; the next heartbeat raises Stalled.
    Post-processing (ffmpeg) is left alone: converting a long file can be silent for a while."""
    while True:
        time.sleep(5)
        now = time.time()
        with STATE.lock:
            for job in STATE.jobs.values():
                if job["status"] in ("starting", "downloading") and now - job.get("_activity", now) > HARD_STALL:
                    job["_stalled"] = True
                    job["_activity"] = now


def validate_options(body: dict) -> dict:
    def pick(key, allowed, default):
        val = str(body.get(key, default))
        return val if val in allowed else default
    opts = {
        "mode": pick("mode", ["video", "audio"], "video"),
        "quality": pick("quality", VIDEO_QUALITIES, "best"),
        "container": pick("container", VIDEO_CONTAINERS, "mp4"),
        "audio_format": pick("audio_format", AUDIO_FORMATS, "mp3"),
        "audio_quality": pick("audio_quality", AUDIO_QUALITIES, "0"),
        "playlist": bool(body.get("playlist", False)),
        "embed_thumbnail": bool(body.get("embed_thumbnail", True)),
    }
    if body.get("filename") and not opts["playlist"]:
        name = strip_ext(str(body["filename"]), VIDEO_CONTAINERS + AUDIO_FORMATS)
        opts["filename"] = sanitize_name(name) or None
    return opts


def new_job(url: str, options: dict, title: str | None = None, jid: str | None = None,
            tmp: str | None = None) -> dict:
    jid = jid or uuid.uuid4().hex[:10]
    return {
        "id": jid, "url": url, "title": title or url, "current": None,
        "options": options, "status": "queued", "stage": None, "progress": 0.0,
        "speed": None, "eta": None, "total": None, "item": None,
        "files": [], "error": None, "error_code": None, "log": [],
        "attempt": 1, "steps": [], "attempts": [], "recovery": None, "error_class": None, "error_status": None,
        "created": time.time(), "finished": None, "cancelling": False, "temp_bytes": 0, "interrupted": None,
        "_cancel": threading.Event(), "_activity": time.time(),
        "_tmp": tmp or str(STATE.output_dir / TMP_NAME / jid),
    }


def create_job(url: str, options: dict, title: str | None = None) -> dict:
    job = new_job(url, options, title)
    with STATE.lock:
        STATE.jobs[job["id"]] = job
    threading.Thread(target=run_job, args=(job,), daemon=True).start()
    return job


def resume_job(job: dict) -> dict:
    """Start a cancelled, failed or interrupted job again, in the same temp folder: yt-dlp resumes its .part."""
    with STATE.lock:
        if job["status"] not in ("cancelled", "error", "interrupted"):
            raise AppError("job_running", 409)
        if any(j["url"] == job["url"] and j["options"]["mode"] == job["options"]["mode"] and j is not job
               and j["status"] in ("queued", "starting", "downloading", "processing", "retrying", "updating")
               for j in STATE.jobs.values()):
            raise AppError("already_running", 409)
        job.update(status="queued", cancelling=False, interrupted=None, error=None, error_code=None,
                   error_class=None, error_status=None, attempts=[], log=[], files=[], finished=None,
                   attempt=1, steps=[], recovery=None, progress=0.0, _cancel=threading.Event(),
                   _activity=time.time())
    threading.Thread(target=run_job, args=(job,), daemon=True).start()
    return job


def public(job: dict) -> dict:
    return {k: v for k, v in job.items() if not k.startswith("_")}


# ───────────────────────────── dependency installer ─────────────────────────────
# Only the commands listed in installers.json can run, picked by tool id and option index.
# The client never sends a command.

SETUP_JOBS: dict[str, dict] = {}


def load_installers() -> dict:
    return read_json(INSTALLERS_FILE, {}).get("tools", {})


def tool_installed(tool_id: str) -> str | None:
    if tool_id == "ffmpeg":
        return shutil.which("ffmpeg")
    if tool_id == "deno":  # any supported JS runtime does the job
        runtimes = find_js_runtimes()
        return runtimes.get("deno") or next(iter(runtimes.values()), None)
    return shutil.which(tool_id)


def show_cmd(cmd: list[str]) -> str:
    """Command line as the user would type it (quoted for the current OS)."""
    return subprocess.list2cmdline(cmd) if OS_KEY == "windows" else shlex.join(cmd)


def setup_status() -> dict:
    tools = []
    for tool_id, t in load_installers().items():
        options = []
        for i, opt in enumerate(t.get("options", {}).get(OS_KEY, [])):
            missing = [b for b in opt.get("needs", []) if not shutil.which(b)]
            options.append({
                "index": i, "manager": opt["manager"], "copy": opt.get("copy", show_cmd(opt["cmd"])),
                "command": show_cmd(opt["cmd"]), "note": opt.get("note"),
                "available": not missing, "missing": missing,
            })
        tools.append({
            "id": tool_id, "name": t.get("name", tool_id), "why": t.get("why"), "manual": t.get("manual"),
            "installed": tool_installed(tool_id), "options": options, "job": SETUP_JOBS.get(tool_id),
        })
    return {"os": OS_KEY, "tools": tools}


def run_install(tool_id: str, opt: dict) -> None:
    job = SETUP_JOBS[tool_id]
    kwargs: dict = {"stdout": subprocess.PIPE, "stderr": subprocess.STDOUT, "stdin": subprocess.DEVNULL,
                    "text": True, "encoding": "utf-8", "errors": "replace", "bufsize": 1}
    if OS_KEY == "windows":
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
        cmd = [shutil.which(opt["cmd"][0]) or opt["cmd"][0], *opt["cmd"][1:]]
    else:
        kwargs["start_new_session"] = True   # no inherited terminal: nothing can wait for keyboard input
        cmd = opt["cmd"]
    try:
        proc = subprocess.Popen(cmd, **kwargs)
        watchdog = threading.Timer(900, proc.kill)   # 15 min max, even if the command goes silent
        watchdog.start()
        for line in proc.stdout:
            line = ANSI_RE.sub("", line).strip()
            # winget/brew redraw progress bars: only keep readable lines
            if line and not re.fullmatch(r"[-\\|/█▒░\s\d.%KMGBkb/s]+", line):
                with STATE.lock:
                    job["log"].append(line)
                    del job["log"][:-200]
        code = proc.wait()
        timed_out = not watchdog.is_alive()
        watchdog.cancel()
        refresh_path()
        _node_cache.clear()
        with STATE.lock:
            job["code"] = code
            if tool_installed(tool_id):
                job["status"] = "done"
            else:
                job["status"] = "error"
                job["error_code"] = ("timeout" if timed_out and code != 0
                                     else "exit_code" if code else "not_in_path")
    except FileNotFoundError:
        with STATE.lock:
            job.update(status="error", error_code="cmd_not_found")
    except Exception as exc:
        with STATE.lock:
            job.update(status="error", error=clean_error(exc))
    finally:
        job["finished"] = time.time()


def start_install(tool_id: str, index: int) -> dict:
    tools = load_installers()
    if tool_id not in tools:
        raise AppError("unknown_tool")
    opts = tools[tool_id].get("options", {}).get(OS_KEY, [])
    if not 0 <= index < len(opts):
        raise AppError("unknown_option")
    opt = opts[index]
    missing = [b for b in opt.get("needs", []) if not shutil.which(b)]
    if missing:
        raise AppError("unavailable", missing=", ".join(missing))
    with STATE.lock:
        if (SETUP_JOBS.get(tool_id) or {}).get("status") == "running":
            raise AppError("install_running", 409)
        SETUP_JOBS[tool_id] = {"status": "running", "manager": opt["manager"], "command": show_cmd(opt["cmd"]),
                               "cmd0": opt["cmd"][0], "log": [], "error": None, "error_code": None,
                               "code": None, "started": time.time(), "finished": None}
    threading.Thread(target=run_install, args=(tool_id, opt), daemon=True).start()
    return SETUP_JOBS[tool_id]


# ───────────────────────────── OS helpers ─────────────────────────────

def open_path(path: Path, reveal: bool = False) -> None:
    if OS_KEY == "windows":
        if reveal:
            subprocess.Popen(["explorer", "/select,", str(path)])
        else:
            os.startfile(str(path))  # type: ignore[attr-defined]
    elif OS_KEY == "darwin":
        subprocess.Popen(["open", "-R", str(path)] if reveal else ["open", str(path)])
    else:
        subprocess.Popen(["xdg-open", str(path.parent if reveal else path)])


def is_servable(path: Path) -> bool:
    try:
        rp = path.resolve()
    except OSError:
        return False
    if not rp.is_file():
        return False
    base = STATE.output_dir.resolve()
    return rp.is_relative_to(base) or str(path) in STATE.known_files()


# ───────────────────────────── HTTP ─────────────────────────────

class Handler(BaseHTTPRequestHandler):
    server_version = "dlp-deck/1.0"
    extra_origins: set[str] = set()

    def log_message(self, fmt, *args):  # keep the terminal quiet
        pass

    @property
    def lang(self) -> str:
        wanted = (self.headers.get("X-Lang") or "").lower()
        return wanted if wanted in LANGS else OS_LANG

    def _error(self, key: str, status: int = 400, **kw) -> None:
        self._send_json({"error": msg(key, self.lang, **kw), "code": key}, status)

    # --- security: local only, no calls from other sites ---
    def _allowed_origins(self) -> set[str]:
        port = self.server.server_address[1]
        return {f"http://127.0.0.1:{port}", f"http://localhost:{port}", f"http://[::1]:{port}"} | self.extra_origins

    def _guard(self) -> bool:
        port = self.server.server_address[1]
        host = (self.headers.get("Host") or "").lower()
        if host not in {f"127.0.0.1:{port}", f"localhost:{port}", f"[::1]:{port}"}:
            self._error("host_refused", 403)
            return False
        origin = self.headers.get("Origin")
        if origin and origin not in self._allowed_origins():
            self._error("origin_refused", 403)
            return False
        return True

    def _cors(self) -> None:
        origin = self.headers.get("Origin")
        if origin and origin in self.extra_origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def _send_json(self, data, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def _body(self) -> dict:
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            raise AppError("bad_content_type")
        length = int(self.headers.get("Content-Length") or 0)
        if length > 1_000_000:
            raise AppError("too_large", 413)
        try:
            return json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            raise AppError("bad_content_type")

    def do_OPTIONS(self):
        if not self._guard():
            return
        self.send_response(204)
        self._cors()
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Lang")
        self.end_headers()

    def do_GET(self):
        if not self._guard() or LS.route(self):
            return
        url = urlparse(self.path)
        route = url.path
        if route in ("/", "/index.html"):
            return self._serve_static(STATIC_DIR / "index.html")
        if route == "/api/status":
            return self._send_json(tools_status())
        if route == "/api/setup":
            with STATE.lock:
                return self._send_json(setup_status())
        if route == "/api/jobs":
            with STATE.lock:
                jobs = sorted((public(j) for j in STATE.jobs.values()), key=lambda j: -j["created"])
            return self._send_json(jobs)
        if route == "/api/history":
            with STATE.lock:
                hist = [dict(h, exists=[os.path.exists(f) for f in h.get("files", [])]) for h in STATE.history]
            return self._send_json(hist)
        if route == "/file":
            p = parse_qs(url.query).get("path", [""])[0]
            dl = parse_qs(url.query).get("dl", ["0"])[0] == "1"
            path = Path(p)
            if not p or not is_servable(path):
                return self._error("file_not_found", 404)
            return self._serve_file(path, download=dl)
        self._error("not_found", 404)

    def do_POST(self):
        if not self._guard() or LS.route(self):
            return
        try:
            self._post(urlparse(self.path).path, self._body())
        except AppError as exc:
            self._error(exc.key, exc.status, **exc.kw)
        except Exception as exc:
            self._send_json({"error": clean_error(exc)}, 500)

    def _post(self, route: str, body: dict) -> None:
        if route == "/api/info":
            url = str(body.get("url", "")).strip()
            if not url:
                raise AppError("missing_url")
            try:
                return self._send_json(probe(url))
            except RecoveryFailed as exc:
                return self._send_json({"error": clean_error(exc.original), "code": "recovery_failed",
                                        "error_class": exc.cls, "status": exc.status,
                                        "attempts": exc.attempts}, 422)

        if route == "/api/download":
            urls = body.get("urls") or [body.get("url")]
            urls = [str(u).strip() for u in urls if u and str(u).strip()]
            if not urls:
                raise AppError("missing_url")
            if len(urls) > 1:
                body.pop("filename", None)
            options = validate_options(body)
            title = body.get("title") if len(urls) == 1 else None
            with STATE.lock:   # never the same link twice at once: both would write the same file
                active = {(j["url"], j["options"]["mode"]) for j in STATE.jobs.values()
                          if j["status"] in ("queued", "starting", "downloading", "processing")}
            fresh = [u for u in dict.fromkeys(urls) if (u, options["mode"]) not in active][:50]
            if not fresh:
                raise AppError("already_running", 409)
            jobs = [public(create_job(u, options, title)) for u in fresh]
            return self._send_json({"jobs": jobs, "skipped": len(urls) - len(fresh)})

        m = re.fullmatch(r"/api/jobs/([0-9a-f]+)/cancel", route)
        if m:
            with STATE.lock:
                job = STATE.jobs.get(m.group(1))
            if not job:
                raise AppError("unknown_job", 404)
            job["_cancel"].set()
            if job["status"] == "queued":
                job["status"] = "cancelled"
            elif job["status"] not in ("done", "error", "cancelled"):
                job["cancelling"] = True   # yt-dlp only stops at its next progress report
            return self._send_json({"ok": True})

        m = re.fullmatch(r"/api/jobs/([0-9a-f]+)/(resume|discard)", route)
        if m:
            with STATE.lock:
                job = STATE.jobs.get(m.group(1))
            if not job:
                raise AppError("unknown_job", 404)
            if m.group(2) == "resume":
                return self._send_json({"job": public(resume_job(job))})
            with STATE.lock:
                if job["status"] not in ("cancelled", "error", "interrupted", "done"):
                    raise AppError("job_running", 409)   # yt-dlp still writes there
                freed = dir_size(Path(job["_tmp"])) if Path(job["_tmp"]).is_dir() else 0
                del STATE.jobs[job["id"]]
            drop_pending(job)
            return self._send_json({"ok": True, "freed": freed})

        if route == "/api/jobs/clear":
            with STATE.lock:   # cards that still hold partial files stay until Resume or Delete
                for jid in [k for k, j in STATE.jobs.items()
                            if j["status"] in ("done", "error", "cancelled") and not j.get("temp_bytes")]:
                    del STATE.jobs[jid]
            return self._send_json({"ok": True})

        if route == "/api/history/clear":
            with STATE.lock:
                STATE.history.clear()
                write_json(HISTORY_FILE, STATE.history)
            return self._send_json({"ok": True})

        if route == "/api/setup/install":
            try:
                index = int(body.get("option", 0))
            except (TypeError, ValueError):
                raise AppError("unknown_option")
            return self._send_json({"ok": True, "job": start_install(str(body.get("tool", "")), index)})

        if route == "/api/rename":
            src = Path(str(body.get("path", "")))
            if not is_servable(src):
                raise AppError("file_not_found", 404)
            new = sanitize_name(strip_ext(str(body.get("name", "")).strip(), [src.suffix]))
            if not new:
                raise AppError("invalid_name")
            dst = src.with_name(new + src.suffix)
            if dst == src:
                return self._send_json({"path": str(src)})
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
                write_json(HISTORY_FILE, STATE.history)
            return self._send_json({"path": str(dst)})

        if route == "/api/config":
            changes: dict = {}
            if "output_dir" in body:
                out = str(body.get("output_dir") or "").strip()
                if not out:
                    raise AppError("missing_folder")
                path = Path(out).expanduser()
                path.mkdir(parents=True, exist_ok=True)
                changes["output_dir"] = str(path.resolve())
            for key in ("auto_update", "auto_cookies"):
                if key in body:
                    changes[key] = bool(body[key])
            if "cookies_browser" in body:
                browser = str(body["cookies_browser"])
                if browser != "auto" and browser not in recovery.BROWSERS:
                    raise AppError("invalid_browser")
                changes["cookies_browser"] = browser
            with STATE.lock:
                STATE.config.update(changes)
                STATE.save_config()
            return self._send_json(tools_status())

        if route == "/api/sites/clear":
            RECOVERY.forget_sites()
            return self._send_json({"ok": True})

        if route == "/api/open":
            target = body.get("path")
            if target:
                path = Path(target)
                if not is_servable(path):
                    raise AppError("file_not_found", 403)
                open_path(path, reveal=True)
            else:
                STATE.output_dir.mkdir(parents=True, exist_ok=True)
                open_path(STATE.output_dir)
            return self._send_json({"ok": True})

        if route == "/api/update":
            # nightly + all extras (curl_cffi included); hot reload when no download is running
            res = RECOVERY.update(nightly=True, full=True)
            return self._send_json({**res, "restart": res["changed"] and not res["reloaded"]})

        raise AppError("not_found", 404)

    # --- files ---
    def _serve_static(self, path: Path) -> None:
        data = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(path.name)[0] or "text/html")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def _serve_file(self, path: Path, download: bool) -> None:
        size = path.stat().st_size
        start, end, status = 0, size - 1, 200
        rng = self.headers.get("Range")
        if rng and (m := re.fullmatch(r"bytes=(\d*)-(\d*)", rng.strip())) and any(m.groups()):
            s, e = m.groups()
            if s:
                start, end = int(s), min(int(e), size - 1) if e else size - 1
            else:
                start = max(0, size - int(e))
            if start > end or start >= size:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
            status = 206
        ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        disp = "attachment" if download else "inline"
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Content-Disposition", f"{disp}; filename*=UTF-8''{quote(path.name)}")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        try:
            with open(path, "rb") as f:
                f.seek(start)
                remaining = end - start + 1
                while remaining > 0:
                    chunk = f.read(min(256 * 1024, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass


def busy() -> bool:
    """Work that a stop would lose: downloads and installs in progress."""
    with STATE.lock:
        return any(j["status"] in ("queued", "starting", "downloading", "processing") for j in STATE.jobs.values()) \
            or any(j.get("status") == "running" for j in SETUP_JOBS.values())


LS: localserver.LocalServer   # health, restart, port takeover, stop when the last page closes (set in main)


def main() -> None:
    global LS
    for stream in (sys.stdout, sys.stderr):   # a redirected output on Windows is cp1252: never crash on "▶"
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass
    ap = argparse.ArgumentParser(description="dlp-deck — local video & music extractor")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-browser", action="store_true", help="don't open the browser")
    ap.add_argument("--replace", action="store_true",
                    help="replace an older dlp-deck on this port even if it has downloads running")
    ap.add_argument("--allow-origin", action="append", default=[],
                    help="origin allowed to call the API (e.g. a local dashboard). Repeatable.")
    args = ap.parse_args()
    url = f"http://127.0.0.1:{args.port}"

    LS = localserver.LocalServer("dlp-deck", APP_DIR, args.port, busy=busy, state_dir=DATA_DIR,
                                 repo="mattr13000/dlp-deck-video-extractor")
    LS.claim(open_page=None if args.no_browser else lambda: webbrowser.open(url), replace=args.replace)
    refresh_path()
    restore_pending()
    threading.Thread(target=watchdog, daemon=True).start()
    Handler.extra_origins = set(args.allow_origin)
    try:
        server = localserver.Server(("127.0.0.1", args.port), Handler)   # exclusive port, even on Windows
    except OSError as exc:
        sys.exit(f"Cannot listen on port {args.port}: {exc.strerror or exc}")
    server.daemon_threads = True

    st = tools_status()
    absent = msg("missing")
    print(f"\n  ▶ {msg('ready', url=url)}  (version {LS.version})")
    print(f"    yt-dlp {st['ytdlp']} · ffmpeg {'OK' if st['ffmpeg'] else absent} · "
          f"JS {', '.join(st['js_runtimes']) or absent}")
    print(f"    {msg('output')} : {st['output_dir']}")
    print(f"    {msg('stop')}\n")
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    LS.serve(server)
    print(f"\n  {msg('bye')}")


if __name__ == "__main__":
    main()
