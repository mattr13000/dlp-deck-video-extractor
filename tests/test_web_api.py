"""Exercise API responses over a loopback HTTP connection."""
import json
import socket
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from http.server import HTTPServer
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import urlencode

from localserver import LocalServer
from dlp_deck.main import Server
from dlp_deck.web import handler


class KeepAliveHandler(handler.Handler):
    protocol_version = "HTTP/1.1"


class WebApiTests(unittest.TestCase):
    def enter_context(self, context):   # TestCase.enterContext needs Python 3.11
        value = context.__enter__()
        self.addCleanup(context.__exit__, None, None, None)
        return value

    def setUp(self):
        self.console = self.enter_context(patch.object(handler.traceback, "print_exc"))

    def shared_server(self):
        folder = self.enter_context(tempfile.TemporaryDirectory())
        shared = LocalServer("test", Path(folder), 0)
        stop = self.enter_context(patch.object(shared, "stop"))
        self.addCleanup(stop.assert_not_called)
        self.enter_context(patch.object(KeepAliveHandler, "ls", shared))
        return shared

    def exchange(self, client):
        with HTTPServer(("127.0.0.1", 0), KeepAliveHandler) as server:
            server.timeout = 2
            errors = self.enter_context(patch.object(server, "handle_error"))
            worker = threading.Thread(target=server.handle_request, daemon=True)
            worker.start()
            try:
                return client(server.server_port)
            finally:
                worker.join(3)
                self.assertFalse(worker.is_alive(), "The request thread is still blocked")
                errors.assert_not_called()

    def test_accepts_a_burst_of_connections(self):
        with Server(("127.0.0.1", 0), KeepAliveHandler) as server:   # listening, but not accepting yet
            for _ in range(40):
                self.addCleanup(socket.create_connection(server.server_address, timeout=2).close)

    def request(self, method, path, body=None, headers=None):
        def client(port):
            connection = HTTPConnection("127.0.0.1", port, timeout=2)
            try:
                connection.request(method, path, body, headers or {})
                response = connection.getresponse()
                return response.status, response.getheader("Content-Type"), json.loads(response.read())
            finally:
                connection.close()

        return self.exchange(client)

    def raw_request(self, request):
        def client(port):
            with socket.create_connection(("127.0.0.1", port), timeout=2) as connection:
                connection.sendall(request.format(port=port).encode("ascii"))
                with connection.makefile("rb") as stream:
                    return stream.read()

        return self.exchange(client)

    def test_unexpected_api_failure_reports_its_reason(self):
        failure = OSError("The output drive is not connected")
        with (
            patch.dict(handler.routes.GET_ROUTES, {"/api/status": Mock(side_effect=failure)}),
            patch.dict(handler.routes.POST_ROUTES, {"/api/open": Mock(side_effect=failure)}),
        ):
            for method, path, sent in (("GET", "/api/status", None), ("POST", "/api/open", b"{}")):
                with self.subTest(method=method):
                    self.console.reset_mock()
                    status, content_type, body = self.request(
                        method, path, sent, {"Content-Type": "application/json"},
                    )
                    self.assertEqual(status, 500)
                    self.assertTrue(content_type.startswith("application/json"))
                    self.assertEqual(body, {"error": str(failure)})
                    self.console.assert_called_once()

    def test_invalid_json_bodies_return_bad_content_type(self):
        for body in (b"[]", b"null", b"42", b"true", b'"text"', b"{", b"\xff"):
            with self.subTest(body=body):
                status, _, error = self.request(
                    "POST", "/api/info", body, {"Content-Type": "application/json"},
                )
                self.assertEqual(status, 400)
                self.assertEqual(error["code"], "bad_content_type")

    def test_refused_lengths_close_without_waiting_for_body(self):
        for length, status, code in (
            ("-1", 400, "bad_content_type"),
            ("invalid", 400, "bad_content_type"),
            ("1000001", 413, "too_large"),
        ):
            with self.subTest(length=length):
                response = self.raw_request(
                    "POST /api/info HTTP/1.1\r\nHost: localhost:{port}\r\n"
                    f"Content-Type: application/json\r\nContent-Length: {length}\r\n\r\n"
                )
                self.assertTrue(response.startswith(f"HTTP/1.1 {status} ".encode()), response)
                self.assertIn(b"Connection: close\r\n", response)
                self.assertEqual(json.loads(response.split(b"\r\n\r\n", 1)[1])["code"], code)

    def test_host_and_origin_refusals_keep_403(self):
        for headers, code in (
            ({"Host": "refused.invalid"}, "host_refused"),
            ({"Origin": "http://refused.invalid"}, "origin_refused"),
        ):
            with self.subTest(code=code):
                status, _, error = self.request("POST", "/api/info", b"[]", headers)
                self.assertEqual(status, 403)
                self.assertEqual(error["code"], code)

    def test_refused_content_type_closes_before_reading_following_bytes(self):
        response = self.raw_request(
            "POST /api/info HTTP/1.1\r\nHost: localhost:{port}\r\n"
            "Content-Type: text/plain\r\nContent-Length: 4\r\n\r\n"
            "test"
        )
        headers, body = response.split(b"\r\n\r\n", 1)
        self.assertTrue(headers.startswith(b"HTTP/1.1 400 "))
        self.assertIn(b"Connection: close", headers)
        self.assertEqual(json.loads(body)["code"], "bad_content_type")

    def test_shared_post_routes_reject_invalid_bodies_without_side_effects(self):
        shared = self.shared_server()
        shared.page_busy = True
        for path in ("/api/busy", "/api/restart", "/api/shutdown"):
            for body in (b"[]", b"{"):
                with self.subTest(path=path, body=body):
                    status, _, error = self.request(
                        "POST", path, body, {"Content-Type": "application/json"},
                    )
                    self.assertEqual(status, 400)
                    self.assertEqual(error["code"], "bad_content_type")
                    self.assertTrue(shared.page_busy)

    def test_shared_post_preserves_content_type_and_empty_body_behavior(self):
        shared = self.shared_server()
        status, _, _ = self.request("POST", "/api/busy", b"{}")
        self.assertEqual(status, 415)
        for body, busy in ((b'{"busy": true}', True), (b"", False)):
            status, _, result = self.request(
                "POST", "/api/busy", body, {"Content-Type": "application/json"},
            )
            self.assertEqual((status, result), (200, {"ok": True}))
            self.assertEqual(shared.page_busy, busy)

    def test_shared_get_failure_before_headers_returns_json(self):
        shared = self.shared_server()
        with patch.object(shared, "health", side_effect=RuntimeError("health failed")):
            status, content_type, body = self.request("GET", "/api/health")
        self.assertEqual(status, 500)
        self.assertTrue(content_type.startswith("application/json"))
        self.assertEqual(body, {"error": "health failed"})

    def test_shared_events_failure_does_not_append_json(self):
        shared = self.shared_server()
        with patch.object(shared, "_event", side_effect=RuntimeError("stream failed")):
            response = self.raw_request(
                "GET /api/events HTTP/1.1\r\nHost: localhost:{port}\r\n\r\n"
            )
        headers, body = response.split(b"\r\n\r\n", 1)
        self.assertIn(b"Content-Type: text/event-stream", headers)
        self.assertEqual(body, b"")

    def test_shared_events_streams_initial_health_until_client_leaves(self):
        self.shared_server()

        def client(port):
            with socket.create_connection(("127.0.0.1", port), timeout=2) as connection:
                connection.sendall(
                    f"GET /api/events HTTP/1.1\r\nHost: localhost:{port}\r\n\r\n".encode()
                )
                with connection.makefile("rb") as stream:
                    self.assertTrue(stream.readline().startswith(b"HTTP/1.1 200 "))
                    for line in stream:
                        if line == b"\r\n":
                            break
                    self.assertTrue(stream.readline().startswith(b"retry: "))
                    self.assertEqual(stream.readline(), b"\n")
                    self.assertEqual(stream.readline(), b"event: health\n")
                    self.assertTrue(stream.readline().startswith(b"data: "))

        self.exchange(client)

    def test_file_failure_after_headers_does_not_append_json(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "sample.mp4"
            path.write_bytes(b"video")
            for failure in (OSError("read failed"), BrokenPipeError()):
                with (
                    self.subTest(failure=type(failure).__name__),
                    patch.object(handler, "is_servable", return_value=True),
                    patch.object(handler.static_files, "open", side_effect=failure, create=True),
                ):
                    response = self.raw_request(
                        f"GET /file?{urlencode({'path': str(path)})} HTTP/1.1\r\n"
                        "Host: localhost:{port}\r\nConnection: close\r\n\r\n"
                    )
                    headers, body = response.split(b"\r\n\r\n", 1)
                    self.assertTrue(headers.startswith(b"HTTP/1.1 200 "))
                    self.assertEqual(body, b"")
