# Site fixes (local only)

This folder is on `sys.path` when the server starts, so yt-dlp loads any extractor plugin found in
`site_fixes/yt_dlp_plugins/extractor/*.py`. Use it to patch a site that is still broken upstream,
on your own machine.

Everything here except this README is ignored by git: fixes stay local and are never published.

## Writing a fix

1. Create `yt_dlp_plugins/extractor/my_fixes.py`.
2. Subclass the built-in extractor with a `plugin_name`, e.g. `class FooFixIE(FooIE, plugin_name="local")`:
   yt-dlp then uses your class instead of the original one (see yt-dlp's "Plugins" documentation).
3. Only override what is broken. Once yt-dlp ships its own fix, delete the file.
4. Put tests in `site_fixes/tests/` and run them with `python -m unittest discover site_fixes/tests`.
