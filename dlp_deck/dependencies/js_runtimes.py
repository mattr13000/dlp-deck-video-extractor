"""JavaScript runtimes yt-dlp can use for YouTube (Deno, Node 22+, Bun, QuickJS)."""
from __future__ import annotations

import shutil
import subprocess

JS_RUNTIMES = {"deno": "deno", "node": "node", "bun": "bun", "quickjs": "qjs"}  # yt-dlp key -> binary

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


def clear_cache() -> None:
    """After an install: the Node found on PATH may have changed."""
    _node_cache.clear()


def find_js_runtimes() -> dict[str, str]:
    found = {}
    for name, binary in JS_RUNTIMES.items():
        path = shutil.which(binary)
        if path and (name != "node" or node_ok(path)):
            found[name] = path
    return found


def js_runtime_opts() -> dict:
    """yt-dlp options pointing at the runtimes found."""
    found = {name: {"path": p} for name, p in find_js_runtimes().items()}
    return {"js_runtimes": found} if found else {}
