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
- If a site suddenly stops working, go to **Settings** and click **Update yt-dlp**, then restart dlp-deck.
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
- Output in `~/Downloads/dlp-deck/Videos` and `.../Music` (`Vidéos` / `Musique` on a French system). The folder can be changed in the settings.
- The UI works offline: no CDN, no external fonts, no telemetry. Only the downloads need the network.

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
git clone https://github.com/mattr13000/dlp-deck.git
cd dlp-deck
./start.sh        # or start.bat on Windows
```

The first run creates a `.venv/` virtual environment and installs `yt-dlp[default]`. Later runs no longer need the network to start.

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
| GET | `/api/status` | versions, ffmpeg, JS runtimes, OS language, output folder |
| POST | `/api/info` | `{url}` → title, thumbnail, duration, playlist, suggested name |
| POST | `/api/download` | `{urls: [...], mode: "video" \| "audio", quality, container, audio_format, audio_quality, playlist, embed_thumbnail, filename}` |
| GET | `/api/jobs` | current downloads |
| POST | `/api/jobs/<id>/cancel` | cancel a download |
| POST | `/api/rename` | `{path, name}` → rename a downloaded file |
| GET | `/api/history` | history |
| POST | `/api/config` | `{output_dir}` |
| GET | `/file?path=...` | serves a downloaded file (Range requests supported) |
| GET | `/api/setup` | dependencies, install options for this OS, install progress |
| POST | `/api/setup/install` | `{tool, option}` → runs one of the commands from `installers.json` |

Send an `X-Lang: en` or `X-Lang: fr` header to get error messages in that language.

## Security

- The server only listens on `127.0.0.1`, never on the local network.
- `Host` (against DNS rebinding) and `Origin` headers are checked, so a website open in the browser cannot drive the tool.
- Only files from the output folder or the history are served, and file names are sanitized (a `../` cannot move a file out of its folder).
- The installer can only run the commands listed in [`installers.json`](installers.json), picked by tool and option index. The page never sends a command, and every install needs the user's confirmation.

## Project layout

```
server.py          HTTP server + yt-dlp logic (Python standard library, plus yt-dlp)
static/index.html  interface (vanilla HTML/CSS/JS, single file, EN/FR string catalog)
installers.json    install commands offered for ffmpeg and Deno, per OS
start.sh           launcher for macOS / Linux
start.bat          launcher for Windows
data/              config.json + history.json, created on first run (git-ignored)
```

## License

MIT
