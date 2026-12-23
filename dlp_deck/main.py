"""Command line and startup: claim the port, restore unfinished downloads, serve."""
from __future__ import annotations

import argparse
import sys
import threading
import webbrowser

import localserver
from dlp_deck.core.i18n import msg
from dlp_deck.core.settings import APP_DIR, CONNECTION_BACKLOG, DATA_DIR, DEFAULT_PORT, REPO
from dlp_deck.core.system import refresh_path
from dlp_deck.downloads.actions import busy
from dlp_deck.downloads.heartbeat import watchdog
from dlp_deck.downloads.partial_files import restore_pending
from dlp_deck.web.handler import Handler
from dlp_deck.web.status import app_status

# Python files whose change on disk shows the "code changed, restart" banner
WATCHED = ("*.py", "dlp_deck/*.py", "dlp_deck/*/*.py")


class Server(localserver.Server):
    request_queue_size = CONNECTION_BACKLOG   # Python's default of 5 refuses connections when several pages load


def parse_args():
    ap = argparse.ArgumentParser(description="dlp-deck — local video & music extractor")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--no-browser", action="store_true", help="don't open the browser")
    ap.add_argument("--replace", action="store_true",
                    help="replace an older dlp-deck on this port even if it has downloads running")
    ap.add_argument("--allow-origin", action="append", default=[],
                    help="origin allowed to call the API (e.g. a local dashboard). Repeatable.")
    return ap.parse_args()


def print_banner(url: str, version: str) -> None:
    st = app_status()
    absent = msg("missing")
    print(f"\n  ▶ {msg('ready', url=url)}  (version {version})")
    print(f"    yt-dlp {st['ytdlp']} · ffmpeg {'OK' if st['ffmpeg'] else absent} · "
          f"JS {', '.join(st['js_runtimes']) or absent}")
    print(f"    {msg('output')} : {st['output_dir']}")
    print(f"    {msg('stop')}\n")


def main() -> None:
    for stream in (sys.stdout, sys.stderr):   # a redirected output on Windows is cp1252: never crash on "▶"
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass
    args = parse_args()
    url = f"http://127.0.0.1:{args.port}"

    # health, restart, port takeover, stop when the last page closes
    ls = localserver.LocalServer("dlp-deck", APP_DIR, args.port, watch=WATCHED, busy=busy, state_dir=DATA_DIR,
                                 repo=REPO)
    ls.claim(open_page=None if args.no_browser else lambda: webbrowser.open(url), replace=args.replace)
    refresh_path()
    restore_pending()
    threading.Thread(target=watchdog, daemon=True).start()
    Handler.extra_origins = set(args.allow_origin)
    Handler.ls = ls
    try:
        server = Server(("127.0.0.1", args.port), Handler)   # exclusive port, even on Windows
    except OSError as exc:
        sys.exit(f"Cannot listen on port {args.port}: {exc.strerror or exc}")
    server.daemon_threads = True

    print_banner(url, ls.version)
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    ls.serve(server)
    print(f"\n  {msg('bye')}")
