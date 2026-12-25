# dlp-deck · video extractor

A local tool to grab videos and music from a link, on any site supported by [yt-dlp](https://github.com/yt-dlp/yt-dlp).

Everything runs on your computer: no account, no ads, no upload. Windows, macOS and Linux, in English or French.

## How to use

**1. Install Python** (once)

- Windows: get it from [python.org](https://www.python.org/downloads/) and run the installer.
- macOS: get it from [python.org](https://www.python.org/downloads/) too.
- Linux: it is usually already there.

**2. Download dlp-deck**

On this page, click the green **Code** button, then **Download ZIP**, and unzip it wherever you like.

**3. Start it**

- Windows: double-click `start.bat`.
- macOS / Linux: open a terminal in the folder and type `./start.sh`.

The first start takes a minute (it installs what it needs). Then your browser opens on dlp-deck. Keep the small window that started it open while you use dlp-deck. dlp-deck stops by itself when you close its last tab (this also stops downloads in progress); start it again the same way.

**4. Grab something**

1. Paste a link into the big box. dlp-deck shows the title and suggests a file name, which you can change.
2. Choose **Video** or **Audio**, and the quality or format if you want.
3. Click **Download**.

Your files go to the **Downloads › dlp-deck** folder. The **Show** button opens it right on the file.

**Good to know**

- If a yellow banner says something is missing (ffmpeg or Deno), click **Install…**. dlp-deck shows what it is about to install and waits for your OK.
- Paste several links (one per line) to download them all at once, or tick **Whole playlist** for a playlist.
- A cancelled, failed or interrupted download keeps what it already got: **Resume** continues it, **Delete** removes its partial files. If dlp-deck stops during a download (last tab closed), the download is back the next time, ready to resume.
- When a download fails, dlp-deck tries to fix it by itself: it retries, poses as a real browser, uses your browser's cookies, updates yt-dlp. If nothing works, it tells you why in plain words.
- You can turn these automatic fixes on or off in **Settings › Automatic recovery**.
- The flag at the top right switches between English and French.
- If a banner says a new version is available, download it again (or `git pull`).
- Starting dlp-deck while it already runs just opens it. If the running one is an older version, the new one takes its place (it asks first when downloads are in progress).

## Disclaimer

This tool is meant for personal use. Downloading from some platforms, YouTube included, may break their terms of service, and content remains subject to copyright. Only use it for content you have the right to download.

---

# TECHNICAL STUFF

## Features

- Analysis on paste: title, thumbnail, duration, max resolution, playlist detection.
- **Video**: best available down to 360p, as MP4 (H.264/AAC preferred for compatibility), MKV or WebM.
- **Audio**: MP3, M4A, Opus, FLAC, WAV or original format, with embedded metadata and cover art.
- **Suggested file name**: noise like "(Official Video)" or "[Lyrics]" is stripped, `Artist - Title` is used when the site provides it, and `(2)`, `(3)`… is appended instead of overwriting.
- Playlists saved in their own subfolder and numbered.
- Download queue (2 in parallel) with progress, speed, time left and cancel. Built-in player, rename, history.
- **Resume**: partial files go to a hidden `.dlp-deck-tmp/<job>/` folder inside the output folder (yt-dlp `paths.temp`), so only finished files reach Videos / Music. A cancel, a failure or a server stop keeps them (journal in `data/pending.json`) until **Resume** (yt-dlp continues the `.part`, same file name) or **Delete**. Orphan temp folders are removed at startup.
- **Automatic recovery** when a download fails (see below), with the reason shown in plain words when nothing works.
- **Copy logs** button on failed downloads and analyses: a plain-text report (versions, error class, attempts, log, no local paths) ready to paste in an issue.
- **Site fixes**: your own local patches for sites still broken in yt-dlp, loaded as yt-dlp plugins (not published).
- **Server lifecycle**: stops 1 s after its last page closes, takes the port over from an older copy, shows when its code changed on disk with a **Restart** button (also in **Settings › Server**), and checks once a day whether a newer version is published.
- Output in `~/Downloads/dlp-deck/Videos` and `.../Music` (`Vidéos` / `Musique` on a French system). The folder can be changed in the settings.
- The UI works offline: no CDN, no external fonts, no telemetry. Only the downloads and the daily version check need the network (`git ls-remote` on the repository, or the GitHub API for a ZIP copy; silent when offline).

## Library

The **Library** tab shows every video and audio file of the output folder and its subfolders, newest first, whether or not it is still in the history. Search by title (case and accents are ignored), filter by type, and sort by date, title or duration; the sort and filter are remembered. Click a card to play the file below its row. The player moves with playback: the next file plays below its own card. If you scroll away, or are using the link field, the search or another control above the cards, the page stays where it is. A playback bar leads back to a player that is off screen. Select the playing card again, press Escape, or use Close to stop it. Leaving the Library also stops playback. Queue, History and Playlists open the player in a separate dialog. Each Library card's **⋮** menu can rename, save or show the file, add it to a playlist, or delete it. **Delete** asks first, moves the file to the recycle bin and removes it from your playlists. What can be played depends on the browser's codecs.

Playback follows the Library cards visible when you open the player. Use Previous or Next beside Play in the video controls to jump, turn off Automatic play to stop after each file, or turn on Shuffle to change the playback order. Both toggles are remembered. Press Space or K to play or pause, Left or Right to seek five seconds, M to mute, F for video full screen, Shift+N for next, and Shift+P for previous. Point at the video seek bar to see the time and a picture. The bar also shows elapsed and total time and offers volume, speed and picture in picture where supported. Click the video to play or pause and double-click to toggle full screen. Music uses the browser audio controls.

The Repeat button cycles through Off, All and One. Repeat All wraps Previous and Next and keeps the same shuffled order on each round. With Automatic play off, Repeat All waits for you at the end of each file. Repeat One restarts the file even with Automatic play off. When you open a single file from Queue or History, the choices are Off and One.

Use Set A and Set B to mark a passage at the current playback positions. B must come after A. Placing A at or after B clears B. An active passage takes priority over Repeat and returns to A at B or at the end of the file. Clear passage removes both points. Changing or closing the file also clears the points. The repeat mode is remembered.

Open the **Playlists** tab to create, rename, delete, or play a collection. Use **Add to playlist** in the **⋮** menu of a Library card to add video or audio to a new or existing playlist. Drag entries or use **Move up** and **Move down** to reorder them. Unavailable entries stay in the playlist and playback skips them. Deleting a playlist keeps its media files. A **Whole playlist** download creates a playlist with the files that finished, in source order. Downloading the same playlist again appends new items and keeps your name, order and removals.

Each card shows the duration of the file and, for a video, its quality (such as 1080p or 4K). Rest the mouse on a video thumbnail for half a second to watch a silent excerpt of about six seconds, which repeats until you leave. There is no excerpt for music, for the file being played, or when the system asks for reduced motion.

Previews use the embedded cover, or else a frame near the start, and need ffmpeg. They are made for visible cards, and for the other results when sorting by duration. They are kept in `data/library/`; previews unused for a week are deleted.

## Automatic recovery

Every failure is sorted into a class from the yt-dlp exception (HTTP status, error type), then the next useful fix for that class is tried:

| Class | Example | What dlp-deck does |
|---|---|---|
| `network` | timeout, connection reset, HTTP 5xx, no data for 2 min | retries after 3 s, then 10 s |
| `rate_limited` | HTTP 429 | waits 20 s once, then impersonation, cookies |
| `blocked` | HTTP 400 / 401 / 403, Cloudflare | impersonation → cookies → nightly update → generic extractor |
| `login` | "Sign in to confirm…", age gate | browser cookies, then impersonation |
| `extractor` | "Unable to extract…", no formats | nightly update → impersonation → generic extractor |
| `unavailable`, `geo`, `unsupported`, `ffmpeg`, `disk` | removed video, geo-block… | stops at once and explains |

- **Impersonation** uses yt-dlp's `--impersonate chrome` (needs `curl_cffi`, installed by the launchers and by **Update yt-dlp**).
- **Cookies** come from the first browser whose cookies can be read (Firefox first: recent Chrome on Windows encrypts them in a way yt-dlp cannot read). The browser can be forced in the settings.
- **Nightly update**: `pip install -U --pre yt-dlp`, at most once a day, only when no other download is running, then yt-dlp is reloaded without restarting the server.
- **Manual update**: Settings refuses the update immediately if yt-dlp is in use by a download or analysis, or if an update is already in progress. Downloads and analyses that reach yt-dlp during a manual update wait until the update and any hot reload finish.
- What worked is remembered per site in `data/sites.json`, so the next link from that site starts with it (the generic extractor is never remembered). **Settings › Forget** clears it.
- A watchdog retries downloads that stop moving (no new bytes for 2 min, or no sign of life from yt-dlp for 4 min).

## Site fixes

`site_fixes/` is put on `sys.path` by the server, so yt-dlp loads any extractor plugin placed in `site_fixes/yt_dlp_plugins/extractor/`. It is meant for local patches to sites still broken upstream: everything in it except its [README](site_fixes/README.md) is ignored by git.

## Requirements

| Tool | Why | Windows | macOS | Linux |
|---|---|---|---|---|
| Python 3.10+ | the server | `winget install Python.Python.3.12` | `brew install python` | usually preinstalled |
| ffmpeg | HD audio + video merging, MP3/FLAC… conversion, cover art | `winget install Gyan.FFmpeg` | `brew install ffmpeg` | `sudo apt install ffmpeg` |
| Deno (or Node 22+) | required by yt-dlp for YouTube since version 2025.11 | `winget install DenoLand.Deno` | `brew install deno` | `curl -fsSL https://deno.land/install.sh \| sh` |

Without ffmpeg the tool still works, but with limited quality: no 1080p+ on YouTube and no audio conversion.

### Built-in installer

Only Python is needed to start. For ffmpeg and Deno, the app detects the OS and the available package managers, shows the exact command, and runs it once the user confirms. Output is streamed into the window, and PATH is reloaded afterwards so the tool is picked up without a restart.

| OS | Supported package managers |
|---|---|
| Windows | winget, scoop, Chocolatey |
| macOS | Homebrew, Deno's official install script |
| Linux | apt, dnf, pacman, zypper (through `pkexec`, which asks for the password), Deno's official install script |

If none is available, the window lists the commands to copy into a terminal and links to the manual install guide.

## Install from git

```bash
git clone https://github.com/mattr13000/dlp-deck-video-extractor.git
cd dlp-deck-video-extractor
./start.sh        # or start.bat on Windows
```

The first run creates a `.venv/` virtual environment and installs `yt-dlp[default]`, plus `curl_cffi` when the platform has it. Dependencies are installed again only when `requirements.txt` changes, so later runs no longer need the network to start.

Run the Python tests with `python -m unittest discover -s tests -t .` and the UI tests
with `node --test "tests/js/*.test.mjs"` (verified with Node.js 24).
On the development branch, `node .harness/run.mjs check` runs both suites, plus
the style and color checks on `static/`. GitHub runs the same command on Windows
and Linux for every push and pull request to `dev`.

`start.bat` / `start.sh` start the server again when it exits with code 3 (restart asked from the page), without opening a new tab. A normal stop closes the window; an error keeps it open (`pause`).

Options:

```bash
./start.sh --port 9000                            # use another port
./start.sh --no-browser                           # don't open the browser
./start.sh --replace                              # replace an older dlp-deck even if it has downloads running
./start.sh --allow-origin http://localhost:8000   # let another local page call the API
```

## Language

The UI language is picked in this order: the user's saved choice, the OS language (detected by the server: Windows UI language API, `AppleLanguages` on macOS, `LANG` on Linux), the browser language, then English. UI strings live in `static/js/i18n/en.js` and `fr.js` (same keys); server messages in `dlp_deck/core/i18n.py`.

## Embedding it in another page

The simplest way is a link or an `<iframe src="http://127.0.0.1:8765">`.

To call the API from another local page (a dashboard, for example), start the tool with `--allow-origin <that page's origin>`:

```js
const status = await fetch("http://127.0.0.1:8765/api/status").then(r => r.json());
const jobs = await fetch("http://127.0.0.1:8765/api/jobs").then(r => r.json());
```

### API

| Method | Route | Body / response |
|---|---|---|
| GET | `/api/status` | versions, ffmpeg, JS runtimes, impersonation, OS language, output folder, recovery settings |
| POST | `/api/info` | `{url}` → title, thumbnail, duration, playlist, suggested name, `recovery` (fixes used). On failure: 422 `{error, error_class, status, attempts}` |
| POST | `/api/download` | `{urls: [...], mode: "video" \| "audio", quality, container, audio_format, audio_quality, playlist, embed_thumbnail, filename}` |
| GET | `/api/jobs` | current downloads, with `attempt`, `steps`, `recovery` (fix in progress), `attempts`, `error_class`, `cancelling`, `temp_bytes` (partial files kept), `interrupted` (`cancelled`, `error` or `stopped`) |
| POST | `/api/jobs/<id>/cancel` | cancel a download (partial files are kept) |
| POST | `/api/jobs/<id>/resume` | resume a cancelled, failed or interrupted download from its partial files |
| POST | `/api/jobs/<id>/discard` | delete its partial files and its card → `{ok, freed}` |
| POST | `/api/rename` | `{path, name}` → rename a downloaded file |
| GET | `/api/history` | history |
| GET | `/api/library` | playable files of the output folder: `[{path, name, kind, size, modified, version, duration}]` (bytes, Unix seconds, seconds or null) |
| GET | `/api/library/thumbnail?path=...` | JPEG preview of a listed file; 404 without one, 503 while others are being made |
| POST | `/api/config` | any of `{output_dir, auto_update, auto_cookies, cookies_browser}` |
| POST | `/api/sites/clear` | forget the fixes remembered per site |
| POST | `/api/update` | yt-dlp nightly + extras, hot reload when idle → `{ok, changed, reloaded, restart}`; HTTP 409 if busy |
| GET | `/file?path=...` | serves a downloaded file (Range requests supported) |
| GET | `/api/setup` | dependencies, install options for this OS, install progress |
| POST | `/api/setup/install` | `{tool, option}` → runs one of the commands from `dlp_deck/dependencies/installers.json` |
| GET | `/api/health` | `{app, version, kit, started, pid, port, code_changed, busy, update}` (`version` = short commit, or file date outside git; `busy` = downloads or installs running) |
| GET | `/api/events` | EventSource kept open by the page; the server stops 1 s after the last one closes and pushes `health` events |
| POST | `/api/restart` | restart with the code on disk |
| POST | `/api/shutdown` | stop the server |

Send an `X-Lang: en` or `X-Lang: fr` header to get error messages in that language.

## Security

- The server only listens on `127.0.0.1`, never on the local network.
- `Host` (against DNS rebinding) and `Origin` headers are checked, so a website open in the browser cannot drive the tool.
- `/api/restart` and `/api/shutdown` go through the same checks and need a JSON body, so another site cannot stop the tool.
- Only files from the output folder or the history are served, and file names are sanitized (a `../` cannot move a file out of its folder).
- Browser cookies are only read when a site blocks or asks to log in, are only sent to that site (normal cookie rules), and this can be turned off in the settings.
- The installer can only run the commands listed in [`installers.json`](dlp_deck/dependencies/installers.json), picked by tool and option index. The page never sends a command, and every install needs the user's confirmation.

## Project layout

One folder per feature, on both sides. Each Python package starts with a docstring that says what it holds.

```
server.py                  entry point (called by the launchers and the hub)
localserver.py             health, restart, port takeover, stop on last page, version check (shared with the other tools, copied as-is)
dlp_deck/
  main.py                  command line and startup
  core/                    settings.py (paths, limits), storage.py (JSON files), state.py (config, history, jobs),
                           i18n.py (OS language, server messages), errors.py, system.py (PATH, file manager)
  analysis/probe.py        POST /api/info: what is behind a link
  downloads/               the queue: job.py (job record), actions.py (start, cancel, resume, discard),
                           runner.py (one download), options.py (choices -> yt-dlp options),
                           progress.py (hooks -> progress shown), heartbeat.py (cancel, stall watchdog),
                           partial_files.py (temp folders + pending.json journal)
  recovery/                automatic fixes: plan.py (what to try per error class), classify.py, strategy.py,
                           browsers.py, site_memory.py, updater.py (nightly + hot reload), engine.py (retry loop)
  files/                   naming.py (sanitize, suggest, no overwrite), access.py (what may be served), rename.py
  library/                 file scan of the Library tab, cache.py (previews and durations, made with ffmpeg)
  dependencies/            installers.json (commands per OS), installer.py, js_runtimes.py (Deno / Node 22+)
  web/                     handler.py (HTTP), routes.py (the API, route by route), security.py (Host / Origin),
                           static_files.py (UI files, downloads with Range), status.py (/api/status, /api/config)
static/
  index.html               page structure only
  css/                     one stylesheet per area (base, controls, header, composer, tabs, jobs, library, settings, dialogs, player, toast)
  js/main.js               wires every feature, then starts
  js/core/                 dom, api, format, toast, shared state
  js/i18n/                 i18n.js (t(), language switch), en.js, fr.js
  js/features/             one module per feature: analysis, filename, download, queue, history, library, player, inline-player, hover-preview, play-queue, files (rename),
                           status, settings, installer, server-link, prefs, tabs, recovery-labels, error-report
site_fixes/                local yt-dlp extractor plugins (git-ignored, see its README)
tests/                     unit tests (python -m unittest discover -s tests -t .)
start.sh / start.bat       launchers for macOS / Linux and Windows
data/                      config.json, history.json, sites.json, update.json, update_check.json, pending.json, library/ (git-ignored)
```

## License

MIT
