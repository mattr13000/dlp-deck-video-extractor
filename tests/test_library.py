"""Library scans and thumbnail caching use isolated media fixtures."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch


class LibraryTests(TestCase):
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
                    cache, "_generate", return_value=(None, None)) as generate:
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
