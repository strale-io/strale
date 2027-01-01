"""Tests for langchain-strale toolkit."""

import json
import os

import pytest
from pydantic import ValidationError

from langchain_strale import StraleToolkit, StraleTool, StraleSearchTool, StraleBalanceTool

API_KEY = os.environ.get("STRALE_API_KEY", "")
BASE_URL = os.environ.get(
    "STRALE_BASE_URL", "https://api.strale.io"
)

needs_api_key = pytest.mark.skipif(not API_KEY, reason="STRALE_API_KEY not set")


@needs_api_key
class TestToolkitInit:
    def setup_method(self):
        self.toolkit = StraleToolkit(api_key=API_KEY, base_url=BASE_URL)

    def test_get_tools_returns_list(self):
        tools = self.toolkit.get_tools()
        assert isinstance(tools, list)
        assert len(tools) > 200  # capabilities + 3 meta-tools

    def test_tools_include_meta_tools(self):
        tools = self.toolkit.get_tools()
        names = [t.name for t in tools]
        assert "strale_search" in names
        assert "strale_execute" in names
        assert "strale_balance" in names

    def test_each_tool_has_price_in_description(self):
        tools = self.toolkit.get_tools()
        for tool in tools:
            if isinstance(tool, StraleTool):
                assert "\u20ac" in tool.description, f"{tool.name} missing price"

    def test_category_filter(self):
        all_tools = self.toolkit.get_tools()
        filtered = self.toolkit.get_tools(categories=["validation"])
        # Filtered should be a strict subset (plus meta-tools)
        cap_tools = [t for t in filtered if isinstance(t, StraleTool)]
        all_cap_tools = [t for t in all_tools if isinstance(t, StraleTool)]
        assert len(cap_tools) < len(all_cap_tools)

    def test_tools_have_args_schema(self):
        tools = self.toolkit.get_tools()
        for tool in tools:
            assert tool.args_schema is not None


@needs_api_key
class TestToolExecution:
    def setup_method(self):
        self.toolkit = StraleToolkit(api_key=API_KEY, base_url=BASE_URL)

    def test_vat_format_validate(self):
        """End-to-end: call a cheap capability."""
        tools = self.toolkit.get_tools()
        tool = next(t for t in tools if t.name == "vat-format-validate")
        result_str = tool.invoke({"vat_number": "SE556703748501"})
        result = json.loads(result_str)
        assert result.get("status") == "completed" or "output" in result

    def test_search_tool(self):
        tools = self.toolkit.get_tools()
        search = next(t for t in tools if t.name == "strale_search")
        result_str = search.invoke({"query": "vat"})
        found = json.loads(result_str)
        assert found["ok"] is True
        assert len(found["results"]) > 0
        assert any("vat" in r["slug"] for r in found["results"])

    def test_balance_tool(self):
        tools = self.toolkit.get_tools()
        balance = next(t for t in tools if t.name == "strale_balance")
        result_str = balance.invoke({})
        result = json.loads(result_str)
        assert "balance_cents" in result


@needs_api_key
class TestErrorHandling:
    def test_bad_api_key(self):
        toolkit = StraleToolkit(api_key="sk_live_invalid", base_url=BASE_URL)
        tools = toolkit.get_tools()
        tool = next(t for t in tools if t.name == "vat-format-validate")
        result_str = tool.invoke({"vat_number": "SE556703748501"})
        # Should contain error info (handled by handle_tool_error=True)
        assert "unauthorized" in result_str.lower() or "error" in result_str.lower()


def test_a_field_with_a_list_of_types_loads_and_takes_each_of_them(monkeypatch):
    fields = {"number": ["integer", "string"], "note": ["string", "null"], "other": []}
    cap = {
        "slug": "several-types",
        "name": "Several types",
        "description": "d",
        "category": "validation",
        "price_cents": 2,
        "input_schema": {
            "type": "object",
            "properties": {name: {"type": kinds} for name, kinds in fields.items()},
            "required": ["number", "note"],
        },
    }
    monkeypatch.setattr(StraleToolkit, "_get_capabilities", lambda self: [cap])
    tools = StraleToolkit(api_key="sk_test_x", base_url="http://127.0.0.1:9").get_tools()
    schema = next(t for t in tools if t.name == "several-types").args_schema

    assert schema(number=628, note="n").number == 628
    assert schema(number="0628", note=None, other=[1]).model_dump(exclude_none=True) == {"number": "0628", "other": [1]}
    for wrong in ({"number": [628], "note": "n"}, {"number": None, "note": "n"}, {"number": 628}):
        with pytest.raises(ValidationError):
            schema(**wrong)
