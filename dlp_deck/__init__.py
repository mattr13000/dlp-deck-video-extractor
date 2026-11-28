"""dlp-deck: a local tool to grab videos and music from a link (yt-dlp backend).

Package map (one folder per feature):
    core/          settings, storage, shared state, i18n, OS helpers
    analysis/      "what is behind this link?" (title, thumbnail, formats)
    downloads/     the download queue: options, jobs, progress, partial files, watchdog
    recovery/      automatic fixes when yt-dlp fails (impersonation, cookies, update…)
    files/         file names, rename, which files may be served
    dependencies/  ffmpeg / Deno detection and the built-in installer
    web/           HTTP server: security guards, API routes, static files
    main.py        command line and startup
"""
