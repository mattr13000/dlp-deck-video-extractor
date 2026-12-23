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
            patch("dlp_deck.core.state.HISTORY_FILE", self.root / "history.json"),
        ):
            mock.start()
            self.addCleanup(mock.stop)

    def media(self, name):
        path = self.output / name
        path.touch()
        return str(path)

    def create(self, name="Mix", **fields):
        return self.mutate(dict(action="create", name=name, **fields))["id"]

    def download(self, info, *, url="https://example.test/list", playlist=True,
                 job=None, cancelled=False, failed=False, partial=False):
        from dlp_deck.downloads import runner
        from dlp_deck.downloads.job import new_job

        job = job or new_job(url, {"mode": "video", "playlist": playlist})
        if partial:
            job["log"].append({"level": "error", "attempt": 1})
        result = Mock(labels=list)

        def recover(*args, **kwargs):
            if cancelled:
                job["_cancel"].set()
            if failed:
                raise OSError("Download failed")
            return (info, runner.collect_files(info)), result, None

        with patch.dict(self.state.jobs, {job["id"]: job}), patch.object(runner, "_prepare"), \
                patch.object(runner, "drop_pending"), patch.object(runner, "temp_size", return_value=0), \
                patch.object(runner.RECOVERY, "run", side_effect=recover):
            runner.run_job(job, job["_cancel"])
        return job

    @staticmethod
    def source(*paths, title="Source", source_id="source"):
        return {"_type": "playlist", "title": title, "extractor_key": "Fake",
                "id": source_id, "entries": [
                    {"requested_downloads": [{"filepath": path}]} if path else None for path in paths
                ]}

    def test_download_imports_nested_successes_after_history_and_allows_edits(self):
        first = self.root / "outside.mp4"
        first.write_bytes(b"media")
        second = self.media("second.mp3")
        info = self.source(title=" Source ")
        info["entries"] = [self.source(str(first), None, second),
                           self.source(second, self.media("sidecar.jpg"), str(self.root / "missing.mp4"))]
        with patch.object(self.state, "known_files", side_effect=lambda: {
                path for item in self.state.history for path in item["files"]}):
            job = self.download(info, partial=True)
        self.assertEqual(job["error_code"], "partial_fail")
        item, = self.list_playlists()
        self.assertEqual(item["name"], "Source")
        self.assertEqual(item["items"], [{"path": path, "available": True} for path in (str(first), second)])
        self.mutate(dict(action="move", id=item["id"], path=second, target=str(first)))
        self.mutate(dict(action="rename", id=item["id"], name="My mix"))
        third = self.media("third.mp4")
        self.download(self.source(str(first), third, second), url="https://example.test/another-url")
        updated, = self.list_playlists()
        self.assertEqual(updated["id"], item["id"])
        self.assertEqual(updated["name"], "My mix")
        self.assertEqual([entry["path"] for entry in updated["items"]], [second, str(first), third])
        self.mutate(dict(action="delete", id=item["id"]))
        self.assertEqual(first.read_bytes(), b"media")
        self.download(info)
        self.assertNotEqual(self.list_playlists()[0]["id"], item["id"])

    def test_download_collision_batch_and_unchecked_playlist(self):
        from dlp_deck.downloads import actions

        first, second = self.media("one.mp4"), self.media("two.mp4")
        first_video = self.source(first)["entries"][0]
        second_video = self.source(second)["entries"][0]
        with patch.dict(self.state.jobs), patch.object(actions.threading, "Thread"):
            batch = actions.start_downloads({"urls": ["https://example.test/one", "https://example.test/two"],
                                             "playlist": True})
            for record, info in zip(batch["jobs"], (first_video, second_video)):
                self.download(info, job=actions.get_job(record["id"]))
        self.download(self.source(first), playlist=False)
        self.assertEqual(self.list_playlists(), [])
        self.create("a" * 120)
        self.create("A" * 116 + " (2)")
        with patch.dict(self.state.jobs), patch.object(actions.threading, "Thread"):
            batch = actions.start_downloads({"urls": ["https://example.test/video", "https://example.test/list"],
                                             "playlist": True})
            video, playlist = (actions.get_job(record["id"]) for record in batch["jobs"])
            self.download(first_video, job=video)
            self.download(self.source(second, title="\x00" + "A" * 121 + "\ud800"), job=playlist)
        self.assertEqual(len(self.list_playlists()), 3)
        created = self.list_playlists()[-1]
        self.assertEqual(created["name"], "A" * 116 + " (3)")
        self.assertEqual(created["items"], [{"path": second, "available": True}])
        for action in ("create", "rename"):
            body = dict(action=action, name="Injected", source=["Fake", "source"])
            if action == "rename":
                body["id"] = created["id"]
            with self.assertRaises(self.error):
                self.mutate(body)

    def test_repeat_download_recognizes_items_whose_file_name_changed(self):
        def source(**names):
            info = self.source()
            info["entries"] = [{"id": key, "requested_downloads": [{"filepath": self.media(name)}]}
                               for key, name in names.items()]
            return info

        def names():
            return [Path(entry["path"]).name for entry in self.list_playlists()[0]["items"]]

        # File names start with the position in the source, which moves when items are inserted.
        self.download(source(a="1 - a.mp4", b="2 - b.mp4", c="3 - c.mp4"))
        self.post_rename(dict(path=str(self.output / "1 - a.mp4"), name="Mine"))
        self.download(source(new="1 - new.mp4", a="2 - a.mp4", b="3 - b.mp4", c="4 - c.mp4"))
        self.assertEqual(names(), ["Mine.mp4", "2 - b.mp4", "3 - c.mp4", "1 - new.mp4"])
        # A missing entry is repaired in place; one the user removed is not new and stays out.
        (self.output / "2 - b.mp4").unlink()
        self.mutate(dict(action="remove", id=self.list_playlists()[0]["id"], path=str(self.output / "3 - c.mp4")))
        self.download(source(new="1 - new.mp4", a="2 - a.mp4", b="3 - b.mp4", c="4 - c.mp4"))
        self.assertEqual(names(), ["Mine.mp4", "3 - b.mp4", "1 - new.mp4"])

    def test_sources_sharing_an_extractor_id_stay_apart(self):
        # Generic ids are the end of the address; every tab of a channel has the channel's id.
        cases = (dict(extractor_key="Generic", id="videos"),
                 dict(extractor_key="YoutubeTab", id="UC1", channel_id="UC1"))
        for number, fields in enumerate(cases):
            for site in ("one", "two"):
                url = f"https://{site}.test/{number}/videos"
                info = {**self.source(self.media(f"{site}{number}.mp4")), **fields, "webpage_url": url}
                self.download(info, url=url)
                self.download(info, url=url)
        self.assertEqual([len(p["items"]) for p in self.list_playlists()], [1, 1, 1, 1])

    def test_cancelled_and_failed_download_can_resume(self):
        from dlp_deck.downloads import actions

        first, second = self.media("finished.mp4"), self.media("resumed.mp4")
        for cancelled in (True, False):
            with self.subTest(cancelled=cancelled):
                info = self.source(first, second, source_id=str(cancelled))
                job = self.download(info, cancelled=cancelled, failed=not cancelled)
                self.assertEqual(job["status"], "cancelled" if cancelled else "error")
                count = len(self.list_playlists())
                with patch.dict(self.state.jobs, {job["id"]: job}), patch.object(actions.threading, "Thread"):
                    actions.resume_job(job)
                self.assertEqual(self.download(info, job=job)["status"], "done")
                self.assertEqual(len(self.list_playlists()), count + 1)
                self.assertEqual([entry["path"] for entry in self.list_playlists()[-1]["items"]], [first, second])

    def test_playlist_save_failure_preserves_success_and_partial_notice(self):
        path = self.media("clip.mp4")
        for contents, failure in ((b"{broken", None), (b"[]", OSError("disk full"))):
            self.store.write_bytes(contents)
            with patch.object(self.playlists, "write_json", side_effect=failure):
                job = self.download(self.source(path), partial=True)
            self.assertEqual(job["status"], "done")
            self.assertEqual(job["error_code"], "partial_fail")
            self.assertIn("playlist_import_failed", job.get("warning", ""))
            self.assertEqual(self.state.history[0]["id"], job["id"])
            self.assertEqual(self.store.read_bytes(), contents)

    def test_concurrent_imports_keep_both_sources_and_use_url_fallback(self):
        first, second = self.media("one.mp4"), self.media("two.mp4")
        urls = ["https://example.test/one", "https://example.test/two"]
        info = {"_type": "playlist", "title": "\x00\ud800 "}
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = [pool.submit(self.playlists.import_download, info, url, [path])
                       for url, path in zip(urls, (first, second))]
            for result in results:
                result.result()
        self.playlists.import_download(info, urls[0], [first, second])
        playlists = self.list_playlists()
        self.assertEqual({p["name"] for p in playlists}, {"Playlist", "Playlist (2)"})
        self.assertIn([first, second], [[entry["path"] for entry in p["items"]] for p in playlists])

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

    def test_delete_moves_to_trash_and_leaves_playlists(self):
        from dlp_deck.files import delete
        from dlp_deck.web.routes import post_delete

        path, other = self.media("clip.mp4"), self.media("song.mp3")
        playlist = self.create(path=path)
        self.mutate(dict(action="add", id=playlist, path=other))
        with patch.object(delete, "move_to_trash", side_effect=OSError):
            with self.assertRaises(self.error):
                post_delete({"path": path})
        self.assertEqual(len(self.list_playlists()[0]["items"]), 2)
        outside = self.root / "private.txt"
        outside.touch()
        with patch.object(delete, "move_to_trash", side_effect=lambda p: p.unlink()) as trash:
            for refused in (str(outside), str(self.output), str(self.output / "none.mp4"), "", "clip.mp4"):
                with self.assertRaises(self.error):
                    post_delete({"path": refused})
            trash.assert_not_called()
            with patch.dict(self.state.jobs, {"1": {"files": [path, other]}}):
                self.assertEqual(post_delete({"path": path}), {"ok": True})
                self.assertEqual(self.state.jobs["1"]["files"], [other])
            self.assertEqual([x["path"] for x in self.list_playlists()[0]["items"]], [other])
            self.store.write_bytes(b"{broken")
            self.assertEqual(post_delete({"path": other}), {"ok": True, "warning": "playlist_storage"})
        self.assertEqual(self.store.read_bytes(), b"{broken")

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
