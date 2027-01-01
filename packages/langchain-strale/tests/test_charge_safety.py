"""Nobody pays twice for one call, and the API key stays out of every text."""

import json
import re
import time
import traceback
from pathlib import Path

import pytest
import requests

from langchain_strale import StraleClient, StraleToolkit

from .conftest import REPLAYED, hangs_up, sends

TOOLS = ["vat-validate", "strale_execute"]


def use(tools, name, **key):
    """Calls the tool the way an agent does. Returns whether it is a result, and the text the model reads."""
    tool = next(t for t in (tools if isinstance(tools, list) else tools.get_tools()) if t.name == name)
    args = {"slug": "vat-validate", "inputs": {"text": "SE1"}} if name == "strale_execute" else {"text": "SE1"}
    msg = tool.invoke({"name": name, "args": {**args, **key}, "id": "c1", "type": "tool_call"})
    ok = msg.status != "error" and json.loads(msg.content).get("ok", True)
    return ok, msg.content


def client_of(kit):
    return kit._get_client()


KEY = "sk_live_fixture"
REFUSED = "The Strale API key contains a line break or another character that cannot be sent. Copy it again."
RESULT = {"transaction_id": "t-1", "status": "completed", "price_cents": 2, "output": {"valid": True}}
BROKEN = {
    "a 200 cut off inside its JSON": sends(200, '{"result": {"transaction_id": "t-1", "outp'),
    "a 200 whose connection drops": sends(200, '{"result": {', length=500),
    "a 200 with an empty object": sends(200, {}),
    "a 200 nested too deep to read": sends(200, "[" * 200_000),
    "a gateway 502 in JSON": sends(502, {"status": "error", "code": 502, "message": "Application failed"}),
    "a gateway 502 with a numeric error_code": sends(502, {"error_code": 502, "message": "Bad gateway"}),
    "a gateway 504 page": sends(504, "<html>504</html>"),
    "an internal_error": sends(500, {"error_code": "internal_error", "message": "Something went wrong"}),
    "a 502 that holds a result": sends(502, {"result": RESULT}),
    "a dropped connection": hangs_up,
    "a redirect to a closed port": sends(307, "", location="http://127.0.0.1:1/"),
    "a redirect to a mail address": sends(307, "", location="mailto:a"),
    "a redirect to no address": sends(307, "", location="http:foo"),
    "a redirect to a bad address": sends(307, "", location="http://[::1"),
}


def toolkit(url, api_key=KEY):
    return StraleToolkit(api_key=api_key, base_url=url)


def key_in(text):
    """The key a model would read from the tool's answer."""
    return re.search(r'idempotency_key(?:": "|: )([^"\s]+)', text)[1]


@pytest.mark.parametrize("name", BROKEN)
@pytest.mark.parametrize("tool", TOOLS)
def test_an_unclear_answer_gives_the_key_and_warns_of_a_charge(api, tool, name):
    url, calls = api(BROKEN[name])
    ok, text = use(toolkit(url), tool)
    assert not ok
    assert f"may still have completed and been charged. Call {tool} again with the same inputs" in text
    assert len(calls) == 1
    assert calls[0]["key"] == key_in(text)


@pytest.mark.parametrize("tool", TOOLS)
def test_a_timeout_gives_the_key(api, tool):
    url, calls = api(lambda handler: time.sleep(1))
    kit = toolkit(url)
    client_of(kit).timeout = 0.2
    ok, text = use(kit, tool)
    assert not ok
    assert "No answer within 0.2 seconds. The call may still have completed and been charged." in text
    assert calls[0]["key"] == key_in(text)


@pytest.mark.parametrize("tool", TOOLS)
def test_the_returned_key_collects_the_result(api, tool):
    answers = [BROKEN["a gateway 504 page"], sends(200, REPLAYED["completed"])]
    url, calls = api(lambda handler: answers.pop(0)(handler))
    kit = toolkit(url)
    _, text = use(kit, tool)
    ok, text = use(kit, tool, idempotency_key=key_in(text))
    assert ok and json.loads(text)["output"] == {"valid": True}
    assert calls[0]["key"] == calls[1]["key"]
    assert calls[0]["body"] == calls[1]["body"]


@pytest.mark.parametrize("tool", TOOLS)
def test_a_slow_tool_is_paid_for_once_and_its_result_collected(api, tool):
    # Charged up front: 202 now, 409 while it runs, then the result.
    charged = []

    def answer(handler):
        key = handler.headers["Idempotency-Key"]
        if key not in charged:
            charged.append(key)
            sends(202, {"result": {"transaction_id": "t-9", "status": "executing", "poll_url": "/x"}, "meta": {}})(handler)
        elif len(calls) == 2:
            sends(409, {"error_code": "request_in_progress", "message": "Still running."})(handler)
        else:
            sends(200, REPLAYED["completed"])(handler)

    url, calls = api(answer)
    kit = toolkit(url)
    ok, first = use(kit, tool)
    assert ok
    assert json.loads(first)["status"] == "executing"
    assert f"The call is still running and is already paid for. Call {tool} again" in first
    ok, second = use(kit, tool, idempotency_key=key_in(first))
    assert not ok
    assert "The call with this idempotency_key is still running." in second
    ok, third = use(kit, tool, idempotency_key=key_in(second))
    assert ok and json.loads(third)["output"] == {"valid": True}
    assert charged == [key_in(first)]


@pytest.mark.parametrize("tool", TOOLS)
def test_a_new_call_that_is_already_running_gives_the_key(api, tool):
    url, calls = api(sends(409, {"error_code": "request_in_progress", "message": "Still running."}))
    ok, text = use(toolkit(url), tool)
    assert not ok
    assert f"The call with this idempotency_key is still running. Call {tool} again" in text
    assert calls[0]["key"] == key_in(text)


@pytest.mark.parametrize("tool", TOOLS)
def test_a_retry_that_meets_another_error_keeps_the_key(api, tool):
    url, _ = api(sends(429, {"error_code": "rate_limited", "message": "Slow down."}))
    kit = toolkit(url)
    _, text = use(kit, tool, idempotency_key="k-1")
    assert "rate_limited" in text and "Slow down. The earlier call may still have been charged." in text
    assert key_in(text) == "k-1"
    _, text = use(kit, tool)
    assert "Slow down." in text and "earlier call" not in text and "idempotency_key" not in text


@pytest.mark.parametrize("tool", TOOLS)
def test_a_key_sent_with_other_inputs_asks_for_the_original_ones(api, tool):
    error = {"error_code": "idempotency_key_reused", "message": "Use a new key.", "details": {"fix": "Send a new key."}}
    url, _ = api(sends(409, error))
    _, text = use(toolkit(url), tool, idempotency_key="k-1")
    assert f"may already have been charged. Call {tool} again with the original inputs" in text
    assert key_in(text) == "k-1"
    assert "Use a new key" not in text and "Send a new key" not in text


@pytest.mark.parametrize("tool", TOOLS)
def test_the_recorded_answer_of_a_failed_call_is_an_error(api, tool):
    url, _ = api(sends(200, REPLAYED["failed"]))
    ok, text = use(toolkit(url), tool, idempotency_key="k-1")
    assert not ok
    assert "failed and was not charged" in text


@pytest.mark.parametrize("tool", TOOLS)
def test_an_error_that_settles_the_call_is_passed_on(api, tool):
    settled = {"error_code": "execution_failed", "message": "You were not charged.", "details": {"transaction_id": "t-1"}}
    url, _ = api(sends(500, settled))
    for key in ({}, {"idempotency_key": "k-1"}):
        ok, text = use(toolkit(url), tool, **key)
        assert not ok
        assert "You were not charged." in text and "idempotency_key" not in text


# The API sends these when it never got as far as the earlier call, so they have
# no transaction and do not say what became of it.
@pytest.mark.parametrize("tool", TOOLS)
@pytest.mark.parametrize(
    "status, error",
    [
        (500, {"error_code": "execution_failed", "message": "Failed to process payment."}),
        (503, {"error_code": "timeout_exceeded", "message": "Wallet busy.", "details": {"postgres_code": "55P03"}}),
    ],
    ids=["no payment taken", "wallet busy"],
)
def test_a_retry_that_never_reached_the_earlier_call_keeps_the_key(api, tool, status, error):
    url, _ = api(sends(status, error))
    ok, text = use(toolkit(url), tool, idempotency_key="k-1")
    assert not ok
    assert f"{error['message']} The earlier call may still have been charged." in text
    assert key_in(text) == "k-1"


@pytest.mark.parametrize("tool", TOOLS)
def test_a_call_that_never_left_says_nothing_was_charged(api, closed_port, tool):
    url, _ = api(sends(200, {}))
    kit = toolkit(url)
    kit_client = client_of(kit)
    tools = kit.get_tools()  # loads the catalogue while the server is there
    for base in (f"http://127.0.0.1:{closed_port}", "http://nowhere.invalid", "nowhere"):
        kit_client.base_url = base
        ok, text = use(tools, tool)
        assert not ok
        assert "Nothing was sent, so nothing was charged." in text, base
        assert "idempotency_key" not in text
    _, text = use(tools, tool, idempotency_key="k-1")
    assert "An earlier call with this idempotency_key may still have been charged." in text
    assert key_in(text) == "k-1"


def through_proxy(kit, monkeypatch, proxy):
    """The tools of ``kit``, whose calls from now on go through ``proxy``."""
    tools = kit.get_tools()  # loads the catalogue without the proxy
    client_of(kit).base_url = "http://api.test"
    for name in ("no_proxy", "NO_PROXY", "all_proxy", "ALL_PROXY", "HTTP_PROXY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("http_proxy", proxy)
    return tools


@pytest.mark.parametrize("tool", TOOLS)
def test_a_proxy_that_is_down_means_that_nothing_was_sent(api, closed_port, monkeypatch, tool):
    url, _ = api(sends(200, {}))
    ok, text = use(through_proxy(toolkit(url), monkeypatch, f"http://127.0.0.1:{closed_port}"), tool)
    assert not ok
    assert "Nothing was sent, so nothing was charged." in text
    assert "idempotency_key" not in text


@pytest.mark.parametrize("tool", TOOLS)
def test_an_answer_lost_through_a_proxy_gives_the_key(api, monkeypatch, tool):
    url, calls = api(hangs_up)  # stands in for the proxy
    ok, text = use(through_proxy(toolkit(url), monkeypatch, url), tool)
    assert not ok
    assert [c["path"] for c in calls] == ["http://api.test/v1/do"]
    assert "may still have completed and been charged." in text
    assert key_in(text) == calls[0]["key"]


@pytest.mark.parametrize("tool", TOOLS)
def test_a_blank_or_damaged_key_is_refused_before_sending(api, tool):
    url, calls = api(sends(200, {"result": RESULT}))
    for key in ("", "  ", "a\nb", "k\u20131"):
        ok, text = use(toolkit(url), tool, idempotency_key=key)
        assert not ok
        assert "idempotency_key is blank or has a character that cannot be sent. Nothing was sent." in text
        assert "For a new call, leave idempotency_key out." in text
    assert calls == []


def test_a_tool_the_catalogue_calls_free_gives_the_key_too(api):
    # The catalogue may be out of date, and the tool may have a price by now.
    url, calls = api(BROKEN["a gateway 502 in JSON"])
    kit = toolkit(url)
    ok, text = use(kit, "iban-validate")
    assert not ok
    assert "may still have completed and been charged" in text and key_in(text) == calls[0]["key"]
    use(kit, "iban-validate", idempotency_key="k-1")
    assert calls[1]["key"] == "k-1"
    url, calls = api(sends(202, {"result": {"transaction_id": "t-9", "status": "executing"}}))
    _, text = use(toolkit(url), "iban-validate")
    assert "The call is still running. Call iban-validate again" in text and key_in(text) == calls[0]["key"]


def test_the_key_is_not_an_input_of_the_capability(api):
    url, calls = api(sends(200, {"result": RESULT}))
    use(toolkit(url), "vat-validate", idempotency_key="k-1")
    assert json.loads(calls[0]["body"])["inputs"] == {"text": "SE1"}
    assert calls[0]["key"] == "k-1"


def test_inputs_json_cannot_carry_are_refused_before_sending(api):
    url, calls = api(sends(200, {"result": RESULT}))
    client = StraleClient(KEY, url)
    for value in (float("nan"), "\ud800", {1}):
        assert client.execute("vat-validate", inputs={"x": value}) == {
            "error_code": "invalid_request",
            "message": "The inputs hold a value that JSON cannot carry, such as NaN or broken text. "
            "Nothing was sent, so nothing was charged.",
        }
    assert calls == []


def test_the_client_gives_the_key_too(api):
    url, calls = api(hangs_up)
    client = StraleClient(KEY, url)
    with pytest.raises(requests.ConnectionError) as caught:
        client.execute("vat-validate", inputs={"x": 1})
    assert key_in(str(caught.value)) == calls[0]["key"]
    url, calls = api(sends(200, {"result": RESULT, "meta": {"m": 1}}))
    assert StraleClient(KEY, url).execute("vat-validate", idempotency_key="k-1") == {**RESULT, "meta": {"m": 1}}
    assert calls[0]["key"] == "k-1"


def test_each_new_call_has_its_own_key(api):
    url, calls = api(sends(200, {"result": RESULT}))
    client = StraleClient(KEY, url)
    client.execute("vat-validate")
    client.execute("vat-validate")
    assert calls[0]["key"] and calls[0]["key"] != calls[1]["key"]


def test_an_api_key_with_a_trailing_line_break_is_trimmed(api):
    url, calls = api(sends(200, {"result": RESULT}))
    ok, _ = use(toolkit(url, KEY + "\n"), "vat-validate")
    assert ok
    assert calls[0]["headers"]["Authorization"] == f"Bearer {KEY}"


@pytest.mark.parametrize("bad", ["sk_live_first\nsk_live_second", "sk_live_\u2013fixture"])
def test_an_api_key_that_cannot_be_sent_is_refused_without_being_quoted(bad):
    with pytest.raises(ValueError) as caught:
        toolkit("http://127.0.0.1:1", bad).get_tools()
    assert str(caught.value) == REFUSED
    assert "sk_live" not in "".join(traceback.format_exception(caught.value))


@pytest.mark.parametrize("name", ["_charge_safety.py", "_charge_call.py"])
def test_every_package_keeps_the_same_file(name):
    packages = Path(__file__).parents[2]
    copies = [p for p in packages.glob(f"*/*/{name}") if "build" not in p.parts]
    assert len(copies) >= 2
    assert len({p.read_text(encoding="utf-8") for p in copies}) == 1


def test_a_keyless_call_never_warns_of_a_charge(api, monkeypatch):
    monkeypatch.delenv("STRALE_API_KEY", raising=False)
    url, calls = api(BROKEN["a gateway 504 page"])
    _, text = use(toolkit(url, None), "strale_execute")
    assert "Nothing was charged. Try again." in text and "idempotency_key" not in text
    assert calls[0]["key"] is None


def test_a_bundle_carries_a_key_too(api):
    url, calls = api(BROKEN["a gateway 504 page"])
    out = json.loads(
        StraleToolkit(api_key=KEY, base_url=url).get_meta_tools()[1].invoke({"slug": "kyb", "type": "solution", "inputs": {}})
    )
    assert calls[0]["path"] == "/v1/solutions/kyb/execute"
    assert out["idempotency_key"] == calls[0]["key"]


def test_a_stopped_bundle_collected_by_key_is_not_a_success(api):
    stopped = REPLAYED["bundle_stopped"]
    url, _ = api(sends(200, stopped))
    args = {"slug": "domain-check", "type": "solution", "inputs": {}, "idempotency_key": "k-1"}
    out = json.loads(StraleToolkit(api_key=KEY, base_url=url).get_meta_tools()[1].invoke(args))
    assert out["ok"] is False
    assert out["gated"] == stopped["result"]["gated"]
    assert out["price_cents"] == 0


def test_the_toolkit_does_not_show_its_key():
    assert "sk_live" not in repr(StraleToolkit(api_key=KEY))


def repeats_the_key(as_json):
    """A 401 that repeats the request's Authorization header."""

    def answer(handler):
        sent = f"Bad header {handler.headers['Authorization']}"
        body = {"error_code": "unauthorized", "message": sent, "details": {"fix": sent, "seen": [sent]}}
        sends(401, body if as_json else sent)(handler)

    return answer


@pytest.mark.parametrize("as_json", [True, False])
def test_an_error_that_repeats_the_headers_is_shown_without_the_key(api, as_json):
    url, _ = api(repeats_the_key(as_json))
    client = StraleClient(KEY, url)
    for name in TOOLS:
        ok, text = use(toolkit(url), name)
        assert not ok and KEY not in text
        assert ("Bad header Bearer [API key]" in text) is as_json
    assert KEY not in json.dumps(client.execute("vat-validate"))
    # A call that costs nothing quotes the answer, JSON or not.
    status, body = client.request("POST", "/v1/anything", auth=True)
    assert status == 401 and body["message"] == "Bad header Bearer [API key]"
    assert KEY not in json.dumps(body)


@pytest.mark.parametrize("answer", [
    sends(502, {"code": 502}),
    sends(409, {"error_code": "request_in_progress", "message": "Still running."}),
    sends(202, {"result": {"transaction_id": "t-9", "status": "executing"}, "meta": {}}),
])
def test_only_a_tool_whose_posts_are_not_kept_says_so(api, answer):
    url, _ = api(answer)
    client = client_of(toolkit(url))
    exception = "without a second charge. Exception: the posts this tool returns are sent once and not kept"
    assert exception in json.dumps(client.execute("hacker-news-search", inputs={"query": "q"}))
    assert "posts" not in json.dumps(client.execute("vat-validate", inputs={"vat_number": "SE1"}))
