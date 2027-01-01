"""Every answer comes from a local server over a real connection, because the
faults are in how the client reads a broken answer."""

import json
import socket
import threading
import time
import traceback
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import Mock

import httpx
import pytest

from straleio import DoRequest, Strale, StraleError
from straleio._charge_safety import without_api_key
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


BROKEN = {
    "a 200 cut off inside its JSON": (200, sends(200, '{"result": {"transaction_id": "t-1", "outp')),
    "a 200 whose connection drops": (0, sends(200, '{"result": {', length=500)),
    "a 200 with an empty object": (200, sends(200, {})),
    "a gateway 502 in JSON": (502, sends(502, {"status": "error", "code": 502, "message": "Application failed"})),
    "a gateway 502 with a numeric error_code": (502, sends(502, {"error_code": 502, "message": "Bad gateway"})),
    "a gateway 504 page": (504, sends(504, "<html>504</html>")),
    "an internal_error": (500, sends(500, {"error_code": "internal_error", "message": "Something went wrong"})),
    "a 502 that holds a result": (502, sends(502, {"result": RESULT})),
    "a dropped connection": (0, hangs_up),
    "a redirect to a closed port": (307, sends(307, "", location="http://127.0.0.1:1/")),
    "a redirect to no address": (0, sends(307, "", location="http:foo")),
    "a redirect to a bad host name": (0, sends(307, "", location="http://xn--/")),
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


@pytest.mark.parametrize("base_url", ["", "nowhere", "ftp://x", "http://[::1", "http://xn--"])
def test_an_address_that_cannot_be_used_is_not_called_charged(base_url):
    try:
        client = Strale(api_key=KEY, base_url=base_url)
    except Exception:
        return  # refused earlier still
    with client, pytest.raises(StraleError, match="Nothing was sent, so nothing was charged"):
        client.do(CALL)


def test_a_mistake_before_sending_is_raised_not_called_charged(api, monkeypatch):
    client, calls = api(sends(200, {"result": RESULT}))
    monkeypatch.setattr(client._client, "build_request", Mock(side_effect=TypeError("a bug")))
    with pytest.raises(TypeError, match="a bug"):
        client.do(CALL)
    assert calls == []


@pytest.mark.parametrize("details", [None, "soon", {"fix": "Retry with the same Idempotency-Key."}])
def test_a_new_call_that_is_already_running_gives_the_key(api, details):
    client, calls = api(sends(409, {"error_code": "request_in_progress", "message": "Running.", "details": details}))
    with pytest.raises(StraleError) as caught:
        client.do(CALL)
    key = calls[0]["headers"]["Idempotency-Key"]
    assert caught.value.details["idempotency_key"] == key
    assert str(caught.value).startswith("The call with this idempotency_key is still running. Call again")
    assert str(caught.value).endswith(f"idempotency_key: {key}")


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
    with pytest.raises(InvalidRequestError, match="Nothing was sent. For a new call, leave idempotency_key out."):
        client.do(replace(CALL, idempotency_key=key))
    assert calls == []


@pytest.mark.parametrize("lookup", [sends(502, {}), sends(200, {
    "id": "t-9", "status": "executing", "capability_slug": "x", "price_cents": 2, "latency_ms": None, "created_at": "",
}), sends(200, []), sends(200, {}), sends(307, "", location="http://xn--/")])
def test_an_accepted_call_whose_lookup_fails_still_gives_the_key(api, lookup):
    accepted = sends(202, {"result": {"transaction_id": "t-9", "status": "executing"}})
    client, calls = api(lambda h: (accepted if h.command == "POST" else lookup)(h), max_poll_wait=0.3)
    with pytest.raises(StraleError) as caught:
        client.do(CALL)
    assert "may still have completed and been charged" in str(caught.value)
    assert caught.value.details["transaction_id"] == "t-9"
    assert caught.value.details["idempotency_key"] == calls[0]["headers"]["Idempotency-Key"]


def test_a_slow_call_is_polled_to_its_result_and_paid_for_once(api):
    accepted = sends(202, {"result": {"transaction_id": "t-9", "status": "executing"}})
    detail = {"id": "t-9", "capability_slug": "x", "price_cents": 2, "latency_ms": 1, "created_at": ""}
    lookups = [
        sends(200, {**detail, "status": "executing"}),
        sends(200, {**detail, "status": "completed", "output": {"text": "paid"}}),
    ]
    client, calls = api(lambda h: (accepted if h.command == "POST" else lookups.pop(0))(h))
    assert client.do(CALL).output == {"text": "paid"}
    assert [c["method"] for c in calls].count("POST") == 1


def test_a_retry_that_meets_another_error_keeps_the_key(api):
    client, _ = api(sends(429, {"error_code": "rate_limited", "message": "Slow down.", "details": {"fix": "Wait."}}))
    with pytest.raises(StraleError) as caught:
        client.do(replace(CALL, idempotency_key="k-1"))
    assert caught.value.error_code == "rate_limited"
    assert caught.value.details == {"fix": "Wait.", "idempotency_key": "k-1"}
    assert str(caught.value).startswith("Slow down. The earlier call may still have been charged.")
    assert str(caught.value).endswith("idempotency_key: k-1")
    with pytest.raises(StraleError) as caught:
        client.do(CALL)
    assert str(caught.value) == "Slow down."


def test_a_retry_that_ran_and_failed_is_settled(api):
    details = {"transaction_id": "t-1"}
    client, _ = api(
        sends(500, {"error_code": "execution_failed", "message": "You were not charged.", "details": details})
    )
    with pytest.raises(ExecutionFailedError) as caught:
        client.do(replace(CALL, idempotency_key="k-1"))
    assert str(caught.value) == "You were not charged."
    assert caught.value.details == details


# The API sends these when it never got as far as the earlier call, so they have
# no transaction and do not say what became of it (solution-execute.ts,
# do/dispatch.ts, do-batch.ts).
@pytest.mark.parametrize(
    "status, code, message, details",
    [
        (500, "execution_failed", "Failed to process payment.", None),
        (503, "timeout_exceeded", "Wallet was contended by a concurrent request.", {"postgres_code": "55P03"}),
        (503, "timeout_exceeded", "The wallet was busy and the batch was not reserved.", {"postgres_code": "55P03"}),
    ],
    ids=["bundle", "call", "batch"],
)
def test_a_retry_that_never_reached_the_earlier_call_keeps_the_key(api, status, code, message, details):
    client, _ = api(sends(status, {"error_code": code, "message": message, **({"details": details} if details else {})}))
    with pytest.raises(StraleError) as caught:
        client.do(replace(CALL, idempotency_key="k-1"))
    assert caught.value.error_code == code
    assert caught.value.details == {**(details or {}), "idempotency_key": "k-1"}
    assert str(caught.value).startswith(f"{message} The earlier call may still have been charged.")


@pytest.mark.parametrize(
    "code, text",
    [
        ("request_in_progress", "The call with this idempotency_key is still running. Call again"),
        ("idempotency_key_reused", "Call again with the original inputs and this idempotency_key"),
    ],
)
def test_a_retry_that_conflicts_points_back_to_the_same_key(api, code, text):
    client, _ = api(sends(409, {"error_code": code, "message": "Use a new key.", "details": {"fix": "Send a new key."}}))
    with pytest.raises(StraleError) as caught:
        client.do(replace(CALL, idempotency_key="k-1"))
    assert caught.value.error_code == code
    assert text in str(caught.value) and "Use a new key" not in str(caught.value)
    assert caught.value.details == {"idempotency_key": "k-1"}


@pytest.mark.parametrize("value", [float("nan"), "\ud800", {1}], ids=["nan", "surrogate", "set"])
def test_inputs_that_cannot_be_sent_are_named_as_the_problem(api, value):
    client, calls = api(sends(200, {"result": RESULT}))
    with pytest.raises(InvalidRequestError) as caught:
        client.do(replace(CALL, inputs={"x": value}))
    assert str(caught.value) == (
        "The inputs hold a value that JSON cannot carry, such as NaN or broken text. "
        "Nothing was sent, so nothing was charged."
    )
    assert calls == []


def test_json_nested_too_deep_to_read_gives_the_key(api):
    client, _ = api(sends(200, "[" * 200_000))
    with pytest.raises(StraleError) as caught:
        client.do(CALL)
    assert caught.value.details["idempotency_key"]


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


@pytest.mark.parametrize("error", [httpx.LocalProtocolError, httpx.ConnectTimeout, httpx.ReadError, RuntimeError])
def test_a_network_error_that_quotes_a_header_is_not_shown(api, error):
    client, _ = api(None)
    client._client.send = Mock(side_effect=error(f"Illegal header value b'Bearer {KEY}'"))
    for call in (lambda: client.do(CALL), client.balance):
        with pytest.raises(StraleError) as caught:
            call()
        assert KEY not in "".join(traceback.format_exception(type(caught.value), caught.value, caught.value.__traceback__))


def test_a_blank_api_key_is_required():
    with pytest.raises(ValueError, match="api_key is required"):
        Strale(api_key=" \n")


def test_an_error_page_that_repeats_the_headers_is_quoted_without_the_key(api):
    client, _ = api(lambda h: sends(502, {"sent": h.headers["Authorization"]})(h))
    with pytest.raises(StraleError, match="HTTP 502") as caught:
        client.balance()
    assert KEY not in str(caught.value)


@pytest.mark.parametrize("as_json", [True, False])
def test_an_error_that_repeats_the_headers_is_shown_without_the_key(api, as_json):
    def answer(handler):
        sent = f"Bad header {handler.headers['Authorization']}"
        body = {"error_code": "unauthorized", "message": sent, "details": {"fix": sent, "seen": [sent]}}
        sends(401, body if as_json else sent)(handler)

    client, _ = api(answer)
    for call in (lambda: client.do(CALL), client.balance):
        with pytest.raises(StraleError) as caught:
            call()
        assert KEY not in f"{caught.value} {caught.value.details}"
        # An answer that is not JSON is never quoted.
        assert ("Bad header Bearer [API key]" in str(caught.value)) is as_json


def test_the_key_is_taken_out_of_text_and_of_json():
    assert without_api_key(f"Bearer {KEY}", KEY) == "Bearer [API key]"
    assert without_api_key({"a": [f"Bearer {KEY}", 1, None]}, KEY) == {"a": ["Bearer [API key]", 1, None]}
    assert without_api_key("Bearer ", "") == "Bearer "


@pytest.mark.parametrize("answer", [
    sends(502, {"code": 502}),
    sends(409, {"error_code": "request_in_progress", "message": "Still running."}),
])
def test_only_a_tool_whose_posts_are_not_kept_says_so(api, answer):
    client, _ = api(answer)
    with pytest.raises(StraleError) as posts:
        client.do(DoRequest(capability_slug="hacker-news-search", inputs={"query": "q"}, max_price_cents=10))
    assert "without a second charge. Exception: the posts this tool returns are sent once and not kept" in str(posts.value)
    for call in (CALL, DoRequest(task="find posts about x", max_price_cents=10)):
        with pytest.raises(StraleError) as other:
            client.do(call)
        assert "not kept" not in str(other.value)
