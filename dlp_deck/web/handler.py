"""The HTTP request handler: guards, JSON in/out, dispatch to routes.py."""
from __future__ import annotations

import json
import traceback
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler
from io import BytesIO
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from dlp_deck.core.errors import AppError, clean_error
from dlp_deck.core.i18n import OS_LANG, msg
from dlp_deck.core.settings import LANGS, MAX_BODY
from dlp_deck.files.access import is_servable
from dlp_deck.library import cache, media_kind
from dlp_deck.web import routes, security, static_files

SHARED_POST_ROUTES = {"/api/busy", "/api/restart", "/api/shutdown"}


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
        with self._handle_route_errors():
            if not self._guard() or (self.ls and self.ls.route(self)):
                return
            url = urlparse(self.path)
            if url.path in routes.GET_ROUTES:
                return self._answer(routes.GET_ROUTES[url.path](parse_qs(url.query)))
            if url.path == "/api/library/thumbnail":
                return self._send_thumbnail(parse_qs(url.query))
            if url.path == "/file":
                return self._send_download(parse_qs(url.query))
            if path := static_files.ui_file(url.path):
                return static_files.send_ui_file(self, path)
            self._error("not_found", 404)

    def do_POST(self):
        self._post_body_unread = True
        with self._handle_route_errors():
            if not self._guard():
                return
            shared_route = self.ls and self.path.split("?", 1)[0] in SHARED_POST_ROUTES
            if "application/json" not in (self.headers.get("Content-Type") or ""):
                if shared_route:
                    return self.ls.route(self)
                raise AppError("bad_content_type")
            raw, body = self._body()
            if self.ls and self._delegate_post(raw):
                return
            fn = routes.find_post(urlparse(self.path).path)
            if fn is None:
                raise AppError("not_found", 404)
            self._answer(fn(body))

    def handle_one_request(self):
        self._headers_started = False
        self._post_body_unread = False
        super().handle_one_request()

    def end_headers(self):
        if self._post_body_unread:
            self.send_header("Connection", "close")
        # A failed write can still have sent part of the header block.
        self._headers_started = True
        super().end_headers()

    # ── helpers ──
    @contextmanager
    def _handle_route_errors(self):
        try:
            yield
        except Exception as exc:
            if not isinstance(exc, (AppError, ConnectionError)):
                traceback.print_exc()   # the page only gets the message
            if self._headers_started:
                self.close_connection = True
                return
            self._headers_buffer = []
            try:
                if isinstance(exc, AppError):
                    self._error(exc.key, exc.status, **exc.kw)
                else:
                    self._send_json({"error": clean_error(exc) or type(exc).__name__}, 500)
            except ConnectionError:
                self.close_connection = True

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

    def _body(self) -> tuple[bytes, dict]:
        lengths = self.headers.get_all("Content-Length", ["0"])
        length_text = lengths[0].strip()
        if (self.headers.get("Transfer-Encoding") is not None or len(lengths) != 1
                or not length_text.isascii() or not length_text.isdecimal()):
            raise AppError("bad_content_type")
        digits = length_text.lstrip("0") or "0"
        limit = str(MAX_BODY)
        if (len(digits), digits) > (len(limit), limit):
            raise AppError("too_large", 413)
        length = int(digits)
        raw = self.rfile.read(length)
        if len(raw) != length:
            raise AppError("bad_content_type")
        self._post_body_unread = False
        try:
            body = json.loads(raw or b"{}")
        except (ValueError, RecursionError):
            raise AppError("bad_content_type") from None
        if not isinstance(body, dict):
            raise AppError("bad_content_type")
        return raw, body

    def _delegate_post(self, raw: bytes) -> bool:
        # LocalServer reads its own body. Replay only the bytes for this request.
        stream = self.rfile
        with BytesIO(raw) as replay:
            self.rfile = replay
            try:
                return self.ls.route(self)
            finally:
                self.rfile = stream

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

    def _send_thumbnail(self, query: dict) -> None:
        raw = query.get("path", [""])[0]
        if not raw:
            raise AppError("file_not_found", 404)
        try:
            requested = Path(raw)
            path = requested.resolve(strict=True)
            permitted = media_kind(requested) and media_kind(path) and is_servable(requested)
        except (OSError, ValueError, RuntimeError):
            permitted = False
        if not permitted:
            raise AppError("file_not_found", 404)
        image = cache.thumbnail(path)
        if image is None:
            raise AppError("library_preview_missing", 404)
        self.send_response(200)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(image)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(image)

    def _send_download(self, query: dict) -> None:
        """GET /file?path=…[&dl=1]: only files from the output folder or the history."""
        p = query.get("path", [""])[0]
        path = Path(p)
        if not p or not is_servable(path):
            return self._error("file_not_found", 404)
        static_files.send_download(self, path, download=query.get("dl", ["0"])[0] == "1")
