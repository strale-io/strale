"""The tools on a real Composio client, not a stand-in.

Every other test here calls the functions directly. 0.1.6 passed all of those
and still could not register, or run, on any Composio release tried.
"""

import http.server
import json
import threading

import pytest
from composio import Composio

from composio_strale import register_strale_tools

SLUGS = ["STRALE_SEARCH", "STRALE_EXECUTE", "STRALE_BALANCE"]


@pytest.fixture
def strale(monkeypatch):
    """A local stand-in for the Strale API; yields its base URL and the requests it saw."""
    seen = []

    class Server(http.server.BaseHTTPRequestHandler):
        def _answer(self):
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            seen.append((self.command, self.path.split("?")[0], json.loads(body) if body else None, dict(self.headers)))
            answers = {
                "/v1/suggest/typeahead": {"results": [{"type": "capability", "slug": "iban-validate", "name": "IBAN"}]},
                "/v1/do": {"result": {"status": "completed", "output": {"valid": True}}, "meta": {}},
                "/v1/wallet/balance": {"balance_cents": 200},
            }
            out = json.dumps(answers[self.path.split("?")[0]]).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)

        do_GET = do_POST = _answer

        def log_message(self, *_):
            pass

    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Server)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}", seen
    server.shutdown()
    server.server_close()


@pytest.fixture
def composio(strale):
    client = Composio(api_key="fixture", allow_tracking=False)
    register_strale_tools(client, api_key="sk_fixture", base_url=strale[0])
    return client


def _run(composio, slug, arguments):
    result = composio.tools.execute(user_id="default", slug=slug, arguments=arguments)
    assert result["successful"], result["error"]
    return result["data"]


def test_search_execute_and_balance_run_by_their_documented_slugs(composio, strale):
    found = _run(composio, "STRALE_SEARCH", {"query": "iban"})
    assert [c["slug"] for c in found["capabilities"]] == ["iban-validate"]
    done = _run(composio, "STRALE_EXECUTE", {"capability_slug": "iban-validate", "inputs": {"iban": "x"}})
    assert done["output"] == {"valid": True}
    assert _run(composio, "STRALE_BALANCE", {})["balance_cents"] == 200

    method, path, body, headers = strale[1][1]
    assert (method, path) == ("POST", "/v1/do")
    assert body["capability_slug"] == "iban-validate"
    assert headers["Idempotency-Key"]


def test_an_agent_gets_the_tools_with_their_inputs(composio):
    tools = {t["function"]["name"]: t["function"] for t in composio.tools.get(user_id="default", tools=SLUGS)}
    assert sorted(tools) == sorted(SLUGS)
    assert "idempotency_key" in tools["STRALE_EXECUTE"]["parameters"]["properties"]
    assert "query" in tools["STRALE_SEARCH"]["parameters"]["properties"]


def test_a_composio_without_custom_tool_is_refused_with_the_way_out():
    class Newer:
        tools = object()

    with pytest.raises(RuntimeError, match=r"composio>=0\.11,<0\.14.*mcp"):
        register_strale_tools(Newer(), api_key="sk_fixture")
