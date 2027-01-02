"""The tools on a real Composio client and session, with both servers stood in for locally.

0.1.6 passed tests that called its functions directly and still could not
register, or run, on any Composio release tried.
"""

import http.server
import json
import threading
from importlib.metadata import version
from types import SimpleNamespace
from unittest.mock import Mock

import httpx
import pytest
from composio import Composio

from composio_strale import strale_tools

# composio 0.32 renamed the option; the new name is ignored before that and the old one warns after.
_BEFORE_RENAME = tuple(int(n) for n in version("composio").split(".")[:2]) < (0, 32)
LOCAL_TOOLS = "custom_tools" if _BEFORE_RENAME else "local_tools"


@pytest.fixture
def server(monkeypatch):
    """Answers as Composio's session API and as Strale; keeps every request.

    An answer is a JSON body, or (status, headers, bytes) to misbehave.
    """
    seen = []

    def composio_session(body):
        tools = body["experimental"]["custom_tools"]
        return {
            "session_id": "trs_fixture",
            "config_version": 1,
            "config": {"user_id": body["user_id"], "preload": {"tools": []}},
            "mcp": {"type": "http", "url": f"{url}/mcp"},
            "tool_router_tools": [],
            "experimental": {
                "custom_tools": [{"slug": f"LOCAL_{t['slug']}", "original_slug": t["slug"]} for t in tools]
            },
        }

    answers = {
        "/session": composio_session,
        "/session/trs_fixture/tools": lambda _: {"items": [], "total_items": 0, "total_pages": 0, "current_page": 1},
        "/v1/capabilities": lambda _: {"capabilities": [{"slug": "iban-validate", "name": "IBAN", "price_cents": 5}]},
        "/v1/do": lambda _: {"result": {"transaction_id": "txn_1", "status": "completed", "output": {"valid": True}}, "meta": {}},
        "/v1/wallet/balance": lambda _: {"balance_cents": 200},
    }

    class Handler(http.server.BaseHTTPRequestHandler):
        def _answer(self):
            raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            path = self.path.split("?")[0]
            to_composio = "/tool_router" in path
            body = json.loads(raw) if raw else None
            seen.append(
                SimpleNamespace(
                    to="composio" if to_composio else "strale",
                    method=self.command,
                    path=path,
                    body=body,
                    headers=dict(self.headers),
                )
            )
            answer = answers[path.split("/tool_router")[1] if to_composio else path](body)
            status, extra, out = answer if isinstance(answer, tuple) else (200, {}, json.dumps(answer).encode())
            self.send_response(status)
            for name, value in extra.items():
                self.send_header(name, value)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)

        do_GET = do_POST = _answer

        def log_message(self, *_):
            pass

    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    url = f"http://127.0.0.1:{httpd.server_port}"
    threading.Thread(target=httpd.serve_forever, args=(0.01,), daemon=True).start()
    yield SimpleNamespace(url=url, seen=seen, answers=answers)
    httpd.shutdown()
    httpd.server_close()


@pytest.fixture
def composio(server):
    return Composio(api_key="fixture", base_url=server.url, allow_tracking=False)


@pytest.fixture
def session_with(composio, server):
    """A real session with the tools attached, made with the given Strale key."""

    def make(api_key="sk_fixture", **options):
        tools = strale_tools(composio, api_key=api_key, base_url=server.url, **options)
        return composio.create(user_id="user_1", experimental={LOCAL_TOOLS: tools})

    return make


@pytest.fixture
def run(session_with):
    """Run a tool as a session does and return what the agent gets back."""
    sessions = {}

    def call(slug, arguments, api_key="sk_fixture", **options):
        made_with = (api_key, *options.items())
        if made_with not in sessions:
            sessions[made_with] = session_with(api_key, **options)
        result = sessions[made_with].execute(slug, arguments=arguments)
        assert result.error is None, result.error
        return result.data

    return call


@pytest.fixture
def paid_request(monkeypatch):
    """Stands in for sending the paid request and is called with it. Every other request is really sent."""
    send, stand_in = httpx.Client.send, Mock()

    def sent(client, request, **kwargs):
        return stand_in(request) if request.url.path == "/v1/do" else send(client, request, **kwargs)

    monkeypatch.setattr(httpx.Client, "send", sent)
    return stand_in
