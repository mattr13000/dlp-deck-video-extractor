"""Exercise playlist transactions with real, isolated storage."""
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch


class PlaylistTests(unittest.TestCase):
    def setUp(self):
        # The resume tests replace the application modules during discovery's run.
        from dlp_deck import playlists
        from dlp_deck.core.errors import AppError
        from dlp_deck.core.state import STATE
        from dlp_deck.web.handler import Handler
        from dlp_deck.web.routes import post_clear_history, post_rename

        self.playlists = playlists
        self.error = AppError
        self.state = STATE
        self.handler = Handler
        self.list_playlists = playlists.list_playlists
        self.mutate = playlists.mutate
        self.post_rename = post_rename
        self.clear_history = post_clear_history
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.output = self.root / "media"
        self.output.mkdir()
        self.store = self.root / "playlists.json"
        for mock in (
            patch.object(playlists, "PLAYLISTS_FILE", self.store),
            patch.dict(STATE.config, output_dir=str(self.output)),
            patch.object(STATE, "history", []),
            patch.object(STATE, "save_history"),
        ):
            mock.start()
            self.addCleanup(mock.stop)

    def media(self, name):
        path = self.output / name
        path.touch()
        return str(path)

    def create(self, name="Mix", **fields):
        return self.mutate(dict(action="create", name=name, **fields))["id"]

    def test_create_add_reorder_rename_delete(self):
        video, audio = self.media("clip.mp4"), self.media("song.mp3")
        playlist = self.create("  Mix ", path=video)
        self.assertEqual(self.list_playlists()[0]["name"], "Mix")
        with self.assertRaises(self.error):
            self.create("mix")
        with self.assertRaises(self.error):
            self.create(" ")
        self.assertTrue(self.mutate(dict(action="add", id=playlist, path=video))["duplicate"])
        self.mutate(dict(action="add", id=playlist, path=audio))
        self.mutate(dict(action="move", id=playlist, path=audio, target=video))
        self.mutate(dict(action="rename", id=playlist, name="New"))
        self.assertEqual([x["path"] for x in self.list_playlists()[0]["items"]], [audio, video])
        self.mutate(dict(action="delete", id=playlist))
        self.assertEqual(self.list_playlists(), [])
        self.assertTrue(Path(video).is_file())

    def test_missing_returns_and_permission_is_independent(self):
        path = self.media("clip.mp4")
        playlist = self.create(path=path)
        with patch.dict(self.state.config, output_dir=str(self.root / "other")):
            self.assertFalse(self.list_playlists()[0]["items"][0]["available"])
            with self.assertRaises(self.error):
                self.create("Forbidden", path=path)
            handler = Mock()
            self.handler._send_download(handler, {"path": [path]})
            handler._error.assert_called_once_with("file_not_found", 404)
            with self.assertRaises(self.error):
                self.handler._send_thumbnail(handler, {"path": [path]})
            with self.assertRaises(self.error):
                self.post_rename(dict(path=path, name="forbidden"))
        Path(path).unlink()
        self.assertFalse(self.list_playlists()[0]["items"][0]["available"])
        Path(path).touch()
        self.assertTrue(self.list_playlists()[0]["items"][0]["available"])
        Path(path).unlink()
        self.mutate(dict(action="remove", id=playlist, path=path))
        self.assertEqual(self.list_playlists()[0]["items"], [])

    def test_corruption_and_failed_write_preserve_bytes(self):
        self.create()
        original = self.store.read_bytes()
        with patch.object(self.playlists, "write_json", side_effect=OSError):
            with self.assertRaises(self.error):
                self.create("Other")
        self.assertEqual(self.store.read_bytes(), original)
        self.assertEqual(len(self.list_playlists()), 1)
        for damaged in (b"{broken", b"{}", b"[{}]", b"\xff"):
            self.store.write_bytes(damaged)
            with self.assertRaises(self.error):
                self.list_playlists()
            with self.assertRaises(self.error):
                self.create()
            self.assertEqual(self.store.read_bytes(), damaged)
        result = self.post_rename(dict(path=self.media("clip.mp4"), name="changed"))
        self.assertEqual(result["warning"], "playlist_storage")
        self.assertTrue(Path(result["path"]).is_file())

    def test_rename_updates_all_and_history_clear_preserves_playlists(self):
        path = self.media("clip.mp4")
        self.state.history.append({"files": [path]})
        self.create(path=path)
        alternate = str(Path(path).with_name('CLIP.mp4')) if Path(path).with_name('CLIP.mp4').is_file() else path
        self.create("Second", path=alternate)
        renamed = self.post_rename(dict(path=path, name="movie"))["path"]
        self.assertEqual(self.state.history[0]["files"], [renamed])
        self.clear_history({})
        self.assertEqual([p["items"][0]["path"] for p in self.list_playlists()], [renamed, renamed])

    def test_concurrent_adds_and_invalid_requests(self):
        playlist = self.create()
        paths = [self.media(f"{i}.mp3") for i in range(12)]
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(lambda path: self.mutate(dict(action="add", id=playlist, path=path)), paths))
        self.assertEqual({x["path"] for x in self.list_playlists()[0]["items"]}, set(paths))
        for body in ({"action": []}, {"action": "delete", "id": 1},
                     {"action": "add", "id": playlist, "path": "x" * 32768},
                     {"action": "create", "name": 1}):
            with self.assertRaises(self.error):
                self.mutate(body)
