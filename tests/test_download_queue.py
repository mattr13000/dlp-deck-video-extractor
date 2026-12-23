"""Deterministic download queue races with isolated storage and no network."""
import importlib
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch


class LockGate:
    def __init__(self, lock, name, *, before):
        self.lock = lock
        self.name = name
        self.before = before
        self.reached = threading.Event()
        self.proceed = threading.Event()
        self.depth = threading.local()

    def pause(self):
        if threading.current_thread().name == self.name and not self.reached.is_set():
            self.reached.set()
            if not self.proceed.wait(5):
                raise TimeoutError("Queue race did not complete")

    def __enter__(self):
        depth = getattr(self.depth, "value", 0)
        if self.before and not depth:
            self.pause()
        self.lock.acquire()
        self.depth.value = depth + 1

    def __exit__(self, *exc):
        self.lock.release()
        self.depth.value -= 1
        if not self.before and not self.depth.value:
            self.pause()


class DownloadQueueTest(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict("os.environ", {"DLP_DECK_DATA_DIR": str(folder)}))
        self.enterContext(patch.dict(sys.modules))
        for name in list(sys.modules):
            if name == "dlp_deck" or name.startswith("dlp_deck."):
                del sys.modules[name]
        self.actions = importlib.import_module("dlp_deck.downloads.actions")
        self.runner = importlib.import_module("dlp_deck.downloads.runner")
        self.state = self.actions.STATE
        self.state.config["output_dir"] = str(folder / "output")
        self.url = "https://example.test/video"
        self.download = self.enterContext(patch.object(self.runner.RECOVERY, "run"))
        self.download.return_value = ((None, []), Mock(labels=list), None)
        self.enterContext(patch.object(self.runner, "_attempt_fn"))

    def paused_thread(self, gate, target):
        self.enterContext(patch.object(self.state, "lock", gate))
        errors = []

        def run():
            try:
                target()
            except Exception as exc:
                errors.append(exc)

        worker = threading.Thread(target=run, name=gate.name, daemon=True)
        worker.start()
        self.addCleanup(self.release_thread, gate, worker)
        self.assertTrue(gate.reached.wait(5))
        return worker, errors

    def release_thread(self, gate, worker):
        gate.proceed.set()
        worker.join(5)
        self.assertFalse(worker.is_alive())

    def capture_workers(self):
        queued = []
        threads = self.enterContext(patch.object(self.actions, "threading", wraps=threading))
        threads.Thread.side_effect = lambda *, target, args, daemon: Mock(
            start=lambda: queued.append((target, args))
        )
        return queued

    def test_simultaneous_start_reserves_one_job(self):
        gate = LockGate(self.state.lock, "first-start", before=False)
        request = lambda: self.actions.start_downloads({"url": self.url})
        with patch.object(self.actions, "run_job"):
            worker, errors = self.paused_thread(gate, request)
            try:
                with self.assertRaises(self.actions.AppError) as refused:
                    request()
                self.assertEqual(refused.exception.args[0], "already_running")
            finally:
                self.release_thread(gate, worker)
        self.assertEqual(errors, [])
        self.assertEqual(len(self.state.jobs), 1)

    def test_cancel_at_slot_handoff_prevents_download(self):
        queued = self.capture_workers()
        job = self.actions.create_job(self.url, {"mode": "video"})
        (target, args), = queued
        gate = LockGate(self.state.lock, "slot-handoff", before=True)
        worker, errors = self.paused_thread(gate, lambda: target(*args))
        try:
            self.actions.cancel_job(job)
            self.assertEqual(job["status"], "cancelled")
        finally:
            self.release_thread(gate, worker)
        self.assertEqual(errors, [])
        self.download.assert_not_called()
        self.assertEqual(job["status"], "cancelled")

    def test_cancelled_queued_resume_keeps_partial_and_only_latest_run_downloads(self):
        job = self.actions.new_job(self.url, {"mode": "video"})
        self.state.jobs[job["id"]] = job
        partial = Path(job["_tmp"]) / "video.part"
        partial.parent.mkdir(parents=True)
        partial.write_bytes(b"partial")
        job.update(status="interrupted", temp_bytes=7)
        queued = self.capture_workers()
        self.actions.resume_job(job)
        self.actions.cancel_job(job)
        self.actions.clear_finished()
        self.assertEqual(partial.read_bytes(), b"partial")
        self.actions.resume_job(job)

        for target, args in queued:
            target(*args)
        self.download.assert_called_once()
        self.assertEqual(job["status"], "done")
