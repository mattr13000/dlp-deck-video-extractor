"""Verify yt-dlp update exclusion without installing anything."""
import subprocess
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from dlp_deck.core.errors import AppError
from dlp_deck.core.i18n import msg
from dlp_deck.recovery import engine, updater
from dlp_deck.recovery.engine import Recovery
from dlp_deck.web import routes


class UpdaterTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.rec = Recovery(Path(directory.name), lambda path, default: default,
                            lambda path, value: None, lambda: {})
        blocked_pip = patch.object(updater.subprocess, "run", side_effect=AssertionError("Unexpected pip call"))
        self.pip = blocked_pip.start()
        self.addCleanup(blocked_pip.stop)

    def test_manual_refuses_while_ytdlp_is_in_use(self):
        with self.rec.gate():
            self.assertIsNone(self.rec.update(full=True))
        self.pip.assert_not_called()

    def test_manual_refuses_while_an_update_is_running(self):
        for automatic in (False, True):
            with self.subTest(automatic=automatic):
                entered = threading.Event()
                release = threading.Event()

                def blocked_pip(*args, **kwargs):
                    if entered.is_set():
                        raise AssertionError("Updates overlapped")
                    entered.set()
                    self.assertTrue(release.wait(10))
                    return subprocess.CompletedProcess(args[0], 1, "", "pip failed")

                self.pip.reset_mock(side_effect=True)
                self.pip.side_effect = blocked_pip
                with ThreadPoolExecutor(max_workers=2) as workers:
                    if automatic:
                        first = workers.submit(self.rec.auto_update, self.rec.generation)
                    else:
                        first = workers.submit(self.rec.update)
                    try:
                        self.assertTrue(entered.wait(5))
                        self.assertIsNone(workers.submit(self.rec.update).result(timeout=5))
                        self.pip.assert_called_once()
                    finally:
                        release.set()
                    first.result(timeout=5)

    def test_gate_waits_until_manual_update_reloads(self):
        pip_entered = threading.Event()
        gate_checked = threading.Event()
        release = threading.Event()
        wait_for = self.rec._cond.wait_for

        def blocked_pip(cmd, **kwargs):
            pip_entered.set()
            self.assertTrue(release.wait(10))
            return subprocess.CompletedProcess(cmd, 0, "", "")

        def observe_gate(predicate, *args, **kwargs):
            try:
                self.assertFalse(predicate())
            finally:
                gate_checked.set()
            return wait_for(predicate, *args, **kwargs)

        def reload():
            self.rec.generation += 1
            return True

        def download():
            with self.rec.gate():
                return self.rec.generation

        self.pip.side_effect = blocked_pip
        with patch.object(self.rec, "reload", side_effect=reload), \
             patch.object(updater, "ytdlp_version", return_value="old"), \
             patch.object(updater.importlib.metadata, "version", return_value="new"), \
             patch.object(self.rec._cond, "wait_for", side_effect=observe_gate), \
             ThreadPoolExecutor(max_workers=2) as workers:
            manual = workers.submit(self.rec.update)
            try:
                self.assertTrue(pip_entered.wait(5))
                gated = workers.submit(download)
                self.assertTrue(gate_checked.wait(5))
            finally:
                release.set()
            self.assertTrue(manual.result(timeout=5)["reloaded"])
            self.assertEqual(gated.result(timeout=5), 1)

    def test_failed_pip_releases_manual_guard(self):
        self.pip.side_effect = OSError("pip failed")
        self.assertFalse(self.rec.update()["ok"])
        with patch.object(self.rec._cond, "wait_for", side_effect=lambda predicate: self.assertTrue(predicate())):
            with self.rec.gate():
                self.assertIsNone(self.rec.update())
        self.assertFalse(self.rec.update()["ok"])
        self.assertEqual(self.pip.call_count, 2)

    def test_busy_message_is_localized(self):
        self.assertEqual(msg("ytdlp_busy", "en"),
                         "yt-dlp is in use or already updating. Try again when it is idle.")
        self.assertEqual(msg("ytdlp_busy", "fr"),
                         "yt-dlp est en cours d’utilisation ou de mise à jour. Réessayez quand il sera disponible.")

    def test_unexpected_failure_reopens_the_gate(self):
        self.pip.side_effect = RuntimeError("unexpected")
        for update in (self.rec.update, lambda: self.rec.auto_update(self.rec.generation)):
            with self.assertRaises(RuntimeError):
                update()
            self.assertFalse(self.rec._updating)
            with self.rec.gate():
                pass

    def test_gate_stays_closed_during_pip_and_reload(self):
        for update in (self.rec.update, lambda: self.rec.auto_update(self.rec.generation)):
            closed = []

            def pip(cmd, **kwargs):
                closed.append(self.rec._updating)
                return subprocess.CompletedProcess(cmd, 0, "", "")

            def reload():
                closed.append(self.rec._updating)
                return True

            self.pip.side_effect = pip
            with patch.object(self.rec, "reload", side_effect=reload), \
                 patch.object(updater, "ytdlp_version", return_value="old"), \
                 patch.object(updater.importlib.metadata, "version", return_value="new"):
                update()
            self.assertEqual(closed, [True, True])

    def test_attempt_builds_its_options_with_the_updated_package(self):
        built_inside = []
        strategy = Mock(cookies=None, labels=list)
        strategy.opts.side_effect = lambda: built_inside.append(self.rec._active) or {}
        with patch.object(self.rec, "remembered", return_value=strategy), patch.object(self.rec, "remember"):
            self.rec.run("https://example.test/video", lambda extra: "ok")
        self.assertEqual(built_inside, [1])

    def test_recovery_checks_count_as_use_of_ytdlp(self):
        for cls, method in (("blocked", "impersonate_available"), ("login", "cookie_browser")):
            refused = []
            with self.subTest(method=method), \
                 patch.dict(engine.FIXES_BY_CLASS, {cls: ("impersonate",) if "imp" in method else ("cookies",)}), \
                 patch.object(self.rec, method, side_effect=lambda: refused.append(self.rec.update()) or False):
                strategy = Mock(cookies=None, impersonate=False)
                self.rec._next_step(cls, strategy, set(), 0, lambda *a, **k: None, Exception("refused"))
                self.assertEqual(refused, [None])
        self.pip.assert_not_called()

    def test_busy_update_answers_409(self):
        with patch.object(routes.RECOVERY, "update", return_value=None):
            with self.assertRaises(AppError) as refused:
                routes.post_update({})
        self.assertEqual((refused.exception.key, refused.exception.status), ("ytdlp_busy", 409))
