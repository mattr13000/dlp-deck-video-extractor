"""Library scans and thumbnail caching use isolated media fixtures."""
import json
import os
import shutil
import stat
import subprocess
from contextlib import nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase, skipUnless
from unittest.mock import call, patch


class LibraryTests(TestCase):
    def test_old_preview_is_regenerated_with_dimensions(self):
        from dlp_deck.library import cache, scan
        with TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / "clip.mp4"
            path.touch()
            key = cache.version(path, path.stat())
            cached = root / (key + ".json")
            cached.write_text(json.dumps({"duration": 12, "image": None}))
            with patch.object(cache, "CACHE_DIR", root), patch.object(
                    cache, "_generate", return_value=(12, b"frame", (1920, 804))) as generate:
                self.assertEqual(cache.thumbnail(path), b"frame")
                self.assertEqual(cache.thumbnail(path), b"frame")
                generate.assert_called_once_with(path)
            item, = scan(root)
            self.assertEqual((item["duration"], item["width"], item["height"]), (12, 1920, 804))

    def test_old_preview_survives_probe_failures_and_recovers(self):
        from dlp_deck.library import cache, scan
        failures = {
            "locked": OSError("locked"),
            "missing": None,
            "timeout": subprocess.TimeoutExpired("ffprobe", 10),
        }
        for reason, failure in failures.items():
            with self.subTest(reason=reason), TemporaryDirectory() as folder:
                root = Path(folder)
                path = root / "clip.mp4"
                path.touch()
                key = cache.version(path, path.stat())
                target = root / (key + ".json")
                target.write_text(json.dumps({"duration": 12, "image": "ZnJhbWU="}))
                result = SimpleNamespace(stdout=b'{"streams":[{"codec_type":"video","width":1920,"height":804}]}')
                with patch.object(cache, "CACHE_DIR", root), patch.object(
                    cache.time, "time", return_value=100
                ) as clock, patch.object(cache.shutil, "which", return_value=None if failure is None else "ffprobe"
                ) as which, patch.object(cache.subprocess, "run", side_effect=failure) as run:
                    self.assertEqual(cache.thumbnail(path), b"frame")
                    self.assertEqual(cache.thumbnail(path), b"frame")
                    self.assertEqual(which.call_count, 1)
                    self.assertEqual(run.call_count, int(failure is not None))
                    self.assertEqual(scan(root)[0]["duration"], 12)
                    self.assertEqual(json.loads(target.read_text())["image"], "ZnJhbWU=")
                    clock.return_value += cache.UPGRADE_RETRY_SECONDS
                    self.assertTrue(scan(root)[0]["preview_retry"])
                    which.return_value = "ffprobe"
                    run.side_effect = None
                    run.return_value = result
                    self.assertEqual(cache.thumbnail(path), b"frame")
                    self.assertEqual(cache.thumbnail(path), b"frame")
                    self.assertEqual(which.call_args_list, [call("ffprobe"), call("ffprobe")])
                    item, = scan(root)
                    self.assertEqual((item["duration"], item["width"], item["height"]), (12, 1920, 804))
                    self.assertFalse(item["preview_retry"])

    def test_scan_filters_and_lists_nested_media(self):
        from dlp_deck.library import scan
        with TemporaryDirectory() as folder:
            root = Path(folder)
            for name in ("nested/clip.mp4", ".dlp-deck-tmp/partial.mp4", "notes.txt", "song.mp3"):
                path = root / name
                path.parent.mkdir(exist_ok=True)
                path.touch()
            with patch("subprocess.run", side_effect=AssertionError("scan ran a media tool")):
                items = scan(root)
            self.assertEqual({(item["name"], item["kind"]) for item in items},
                             {("clip.mp4", "video"), ("song.mp3", "audio")})

    def test_missing_folder_is_distinct_from_empty(self):
        from dlp_deck.core.errors import AppError
        from dlp_deck.library import scan
        with TemporaryDirectory() as folder:
            self.assertEqual(scan(Path(folder)), [])
            with self.assertRaises(AppError):
                scan(Path(folder) / "missing")

    def test_failed_thumbnail_is_cached_until_file_changes(self):
        from dlp_deck.library import cache
        with TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / "broken.mp4"
            path.touch()
            with patch.object(cache, "CACHE_DIR", root / "cache"), patch.object(
                    cache, "_generate", return_value=(None, None, (None, None))) as generate:
                self.assertIsNone(cache.thumbnail(path))
                self.assertIsNone(cache.thumbnail(path))
                self.assertEqual(generate.call_count, 1)
                path.write_bytes(b"changed")
                self.assertIsNone(cache.thumbnail(path))
                self.assertEqual(generate.call_count, 2)

    def test_thumbnail_rejects_outside_and_non_media_files(self):
        from dlp_deck.core.errors import AppError
        from dlp_deck.core.state import STATE
        from dlp_deck.web import handler
        with TemporaryDirectory() as folder:
            root = Path(folder)
            output = root / "output"
            output.mkdir()
            outside = root / "outside.mp4"
            inside = output / "notes.txt"
            outside.touch()
            inside.touch()
            with patch.dict(STATE.config, {"output_dir": str(output)}), patch.object(
                    handler.cache, "thumbnail") as thumbnail:
                for path in (outside, inside):
                    with self.subTest(path=path), self.assertRaises(AppError) as error:
                        handler.Handler._send_thumbnail(None, {"path": [str(path)]})
                    self.assertEqual(error.exception.status, 404)
                thumbnail.assert_not_called()

    def test_scan_skips_links_but_keeps_cloud_files(self):
        from dlp_deck.library import scan
        with TemporaryDirectory() as folder:
            root, outside = Path(folder) / "output", Path(folder) / "outside"
            for path in (root, outside):
                path.mkdir()
                (path / f"{path.name}.mp4").touch()
            if os.name == "nt":
                import _winapi
                _winapi.CreateJunction(str(outside), str(root / "link"))
            else:
                (root / "link").symlink_to(outside, target_is_directory=True)
                (root / "link.mp4").symlink_to(outside / "outside.mp4")
            self.assertEqual([item["name"] for item in scan(root)], ["output.mp4"])

            real_scandir = os.scandir

            def cloud_scandir(path):   # OneDrive marks its files with a reparse point that is not a link
                entries = []
                with real_scandir(path) as found:
                    for entry in found:
                        info = entry.stat(follow_symlinks=False)
                        cloud = SimpleNamespace(
                            st_mode=info.st_mode, st_size=info.st_size, st_mtime=info.st_mtime,
                            st_mtime_ns=info.st_mtime_ns, st_reparse_tag=0x9000001A,
                            st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
                        entries.append(SimpleNamespace(name=entry.name, path=entry.path,
                                                       stat=lambda follow_symlinks, info=cloud: info))
                return nullcontext(entries)

            with patch("dlp_deck.library.os.scandir", cloud_scandir):
                self.assertEqual([item["name"] for item in scan(outside)], ["outside.mp4"])

    def test_newest_files_come_first(self):
        from dlp_deck.library import scan
        with TemporaryDirectory() as folder:
            for name, modified in (("old.mp4", 1000), ("new.mp3", 3000), ("middle.mkv", 2000)):
                (Path(folder) / name).touch()
                os.utime(Path(folder) / name, (modified, modified))
            self.assertEqual([item["name"] for item in scan(Path(folder))], ["new.mp3", "middle.mkv", "old.mp4"])

    def test_tool_timeout_gives_no_preview(self):
        from dlp_deck.library import cache
        timeout = subprocess.TimeoutExpired("ffmpeg", 1)
        with patch.object(cache.shutil, "which", return_value="ffmpeg"), \
             patch.object(cache.subprocess, "run", side_effect=timeout):
            self.assertEqual(cache._generate(Path("clip.mp4")), (None, None, (None, None)))

    @skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg not installed")
    def test_preview_prefers_the_cover_then_a_later_frame(self):
        from dlp_deck.library import cache

        def color(image):
            pixel = ffmpeg("-i", "pipe:0", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
                           stdin=image)
            return max(range(3), key=lambda channel: pixel[channel]), max(pixel) > 60

        def ffmpeg(*args, stdin=None):
            return subprocess.run(["ffmpeg", "-v", "error", "-y", *args], input=stdin, check=True,
                                  stdout=subprocess.PIPE).stdout

        with TemporaryDirectory() as folder:
            plain, cover, covered = (str(Path(folder) / name) for name in ("-plain.mp4", "cover.png", "covered.mp4"))
            # a black intro, then blue
            ffmpeg("-f", "lavfi", "-i", "color=black:s=64x36:d=0.2:r=10", "-f", "lavfi", "-i",
                   "color=blue:s=64x36:d=3.8:r=10", "-filter_complex", "[0][1]concat=n=2", plain)
            ffmpeg("-f", "lavfi", "-i", "color=red:s=32x18", "-frames:v", "1", cover)
            ffmpeg("-i", plain, "-i", cover, "-map", "0", "-map", "1", "-c:v:0", "copy", "-c:v:1", "png",
                   "-disposition:v:1", "attached_pic", covered)
            seconds, frame, dimensions = cache._generate(Path(plain))
            self.assertAlmostEqual(seconds, 4, delta=0.2)
            self.assertEqual(dimensions, (64, 36))
            self.assertEqual(color(frame), (2, True))
            _, frame, dimensions = cache._generate(Path(covered))
            self.assertEqual(color(frame), (0, True))
            self.assertEqual(dimensions, (64, 36))
