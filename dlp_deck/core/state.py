"""Process-wide state: settings (config.json), history, the jobs in memory, the resume journal.

STATE and RECOVERY are the two singletons every feature uses. Hold STATE.lock while reading or
changing jobs, history or pending entries: downloads run in their own threads.
"""
from __future__ import annotations

import threading
from pathlib import Path

from dlp_deck import recovery
from dlp_deck.core.i18n import OS_LANG
from dlp_deck.core.settings import CONFIG_FILE, DATA_DIR, HISTORY_FILE, MAX_HISTORY, MAX_PARALLEL, PENDING_FILE
from dlp_deck.core.storage import read_json, write_json


class State:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        # Subfolder names are picked from the OS language on first run, then kept,
        # so switching the UI language never scatters files across folders.
        fr = OS_LANG == "fr"
        downloads = Path.home() / "Downloads"
        legacy = downloads / "Extracteur"   # output folder of versions released before the rename
        self.config = {
            "output_dir": str(legacy if legacy.is_dir() else downloads / "dlp-deck"),
            "video_dir": "Vidéos" if fr else "Videos",
            "audio_dir": "Musique" if fr else "Music",
            # automatic recovery (see dlp_deck/recovery)
            "auto_update": True,          # nightly yt-dlp update when a site breaks, max once a day
            "auto_cookies": True,         # retry with the browser's cookies when a site blocks
            "cookies_browser": "auto",
        }
        stored = read_json(CONFIG_FILE, {})
        self.config.update(stored)
        if stored.keys() != self.config.keys():
            self.save_config()
        self.history: list[dict] = read_json(HISTORY_FILE, [])
        self.jobs: dict[str, dict] = {}                       # download jobs, by id
        self.pending: dict[str, dict] = read_json(PENDING_FILE, {})   # see downloads/partial_files.py
        self.slots = threading.Semaphore(MAX_PARALLEL)        # downloads running at the same time

    @property
    def output_dir(self) -> Path:
        return Path(self.config["output_dir"]).expanduser()

    def save_config(self) -> None:
        write_json(CONFIG_FILE, self.config)

    def add_history(self, entry: dict) -> None:
        with self.lock:
            self.history.insert(0, entry)
            del self.history[MAX_HISTORY:]
            write_json(HISTORY_FILE, self.history)

    def save_history(self) -> None:
        with self.lock:
            write_json(HISTORY_FILE, self.history)

    def known_files(self) -> set[str]:
        """Every file a download produced (history + current jobs)."""
        with self.lock:
            files = {f for h in self.history for f in h.get("files", [])}
            files |= {f for j in self.jobs.values() for f in j.get("files", [])}
        return files


STATE = State()
RECOVERY = recovery.Recovery(DATA_DIR, read_json, write_json, lambda: STATE.config)
