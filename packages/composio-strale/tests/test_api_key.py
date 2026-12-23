"""The Strale key goes to Strale only: never into a result, an error or a repr."""

import traceback

import pytest

from composio_strale import StraleToolkit, strale_tools

KEY = "sk_live_fixture"
CALLS = [
    ("STRALE_SEARCH", {"query": "iban"}),
    ("STRALE_SEARCH", {"query": "iban", "category": "validation"}),
    ("STRALE_BALANCE", {}),
    ("STRALE_EXECUTE", {"capability_slug": "iban-validate", "inputs": {"iban": "x"}}),
]
ANSWERS = {
    "as usual": None,
    "gateway error": (502, {}, b'{"status": "error", "code": 502, "message": "Application failed to respond"}'),
    "refused": (401, {}, b'{"error_code": "unauthorized", "message": "Invalid API key."}'),
    "corrupt": (200, {"Content-Encoding": "gzip"}, b"not gzip"),
    "not json": (200, {}, b"<html>"),
}


@pytest.mark.parametrize("sent", [KEY, f"{KEY}\n", f" {KEY}\r\n"])
@pytest.mark.parametrize("answer", ANSWERS)
@pytest.mark.parametrize("slug, arguments", CALLS)
def test_no_result_contains_the_key(session_with, server, slug, arguments, answer, sent):
    if ANSWERS[answer]:
        for path in [p for p in server.answers if p.startswith("/v1/")]:
            server.answers[path] = lambda _: ANSWERS[answer]
    result = session_with(sent).execute(slug, arguments=arguments)
    assert result.error is None
    assert KEY not in f"{result!r}{result.data}"
    to_strale = [r for r in server.seen if r.to == "strale"]
    assert to_strale and all(r.headers["Authorization"] == f"Bearer {KEY}" for r in to_strale)
    if answer != "as usual":
        assert "error" in result.data or "error_code" in result.data


@pytest.mark.parametrize("slug, arguments", CALLS)
def test_no_result_contains_the_key_when_strale_is_out_of_reach(composio, server, slug, arguments):
    tools = strale_tools(composio, api_key=KEY, base_url="http://127.0.0.1:1")
    tool = next(t for t in tools if t.slug == slug)
    answer = tool.execute(tool.input_params.model_validate(arguments), None)
    assert "ConnectError" in answer["error"]
    assert KEY not in repr(answer)


def test_the_tools_and_the_toolkit_do_not_show_the_key(composio):
    toolkit = StraleToolkit(api_key=KEY)
    assert KEY not in f"{toolkit!r}{toolkit.tools(composio)!r}"


@pytest.mark.parametrize(
    "broken, from_env",
    [(f"{KEY}\nX", False), (f"{KEY}\x00", False), (f"{KEY}\u00e9", False), (f"{KEY}\nX", True)],
)
def test_a_key_that_cannot_be_sent_is_refused_without_showing_it(monkeypatch, broken, from_env):
    if from_env:
        monkeypatch.setenv("STRALE_API_KEY", broken)
    with pytest.raises(ValueError, match="Copy it again") as refused:
        StraleToolkit(api_key=None if from_env else broken)
    assert KEY not in "".join(traceback.format_exception(refused.value))
    assert refused.value.__cause__ is None and refused.value.__context__ is None


def test_a_key_with_only_a_line_break_counts_as_none(monkeypatch):
    monkeypatch.setenv("STRALE_API_KEY", "\n")
    assert StraleToolkit().api_key == ""
