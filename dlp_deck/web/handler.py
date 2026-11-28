"""The HTTP request handler: guards, JSON in/out, dispatch to routes.py."""
from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from dlp_deck.core.errors import AppError, clean_error
from dlp_deck.core.i18n import OS_LANG, msg
from dlp_deck.core.settings import LANGS
from dlp_deck.files.access import is_servable
from dlp_deck.web import routes, security, static_files

MAX_BODY = 1_000_000


class Handler(BaseHTTPRequestHandler):
    server_version = "dlp-deck/1.0"
    extra_origins: set[str] = set()   # --allow-origin
    ls = None                         # localserver.LocalServer, set by main.py

    def log_message(self, fmt, *args):  # keep the terminal quiet
        pass

    @property
    def lang(self) -> str:
        wanted = (self.headers.get("X-Lang") or "").lower()
        return wanted if wanted in LANGS else OS_LANG

    @property
    def port(self) -> int:
        return self.server.server_address[1]

    # ── verbs ──
    def do_OPTIONS(self):
        if not self._guard():
            return
        self.send_response(204)
        self._cors()
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Lang")
        self.end_headers()

    def do_GET(self):
        if not self._guard() or (self.ls and self.ls.route(self)):
            return
        url = urlparse(self.path)
        if url.path in routes.GET_ROUTES:
            return self._answer(routes.GET_ROUTES[url.path](parse_qs(url.query)))
        if url.path == "/file":
            return self._send_download(parse_qs(url.query))
        if path := static_files.ui_file(url.path):
            return static_files.send_ui_file(self, path)
        self._error("not_found", 404)

    def do_POST(self):
        if not self._guard() or (self.ls and self.ls.route(self)):
            return
        try:
            fn = routes.find_post(urlparse(self.path).path)
            body = self._body()
            if fn is None:
                raise AppError("not_found", 404)
            self._answer(fn(body))
        except AppError as exc:
            self._error(exc.key, exc.status, **exc.kw)
        except Exception as exc:
            self._send_json({"error": clean_error(exc)}, 500)

    # ── helpers ──
    def _guard(self) -> bool:
        refused = security.check(self.headers, self.port, self.extra_origins)
        if refused:
            self._error(refused, 403)
        return not refused

    def _cors(self) -> None:
        origin = self.headers.get("Origin")
        if origin and origin in self.extra_origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def _body(self) -> dict:
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            raise AppError("bad_content_type")
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            raise AppError("too_large", 413)
        try:
            return json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            raise AppError("bad_content_type")

    def _answer(self, result) -> None:
        data, status = result if isinstance(result, tuple) else (result, 200)
        self._send_json(data, status)

    def _error(self, key: str, status: int = 400, **kw) -> None:
        self._send_json({"error": msg(key, self.lang, **kw), "code": key}, status)

    def _send_json(self, data, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def _send_download(self, query: dict) -> None:
        """GET /file?path=…[&dl=1]: only files from the output folder or the history."""
        p = query.get("path", [""])[0]
        path = Path(p)
        if not p or not is_servable(path):
            return self._error("file_not_found", 404)
        static_files.send_download(self, path, download=query.get("dl", ["0"])[0] == "1")
