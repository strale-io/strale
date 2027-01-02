"""strale_search against the answer GET /v1/capabilities?q= gives (seen in production on 2027-01-02, trimmed)."""

from unittest.mock import Mock, patch

import pytest

FOUND = {
    "capabilities": [
        {
            "slug": "iban-validate",
            "name": "IBAN Validation",
            "description": "Check an IBAN's format, length and checksum.",
            "category": "validation",
            "price_cents": 5,
            "is_free_tier": True,
            "input_schema": {"type": "object", "required": ["iban"], "properties": {"iban": {"type": "string"}}},
            "output_schema": {"type": "object"},
        },
        {
            "slug": "sanctions-check",
            "name": "Sanctions Check",
            "description": "Screen a name against published sanctions lists.",
            "category": "compliance",
            "price_cents": 20,
            "is_free_tier": False,
            "input_schema": {
                "type": "object",
                "required": ["name"],
                "properties": {"name": {"type": "string"}, "date_of_birth": {"type": ["string", "null"]}, "extra": {}},
            },
        },
    ],
    "total": 2,
}


@pytest.fixture
def search(run):
    return lambda **arguments: run("STRALE_SEARCH", arguments, api_key="")


def test_a_match_says_what_it_costs_and_which_inputs_it_takes(search):
    with patch("composio_strale.toolkit.httpx.get") as get:
        get.return_value = Mock(status_code=200, json=lambda: FOUND)
        out = search(query="iban")
    assert out["capabilities"] == [
        {
            "slug": "iban-validate",
            "name": "IBAN Validation",
            "description": "Check an IBAN's format, length and checksum.",
            "category": "validation",
            "price_cents": 5,
            "is_free_tier": True,
            "input_fields": "Required: iban (string)",
        },
        {
            "slug": "sanctions-check",
            "name": "Sanctions Check",
            "description": "Screen a name against published sanctions lists.",
            "category": "compliance",
            "price_cents": 20,
            "is_free_tier": False,
            "input_fields": "Required: name (string). Optional: date_of_birth (string or null), extra (any)",
        },
    ]
    assert get.call_count == 1
    assert get.call_args.args[0].endswith("/v1/capabilities")
    assert get.call_args.kwargs["params"] == {"q": "iban", "limit": "10"}


def test_the_category_goes_to_the_server_so_it_filters_every_match(search):
    with patch("composio_strale.toolkit.httpx.get") as get:
        get.return_value = Mock(status_code=200, json=lambda: FOUND)
        search(query="check", category="compliance")
    assert get.call_args.kwargs["params"] == {"q": "check", "limit": "10", "category": "compliance"}


def test_an_unknown_category_is_answered_with_the_valid_ones(search):
    refusal = {"error_code": "invalid_request", "details": {"categories": ["compliance"]}}
    with patch("composio_strale.toolkit.httpx.get") as get:
        get.return_value = Mock(status_code=400, json=lambda: refusal)
        assert search(query="check", category="nope") == refusal


def test_a_query_under_two_characters_is_refused_without_a_request(search):
    with patch("composio_strale.toolkit.httpx.get") as get:
        assert search(query=" i ") == {"error": "query must be at least 2 characters"}
        assert search(query="   ") == {"error": "query must be at least 2 characters"}
    get.assert_not_called()


@pytest.mark.parametrize("hits", [None, "x", ["x", {}, {"name": "no slug"}]])
def test_an_answer_without_usable_matches_is_an_empty_list(search, hits):
    with patch("composio_strale.toolkit.httpx.get") as get:
        get.return_value = Mock(status_code=200, json=lambda: {"capabilities": hits})
        assert search(query="iban") == {"capabilities": []}


@pytest.mark.parametrize("schema", [None, {}, {"properties": []}, {"properties": {"iban": "x"}, "required": "iban"}])
def test_a_match_with_an_odd_input_schema_is_still_returned(search, schema):
    with patch("composio_strale.toolkit.httpx.get") as get:
        get.return_value = Mock(status_code=200, json=lambda: {"capabilities": [{"slug": "x", "input_schema": schema}]})
        (match,) = search(query="iban")["capabilities"]
    assert match["slug"] == "x" and match["price_cents"] is None and match["is_free_tier"] is False


def test_a_failed_search_is_reported(search):
    with patch("composio_strale.toolkit.httpx.get") as get:
        get.return_value = Mock(status_code=502, json=lambda: {"status": "error"})
        assert search(query="iban") == {"error": "Search failed: HTTP 502"}


def test_a_bad_redirect_is_an_error_not_a_crash(run, server):
    server.answers["/v1/capabilities"] = lambda _: (307, {"Location": "http://xn--/"}, b"")
    assert run("STRALE_SEARCH", {"query": "iban"})["error"].startswith("Search failed: ")
