"""Download options: what the page may ask for, and how it becomes yt-dlp options."""
from __future__ import annotations

from pathlib import Path

from dlp_deck.core.settings import (
    AUDIO_FORMATS, AUDIO_QUALITIES, CONCURRENT_FRAGMENT_DOWNLOADS, DOWNLOAD_RETRIES,
    FRAGMENT_RETRIES, SOCKET_TIMEOUT, VIDEO_CONTAINERS, VIDEO_QUALITIES,
)
from dlp_deck.core.state import STATE
from dlp_deck.dependencies.js_runtimes import js_runtime_opts
from dlp_deck.files.naming import sanitize_name, strip_ext


def validate_options(body: dict) -> dict:
    """Request body -> clean options (unknown values fall back to the default)."""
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


def job_dir(options: dict) -> Path:
    """Videos/ or Music/ inside the output folder."""
    # Separate subfolders: otherwise the source file of an audio extraction can share its name
    # with a video downloaded earlier, and ffmpeg would delete that video after converting.
    key = "audio_dir" if options["mode"] == "audio" else "video_dir"
    return STATE.output_dir / STATE.config[key]


def output_template(o: dict) -> str:
    if o["playlist"]:
        return "%(playlist_title,playlist_id|Playlist).120B/%(playlist_index&{} - |)s%(title).150B.%(ext)s"
    if o.get("filename"):
        return o["filename"].replace("%", "%%") + ".%(ext)s"   # % is special in yt-dlp templates
    return "%(title).180B [%(id)s].%(ext)s"


def build_ytdlp_opts(job: dict, has_ffmpeg: bool, hooks: dict) -> dict:
    """hooks: progress_hooks, postprocessor_hooks and logger for this job (see progress.py)."""
    o = job["options"]
    opts: dict = {
        "paths": {"home": str(job_dir(o)), "temp": job["_tmp"]},
        "outtmpl": output_template(o),
        "noplaylist": not o["playlist"],
        "windowsfilenames": True,
        "quiet": True, "no_warnings": False, "noprogress": True,
        "retries": DOWNLOAD_RETRIES, "fragment_retries": FRAGMENT_RETRIES, "socket_timeout": SOCKET_TIMEOUT,
        "concurrent_fragment_downloads": CONCURRENT_FRAGMENT_DOWNLOADS,
        "ignoreerrors": "only_download" if o["playlist"] else False,
        **hooks,
        **js_runtime_opts(),
    }
    if o["mode"] == "video":
        opts.update(_video_opts(o, has_ffmpeg))
    else:
        opts.update(_audio_opts(o, has_ffmpeg))
    return opts


def _thumbnail_pps() -> list[dict]:
    return [{"key": "FFmpegThumbnailsConvertor", "format": "jpg", "when": "before_dl"},
            {"key": "EmbedThumbnail", "already_have_thumbnail": False}]


def _video_opts(o: dict, has_ffmpeg: bool) -> dict:
    q, container = o["quality"], o["container"]
    sort = ["res" if q == "best" else f"res:{q}"]
    if container == "mp4":
        sort += ["vcodec:h264", "acodec:aac"]      # QuickTime / native player compatibility
    elif container == "webm":
        sort += ["vcodec:vp9", "acodec:opus"]
    opts: dict = {"format_sort": sort, "postprocessors": []}
    if not has_ffmpeg:
        opts["format"] = "b"  # pre-merged stream: no merging possible without ffmpeg
        return opts
    opts["format"] = "bv*+ba/b"
    opts["merge_output_format"] = "webm/mkv" if container == "webm" else container
    opts["postprocessors"].append({"key": "FFmpegMetadata", "add_metadata": True})
    if o["embed_thumbnail"] and container in ("mp4", "mkv"):
        opts["writethumbnail"] = True
        opts["postprocessors"] += _thumbnail_pps()
    return opts


def _audio_opts(o: dict, has_ffmpeg: bool) -> dict:
    if not has_ffmpeg:
        return {"format": "ba[ext=m4a]/ba/b", "postprocessors": []}  # no conversion possible without ffmpeg
    fmt = o["audio_format"]
    opts: dict = {"format": "ba/b", "postprocessors": [
        {"key": "FFmpegExtractAudio", "preferredcodec": fmt, "preferredquality": o["audio_quality"]},
        {"key": "FFmpegMetadata", "add_metadata": True},
    ]}
    if o["embed_thumbnail"] and fmt in ("mp3", "m4a", "opus", "flac"):
        opts["writethumbnail"] = True
        opts["postprocessors"] += _thumbnail_pps()
    return opts
