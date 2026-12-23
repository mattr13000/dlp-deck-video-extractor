"""
localserver — shared conventions for the local tool servers (Python standard library only).

Copied as-is into each tool: bump KIT when the behavior changes, so a launcher can tell copies apart.

What it gives a server:
  GET  /api/health    {app, version, kit, started, pid, port, code_changed, busy, update}
  GET  /api/events    EventSource kept open by each page: the server stops 1 s after the last one closes
  POST /api/shutdown  stop now
  POST /api/restart   restart with the code on disk (exit code 3 for a supervising launcher)
  POST /api/busy      {"busy": bool}: a page reports unsaved work (for tools without server-side state)
  claim()             takes the port over from an older copy of the same app before binding
"""
from __future__ import annotations

import calendar
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

KIT = "4"
RESTART_CODE = 3              # exit code asking the launcher (start.bat / start.sh) to start again
SUPERVISED = os.environ.get("LOCALSERVER_SUPERVISED") == "1"
IDLE_EXIT = 1.0               # seconds without any page or request before stopping
DAY = 86400
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
GIT_ENV = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"}  # never ask for credentials


class Server(ThreadingHTTPServer):
    """ThreadingHTTPServer that really owns its port. On Windows, SO_REUSEADDR lets a second process
    listen on a port already in use, and the two then share the requests: use SO_EXCLUSIVEADDRUSE."""
    daemon_threads = True
    if os.name == "nt":
        allow_reuse_address = False

        def server_bind(self):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            super().server_bind()


def git_head(app_dir: Path) -> str | None:
    """Current commit, read from .git without needing the git binary."""
    git = app_dir / ".git"
    try:
        if git.is_file():   # worktree: "gitdir: <path>"
            git = (app_dir / git.read_text().split(":", 1)[1].strip()).resolve()
        head = (git / "HEAD").read_text().strip()
        if not head.startswith("ref: "):
            return head
        ref = head[5:]
        if (git / ref).is_file():
            return (git / ref).read_text().strip()
        bases = [git]
        if (git / "commondir").is_file():
            bases.append((git / (git / "commondir").read_text().strip()).resolve())
        for base in bases:
            if (base / ref).is_file():
                return (base / ref).read_text().strip()
            if (base / "packed-refs").is_file():
                for line in (base / "packed-refs").read_text().splitlines():
                    if line.endswith(" " + ref):
                        return line.split()[0]
    except (OSError, IndexError):
        pass
    return None


class LocalServer:
    def __init__(self, app: str, app_dir: Path, port: int, *, watch=("*.py",), busy=None, keep_alive=None,
                 idle_exit: bool = True, repo: str | None = None, state_dir: Path | None = None) -> None:
        self.app, self.dir, self.port, self.repo = app, Path(app_dir), port, repo
        self.watch, self.idle_exit = watch, idle_exit
        self.busy_fn = busy or (lambda: False)        # server-side work in progress
        self.keep_alive = keep_alive or (lambda: False)  # stay up even without pages (e.g. the hub)
        self.page_busy = False
        self.started = time.time()
        self.pid = os.getpid()
        self.commit = git_head(self.dir)
        self._mtimes = self._snapshot()
        newest = max(self._mtimes.values(), default=self.started)
        self.version = self.commit[:7] if self.commit else time.strftime("%Y-%m-%d %H:%M", time.localtime(newest))
        self.update = {"available": False}
        self.state_file = Path(state_dir) / "update_check.json" if state_dir else None
        self.server = None
        self._lock = threading.Lock()
        self._streams: set = set()
        self._ever_connected = False
        self._last = time.time()
        self._changed = False

    # ── state ──
    def _snapshot(self) -> dict:
        files = {p for pattern in self.watch for p in self.dir.glob(pattern)}
        return {str(p): p.stat().st_mtime for p in files if p.is_file()}

    def code_changed(self) -> bool:
        if not self._changed:
            try:
                self._changed = self._snapshot() != self._mtimes
            except OSError:
                pass
        return self._changed

    def health(self) -> dict:
        try:
            busy = bool(self.busy_fn()) or self.page_busy
        except Exception:
            busy = self.page_busy
        return {"app": self.app, "version": self.version, "kit": KIT, "started": self.started, "pid": self.pid,
                "port": self.port, "code_changed": self.code_changed(), "busy": busy, "update": self.update}

    def touch(self) -> None:
        self._last = time.time()

    # ── HTTP: call route(handler) from do_GET / do_POST, after the Host/Origin guards ──
    def route(self, h) -> bool:
        self.touch()
        path = h.path.split("?", 1)[0]
        if h.command == "GET" and path == "/api/health":
            return self._json(h, self.health())
        if h.command == "GET" and path == "/api/events":
            return self._events(h)
        if h.command != "POST" or path not in ("/api/shutdown", "/api/restart", "/api/busy"):
            return False
        if "application/json" not in (h.headers.get("Content-Type") or ""):   # forces a CORS preflight
            return self._json(h, {"error": "Content-Type must be application/json"}, 415)
        try:
            body = json.loads(h.rfile.read(min(int(h.headers.get("Content-Length") or 0), 10_000)) or b"{}")
        except (ValueError, TypeError):
            body = {}
        if path == "/api/busy":
            self.page_busy = bool(body.get("busy")) if isinstance(body, dict) else False
            return self._json(h, {"ok": True})
        self._json(h, {"ok": True})
        self.stop(RESTART_CODE if path == "/api/restart" else 0,
                  "restart requested" if path == "/api/restart" else "stop requested")
        return True

    def _json(self, h, data, status: int = 200) -> bool:
        body = json.dumps(data).encode()
        h.send_response(status)
        h.send_header("Content-Type", "application/json; charset=utf-8")
        h.send_header("Content-Length", str(len(body)))
        h.send_header("Cache-Control", "no-store")
        h.end_headers()
        h.wfile.write(body)
        return True

    def _events(self, h) -> bool:
        h.send_response(200)
        h.send_header("Content-Type", "text/event-stream")
        h.send_header("Cache-Control", "no-store")
        h.end_headers()
        try:
            h.wfile.write(b"retry: 200\n\n" + self._event("health", self.health()))
            with self._lock:
                self._streams.add(h.wfile)
                self._ever_connected = True
            h.connection.settimeout(None)
            while h.rfile.read(1):   # the page never sends anything: this returns when the tab closes
                pass
        except OSError:
            pass
        finally:
            with self._lock:
                self._streams.discard(h.wfile)
            self.touch()
        return True

    @staticmethod
    def _event(name: str, data) -> bytes:
        return f"event: {name}\ndata: {json.dumps(data)}\n\n".encode()

    def broadcast(self, name: str, data) -> None:
        with self._lock:
            streams = list(self._streams)
        for w in streams:
            try:
                w.write(self._event(name, data))
            except OSError:
                pass

    # ── lifecycle ──
    def claim(self, open_page=None, replace: bool = False) -> None:
        """Before binding: reuse, replace or refuse whatever already holds the port. May exit."""
        other = self.probe()
        if other is None:
            return
        name = self.app
        if other == "legacy":
            sys.exit(f"An older {name} without /api/health holds port {self.port}: it cannot be replaced by itself.\n"
                     f"Close its window (or end its python process) once its downloads are done, then start again.")
        if other == "foreign" or other.get("app") != name:
            what = f"an older {name}, or another program" if other == "foreign" else str(other.get("app"))
            sys.exit(f"Port {self.port} is already used ({what}).\n"
                     f"Close it, or start {name} with --port <another port>.")
        same = other.get("version") == self.version and other.get("kit") == KIT and not other.get("code_changed")
        if same:
            print(f"  {name} is already running with this code: opening it.")
            if open_page:
                open_page()
            sys.exit(0)
        if other.get("busy") and not replace:
            refused = f"An older {name} is running with work in progress: not replacing it."
            if not sys.stdin or not sys.stdin.isatty():
                sys.exit(refused)
            try:   # on Windows, isatty() is also true for NUL (no console): input() then hits end of file
                answer = input(f"  An older {name} is running with work in progress. Stop it and start this one? [y/N] ")
            except EOFError:
                print()
                sys.exit(refused)
            if answer.strip().lower() not in ("y", "yes", "o", "oui"):
                if open_page:
                    open_page()
                sys.exit(0)
        print(f"  Replacing an older {name} (version {other.get('version')}, pid {other.get('pid')})...")
        self.request("/api/shutdown")
        for _ in range(50):
            if self.probe() is None:
                return
            time.sleep(0.2)
        sys.exit(f"The older {name} (pid {other.get('pid')}) did not stop. Close its window, then start again.")

    def probe(self):
        """None = port free; 'legacy' = this app before localserver; 'foreign' = another program; else its health."""
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/health", timeout=1.5) as r:
                data = json.loads(r.read())
                return data if isinstance(data, dict) and "app" in data else "foreign"
        except urllib.error.HTTPError as exc:   # answers, but without /api/health
            return "legacy" if (exc.headers.get("Server") or "").startswith(self.app + "/") else "foreign"
        except (OSError, ValueError):
            with socket.socket() as s:
                s.settimeout(0.3)
                return "foreign" if s.connect_ex(("127.0.0.1", self.port)) == 0 else None

    def request(self, path: str) -> None:
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=b"{}", method="POST",
                                     headers={"Content-Type": "application/json"})
        try:
            urllib.request.urlopen(req, timeout=3).read()
        except OSError:
            pass

    def serve(self, server) -> None:
        """serve_forever() plus idle exit, code watch and the daily update check."""
        self.server = server
        quiet = (ConnectionAbortedError, ConnectionResetError, BrokenPipeError)
        default_error = server.handle_error
        server.handle_error = lambda req, addr: None if isinstance(sys.exc_info()[1], quiet) else default_error(req, addr)
        threading.Thread(target=self._monitor, daemon=True).start()
        threading.Thread(target=self._check_update, daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

    def _monitor(self) -> None:
        tick = 0
        while True:
            time.sleep(0.2)
            tick += 1
            if tick % 10 == 0 and not self._changed and self.code_changed():
                self.broadcast("health", self.health())
            with self._lock:
                idle = self._ever_connected and not self._streams
            if self.idle_exit and idle and time.time() - self._last >= IDLE_EXIT and not self.keep_alive():
                self.stop(0, "last page closed")

    def stop(self, code: int = 0, reason: str = "") -> None:
        def run():
            time.sleep(0.1)   # let the HTTP answer leave
            if self.server:
                self.server.socket.close()   # frees the port at once
            if code == RESTART_CODE and not SUPERVISED:   # no launcher to start us again: do it ourselves
                args = sys.argv[1:] + ([] if "--no-browser" in sys.argv else ["--no-browser"])
                subprocess.Popen([sys.executable, *sys.argv[:1], *args], cwd=os.getcwd())
            print(f"\n  {self.app} stopped{': ' + reason if reason else ''}.", flush=True)
            os._exit(code if SUPERVISED else 0)
        threading.Thread(target=run, daemon=True).start()

    # ── "new version available" ──
    def _check_update(self) -> None:
        while True:
            state = {}
            if self.state_file:
                try:
                    state = json.loads(self.state_file.read_text())
                except (OSError, ValueError):
                    state = {}
            if time.time() - state.get("checked", 0) >= DAY or state.get("local") != self.version:
                found = self._remote_newer()
                if found is not None:   # None = offline or unknown: say nothing, try again tomorrow
                    state = {"checked": time.time(), "local": self.version, "available": found}
                    if self.state_file:
                        try:
                            self.state_file.parent.mkdir(parents=True, exist_ok=True)
                            self.state_file.write_text(json.dumps(state))
                        except OSError:
                            pass
            available = bool(state.get("available"))
            if available != self.update["available"]:
                self.update = {"available": available, "url": f"https://github.com/{self.repo}" if self.repo else None}
                self.broadcast("health", self.health())
            time.sleep(DAY)

    def _remote_newer(self) -> bool | None:
        if self.commit:
            git = ["git", "-C", str(self.dir)]
            try:
                out = subprocess.run([*git, "ls-remote", "origin", "HEAD"], capture_output=True, text=True,
                                     timeout=20, env=GIT_ENV, creationflags=NO_WINDOW)
                remote = out.stdout.split()[0] if out.returncode == 0 and out.stdout.strip() else None
                if not remote:
                    return None
                if remote == self.commit:
                    return False
                missing = subprocess.run(
                    [*git, "rev-list", "--no-merges", "--max-count=1", remote, f"^{self.commit}"],
                    capture_output=True, timeout=10, creationflags=NO_WINDOW)
                # A filtered release adds a merge commit around work already present on dev.
                return missing.returncode != 0 or bool(missing.stdout.strip())
            except (OSError, subprocess.SubprocessError):
                return None
        if not self.repo:
            return None
        try:   # downloaded as a ZIP: compare the latest commit date with our files
            req = urllib.request.Request(f"https://api.github.com/repos/{self.repo}/commits/HEAD",
                                         headers={"Accept": "application/vnd.github+json", "User-Agent": "localserver"})
            with urllib.request.urlopen(req, timeout=10) as r:
                date = json.loads(r.read())["commit"]["committer"]["date"]
            remote = calendar.timegm(time.strptime(date, "%Y-%m-%dT%H:%M:%SZ"))
            return remote > max(self._mtimes.values(), default=0) + 3600
        except (OSError, ValueError, KeyError, TypeError):
            return None
