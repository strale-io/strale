"""A local server for tests/test_charge_safety.py. The same file in langchain-strale and crewai-strale.

The answers come over a real connection, because the faults are in how the
client reads a broken answer.
"""

import json
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

# What the API answers to a repeated key. A test in apps/api keeps this file true.
REPLAYED = json.loads(
    (Path(__file__).parents[3] / "apps/api/src/lib/do/__fixtures__/replayed-call.json").read_text(encoding="utf-8")
)
CAPABILITIES = [
    {
        "slug": slug,
        "name": slug,
        "description": "d",
        "category": "validation",
        "price_cents": price,
        "is_free_tier": free,
        "input_schema": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]},
    }
    for slug, price, free in (("vat-validate", 2, False), ("iban-validate", 2, True))
]


def sends(status, value, length=None, location=None):
    raw = value.encode() if isinstance(value, str) else json.dumps(value).encode()

    def answer(handler):
        handler.send_response(status)
        handler.send_header("Content-Length", str(length or len(raw)))
        if location:
            handler.send_header("Location", location)
        handler.end_headers()
        handler.wfile.write(raw)

    return answer


def hangs_up(handler):
    handler.connection.shutdown(socket.SHUT_RDWR)


@pytest.fixture
def api():
    """``api(answer)`` starts a server and returns its URL and the POST calls it gets."""
    servers = []

    def start(answer):
        calls = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                sends(200, {"capabilities": CAPABILITIES})(self)

            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                calls.append(
                    {"path": self.path, "key": self.headers.get("Idempotency-Key"), "headers": self.headers, "body": body}
                )
                answer(self)

            def log_message(self, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.daemon_threads = True
        threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
        servers.append(server)
        return f"http://127.0.0.1:{server.server_port}", calls

    yield start
    for server in servers:
        server.shutdown()
        server.server_close()


@pytest.fixture
def closed_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]
