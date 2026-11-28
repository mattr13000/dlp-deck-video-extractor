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

The first start takes a minute (it installs what it needs). Then your browser opens on dlp-deck. Keep the small window that started it open while you use dlp-deck; close it to quit.

**4. Grab something**

1. Paste a link into the big box. dlp-deck shows the title and suggests a file name, which you can change.
2. Choose **Video** or **Audio**, and the quality or format if you want.
3. Click **Download**.

Your files go to the **Downloads › dlp-deck** folder. The **Show** button opens it right on the file.

**Good to know**

- If a yellow banner says something is missing (ffmpeg or Deno), click **Install…**. dlp-deck shows what it is about to install and waits for your OK.
- Paste several links (one per line) to download them all at once, or tick **Whole playlist** for a playlist.
- When a download fails, dlp-deck tries to fix it by itself: it retries, poses as a real browser, uses your browser's cookies, updates yt-dlp. If nothing works, it tells you why in plain words.
- You can turn these automatic fixes on or off in **Settings › Automatic recovery**.
- The flag at the top right switches between English and French.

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
- **Automatic recovery** when a download fails (see below), with the reason shown in plain words when nothing works.
- **Copy logs** button on failed downloads and analyses: a plain-text report (versions, error class, attempts, log, no local paths) ready to paste in an issue.
- **Site fixes**: small patches for sites still broken in yt-dlp, applied as yt-dlp plugins.
- Output in `~/Downloads/dlp-deck/Videos` and `.../Music` (`Vidéos` / `Musique` on a French system). The folder can be changed in the settings.
- The UI works offline: no CDN, no external fonts, no telemetry. Only the downloads need the network.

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
- What worked is remembered per site in `data/sites.json`, so the next link from that site starts with it (the generic extractor is never remembered). **Settings › Forget** clears it.
- A watchdog retries downloads that stop moving (no new bytes for 2 min, or no sign of life from yt-dlp for 4 min).

## Site fixes

`site_fixes/yt_dlp_plugins/extractor/dlpdeck_fixes.py` is a yt-dlp extractor plugin, put on `sys.path` by the server. Each fix subclasses the built-in extractor with `plugin_name`, so yt-dlp uses it instead, and only changes what is still broken upstream: once yt-dlp ships its own fix, the patch has nothing left to do and can be removed.

| Site | Problem | Upstream |
|---|---|---|
| Beeg | the API answers HTTP 400 to ids with leading zeros (`beeg.com/-0882…`), title moved | yt-dlp issue #17680, PRs #15783 / #14210 |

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

Tests: `python -m unittest discover tests`.

Options:

```bash
./start.sh --port 9000                            # use another port
./start.sh --no-browser                           # don't open the browser
./start.sh --allow-origin http://localhost:8000   # let another local page call the API
```

## Language

The UI language is picked in this order: the user's saved choice, the OS language (detected by the server: Windows UI language API, `AppleLanguages` on macOS, `LANG` on Linux), the browser language, then English. Strings live in a catalog at the top of the script in `static/index.html`.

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
| GET | `/api/jobs` | current downloads, with `attempt`, `steps`, `recovery` (fix in progress), `attempts`, `error_class` |
| POST | `/api/jobs/<id>/cancel` | cancel a download |
| POST | `/api/rename` | `{path, name}` → rename a downloaded file |
| GET | `/api/history` | history |
| POST | `/api/config` | any of `{output_dir, auto_update, auto_cookies, cookies_browser}` |
| POST | `/api/sites/clear` | forget the fixes remembered per site |
| POST | `/api/update` | yt-dlp nightly + extras, hot reload when idle → `{ok, changed, reloaded, restart}` |
| GET | `/file?path=...` | serves a downloaded file (Range requests supported) |
| GET | `/api/setup` | dependencies, install options for this OS, install progress |
| POST | `/api/setup/install` | `{tool, option}` → runs one of the commands from `installers.json` |

Send an `X-Lang: en` or `X-Lang: fr` header to get error messages in that language.

## Security

- The server only listens on `127.0.0.1`, never on the local network.
- `Host` (against DNS rebinding) and `Origin` headers are checked, so a website open in the browser cannot drive the tool.
- Only files from the output folder or the history are served, and file names are sanitized (a `../` cannot move a file out of its folder).
- Browser cookies are only read when a site blocks or asks to log in, are only sent to that site (normal cookie rules), and this can be turned off in the settings.
- The installer can only run the commands listed in [`installers.json`](installers.json), picked by tool and option index. The page never sends a command, and every install needs the user's confirmation.

## Project layout

```
server.py          HTTP server + yt-dlp logic (Python standard library, plus yt-dlp)
recovery.py        error classification, automatic fixes, per-site memory, nightly update + reload
site_fixes/        yt-dlp extractor plugins patching sites still broken upstream
static/index.html  interface (vanilla HTML/CSS/JS, single file, EN/FR string catalog)
tests/             unit tests (python -m unittest discover tests)
installers.json    install commands offered for ffmpeg and Deno, per OS
start.sh           launcher for macOS / Linux
start.bat          launcher for Windows
data/              config.json, history.json, sites.json, update.json (git-ignored)
```

## License

MIT
