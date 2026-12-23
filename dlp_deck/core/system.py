"""Operating system helpers: PATH reload, file manager, recycle bin, hidden folders."""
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


def _recycle_windows(path: Path) -> None:
    import ctypes
    from ctypes import wintypes

    class Operation(ctypes.Structure):   # SHFILEOPSTRUCTW
        _fields_ = [("hwnd", wintypes.HWND), ("wFunc", wintypes.UINT), ("pFrom", wintypes.LPCWSTR),
                    ("pTo", wintypes.LPCWSTR), ("fFlags", ctypes.c_ushort), ("fAnyOperationsAborted", wintypes.BOOL),
                    ("hNameMappings", ctypes.c_void_p), ("lpszProgressTitle", wintypes.LPCWSTR)]

    # Silent, but Windows itself still warns when the drive has no recycle bin (0x4000).
    flags = 0x40 | 0x10 | 0x4 | 0x400 | 0x4000
    paths = ctypes.create_unicode_buffer(str(path) + "\0")   # a list: it ends with two null characters
    operation = Operation(None, 3, ctypes.cast(paths, wintypes.LPCWSTR), None, flags, False, None, None)
    code = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(operation))
    if code:
        raise OSError(f"Recycle bin error {code}")


def move_to_trash(path: Path) -> None:
    """Move a file to the recycle bin. Raises OSError if it is still there, never deletes it for good."""
    if OS_KEY == "windows":
        _recycle_windows(path)
    else:
        if OS_KEY == "darwin":
            command = ["osascript", "-e", "on run argv", "-e",
                       'tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)',
                       "-e", "end run", str(path)]
        else:
            command = ["gio", "trash", "--", str(path)]
        try:
            subprocess.run(command, check=True, capture_output=True, timeout=30)
        except subprocess.SubprocessError as exc:
            raise OSError("Recycle bin error") from exc
    if path.exists():
        raise OSError("The file is still there")


def hide_folder(path: Path) -> None:
    """Hidden on Windows, like a dot folder elsewhere."""
    if OS_KEY == "windows":
        try:
            import ctypes
            ctypes.windll.kernel32.SetFileAttributesW(str(path), 0x2)
        except (OSError, AttributeError):
            pass
