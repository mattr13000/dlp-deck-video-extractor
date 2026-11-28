"""Built-in installer for ffmpeg / Deno.

Only the commands listed in installers.json can run, picked by tool id and option index.
The client never sends a command.
"""
from __future__ import annotations

import re
import shlex
import shutil
import subprocess
import threading
import time

from dlp_deck.core.errors import ANSI_RE, AppError, clean_error
from dlp_deck.core.settings import INSTALLERS_FILE, OS_KEY
from dlp_deck.core.state import STATE
from dlp_deck.core.storage import read_json
from dlp_deck.core.system import refresh_path
from dlp_deck.dependencies import js_runtimes

INSTALL_TIMEOUT = 900          # 15 min max, even if the command goes silent
SETUP_JOBS: dict[str, dict] = {}   # tool id -> its last install (status, log…)


def load_installers() -> dict:
    return read_json(INSTALLERS_FILE, {}).get("tools", {})


def tool_installed(tool_id: str) -> str | None:
    """Path of the tool, or None."""
    if tool_id == "ffmpeg":
        return shutil.which("ffmpeg")
    if tool_id == "deno":  # any supported JS runtime does the job
        runtimes = js_runtimes.find_js_runtimes()
        return runtimes.get("deno") or next(iter(runtimes.values()), None)
    return shutil.which(tool_id)


def show_cmd(cmd: list[str]) -> str:
    """Command line as the user would type it (quoted for the current OS)."""
    return subprocess.list2cmdline(cmd) if OS_KEY == "windows" else shlex.join(cmd)


def installs_running() -> bool:
    return any(j.get("status") == "running" for j in SETUP_JOBS.values())


def setup_status() -> dict:
    """GET /api/setup: every tool, its install options on this OS, and its install in progress."""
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


def start_install(tool_id: str, index: int) -> dict:
    """POST /api/setup/install: checks the choice, then runs it in a thread."""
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
    threading.Thread(target=_run_install, args=(tool_id, opt), daemon=True).start()
    return SETUP_JOBS[tool_id]


def _run_install(tool_id: str, opt: dict) -> None:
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
        timer = threading.Timer(INSTALL_TIMEOUT, proc.kill)
        timer.start()
        for line in proc.stdout:
            line = ANSI_RE.sub("", line).strip()
            # winget/brew redraw progress bars: only keep readable lines
            if line and not re.fullmatch(r"[-\\|/█▒░\s\d.%KMGBkb/s]+", line):
                with STATE.lock:
                    job["log"].append(line)
                    del job["log"][:-200]
        code = proc.wait()
        timed_out = not timer.is_alive()
        timer.cancel()
        refresh_path()
        js_runtimes.clear_cache()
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
