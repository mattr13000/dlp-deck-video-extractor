"""Unit tests for localserver.py. Run: python -m unittest discover tests"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import localserver  # noqa: E402
from localserver import LocalServer, git_head  # noqa: E402


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def git(cwd, *args):
    return subprocess.run(["git", "-C", str(cwd), "-c", "user.name=t", "-c", "user.email=t@t", *args],
                          capture_output=True, text=True, check=True).stdout.strip()


class Running:
    """A LocalServer behind a real HTTP server on a free port; stop() is recorded, not executed."""

    def __init__(self, app="demo", folder=None, **kw):
        self.tmp = None
        if folder is None:
            self.tmp = tempfile.TemporaryDirectory()
            folder = Path(self.tmp.name)
            (folder / "app.py").write_text("x = 1\n")
        self.port = free_port()
        self.ls = LocalServer(app, folder, self.port, **kw)
        self.stops = []
        self.ls.stop = lambda code=0, reason="": self.stops.append((code, reason))
        ls = self.ls

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                if not ls.route(self):
                    self.send_error(404)

            do_POST = do_GET

        self.httpd = ThreadingHTTPServer(("127.0.0.1", self.port), H)
        self.httpd.daemon_threads = True
        self.ls.server = self.httpd
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def url(self, path):
        return f"http://127.0.0.1:{self.port}{path}"

    def get(self, path):
        with urllib.request.urlopen(self.url(path), timeout=3) as r:
            return json.loads(r.read())

    def post(self, path, body=None, ctype="application/json"):
        req = urllib.request.Request(self.url(path), data=json.dumps(body or {}).encode(), method="POST",
                                     headers={"Content-Type": ctype})
        with urllib.request.urlopen(req, timeout=3) as r:
            return json.loads(r.read())

    def open_events(self):
        """Raw EventSource connection: returns the socket once the first event arrived."""
        s = socket.create_connection(("127.0.0.1", self.port), timeout=3)
        s.sendall(f"GET /api/events HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\n\r\n".encode())
        data = b""
        while b"event: health" not in data:
            data += s.recv(4096)
        return s

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        if self.tmp:
            self.tmp.cleanup()


class ExclusivePortTest(unittest.TestCase):
    def test_second_server_cannot_share_the_port(self):
        a = localserver.Server(("127.0.0.1", 0), BaseHTTPRequestHandler)
        try:
            with self.assertRaises(OSError):
                localserver.Server(("127.0.0.1", a.server_address[1]), BaseHTTPRequestHandler)
        finally:
            a.server_close()
        b = localserver.Server(("127.0.0.1", a.server_address[1]), BaseHTTPRequestHandler)   # free again
        b.server_close()


class GitHeadTest(unittest.TestCase):
    def test_loose_packed_and_detached(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            self.assertIsNone(git_head(d))
            git(d, "init", "-q", "-b", "main")
            (d / "a.txt").write_text("a")
            git(d, "add", "-A")
            git(d, "commit", "-q", "-m", "a")
            full = git(d, "rev-parse", "HEAD")
            self.assertEqual(git_head(d), full)
            git(d, "pack-refs", "--all")
            self.assertFalse((d / ".git/refs/heads/main").exists())
            self.assertEqual(git_head(d), full)
            git(d, "checkout", "-q", "--detach")
            self.assertEqual(git_head(d), full)


class HealthTest(unittest.TestCase):
    def test_fields_version_and_code_changed(self):
        r = Running(busy=lambda: True)
        try:
            h = r.get("/api/health")
            self.assertEqual((h["app"], h["kit"], h["port"], h["pid"], h["busy"], h["code_changed"]),
                             ("demo", localserver.KIT, r.port, os.getpid(), True, False))
            self.assertRegex(h["version"], r"^\d{4}-\d\d-\d\d \d\d:\d\d$")   # no git: date of the files
            f = r.ls.dir / "app.py"
            os.utime(f, (time.time() + 5, time.time() + 5))
            self.assertTrue(r.get("/api/health")["code_changed"])
        finally:
            r.close()

    def test_page_busy_and_content_type(self):
        r = Running()
        try:
            self.assertFalse(r.get("/api/health")["busy"])
            r.post("/api/busy", {"busy": True})
            self.assertTrue(r.get("/api/health")["busy"])
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                r.post("/api/shutdown", ctype="text/plain")
            self.assertEqual(ctx.exception.code, 415)
            self.assertEqual(r.stops, [])
            r.post("/api/restart")
            r.post("/api/shutdown")
            self.assertEqual([c for c, _ in r.stops], [localserver.RESTART_CODE, 0])
        finally:
            r.close()


class IdleExitTest(unittest.TestCase):
    def wait_stop(self, r, seconds):
        end = time.time() + seconds
        while time.time() < end and not r.stops:
            time.sleep(0.05)
        return bool(r.stops)

    def test_no_stop_before_a_page_then_stop_after_the_last_one(self):
        r = Running()
        threading.Thread(target=r.ls._monitor, daemon=True).start()
        try:
            r.get("/api/health")
            self.assertFalse(self.wait_stop(r, 1.6))          # nobody connected yet: stay up
            a, b = r.open_events(), r.open_events()
            a.close()
            self.assertFalse(self.wait_stop(r, 1.6))          # one page still open
            b.close()
            t0 = time.time()
            self.assertTrue(self.wait_stop(r, 3))
            self.assertGreaterEqual(time.time() - t0, 0.9)
            self.assertEqual(r.stops[0], (0, "last page closed"))
        finally:
            r.close()

    def test_reload_keeps_it_alive_and_keep_alive_wins(self):
        held = [True]
        r = Running(keep_alive=lambda: held[0])
        threading.Thread(target=r.ls._monitor, daemon=True).start()
        try:
            s = r.open_events()
            s.close()
            time.sleep(0.05)
            s = r.open_events()                               # F5: new page within milliseconds
            self.assertFalse(self.wait_stop(r, 1.6))
            s.close()
            self.assertFalse(self.wait_stop(r, 1.6))          # keep_alive (hub with a running tool)
            held[0] = False
            self.assertTrue(self.wait_stop(r, 2))
        finally:
            r.close()


class ClaimTest(unittest.TestCase):
    def claimer(self, r, app="demo", version=None):
        ls = LocalServer(app, r.ls.dir, r.port)
        if version:
            ls.version = version
        return ls

    def test_free_port(self):
        ls = LocalServer("demo", Path("."), free_port())
        self.assertIsNone(ls.claim())

    def test_same_code_opens_the_page(self):
        r = Running()
        opened = []
        try:
            with self.assertRaises(SystemExit) as ctx:
                self.claimer(r).claim(open_page=lambda: opened.append(1))
            self.assertIn(ctx.exception.code, (0, None))
            self.assertEqual((opened, r.stops), ([1], []))
        finally:
            r.close()

    def test_older_code_is_replaced(self):
        r = Running()
        r.ls.stop = lambda code=0, reason="": (r.stops.append(code), threading.Thread(target=r.close).start())
        self.assertIsNone(self.claimer(r, version="newer").claim())
        self.assertEqual(r.stops, [0])

    def test_busy_older_is_kept_without_a_console(self):
        r = Running(busy=lambda: True)
        try:
            with mock.patch.object(sys, "stdin", None), self.assertRaises(SystemExit) as ctx:
                self.claimer(r, version="newer").claim()
            self.assertIn("work in progress", str(ctx.exception.code))
            self.assertEqual(r.stops, [])
            r.ls.stop = lambda code=0, reason="": r.stops.append(code)
            with mock.patch.object(LocalServer, "probe", side_effect=[r.ls.health(), None]):
                self.claimer(r, version="newer").claim(replace=True)
            self.assertEqual(r.stops, [0])
        finally:
            r.close()

    def test_busy_older_is_kept_when_stdin_says_tty_but_is_empty(self):
        # Windows: stdin redirected from NUL reports isatty() == True, but input() hits end of file
        r = Running(busy=lambda: True)
        try:
            stdin = mock.Mock(isatty=lambda: True)
            with mock.patch.object(sys, "stdin", stdin), mock.patch("builtins.input", side_effect=EOFError),                     self.assertRaises(SystemExit) as ctx:
                self.claimer(r, version="newer").claim()
            self.assertIn("work in progress", str(ctx.exception.code))
            self.assertEqual(r.stops, [])
        finally:
            r.close()

    def test_other_app_or_program(self):
        r = Running(app="other")
        try:
            with self.assertRaises(SystemExit) as ctx:
                self.claimer(r).claim()
            self.assertIn("(other)", str(ctx.exception.code))
        finally:
            r.close()
        class Old(BaseHTTPRequestHandler):   # the same app before localserver: no /api/health
            server_version = "demo/1.0"

            def log_message(self, *a):
                pass

            def do_GET(self):
                self.send_error(404)
        old = ThreadingHTTPServer(("127.0.0.1", 0), Old)
        threading.Thread(target=old.serve_forever, daemon=True).start()
        try:
            ls = LocalServer("demo", Path("."), old.server_address[1])
            self.assertEqual(ls.probe(), "legacy")
            with self.assertRaises(SystemExit) as ctx:
                ls.claim()
            self.assertIn("older demo without /api/health", str(ctx.exception.code))
        finally:
            old.shutdown()
            old.server_close()
        with socket.socket() as s:   # something that is not HTTP at all
            s.bind(("127.0.0.1", 0))
            s.listen()
            ls = LocalServer("demo", Path("."), s.getsockname()[1])
            with self.assertRaises(SystemExit) as ctx:
                ls.claim()
            self.assertIn("another program", str(ctx.exception.code))


class UpdateCheckTest(unittest.TestCase):
    def test_filtered_git_release(self):
        with tempfile.TemporaryDirectory() as d:
            origin, clone = Path(d) / "origin", Path(d) / "clone"
            origin.mkdir()
            git(origin, "init", "-q", "-b", "main")
            (origin / "app.py").write_text("old")
            git(origin, "add", "-A")
            git(origin, "commit", "-qm", "base")
            git(d, "clone", "-q", str(origin), str(clone))
            git(origin, "switch", "-qc", "dev")
            (origin / "app.py").write_text("new")
            (origin / "harness").write_text("development only")
            git(origin, "add", "-A")
            git(origin, "commit", "-qm", "development")
            git(origin, "switch", "-q", "main")
            git(origin, "merge", "--no-ff", "--no-commit", "dev")
            git(origin, "rm", "-f", "harness")
            git(origin, "commit", "-qm", "filtered release")
            git(clone, "fetch", "-q", "origin")
            self.assertIs(LocalServer("demo", clone, 1)._remote_newer(), True)
            git(clone, "switch", "-qc", "dev", "origin/dev")
            self.assertIs(LocalServer("demo", clone, 1)._remote_newer(), False)

    def test_git_behind_equal_ahead(self):
        with tempfile.TemporaryDirectory() as d:
            origin, clone = Path(d) / "origin", Path(d) / "clone"
            origin.mkdir()
            git(origin, "init", "-q", "-b", "main")
            (origin / "a.py").write_text("a")
            git(origin, "add", "-A")
            git(origin, "commit", "-q", "-m", "a")
            git(d, "clone", "-q", str(origin), str(clone))
            self.assertIs(LocalServer("demo", clone, 1)._remote_newer(), False)
            (origin / "b.py").write_text("b")
            git(origin, "add", "-A")
            git(origin, "commit", "-q", "-m", "b")
            self.assertIs(LocalServer("demo", clone, 1)._remote_newer(), True)
            git(clone, "pull", "-q")
            (clone / "c.py").write_text("c")
            git(clone, "add", "-A")
            git(clone, "commit", "-q", "-m", "c")
            self.assertIs(LocalServer("demo", clone, 1)._remote_newer(), False)   # local work ahead
            git(clone, "remote", "set-url", "origin", str(Path(d) / "missing"))
            self.assertIsNone(LocalServer("demo", clone, 1)._remote_newer())      # offline: unknown


if __name__ == "__main__":
    unittest.main()
