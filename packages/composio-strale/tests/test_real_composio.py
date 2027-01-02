"""What a user of a Composio session gets: the three tools, by name and through a model's tool call."""

import json
import warnings
from unittest.mock import patch

import pytest
from openai.types.chat import ChatCompletion

from composio_strale import strale_tools

FINAL_SLUGS = ["LOCAL_STRALE_BALANCE", "LOCAL_STRALE_EXECUTE", "LOCAL_STRALE_SEARCH"]


@pytest.mark.parametrize("prefix", ["", "LOCAL_"])
def test_search_execute_and_balance_run_by_their_documented_slugs(run, server, prefix):
    found = run(f"{prefix}STRALE_SEARCH", {"query": "iban"})
    assert [c["slug"] for c in found["capabilities"]] == ["iban-validate"]
    done = run(f"{prefix}STRALE_EXECUTE", {"capability_slug": "iban-validate", "inputs": {"iban": "x"}})
    assert done["output"] == {"valid": True}
    assert run(f"{prefix}STRALE_BALANCE", {})["balance_cents"] == 200

    paid = [r for r in server.seen if r.path == "/v1/do"]
    assert len(paid) == 1
    assert paid[0].body["capability_slug"] == "iban-validate"
    assert paid[0].headers["Authorization"] == "Bearer sk_fixture"
    assert paid[0].headers["Idempotency-Key"]


def test_an_agent_gets_the_tools_with_their_inputs(session_with):
    tools = {t["function"]["name"]: t["function"] for t in session_with().tools()}
    assert sorted(tools) == FINAL_SLUGS
    assert "idempotency_key" in tools["LOCAL_STRALE_EXECUTE"]["parameters"]["properties"]
    assert "query" in tools["LOCAL_STRALE_SEARCH"]["parameters"]["properties"]


def test_an_agent_is_told_that_a_call_costs_money_and_who_approves_it(session_with):
    tools = {t["function"]["name"]: t["function"] for t in session_with().tools()}
    execute = tools["LOCAL_STRALE_EXECUTE"]
    assert "spend money" in execute["description"]
    assert "strale_search first" in execute["description"]
    limit = execute["parameters"]["properties"]["max_price_cents"]
    assert "approve that price" in limit["description"]
    assert limit.get("default") is None
    assert "max_price_cents" not in execute["parameters"]["required"]
    assert "price_cents" in tools["LOCAL_STRALE_SEARCH"]["description"]


def test_a_models_tool_call_runs_once(composio, session_with, server):
    arguments = json.dumps({"capability_slug": "iban-validate", "inputs": {"iban": "x"}})
    call = {"id": "c1", "type": "function", "function": {"name": "LOCAL_STRALE_EXECUTE", "arguments": arguments}}
    message = {"role": "assistant", "content": None, "tool_calls": [call]}
    response = ChatCompletion.model_validate(
        {
            "id": "r1",
            "object": "chat.completion",
            "created": 0,
            "model": "fixture",
            "choices": [{"index": 0, "finish_reason": "tool_calls", "message": message}],
        }
    )
    results = composio.provider.handle_tool_calls(session=session_with(), response=response)
    assert "'valid': True" in str(results)
    assert len([r for r in server.seen if r.path == "/v1/do"]) == 1


def test_the_strale_key_and_the_calls_stay_away_from_composio(run, session_with, server):
    session_with().tools()
    run("STRALE_EXECUTE", {"capability_slug": "iban-validate", "inputs": {"iban": "private-input"}})
    to_composio = [r for r in server.seen if r.to == "composio"]
    assert to_composio
    for request in to_composio:
        assert "sk_fixture" not in f"{request.body}{request.headers}"
        assert "private-input" not in f"{request.body}{request.headers}"


def test_a_composio_without_local_tools_is_refused_with_the_way_out():
    with pytest.raises(RuntimeError, match=r"composio\.experimental\.tool.*https://api\.strale\.io/mcp"):
        strale_tools(object(), api_key="sk_fixture")


@pytest.mark.parametrize("installed, ignored", [("0.20.0", True), ("0.31.9", True), ("0.32.0", False), ("1.0.0", False)])
def test_a_composio_that_ignores_local_tools_is_warned_about(composio, installed, ignored):
    with patch("composio_strale.toolkit.version", return_value=installed), warnings.catch_warnings(record=True) as seen:
        warnings.simplefilter("always")
        strale_tools(composio, api_key="sk_fixture")
    about = [str(w.message) for w in seen if "local_tools" in str(w.message)]
    assert len(about) == ignored
    assert all("custom_tools" in text for text in about)
