"""Exceptions of the recovery loop."""
from __future__ import annotations


class Stalled(Exception):
    """Raised from hooks when a download stops moving."""


class AttemptError(Exception):
    """An attempt that produced nothing, with the last yt-dlp error message."""


class RecoveryFailed(Exception):
    """Nothing left to try. cls = error class (see classify.py), attempts = what was tried."""

    def __init__(self, original: BaseException, cls: str, status: int | None, attempts: list[dict]) -> None:
        super().__init__(str(original))
        self.original, self.cls, self.status, self.attempts = original, cls, status, attempts
