"""strale_execute: the client timeout and the idempotency key.

The server may run a call for up to 60 seconds and charges it when it
succeeds, whether or not the client is still listening.
"""

from unittest.mock import Mock, patch

import httpx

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
