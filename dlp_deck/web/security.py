"""Local only: no calls from the network, nor from other websites open in the browser."""
from __future__ import annotations


def local_hosts(port: int) -> set[str]:
    """Accepted Host headers (anything else may be DNS rebinding)."""
    return {f"127.0.0.1:{port}", f"localhost:{port}", f"[::1]:{port}"}


def allowed_origins(port: int, extra: set[str]) -> set[str]:
    """The page itself, plus the origins given with --allow-origin."""
    return {f"http://{h}" for h in local_hosts(port)} | extra


def check(headers, port: int, extra_origins: set[str]) -> str | None:
    """None when the request may go on, else the error key to answer with (403)."""
    if (headers.get("Host") or "").lower() not in local_hosts(port):
        return "host_refused"
    origin = headers.get("Origin")
    if origin and origin not in allowed_origins(port, extra_origins):
        return "origin_refused"
    return None
