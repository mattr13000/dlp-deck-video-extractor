"""Unit tests for recovery.py and the site fixes. Run: python -m unittest discover tests"""
import json
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "site_fixes"))

import yt_dlp  # noqa: E402
from yt_dlp.utils import (DownloadError, ExtractorError, GeoRestrictedError,  # noqa: E402
                          PostProcessingError, UnsupportedError)

import recovery  # noqa: E402
from recovery import Recovery, RecoveryFailed, Stalled, Strategy, classify  # noqa: E402


def read_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path, data):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(data), encoding="utf-8")


class StatusServer:
    """Local server answering /<status>/... with that HTTP status."""

    def __enter__(self):
        class H(BaseHTTPRequestHandler):
            def do_GET(self):
                code = int(self.path.strip("/").split("/")[0])
                self.send_response(code)
                self.send_header("Content-Type", "text/html")
                self.end_headers()
                self.wfile.write(b"<html></html>")

            def log_message(self, *a):
                pass
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        return f"http://127.0.0.1:{self.httpd.server_address[1]}"

    def __exit__(self, *a):
        self.httpd.shutdown()
        self.httpd.server_close()


def real_http_error(base, code):
    try:
        with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "logger": None}) as ydl:
            ydl.params["logger"] = type("L", (), {"debug": lambda *a: None, "warning": lambda *a: None,
                                                   "error": lambda *a: None, "info": lambda *a: None})()
            ydl.extract_info(f"{base}/{code}/video", download=False)
    except DownloadError as exc:
        return exc
    raise AssertionError("no error")


class ClassifyTest(unittest.TestCase):
    def test_http_statuses_from_real_yt_dlp_errors(self):
        with StatusServer() as base:
            expected = {400: "blocked", 403: "blocked", 404: "unavailable", 429: "rate_limited", 503: "network"}
            for code, cls in expected.items():
                self.assertEqual(classify(real_http_error(base, code)), (cls, code), code)

    def test_beeg_message(self):
        exc = DownloadError("ERROR: [Beeg] 0882776697976898: Unable to download JSON metadata: "
                            "HTTP Error 400: Bad Request (caused by <HTTPError 400: Bad Request>)")
        self.assertEqual(classify(exc), ("blocked", 400))

    def test_messages(self):
        cases = {
            "login": ExtractorError("Sign in to confirm your age. This video may be inappropriate"),
            "unavailable": ExtractorError("Video unavailable. This video has been removed by the uploader"),
            "geo": GeoRestrictedError("The uploader has not made this video available in your country"),
            "unsupported": UnsupportedError("https://example.com/x"),
            "ffmpeg": PostProcessingError("ffmpeg exited with code 1"),
            "disk": OSError(28, "No space left on device"),
            "network": ExtractorError("Unable to download webpage: The read operation timed out"),
            "extractor": ExtractorError("Unable to extract video data; please report this issue"),
            "unknown": ValueError("something odd"),
        }
        for cls, exc in cases.items():
            self.assertEqual(classify(DownloadError(str(exc), (type(exc), exc, None)))[0], cls, cls)

    def test_stall_and_cancel(self):
        self.assertEqual(classify(Stalled("x"))[0], "network")
        Cancelled = type("Cancelled", (Exception,), {})
        self.assertEqual(classify(DownloadError("x", (Cancelled, Cancelled(), None)))[0], "cancelled")


class LadderTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.cfg = {"auto_update": True, "auto_cookies": True, "cookies_browser": "auto"}
        self.rec = Recovery(Path(self.tmp.name), read_json, write_json, lambda: self.cfg)
        self.rec._impersonate_ok = True
        self.rec.cookie_browser = lambda: "firefox"
        self.updates = 0

        def fake_update(generation):
            self.updates += 1
            self.rec.generation += 1
            return True
        self.rec.auto_update = fake_update
        self.events = []

    def tearDown(self):
        self.tmp.cleanup()

    def run_rec(self, url, attempt, **kw):
        return self.rec.run(url, attempt, on_event=lambda k, **d: self.events.append((k, d)),
                            sleep=lambda s: None, **kw)

    def test_blocked_then_impersonation_and_memory(self):
        calls = []

        def attempt(extra):
            calls.append(set(extra))
            if "impersonate" not in extra:
                raise DownloadError("HTTP Error 403: Forbidden")
            return "ok"
        result, strat, attempts = self.run_rec("https://www.site.com/v/1", attempt)
        self.assertEqual((result, strat.labels(), len(attempts)), ("ok", ["impersonate"], 1))
        self.assertEqual(self.rec.sites["site.com"]["impersonate"], True)
        calls.clear()
        self.run_rec("https://site.com/v/2", attempt)          # remembered: first try already uses it
        self.assertEqual(len(calls), 1)

    def test_full_ladder_then_fail(self):
        def attempt(extra):
            raise DownloadError("ERROR: [Beeg] 1: Unable to download JSON metadata: HTTP Error 400: Bad Request")
        with self.assertRaises(RecoveryFailed) as ctx:
            self.run_rec("https://beeg.com/-0882776697976898", attempt)
        steps = [a["steps"] for a in ctx.exception.attempts]
        self.assertEqual(steps, [[], ["impersonate"], ["impersonate", "cookies:firefox"],
                                 ["impersonate", "cookies:firefox"],                  # after the update
                                 ["impersonate", "cookies:firefox", "generic"]])
        self.assertEqual((ctx.exception.cls, ctx.exception.status, self.updates), ("blocked", 400, 1))
        self.assertNotIn("beeg.com", self.rec.sites)

    def test_login_goes_straight_to_cookies(self):
        def attempt(extra):
            if "cookiesfrombrowser" not in extra:
                raise DownloadError("Sign in to confirm you're not a bot")
            return "ok"
        _, strat, _ = self.run_rec("https://x.org/a", attempt)
        self.assertEqual(strat.labels(), ["cookies:firefox"])

    def test_cookies_disabled(self):
        self.cfg["auto_cookies"] = False

        def attempt(extra):
            self.assertNotIn("cookiesfrombrowser", extra)
            raise DownloadError("Sign in to confirm your age")
        with self.assertRaises(RecoveryFailed) as ctx:
            self.run_rec("https://x.org/a", attempt)
        self.assertEqual(ctx.exception.cls, "login")

    def test_extractor_error_updates_first(self):
        def attempt(extra):
            if not self.updates:
                raise DownloadError("Unable to extract video data")
            return "ok"
        _, strat, attempts = self.run_rec("https://x.org/a", attempt)
        self.assertEqual((self.updates, strat.labels(), len(attempts)), (1, [], 1))

    def test_auto_update_off(self):
        self.cfg["auto_update"] = False
        self.rec._impersonate_ok = False

        def attempt(extra):
            raise DownloadError("Unable to extract video data")
        with self.assertRaises(RecoveryFailed):
            self.run_rec("https://x.org/a", attempt)
        self.assertEqual(self.updates, 0)

    def test_final_errors_stop_at_once(self):
        for msg in ("Video unavailable", "HTTP Error 404: Not Found", "Unsupported URL: x"):
            n = []

            def attempt(extra):
                n.append(1)
                raise DownloadError(msg)
            with self.assertRaises(RecoveryFailed):
                self.run_rec("https://x.org/a", attempt)
            self.assertEqual(len(n), 1, msg)

    def test_network_retries_then_succeeds(self):
        n = []

        def attempt(extra):
            n.append(1)
            if len(n) < 3:
                raise DownloadError("The read operation timed out")
            return "ok"
        _, strat, _ = self.run_rec("https://x.org/a", attempt)
        self.assertEqual((len(n), strat.labels()), (3, []))
        self.assertEqual([d["seconds"] for k, d in self.events if k == "wait"], list(recovery.NETWORK_BACKOFF))

    def test_network_gives_up(self):
        def attempt(extra):
            raise DownloadError("Connection reset by peer")
        with self.assertRaises(RecoveryFailed) as ctx:
            self.run_rec("https://x.org/a", attempt)
        self.assertEqual((ctx.exception.cls, len(ctx.exception.attempts)), ("network", 3))

    def test_cancel_during_wait(self):
        flag = {"c": False}

        def attempt(extra):
            flag["c"] = True
            raise DownloadError("timed out")
        with self.assertRaises(RecoveryFailed) as ctx:
            self.run_rec("https://x.org/a", attempt, cancelled=lambda: flag["c"])
        self.assertEqual(ctx.exception.cls, "cancelled")

    def test_generic_not_remembered(self):
        self.rec._impersonate_ok = False
        self.cfg["auto_cookies"] = self.cfg["auto_update"] = False

        def attempt(extra):
            if "force_generic_extractor" not in extra:
                raise DownloadError("[SomeSite] 1: HTTP Error 403: Forbidden")
            return "ok"
        _, strat, _ = self.run_rec("https://x.org/a", attempt)
        self.assertEqual(strat.labels(), ["generic"])
        self.assertNotIn("x.org", self.rec.sites)

    def test_generic_failure_reports_the_site_error(self):
        self.rec._impersonate_ok = False
        self.cfg["auto_cookies"] = self.cfg["auto_update"] = False

        def attempt(extra):
            if "force_generic_extractor" in extra:
                raise DownloadError("Unsupported URL: https://x.org/a")
            raise DownloadError("[XOrg] a: No video formats found")
        with self.assertRaises(RecoveryFailed) as ctx:
            self.run_rec("https://x.org/a", attempt)
        self.assertEqual((ctx.exception.cls, len(ctx.exception.attempts)), ("extractor", 2))
        self.assertIn("No video formats", str(ctx.exception.original))

    def test_generic_skipped_when_generic_failed(self):
        self.rec._impersonate_ok = False
        self.cfg["auto_cookies"] = self.cfg["auto_update"] = False
        n = []

        def attempt(extra):
            n.append(1)
            raise DownloadError("[generic] video: Unable to download webpage: HTTP Error 403: Forbidden")
        with self.assertRaises(RecoveryFailed):
            self.run_rec("https://x.org/a", attempt)
        self.assertEqual(len(n), 1)


class ReloadTest(unittest.TestCase):
    def test_reload_does_not_double_wrap_urllib3(self):
        import urllib3.util.url as uurl
        with tempfile.TemporaryDirectory() as tmp:
            rec = Recovery(Path(tmp), read_json, write_json, lambda: {})
            for _ in range(2):
                self.assertTrue(rec.reload())
                recovery.ytdlp().YoutubeDL({"quiet": True}).close()   # loads the request handlers
            pat = uurl._PERCENT_RE
            self.assertNotEqual(type(getattr(pat, "re", None)).__name__, "Urllib3PercentREOverride")
            self.assertEqual(pat.sub("", "a%2Fb"), "ab")

    def test_clean_message(self):
        self.assertEqual(recovery.clean_message(ValueError("\x1b[0;31mERROR:\x1b[0m [X] boom")), "[X] boom")


def traverse_url(info):
    entry = (info.get("entries") or [info])[0]
    return entry.get("url") or entry["formats"][0]["url"]


class GenericTest(unittest.TestCase):
    def test_generic_really_used(self):
        """extract_info ignores the force_generic_extractor option; recovery.extract must not."""
        from yt_dlp.extractor.common import InfoExtractor
        page = '<html><head><title>T</title></head><body><video src="https://cdn.example/a.mp4"></video></body></html>'
        ydl = recovery.ytdlp().YoutubeDL({"quiet": True, "force_generic_extractor": True})
        with mock.patch.object(InfoExtractor, "_request_webpage") as rw, \
             mock.patch.object(InfoExtractor, "_webpage_read_content", lambda *a, **k: page):
            rw.return_value = mock.MagicMock(url="https://beeg.com/-0882776697976898",
                                             headers={"Content-Type": "text/html"})
            rw.return_value.read.return_value = page.encode()
            info = recovery.extract(ydl, "https://beeg.com/-0882776697976898", False, Strategy(generic=True).opts())
        self.assertIn(info["extractor"], ("generic", "html5"))   # not Beeg
        self.assertEqual(traverse_url(info), "https://cdn.example/a.mp4")


class UpdateThrottleTest(unittest.TestCase):
    def test_once_a_day(self):
        with tempfile.TemporaryDirectory() as tmp:
            rec = Recovery(Path(tmp), read_json, write_json, lambda: {})
            runs = []
            rec.update = lambda nightly=True, full=False: runs.append(1) or {"ok": True}
            self.assertFalse(rec.auto_update(rec.generation))     # version unchanged -> nothing new
            self.assertFalse(rec.auto_update(rec.generation))     # throttled
            self.assertEqual(len(runs), 1)
            self.assertTrue(rec.auto_update(rec.generation - 1))  # someone else already updated


class BeegFixTest(unittest.TestCase):
    def test_leading_zeros_stripped_and_title(self):
        from yt_dlp.extractor.common import InfoExtractor
        ydl = yt_dlp.YoutubeDL({"quiet": True})
        ie = ydl.get_info_extractor("Beeg")
        self.assertEqual(type(ie).__name__, "BeegFixIE")
        urls = []
        video = {"fc_facts": [{"id": 5, "fc_created": "2024-03-01"}],
                 "file": {"fl_duration": 60, "hls_resources": {"fl_cdn_720": "a.m3u8"},
                          "data": [{"cd_column": "sf_name", "cd_value": "Title"}]}, "tags": []}
        with mock.patch.object(InfoExtractor, "_download_json", lambda self, u, *a, **k: urls.append(u) or video), \
             mock.patch.object(InfoExtractor, "_download_webpage", lambda *a, **k: ""), \
             mock.patch.object(InfoExtractor, "_extract_m3u8_formats", lambda self, u, *a, **k: [{"url": u}]):
            info = ie.extract("https://beeg.com/-0882776697976898")
        self.assertEqual(urls, ["https://store.externulls.com/facts/file/882776697976898"])
        self.assertEqual((info["title"], info["formats"][0]["height"]), ("Title", 720))


    def test_no_streams_is_a_clear_extractor_error(self):
        from yt_dlp.extractor.common import InfoExtractor
        ie = yt_dlp.YoutubeDL({"quiet": True}).get_info_extractor("Beeg")
        seen = {}
        video = {"fc_facts": [{"id": 5}], "file": {"fl_duration": 832, "data": []}, "tags": []}

        def dj(self, u, *a, **k):
            seen.update(k.get("headers") or {})
            return video
        with mock.patch.object(InfoExtractor, "_download_json", dj), \
             mock.patch.object(InfoExtractor, "_download_webpage", lambda *a, **k: ""):
            with self.assertRaises(ExtractorError) as ctx:
                ie.extract("https://beeg.com/-0882776697976898")
        self.assertEqual(seen.get("Origin"), "https://beeg.com")
        self.assertEqual(classify(DownloadError(str(ctx.exception), (ExtractorError, ctx.exception, None)))[0], "extractor")


if __name__ == "__main__":
    unittest.main()
