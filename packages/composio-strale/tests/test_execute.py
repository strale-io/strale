"""strale_execute: the client timeout and the idempotency key.

The server may run a call for up to 60 seconds and charges it when it
succeeds, whether or not the client is still listening.
"""

import http.server
import json
import re
import threading
from pathlib import Path
from unittest.mock import Mock

import httpx
import pytest

from composio_strale import strale_tools

SERVER_MAX_SECONDS = 60


@pytest.fixture
def execute(run, paid_request):
    """STRALE_EXECUTE through a real Composio session, with only the paid request stood in for."""

    def call(arguments, **answer):
        paid_request.reset_mock(return_value=True, side_effect=True)
        paid_request.configure_mock(**answer)
        return run("STRALE_EXECUTE", arguments), paid_request

    return call


def _request(**extra):
    return {"capability_slug": "page-speed-test", "inputs": {"url": "https://example.com"}, **extra}


def _body(sent):
    return json.loads(sent.call_args.args[0].content)


def _key(sent):
    return sent.call_args.args[0].headers["Idempotency-Key"]


OK = {"return_value": Mock(status_code=200, json=lambda: {"result": {"transaction_id": "txn_1", "status": "completed"}, "meta": {}})}


def test_waits_longer_than_the_server_may_run(execute):
    _, sent = execute(_request(), **OK)
    assert sent.call_args.args[0].extensions["timeout"]["read"] > SERVER_MAX_SECONDS


def test_the_server_maximum_above_is_the_servers_own():
    source = Path(__file__).resolve().parents[3] / "apps/api/src/lib/do/timeout.ts"
    if not source.is_file():
        pytest.skip("server source not in this checkout")
    found = re.search(r"DO_MAX_TIMEOUT_SECONDS = (\d+);", source.read_text(encoding="utf-8"))
    assert found and int(found[1]) == SERVER_MAX_SECONDS


def test_every_call_carries_its_own_idempotency_key(execute):
    keys = [_key(execute(_request(), **OK)[1]) for _ in range(2)]
    assert all(0 < len(k) <= 255 for k in keys)
    assert keys[0] != keys[1]


def test_a_key_the_caller_sends_is_used(execute):
    _, sent = execute(_request(idempotency_key="order-7"), **OK)
    assert _key(sent) == "order-7"
    assert "idempotency_key" not in _body(sent)


def test_a_timeout_hands_back_the_key_that_collects_the_result(execute):
    result, sent = execute(_request(), side_effect=httpx.ReadTimeout("timed out"))
    assert sent.call_count == 1
    assert result["idempotency_key"] == _key(sent)
    assert "may still have completed and been charged" in result["error"]


@pytest.mark.parametrize("error", [httpx.ReadError, httpx.WriteError, httpx.DecodingError, httpx.InvalidURL, RuntimeError])
def test_a_lost_connection_hands_back_the_key_too(execute, error):
    result, sent = execute(_request(), side_effect=error("gone"))
    assert result["idempotency_key"] == _key(sent)
    assert "may still have completed and been charged" in result["error"]


def test_a_corrupt_answer_hands_back_the_key(run, server):
    server.answers["/v1/do"] = lambda _: (200, {"Content-Encoding": "gzip"}, b"not gzip")
    result = run("STRALE_EXECUTE", _request())
    (sent,) = [r for r in server.seen if r.path == "/v1/do"]
    assert result["idempotency_key"] == sent.headers["Idempotency-Key"]
    assert "may still have completed and been charged" in result["error"]


NEVER_SENT = [
    httpx.ConnectError("x"),
    httpx.ConnectTimeout("x"),
    httpx.ProxyError("x"),
    httpx.UnsupportedProtocol("x"),
]


@pytest.mark.parametrize("error", NEVER_SENT)
def test_a_call_that_never_left_is_not_called_charged(execute, error):
    result, _ = execute(_request(), side_effect=error)
    assert "nothing was charged" in result["error"]
    assert "may still" not in result["error"]


@pytest.mark.parametrize("error", NEVER_SENT)
def test_a_retry_that_never_left_keeps_the_key_of_the_first_call(execute, error):
    result, _ = execute(_request(idempotency_key="order-7"), side_effect=error)
    assert result["idempotency_key"] == "order-7"
    assert "the earlier call may still have been charged" in result["error"]


@pytest.mark.parametrize("location", ["mailto:a", "http:foo", "http://xn--/"])
def test_a_bad_redirect_hands_back_the_key(run, server, location):
    server.answers["/v1/do"] = lambda _: (307, {"Location": location}, b"")
    result = run("STRALE_EXECUTE", _request())
    (sent,) = [r for r in server.seen if r.path == "/v1/do"]
    assert result["idempotency_key"] == sent.headers["Idempotency-Key"]
    assert "may still have completed and been charged" in result["error"]


@pytest.mark.parametrize("base_url", ["", "nowhere", "http:foo", "ftp://x", "http://[::1", "http://xn--"])
def test_an_address_that_cannot_be_used_is_not_called_charged(composio, base_url):
    execute = strale_tools(composio, api_key="sk_fixture", base_url=base_url)[1]
    result = execute.execute(execute.input_params(**_request()), None)
    assert result["error"].endswith("Nothing was sent, so nothing was charged.")
    retry = execute.execute(execute.input_params(**_request(idempotency_key="order-7")), None)
    assert retry["idempotency_key"] == "order-7"


def test_a_mistake_before_sending_is_raised_not_called_charged(composio, monkeypatch):
    execute = strale_tools(composio, api_key="sk_fixture")[1]
    monkeypatch.setattr(httpx.Client, "build_request", Mock(side_effect=TypeError("a bug")))
    with pytest.raises(TypeError, match="a bug"):
        execute.execute(execute.input_params(**_request()), None)


@pytest.mark.parametrize("damaged", [" ", "order\n7", "ordér-7"])
def test_a_damaged_key_is_refused_instead_of_starting_a_new_call(execute, damaged):
    result, sent = execute(_request(idempotency_key=damaged), **OK)
    sent.assert_not_called()
    assert "exactly as the earlier call returned it" in result["error"]


@pytest.fixture
def priced_tool(server):
    """Strale's own rule on price (apps/api/src/routes/do.ts) for a tool that costs 20 cents. Returns what was charged."""
    charged = []

    def do(body):
        if body["max_price_cents"] < 20:
            refusal = {
                "error_code": "budget_exceeded",
                "message": f"Capability 'page-speed-test' costs €0.20 (20 cents) which exceeds your max_price_cents of {body['max_price_cents']}.",
                "details": {"capability_slug": "page-speed-test", "actual_price_cents": 20, "fix": "Raise 'max_price_cents' to at least 20."},
            }
            return 402, {}, json.dumps(refusal).encode()
        charged.append(20)
        return {"result": {"transaction_id": "txn_1", "status": "completed", "price_cents": 20}, "meta": {}}

    server.answers["/v1/do"] = do
    return charged


def test_a_paid_tool_does_not_run_until_its_price_is_approved(run, priced_tool):
    refused = run("STRALE_EXECUTE", _request())
    assert priced_tool == []
    assert refused == {
        "error_code": "budget_exceeded",
        "error": (
            "'page-speed-test' costs €0.20 (20 cents) a call and did not run. This call was not charged. No price "
            "that high was approved. To run it, tell your user the price, then call strale_execute again with "
            "max_price_cents 20."
        ),
        "price_cents": 20,
    }
    assert run("STRALE_EXECUTE", _request(max_price_cents=refused["price_cents"]))["status"] == "completed"
    assert priced_tool == [20]


def test_the_application_can_approve_a_price_beforehand(run, priced_tool):
    assert run("STRALE_EXECUTE", _request(), max_price_cents=20)["status"] == "completed"
    assert priced_tool == [20]


def test_an_agent_cannot_go_above_the_applications_limit(run, priced_tool):
    refused = run("STRALE_EXECUTE", _request(max_price_cents=500), max_price_cents=10)
    assert priced_tool == []
    assert "allows at most €0.10 (10 cents) a call, and max_price_cents cannot raise that" in refused["error"]
    assert "call strale_execute again" not in refused["error"]


def test_an_agent_can_go_below_the_applications_limit(run, priced_tool):
    assert run("STRALE_EXECUTE", _request(max_price_cents=5), max_price_cents=50)["price_cents"] == 20
    assert priced_tool == []


def test_a_retry_refused_for_its_price_keeps_the_key(run, priced_tool):
    """The first call never arrived, so this one would be the first charge and needs its own approval."""
    refused = run("STRALE_EXECUTE", _request(idempotency_key="order-7"))
    assert priced_tool == []
    assert refused["idempotency_key"] == "order-7"
    assert refused["error"].endswith("with max_price_cents 20 and the same idempotency_key.")


def test_a_free_tool_past_its_free_calls_says_when_they_reset(execute):
    calls = {"monthly_limit": 1, "resets_at": "2027-02-01T00:00:00Z"}
    body = {"error_code": "budget_exceeded", "message": "…", "details": {"actual_price_cents": 5, "free_calls": calls}}
    result, _ = execute(_request(), return_value=httpx.Response(402, json=body))
    assert result["price_cents"] == 5 and result["free_calls"] == calls


@pytest.mark.parametrize("details", [None, {}, {"actual_price_cents": "20"}])
def test_a_price_refusal_without_a_price_is_passed_on(execute, details):
    body = {"error_code": "budget_exceeded", "message": "Too dear.", "details": details}
    assert execute(_request(), return_value=httpx.Response(402, json=body))[0] == body


def test_the_limit_sent_without_an_approved_price_is_the_mcp_servers_free_only_limit(execute):
    sent = _body(execute(_request(), **OK)[1])["max_price_cents"]
    source = Path(__file__).resolve().parents[2] / "mcp-server/src/tools.ts"
    if not source.is_file():
        pytest.skip("MCP server source not in this checkout")
    found = re.search(r"FREE_ONLY_MAX_PRICE_CENTS = (\d+);", source.read_text(encoding="utf-8"))
    assert found and int(found[1]) == sent


@pytest.mark.parametrize("limit", [0, -5, 2.5, "20", True, 2001])
def test_a_limit_the_api_would_not_take_is_refused_when_the_tools_are_made(composio, limit):
    with pytest.raises(ValueError, match="whole number of euro cents"):
        strale_tools(composio, api_key="sk_fixture", max_price_cents=limit)


def test_the_highest_limit_taken_is_the_apis_own(composio):
    source = Path(__file__).resolve().parents[3] / "apps/api/src/routes/do.ts"
    if not source.is_file():
        pytest.skip("API source not in this checkout")
    highest = int(re.search(r"MAX_PRICE_CAP_CENTS = (\d+);", source.read_text(encoding="utf-8"))[1])
    strale_tools(composio, api_key="sk_fixture", max_price_cents=highest)
    with pytest.raises(ValueError, match=f"from 1 to {highest}"):
        strale_tools(composio, api_key="sk_fixture", max_price_cents=highest + 1)


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(502, text="<html>Bad gateway</html>"),
        httpx.Response(500, json={"error_code": "internal_error", "message": "Internal error"}),
        # Railway's edge, for Accept: application/json.
        httpx.Response(502, json={"status": "error", "code": 502, "message": "Application failed to respond"}),
        httpx.Response(524, json={"status": 524, "error_code": 524, "title": "Error 524: A timeout occurred"}),
        httpx.Response(200, json={"status": "ok"}),
        httpx.Response(200, json={"result": {}}),
        httpx.Response(200, json=[]),
        httpx.Response(200, text=""),
        httpx.Response(502, json={"transaction_id": "txn_1", "status": "completed"}),
        httpx.Response(307, headers={"Location": "/elsewhere"}),
    ],
)
def test_an_answer_that_says_nothing_about_the_charge_hands_back_the_key(execute, response):
    result, sent = execute(_request(), return_value=response)
    assert result["idempotency_key"] == _key(sent)
    assert f"HTTP {response.status_code}" in result["error"]
    assert "may still have completed and been charged" in result["error"]


def test_a_redirect_is_not_followed(run, server):
    server.answers["/v1/do"] = lambda _: (307, {"Location": "/elsewhere"}, b"")
    server.answers["/elsewhere"] = lambda _: {"transaction_id": "txn_1", "status": "completed", "output": {}}
    result = run("STRALE_EXECUTE", _request())
    assert "HTTP 307" in result["error"]
    assert [r.path for r in server.seen if r.to == "strale"] == ["/v1/do"]


def test_json_nested_too_deep_to_read_hands_back_the_key(run, server):
    server.answers["/v1/do"] = lambda _: (200, {}, b"[" * 200_000)
    result = run("STRALE_EXECUTE", _request())
    (sent,) = [r for r in server.seen if r.path == "/v1/do"]
    assert result["idempotency_key"] == sent.headers["Idempotency-Key"]
    assert "may still have completed and been charged" in result["error"]


@pytest.mark.parametrize("value", [float("nan"), float("inf"), "\ud800", {1}], ids=["nan", "inf", "surrogate", "set"])
def test_inputs_that_cannot_be_sent_are_named_as_the_problem(execute, value):
    result, sent = execute(_request(inputs={"x": value}), **OK)
    sent.assert_not_called()
    assert result == {
        "error": (
            "The inputs hold a value that JSON cannot carry, such as NaN or broken text. "
            "Nothing was sent, so nothing was charged."
        )
    }


@pytest.fixture
def slow_tool(server):
    """Strale as it runs a slow tool: charged and answered with 202, then 409 while it runs, then the result."""
    charged = {}

    def do(_):
        key = [r for r in server.seen if r.path == "/v1/do"][-1].headers["Idempotency-Key"]
        charged[key] = charged.get(key, 0) + 1
        if charged[key] == 1:
            result = {
                "transaction_id": f"txn_{len(charged)}",
                "status": "executing",
                "capability_used": "document-ocr",
                "price_cents": 10,
                "poll_url": f"/v1/transactions/txn_{len(charged)}",
            }
            return 202, {}, json.dumps({"result": result, "meta": {"audit": {"status": "pending"}}}).encode()
        if charged[key] == 2:
            body = {"error_code": "request_in_progress", "message": "The original request is still running."}
            return 409, {}, json.dumps(body).encode()
        return {
            "transaction_id": f"txn_{len(charged)}",
            "status": "completed",
            "output": {"text": "paid"},
            "meta": {"idempotency_replay": True},
        }

    server.answers["/v1/do"] = do
    return charged


def test_a_slow_tool_is_paid_for_once_and_its_result_collected(run, slow_tool):
    request = _request()
    accepted = run("STRALE_EXECUTE", request)
    (key,) = slow_tool
    assert accepted["status"] == "executing"
    assert accepted["transaction_id"] == "txn_1"
    assert "output" not in accepted
    assert accepted["idempotency_key"] == key
    assert accepted["message"] == (
        "The call is still running and is already paid for. Call strale_execute again with the same inputs and "
        "this idempotency_key in a few seconds to collect the result without a second charge."
    )

    running = run("STRALE_EXECUTE", {**request, "idempotency_key": accepted["idempotency_key"]})
    assert running["error_code"] == "request_in_progress"
    assert running["idempotency_key"] == key
    assert "still running" in running["message"] and "in a few seconds" in running["message"]

    done = run("STRALE_EXECUTE", {**request, "idempotency_key": running["idempotency_key"]})
    assert done["output"] == {"text": "paid"}
    assert list(slow_tool) == [key], "the slow call was charged a second time"


def test_a_new_call_that_is_already_running_hands_back_the_key(execute):
    body = {"error_code": "request_in_progress", "message": "Retry with the same Idempotency-Key."}
    result, sent = execute(_request(), return_value=httpx.Response(409, json=body))
    assert result == {
        "error_code": "request_in_progress",
        "message": (
            "The call with this idempotency_key is still running. Call strale_execute again with the same inputs "
            "and this idempotency_key in a few seconds to collect the result without a second charge."
        ),
        "idempotency_key": _key(sent),
    }


@pytest.mark.parametrize("status, code", [(429, "rate_limited"), (401, "unauthorized"), (402, "insufficient_balance")])
def test_a_retry_that_meets_another_error_keeps_the_key(execute, status, code):
    body = {"error_code": code, "message": "Not now.", "details": {"fix": "Later."}}
    result, _ = execute(_request(idempotency_key="order-7"), return_value=httpx.Response(status, json=body))
    assert result["idempotency_key"] == "order-7"
    assert "The earlier call may still have been charged" in result["error"]
    assert {k: result[k] for k in body} == body
    first_call, _ = execute(_request(), return_value=httpx.Response(status, json=body))
    assert first_call == body


def test_a_key_sent_with_other_inputs_asks_for_the_original_ones(execute):
    body = {"error_code": "idempotency_key_reused", "message": "… Use a new key.", "details": {"fix": "Send a new key."}}
    result, _ = execute(_request(idempotency_key="order-7"), return_value=httpx.Response(409, json=body))
    assert result["idempotency_key"] == "order-7"
    assert "may already have been charged" in result["error"]
    assert "with the original inputs and this idempotency_key" in result["error"]
    assert "Use a new key" not in str(result) and "Send a new key" not in str(result)


@pytest.mark.parametrize("key", [{}, {"idempotency_key": "order-7"}])
def test_a_failure_the_server_explains_is_passed_on_unchanged(execute, key):
    body = {"error_code": "execution_failed", "message": "The tool failed. You were not charged."}
    result, _ = execute(_request(**key), return_value=httpx.Response(500, json=body))
    assert result == body


def test_replaying_a_failed_call_says_it_was_free_and_to_drop_the_key(execute):
    body = {"transaction_id": "txn_1", "status": "failed", "price_cents": 5, "output": None, "meta": {"idempotency_replay": True}}
    result, _ = execute(_request(idempotency_key="order-7"), return_value=httpx.Response(200, json=body))
    assert result["status"] == "failed"
    assert "was not charged" in result["error"]
    assert "without idempotency_key" in result["error"]


@pytest.mark.parametrize("meta", [["x"], "x", None])
def test_a_failed_call_with_unexpected_meta_is_passed_on(execute, meta):
    body = {"transaction_id": "txn_1", "status": "failed", "meta": meta}
    result, _ = execute(_request(), return_value=httpx.Response(200, json=body))
    assert result == body


def test_replaying_a_completed_call_is_not_an_error(execute):
    body = {"transaction_id": "txn_1", "status": "completed", "output": {"ok": True}, "meta": {"idempotency_replay": True}}
    result, _ = execute(_request(idempotency_key="order-7"), return_value=httpx.Response(200, json=body))
    assert result == body


def test_a_timeout_and_a_retry_charge_once(session_with, paid_request):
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

    def post(request):
        return httpx.post(
            f"http://127.0.0.1:{server.server_port}/charge",
            content=request.content,
            headers={"Idempotency-Key": request.headers["Idempotency-Key"]},
            timeout=0.5 if not charged else 10,
            trust_env=False,
        )

    paid_request.side_effect = post
    session = session_with()

    def call(**arguments):
        return session.execute("STRALE_EXECUTE", arguments=_request(**arguments)).data

    try:
        first = call()
        timed_out.set()
        assert first_done.wait(10)
        returned = {"idempotency_key": first["idempotency_key"]} if "idempotency_key" in first else {}
        second = call(**returned)
    finally:
        server.shutdown()
        server.server_close()

    assert len(charged) == 1, "the retry was charged a second time"
    assert second["transaction_id"] == "txn_1"


@pytest.mark.parametrize("answer", [
    (502, {}, b"{}"),
    (409, {}, b'{"error_code": "request_in_progress", "message": "Still running."}'),
    (202, {}, b'{"result": {"transaction_id": "t-9", "status": "executing"}, "meta": {}}'),
])
def test_only_a_tool_whose_posts_are_not_kept_says_so(run, server, answer):
    server.answers["/v1/do"] = lambda _: answer
    posts = run("STRALE_EXECUTE", _request(capability_slug="hacker-news-search", inputs={"query": "q"}))
    assert "without a second charge. Exception: the posts this tool returns are sent once and not kept" in json.dumps(posts)
    assert "posts" not in json.dumps(run("STRALE_EXECUTE", _request()))


def test_a_key_sent_with_other_inputs_names_the_exception_only_for_posts(run, server):
    server.answers["/v1/do"] = lambda _: (409, {}, b'{"error_code": "idempotency_key_reused", "message": "Other inputs."}')
    posts = _request(capability_slug="hacker-news-search", inputs={"query": "q"}, idempotency_key="order-7")
    assert "to collect its result. Exception: the posts this tool returns are sent once and not kept" in json.dumps(run("STRALE_EXECUTE", posts))
    other = json.dumps(run("STRALE_EXECUTE", _request(idempotency_key="order-7")))
    assert "to collect its result. A call with a new key" in other and "posts" not in other
