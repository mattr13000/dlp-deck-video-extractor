"""yt-dlp update (pip) and hot reload while the server keeps running.

A reload only happens when no yt-dlp call is in flight: every attempt goes through gate(),
which counts the active calls and waits while an update runs.
"""
from __future__ import annotations

import importlib
import importlib.metadata
import subprocess
import sys
import time
from contextlib import contextmanager

from dlp_deck.core.settings import OS_KEY
from dlp_deck.recovery.plan import UPDATE_IDLE_TIMEOUT, UPDATE_INTERVAL
from dlp_deck.recovery.ytdlp_loader import unwrap_import_patches, ytdlp_version


class YtdlpUpdater:
    """Mixin of Recovery. Uses self.generation, self._cond, self._active, self._updating,
    self._update_lock, self._impersonate_ok, self.update_file, self._read, self._write."""

    def last_auto_update(self) -> float:
        return float(self._read(self.update_file, {}).get("last_auto") or 0)

    def update(self, nightly: bool = True, full: bool = False) -> dict | None:
        """Run a manual update, or return None immediately if yt-dlp is busy."""
        if not self._update_lock.acquire(blocking=False):
            return None
        try:
            with self._cond:
                if self._active:
                    return None
                self._updating = True
            try:
                return self._upgrade(nightly, full)
            finally:
                self._finish_update()
        finally:
            self._update_lock.release()

    def _upgrade(self, nightly: bool = True, full: bool = False) -> dict:
        """pip upgrade, then hot reload if the version changed.
        The caller holds the update lock and has closed the gate.
        full=False: yt-dlp + yt-dlp-ejs only, no dependencies (safe while modules are loaded)."""
        before = ytdlp_version()
        if full:
            cmd = [sys.executable, "-m", "pip", "install", "-U", "yt-dlp[default]", "yt-dlp[curl-cffi]"]
        else:
            cmd = [sys.executable, "-m", "pip", "install", "-U", "--no-deps", "yt-dlp", "yt-dlp-ejs"]
        if nightly:
            cmd.insert(4, "--pre")
        kwargs: dict = {"capture_output": True, "text": True, "timeout": 300}
        if OS_KEY == "windows":
            kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
        try:
            res = subprocess.run(cmd, **kwargs)
            ok, output = res.returncode == 0, (res.stdout + res.stderr).strip()
        except (OSError, subprocess.SubprocessError) as exc:
            ok, output = False, str(exc)
        changed = reloaded = False
        if ok:
            try:
                changed = importlib.metadata.version("yt-dlp") != before
            except Exception:
                changed = False
            if changed:
                reloaded = self.reload()
        return {"ok": ok, "changed": changed, "reloaded": reloaded, "before": before, "after": ytdlp_version(),
                "output": "\n".join(output.splitlines()[-6:])}

    def reload(self) -> bool:
        """Re-import yt-dlp from disk. Running YoutubeDL objects keep the old classes."""
        saved = {k: v for k, v in sys.modules.items() if k.split(".")[0] in ("yt_dlp", "yt_dlp_ejs", "yt_dlp_plugins")}
        for k in saved:
            del sys.modules[k]
        patches = unwrap_import_patches()
        importlib.invalidate_caches()
        try:
            importlib.import_module("yt_dlp")   # re-applies its urllib3 patch once, on the unwrapped object
        except Exception:
            sys.modules.update(saved)   # broken install: keep the version already loaded
            for name, val in patches.get("attrs", {}).items():
                setattr(patches["module"], name, val)
            return False
        self.generation += 1
        self._impersonate_ok = None
        return True

    def auto_update(self, since_generation: int) -> bool:
        """Automatic nightly update during recovery. True if a newer yt-dlp is now loaded."""
        with self._update_lock:
            if self.generation != since_generation:     # another download already updated it
                return True
            if time.time() - self.last_auto_update() < UPDATE_INTERVAL:
                return False
            with self._cond:   # only update when nothing else is using yt-dlp
                if not self._cond.wait_for(lambda: self._active == 0, timeout=UPDATE_IDLE_TIMEOUT):
                    return False
                self._updating = True
            try:
                self._write(self.update_file, {"last_auto": time.time()})
                result = self._upgrade(nightly=True)
                self._write(self.update_file, {"last_auto": time.time(), "result": result})
            finally:
                self._finish_update()
            return self.generation != since_generation

    def _finish_update(self) -> None:
        with self._cond:
            self._updating = False
            self._cond.notify_all()

    @contextmanager
    def gate(self):
        """Wrap every yt-dlp call: waits while an update runs, and blocks updates meanwhile."""
        with self._cond:
            self._cond.wait_for(lambda: not self._updating)
            self._active += 1
        try:
            yield
        finally:
            with self._cond:
                self._active -= 1
                self._cond.notify_all()
