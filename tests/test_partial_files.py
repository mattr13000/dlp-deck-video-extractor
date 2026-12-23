"""Partial files: kept on cancel / failure / hard stop, resumed or deleted. Run: python -m unittest discover tests

Each test imports a fresh copy of the dlp_deck package with DLP_DECK_DATA_DIR pointing to a temp folder,
so its data/ (config, history, pending.json) never touches the real one.
"""
import importlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

def make_video(folder: Path) -> bytes | None:
    """A real small MP4 (ffmpeg checks it after the download), or None without ffmpeg."""
    if not shutil.which("ffmpeg"):
        return None
    out = folder / "src.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25", "-t", "8",
                    "-pix_fmt", "yuv420p", "-c:v", "libx264", "-b:v", "3M", str(out)], check=True,
                   capture_output=True)
    return out.read_bytes()


class SlowFile:
    """Local file server with Range support, slow enough to cancel in the middle."""

    def __init__(self, data: bytes):
        self.data = data

    def __enter__(self):
        self.ranges = []
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_HEAD(self):
                SIZE = len(outer.data)
                self.send_response(200)
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Length", str(SIZE))
                self.send_header("Accept-Ranges", "bytes")
                self.end_headers()

            def do_GET(self):
                SIZE = len(outer.data)
                start = 0
                rng = self.headers.get("Range")
                if rng and (m := re.match(r"bytes=(\d+)-", rng)):
                    start = int(m.group(1))
                    outer.ranges.append(start)
                self.send_response(206 if start else 200)
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Length", str(SIZE - start))
                self.send_header("Accept-Ranges", "bytes")
                if start:
                    self.send_header("Content-Range", f"bytes {start}-{SIZE - 1}/{SIZE}")
                self.end_headers()
                try:
                    pos = start
                    while pos < SIZE:
                        n = min(50_000, SIZE - pos)
                        self.wfile.write(outer.data[pos:pos + n])
                        pos += n
                        time.sleep(outer.delay)
                except OSError:
                    pass

        self.delay = 0.05
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}/video.mp4"
        return self

    def __exit__(self, *a):
        self.httpd.shutdown()
        self.httpd.server_close()


class PartialFilesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        app = Path(self.tmp.name) / "app"
        (app / "data").mkdir(parents=True)
        self.out = Path(self.tmp.name) / "out"
        (app / "data" / "config.json").write_text(json.dumps({"output_dir": str(self.out), "auto_update": False,
                                                              "auto_cookies": False}))
        os.environ["DLP_DECK_DATA_DIR"] = str(app / "data")
        for name in [m for m in sys.modules if m == "dlp_deck" or m.startswith("dlp_deck.")]:
            del sys.modules[name]   # fresh STATE, read from the temp data folder
        mod = importlib.import_module
        actions, partial, settings = (mod("dlp_deck.downloads.actions"), mod("dlp_deck.downloads.partial_files"),
                                      mod("dlp_deck.core.settings"))
        self.srv = SimpleNamespace(
            STATE=mod("dlp_deck.core.state").STATE, TMP_NAME=settings.TMP_NAME, AppError=mod("dlp_deck.core.errors").AppError,
            validate_options=mod("dlp_deck.downloads.options").validate_options, new_job=mod("dlp_deck.downloads.job").new_job,
            create_job=actions.create_job, start_downloads=actions.start_downloads, resume_job=actions.resume_job, busy=actions.busy,
            save_pending=partial.save_pending, drop_pending=partial.drop_pending, restore_pending=partial.restore_pending)
        self.app = app

    def tearDown(self):
        for job in list(self.srv.STATE.jobs.values()):
            job["_cancel"].set()
        time.sleep(0.5)
        os.environ.pop("DLP_DECK_DATA_DIR", None)
        self.tmp.cleanup()

    def wait(self, job, statuses, seconds=40):
        end = time.time() + seconds
        while time.time() < end:
            with self.srv.STATE.lock:   # the status and the cleanup that follows it change together
                if job["status"] in statuses:
                    break
            time.sleep(0.1)
        return job["status"]

    def pending(self):
        return json.loads((self.app / "data" / "pending.json").read_text(encoding="utf-8"))

    def test_cancel_keeps_then_resume_finishes(self):
        srv = self.srv
        data = make_video(Path(self.tmp.name))
        if data is None:
            self.skipTest("ffmpeg not installed")
        with SlowFile(data) as web:
            job = srv.create_job(web.url, srv.validate_options({"filename": "clip"}))
            end = time.time() + 30
            while time.time() < end and not (job["status"] == "downloading" and (job.get("progress") or 0) > 10):
                time.sleep(0.05)
            job["_cancel"].set()
            self.assertEqual(self.wait(job, ("cancelled", "error")), "cancelled")
            tmp = Path(job["_tmp"])
            self.assertTrue(tmp.is_dir() and job["temp_bytes"] > 0)
            self.assertEqual(self.pending()[job["id"]]["reason"], "cancelled")
            self.assertNotEqual(self.pending()[job["id"]]["title"], web.url)   # named as soon as yt-dlp knows
            self.assertTrue(job["options"]["name_fixed"])
            self.assertFalse(any(self.out.rglob("clip*.mp4")))           # nothing final yet

            web.delay = 0.0
            srv.resume_job(job)
            self.assertEqual(self.wait(job, ("done", "error", "cancelled")), "done", (job["error"], job["log"][-3:]))
            self.assertTrue(web.ranges and web.ranges[-1] > 0, "the .part was resumed, not downloaded again")
            final = list(self.out.rglob("clip*.mp4"))
            self.assertEqual([f.name for f in final], ["clip.mp4"])      # same name, no "(2)"
            self.assertGreater(final[0].stat().st_size, len(data) // 2)   # the whole video (metadata rewritten)
            self.assertFalse(tmp.exists())
            self.assertEqual(self.pending(), {})

    def test_hard_stop_comes_back_as_interrupted(self):
        srv = self.srv
        tmp_root = self.out / srv.TMP_NAME
        kept, empty, orphan = tmp_root / "aaaa", tmp_root / "bbbb", tmp_root / "cccc"
        for d in (kept, empty, orphan):
            d.mkdir(parents=True)
        (kept / "clip.mp4.part").write_bytes(b"x" * 1000)
        (orphan / "old.part").write_bytes(b"x")
        entry = lambda jid, d: {"id": jid, "url": "https://example.com/v", "title": "T", "tmp": str(d),
                                "options": srv.validate_options({}), "created": 1, "reason": None}
        srv.STATE.pending = {"aaaa": entry("aaaa", kept), "bbbb": entry("bbbb", empty)}
        srv.restore_pending()
        job = srv.STATE.jobs["aaaa"]
        self.assertEqual((job["status"], job["interrupted"], job["temp_bytes"]), ("interrupted", "stopped", 1000))
        self.assertNotIn("bbbb", srv.STATE.jobs)
        self.assertEqual(list(self.pending()), ["aaaa"])
        self.assertFalse(orphan.exists() or empty.exists())
        self.assertFalse(srv.busy())                                     # waiting cards are not work in progress

    def test_resume_refused_while_running_and_discard(self):
        srv = self.srv
        job = srv.new_job("https://example.com/v", srv.validate_options({}))
        job["status"] = "downloading"
        srv.STATE.jobs[job["id"]] = job
        with self.assertRaises(srv.AppError):
            srv.resume_job(job)
        Path(job["_tmp"]).mkdir(parents=True)
        (Path(job["_tmp"]) / "a.part").write_bytes(b"x" * 10)
        job["status"] = "cancelled"
        srv.save_pending(job, "cancelled")
        srv.drop_pending(job)
        self.assertFalse(Path(job["_tmp"]).exists())
        self.assertEqual(self.pending(), {})

    def test_recovery_statuses_count_as_running(self):
        srv = self.srv
        job = srv.new_job("https://example.com/v", srv.validate_options({}))
        srv.STATE.jobs[job["id"]] = job
        for status in ("retrying", "updating"):
            job["status"] = status
            self.assertTrue(srv.busy(), status)
            with self.assertRaises(srv.AppError) as ctx:
                srv.start_downloads({"urls": ["https://example.com/v"]})
            self.assertEqual((ctx.exception.key, ctx.exception.status), ("already_running", 409))
        job["status"] = "error"
        self.assertFalse(srv.busy())


if __name__ == "__main__":
    unittest.main()
