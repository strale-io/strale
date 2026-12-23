"""Every answer comes from a local server over a real connection, because the
faults are in how the client reads a broken answer."""

import json
import socket
import threading
import time
import traceback
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from straleio import DoRequest, Strale, StraleError
from straleio.errors import ExecutionFailedError, InvalidRequestError, TimeoutExceededError
from straleio.web3_assurance import Web3AssuranceClient

KEY = "sk_live_fixture"
REFUSED = "The Strale API key contains a line break or another character that cannot be sent. Copy it again."
RESULT = {"transaction_id": "t-1", "status": "completed", "price_cents": 2, "output": {"valid": True}}
CALL = DoRequest(capability_slug="vat-validate", inputs={"vat_number": "SE1"}, max_price_cents=10)


@pytest.fixture
def api():
    """Starts a server that answers with ``answer(handler)`` and returns a client and its calls."""
    started = []

    def start(answer, api_key=KEY, **options):
        calls = []

        class Handler(BaseHTTPRequestHandler):
            def handle_call(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                calls.append({"method": self.command, "headers": self.headers, "body": body})
                answer(self)

            do_GET = do_POST = handle_call

            def log_message(self, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.daemon_threads = True
        threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
        client = Strale(
            api_key=api_key, base_url=f"http://127.0.0.1:{server.server_port}", poll_interval=0.001, **options
        )
        started.append((server, client))
        return client, calls

    yield start
    for server, client in started:
        client.close()
        server.shutdown()
        server.server_close()


def sends(status, value, length=None):
    raw = value.encode() if isinstance(value, str) else json.dumps(value).encode()

    def answer(handler):
        handler.send_response(status)
        handler.send_header("Content-Length", str(length or len(raw)))
        handler.end_headers()
        handler.wfile.write(raw)

    return answer


def hangs_up(handler):
    handler.connection.shutdown(socket.SHUT_RDWR)


BROKEN = {
    "a 200 cut off inside its JSON": (200, sends(200, '{"result": {"transaction_id": "t-1", "outp')),
    "a 200 whose connection drops": (0, sends(200, '{"result": {', length=500)),
    "a 200 with an empty object": (200, sends(200, {})),
    "a gateway 502 in JSON": (502, sends(502, {"status": "error", "code": 502, "message": "Application failed"})),
    "a gateway 502 with a numeric error_code": (502, sends(502, {"error_code": 502, "message": "Bad gateway"})),
    "a gateway 504 page": (504, sends(504, "<html>504</html>")),
    "an internal_error": (500, sends(500, {"error_code": "internal_error", "message": "Something went wrong"})),
    "a dropped connection": (0, hangs_up),
}


@pytest.mark.parametrize("name", BROKEN)
def test_an_unclear_answer_gives_the_key_and_warns_of_a_charge(api, name):
    status, answer = BROKEN[name]
    client, calls = api(answer)
    with pytest.raises(StraleError) as caught:
        client.do(CALL)
    err = caught.value
    key = err.details["idempotency_key"]
    assert len(calls) == 1
    assert calls[0]["headers"]["Idempotency-Key"] == key
    assert err.status_code == status
    assert err.details["retryable"] is True
    assert str(err).endswith(
        "The call may still have completed and been charged. Call again with the same inputs and this "
        f"idempotency_key to collect the result without a second charge. idempotency_key: {key}"
    )


def test_a_timeout_carries_the_key(api):
    client, calls = api(lambda handler: time.sleep(1), timeout=0.2)
    with pytest.raises(TimeoutExceededError) as caught:
        client.do(CALL)
    assert str(caught.value).startswith("No answer within 0.2 seconds. The call may still have completed")
    assert caught.value.details["idempotency_key"] == calls[0]["headers"]["Idempotency-Key"]


def test_the_returned_key_collects_the_result(api):
    answers = [sends(502, {}), sends(200, {**RESULT, "meta": {"idempotency_replay": True}})]
    client, calls = api(lambda handler: answers.pop(0)(handler))
    with pytest.raises(StraleError) as caught:
        client.do(CALL)
    result = client.do(replace(CALL, idempotency_key=caught.value.details["idempotency_key"]))
    assert result.output == {"valid": True}
    assert calls[0]["headers"]["Idempotency-Key"] == calls[1]["headers"]["Idempotency-Key"]
    assert calls[0]["body"] == calls[1]["body"]


def test_each_new_call_has_its_own_key_and_the_callers_key_is_sent_as_it_is(api):
    client, calls = api(sends(200, {"result": RESULT}))
    client.do(CALL)
    client.do(CALL)
    client.do(replace(CALL, idempotency_key="order-1"))
    keys = [c["headers"]["Idempotency-Key"] for c in calls]
    assert keys[0] and keys[1] and keys[0] != keys[1]
    assert keys[2] == "order-1"


def test_a_call_that_never_left_says_nothing_was_charged():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    with Strale(api_key=KEY, base_url=f"http://127.0.0.1:{port}") as client:
        with pytest.raises(StraleError) as caught:
            client.do(CALL)
        assert str(caught.value) == (
            "Could not reach Strale (ConnectError). Nothing was sent, so nothing was charged."
        )
        assert "idempotency_key" not in caught.value.details
        with pytest.raises(StraleError) as caught:
            client.do(replace(CALL, idempotency_key="k-1"))
        assert "Nothing was sent this time. An earlier call" in str(caught.value)
        assert caught.value.details["idempotency_key"] == "k-1"
        with pytest.raises(StraleError, match="Network error"):
            client.balance()


def test_a_dry_run_never_warns_of_a_charge(api):
    client, _ = api(sends(502, {}))
    with pytest.raises(StraleError) as caught:
        client.do(replace(CALL, dry_run=True))
    assert str(caught.value) == (
        "HTTP 502 came back without a result from Strale. Nothing was charged. Try again."
    )


def test_the_recorded_answer_of_a_failed_call_is_raised(api):
    client, _ = api(
        sends(200, {"transaction_id": "t-1", "status": "failed", "output": None, "meta": {"idempotency_replay": True}})
    )
    with pytest.raises(ExecutionFailedError, match="failed and was not charged") as caught:
        client.do(replace(CALL, idempotency_key="k-1"))
    assert caught.value.transaction_id == "t-1"


@pytest.mark.parametrize("key", ["", "  ", "a\nb", "k-1\n", "k\u20131"])
def test_a_blank_or_damaged_idempotency_key_is_refused_before_anything_is_sent(api, key):
    client, calls = api(sends(200, {"result": RESULT}))
    with pytest.raises(InvalidRequestError, match="Nothing was sent"):
        client.do(replace(CALL, idempotency_key=key))
    assert calls == []


@pytest.mark.parametrize("lookup", [sends(502, {}), sends(200, {
    "id": "t-9", "status": "executing", "capability_slug": "x", "price_cents": 2, "latency_ms": None, "created_at": "",
})])
def test_an_accepted_call_whose_lookup_fails_still_gives_the_key(api, lookup):
    accepted = sends(202, {"result": {"transaction_id": "t-9", "status": "executing"}})
    client, calls = api(lambda h: (accepted if h.command == "POST" else lookup)(h), max_poll_wait=0.3)
    with pytest.raises(StraleError) as caught:
        client.do(CALL)
    assert "may still have completed and been charged" in str(caught.value)
    assert caught.value.details["transaction_id"] == "t-9"
    assert caught.value.details["idempotency_key"] == calls[0]["headers"]["Idempotency-Key"]


def test_a_result_with_a_short_provenance_is_returned(api):
    client, _ = api(sends(200, {"result": {**RESULT, "provenance": {"source": "vies"}}}))
    assert client.do(CALL).provenance.source == "vies"


def test_an_api_key_with_a_trailing_line_break_is_trimmed(api):
    client, calls = api(sends(200, {"balance_cents": 1, "currency": "EUR"}), api_key=f" {KEY}\r\n")
    client.balance()
    assert calls[0]["headers"]["Authorization"] == f"Bearer {KEY}"
    assert Web3AssuranceClient(api_key=f"{KEY}\n")._api_key == KEY


@pytest.mark.parametrize("make", [Strale, Web3AssuranceClient])
@pytest.mark.parametrize("key", ["sk_live_first\nsk_live_second", "sk_live_\u2013fixture"])
def test_an_api_key_that_cannot_be_sent_is_refused_without_being_quoted(make, key):
    with pytest.raises(ValueError) as caught:
        make(api_key=key)
    assert str(caught.value) == REFUSED
    assert "sk_live" not in "".join(traceback.format_exception_only(type(caught.value), caught.value))


def test_a_blank_api_key_is_required():
    with pytest.raises(ValueError, match="api_key is required"):
        Strale(api_key=" \n")


def test_an_error_page_that_repeats_the_headers_is_quoted_without_the_key(api):
    client, _ = api(lambda h: sends(502, {"sent": h.headers["Authorization"]})(h))
    with pytest.raises(StraleError, match="HTTP 502") as caught:
        client.balance()
    assert KEY not in str(caught.value)
