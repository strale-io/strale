from importlib.metadata import PackageNotFoundError, version
from unittest.mock import Mock, patch

import pytest

from composio_strale import StraleToolkit


@pytest.fixture
def no_key(monkeypatch):
    monkeypatch.delenv("STRALE_API_KEY", raising=False)


def test_header_on_search_fallback_execute_and_balance(run, paid_request):
    with patch("composio_strale.toolkit.httpx.get") as get:
        get.side_effect = [Mock(status_code=500, json=lambda: {"status": "error"}), Mock(status_code=200, json=lambda: {"capabilities": []}), Mock(status_code=200, json=lambda: {})]
        paid_request.return_value = Mock(status_code=200, json=lambda: {})
        run("STRALE_SEARCH", {"query": "fixture"})
        run("STRALE_EXECUTE", {"capability_slug": "fixture", "inputs": {}})
        run("STRALE_BALANCE", {})
        assert get.call_count == 3 and paid_request.call_count == 1
        sent = [call.kwargs["headers"] for call in get.call_args_list] + [paid_request.call_args.args[0].headers]
        for headers in sent:
            assert headers["X-Strale-Client"] == "composio-strale/" + version("composio-strale")


def test_missing_distribution_metadata_keeps_header_without_auth(no_key):
    with patch("composio_strale.toolkit.version", side_effect=PackageNotFoundError):
        headers = StraleToolkit(api_key="")._headers()
    assert headers["X-Strale-Client"] == "composio-strale/unknown"
    assert "Authorization" not in headers


def test_public_fallback_search_sends_no_authorization_without_a_key(run, no_key):
    with patch("composio_strale.toolkit.httpx.get") as get:
        get.side_effect = [Mock(status_code=500, json=lambda: {"status": "error"}), Mock(status_code=200, json=lambda: {"capabilities": []})]
        assert run("STRALE_SEARCH", {"query": "fixture"}, api_key="") == {"capabilities": []}
        assert get.call_count == 2
        for call in get.call_args_list:
            assert "Authorization" not in call.kwargs["headers"]
            assert call.kwargs["headers"]["X-Strale-Client"].startswith("composio-strale/")


def test_paid_and_balance_calls_without_a_key_are_refused_before_a_request(run, no_key, paid_request):
    with patch("composio_strale.toolkit.httpx.get") as get:
        paid = run("STRALE_EXECUTE", {"capability_slug": "fixture", "inputs": {}}, api_key="")
        balance = run("STRALE_BALANCE", {}, api_key="")
    assert "STRALE_API_KEY required" in paid["error"] and "STRALE_API_KEY required" in balance["error"]
    get.assert_not_called()
    paid_request.assert_not_called()
