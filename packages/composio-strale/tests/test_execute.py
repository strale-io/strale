"""strale_execute: the client timeout and the idempotency key.

The server may run a call for up to 60 seconds and charges it when it
succeeds, whether or not the client is still listening.
"""

import http.server
import json
import re
import threading
from pathlib import Path
from unittest.mock import Mock, patch

import httpx
import pytest

from composio_strale import StraleToolkit
from composio_strale.toolkit import StraleExecuteInput

SERVER_MAX_SECONDS = 60


def _execute(request, **post):
    tools = {}

    class Registry:
        def custom_tool(self, **kwargs):
            def register(fn):
                tools[fn.__name__] = fn
                return fn

            return register

    StraleToolkit(api_key="sk_test_123").register(Mock(tools=Registry()))
    with patch("composio_strale.toolkit.httpx.post", **post) as sent:
        return tools["strale_execute"](request), sent


def _request(**extra):
    return StraleExecuteInput(capability_slug="page-speed-test", inputs={"url": "https://example.com"}, **extra)


OK = {"return_value": Mock(json=lambda: {"result": {"status": "completed"}, "meta": {}})}


def test_waits_longer_than_the_server_may_run():
    _, sent = _execute(_request(), **OK)
    assert sent.call_args.kwargs["timeout"] > SERVER_MAX_SECONDS


def test_the_server_maximum_above_is_the_servers_own():
    source = Path(__file__).resolve().parents[3] / "apps/api/src/lib/do/timeout.ts"
    if not source.is_file():
        pytest.skip("server source not in this checkout")
    found = re.search(r"DO_MAX_TIMEOUT_SECONDS = (\d+);", source.read_text(encoding="utf-8"))
    assert found and int(found[1]) == SERVER_MAX_SECONDS


def test_every_call_carries_its_own_idempotency_key():
    keys = [_execute(_request(), **OK)[1].call_args.kwargs["headers"]["Idempotency-Key"] for _ in range(2)]
    assert all(0 < len(k) <= 255 for k in keys)
    assert keys[0] != keys[1]


def test_a_key_the_caller_sends_is_used():
    _, sent = _execute(_request(idempotency_key="order-7"), **OK)
    assert sent.call_args.kwargs["headers"]["Idempotency-Key"] == "order-7"
    assert "idempotency_key" not in sent.call_args.kwargs["json"]


def test_a_timeout_hands_back_the_key_that_collects_the_result():
    result, sent = _execute(_request(), side_effect=httpx.ReadTimeout("timed out"))
    assert sent.call_count == 1
    assert result["idempotency_key"] == sent.call_args.kwargs["headers"]["Idempotency-Key"]
    assert "may still have completed and been charged" in result["error"]


@pytest.mark.parametrize("error", [httpx.ConnectError, httpx.ReadError, httpx.RemoteProtocolError])
def test_a_lost_connection_hands_back_the_key_too(error):
    result, sent = _execute(_request(), side_effect=error("gone"))
    assert result["idempotency_key"] == sent.call_args.kwargs["headers"]["Idempotency-Key"]
    assert "may still have completed and been charged" in result["error"]


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(502, text="<html>Bad gateway</html>"),
        httpx.Response(500, json={"error_code": "internal_error", "message": "Internal error"}),
    ],
)
def test_an_answer_that_says_nothing_about_the_charge_hands_back_the_key(response):
    result, sent = _execute(_request(), return_value=response)
    assert result["idempotency_key"] == sent.call_args.kwargs["headers"]["Idempotency-Key"]
    assert f"HTTP {response.status_code}" in result["error"]


def test_a_failure_the_server_explains_is_passed_on_unchanged():
    body = {"error_code": "execution_failed", "message": "The tool failed. You were not charged."}
    result, _ = _execute(_request(), return_value=httpx.Response(500, json=body))
    assert result == body


def test_replaying_a_failed_call_says_it_was_free_and_to_drop_the_key():
    body = {"status": "failed", "price_cents": 5, "output": None, "meta": {"idempotency_replay": True}}
    result, _ = _execute(_request(idempotency_key="order-7"), return_value=httpx.Response(200, json=body))
    assert result["status"] == "failed"
    assert "was not charged" in result["error"]
    assert "without idempotency_key" in result["error"]


def test_replaying_a_completed_call_is_not_an_error():
    body = {"status": "completed", "output": {"ok": True}, "meta": {"idempotency_replay": True}}
    result, _ = _execute(_request(idempotency_key="order-7"), return_value=httpx.Response(200, json=body))
    assert result == body


def test_a_timeout_and_a_retry_charge_once():
    """Against a local server that charges each new Idempotency-Key, listening client or not."""
    charged, by_key, first_done = [], {}, threading.Event()

    class Server(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            self.rfile.read(int(self.headers["Content-Length"]))
            key = self.headers.get("Idempotency-Key")
            replay = key is not None and key in by_key
            if not replay:
                first = not charged
                charged.append(key)
                by_key[key] = f"txn_{len(charged)}"
                if first:
                    timed_out.wait(10)  # the client gives up while the call runs
            body = json.dumps(
                {"transaction_id": by_key[key], "status": "completed", "meta": {"idempotency_replay": replay}}
            ).encode()
            try:
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except OSError:
                pass  # nobody is listening any more
            first_done.set()

        def log_message(self, *_):
            pass

    timed_out = threading.Event()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Server)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def post(url, timeout, **kwargs):
        with httpx.Client(trust_env=False) as client:
            return client.post(
                f"http://127.0.0.1:{server.server_port}/v1/do", timeout=0.5 if not charged else 10, **kwargs
            )

    try:
        try:
            first, _ = _execute(_request(), side_effect=post)
        except httpx.TimeoutException:  # 0.1.6 let the timeout escape
            first = {}
        timed_out.set()
        assert first_done.wait(10)
        returned = {"idempotency_key": first["idempotency_key"]} if "idempotency_key" in first else {}
        second, _ = _execute(_request(**returned), side_effect=post)
    finally:
        server.shutdown()
        server.server_close()

    assert len(charged) == 1, "the retry was charged a second time"
    assert second["transaction_id"] == "txn_1"
