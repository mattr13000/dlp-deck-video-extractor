"""Operating system helpers: PATH reload, file manager, hidden folders."""
from __future__ import annotations

import os
import subprocess
from pathlib import Path

from dlp_deck.core.settings import OS_KEY


def refresh_path() -> None:
    """Reload PATH so a tool installed while the server runs is found without a restart."""
    parts = os.environ.get("PATH", "").split(os.pathsep)
    if OS_KEY == "windows":
        try:
            import winreg
            for root, key in ((winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
                              (winreg.HKEY_CURRENT_USER, "Environment")):
                try:
                    with winreg.OpenKey(root, key) as k:
                        parts += os.path.expandvars(winreg.QueryValueEx(k, "Path")[0]).split(os.pathsep)
                except OSError:
                    pass
        except ImportError:
            pass
        local = os.environ.get("LOCALAPPDATA", "")
        extra = [os.path.join(local, "Microsoft", "WinGet", "Links"), str(Path.home() / "scoop" / "shims"),
                 str(Path.home() / ".deno" / "bin")]
    else:
        extra = [str(Path.home() / ".deno" / "bin"), "/opt/homebrew/bin", "/usr/local/bin",
                 str(Path.home() / ".local" / "bin")]
    parts += [p for p in extra if p and os.path.isdir(p)]
    os.environ["PATH"] = os.pathsep.join(dict.fromkeys(p for p in parts if p))


def open_path(path: Path, reveal: bool = False) -> None:
    """Open a file or folder with the OS; reveal=True shows the file selected in its folder."""
    if OS_KEY == "windows":
        if reveal:
            subprocess.Popen(["explorer", "/select,", str(path)])
        else:
            os.startfile(str(path))  # type: ignore[attr-defined]
    elif OS_KEY == "darwin":
        subprocess.Popen(["open", "-R", str(path)] if reveal else ["open", str(path)])
    else:
        subprocess.Popen(["xdg-open", str(path.parent if reveal else path)])


def hide_folder(path: Path) -> None:
    """Hidden on Windows, like a dot folder elsewhere."""
    if OS_KEY == "windows":
        try:
            import ctypes
            ctypes.windll.kernel32.SetFileAttributesW(str(path), 0x2)
        except (OSError, AttributeError):
            pass
