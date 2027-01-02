"""Strale capabilities as Composio local tools."""

# No `from __future__ import annotations` here: Composio reads each tool's input
# model from the function's annotation and fails on a string.

from importlib.metadata import PackageNotFoundError, version

import json
import os
import re
import uuid
import warnings
from typing import Any, Optional

import httpx
from composio import Composio
from pydantic import BaseModel, Field


_BASE_URL = "https://api.strale.io"
# The server may run a call for up to 60 seconds and charges it when it
# succeeds, so the client must wait longer than that.
_EXECUTE_TIMEOUT_SECONDS = 65
# The call with this key ran, failed and was not charged.
_RAN_AND_NOT_CHARGED = ("execution_failed", "timeout_exceeded", "transaction_finalization_failed")
# Sent as the limit when nobody approved a price. Every paid tool costs more, so
# Strale runs a free tool and refuses a paid one uncharged, naming its price. The
# same as FREE_ONLY_MAX_PRICE_CENTS in packages/mcp-server/src/tools.ts.
_NO_PRICE_APPROVED = 1
# The highest limit POST /v1/do accepts (MAX_PRICE_CAP_CENTS in apps/api/src/routes/do.ts).
_MAX_PRICE_CAP_CENTS = 2000
_HEADER_SAFE = re.compile(r"[\x20-\x7e]+")
# Raised before any of the request leaves this machine. Not InvalidURL: a bad
# redirect in the answer raises it too.
_NOT_SENT = (
    httpx.UnsupportedProtocol,
    httpx.LocalProtocolError,
    httpx.ProxyError,
    httpx.ConnectError,
    httpx.ConnectTimeout,
    httpx.PoolTimeout,
)


def _client_version() -> str:
    try:
        return version("composio-strale")
    except PackageNotFoundError:
        return "unknown"


# Tools whose answer holds posts written by other people. Strale keeps none, so a
# retry cannot return them. The same slugs as in apps/api/src/lib/not-kept-outputs.ts,
# whose test compares the lists.
_ANSWERS_NOT_KEPT = ("hacker-news-search",)


def _not_kept(slug: Optional[str]) -> str:
    """Follows a promise of the result, for a tool that cannot keep it. Empty for every other or unknown tool."""
    if slug not in _ANSWERS_NOT_KEPT:
        return ""
    return (
        " Exception: the posts this tool returns are sent once and not kept, so a retry returns only a record of "
        "the call."
    )


def _no_clear_answer(what: str, key: str, slug: str) -> dict:
    """The request may have reached the server, so only a retry with the same key is safe."""
    return {
        "error": (
            f"{what} The call may still have completed and been charged. Call strale_execute again with the "
            f"same inputs and this idempotency_key to collect the result without a second charge.{_not_kept(slug)}"
        ),
        "idempotency_key": key,
    }


def _not_sent(why: str, earlier_key: Optional[str]) -> dict:
    """This request never left; a call made earlier with the same key may have."""
    if earlier_key is None:
        return {"error": f"{why} Nothing was sent, so nothing was charged."}
    return {
        "error": (
            f"{why} Nothing was sent this time, but the earlier call may still have been charged. Call "
            "strale_execute again with the same inputs and this idempotency_key."
        ),
        "idempotency_key": earlier_key,
    }


def _still_running(body: dict, what: str, key: str, slug: str) -> dict:
    """No result yet, and only the same key collects it without paying again."""
    return {
        **body,
        "message": (
            f"{what} Call strale_execute again with the same inputs and this idempotency_key in a few seconds "
            f"to collect the result without a second charge.{_not_kept(slug)}"
        ),
        "idempotency_key": key,
    }


def _error_on_retry(data: dict, key: str, slug: str) -> dict:
    """Strale's own error on a call that repeats an earlier key: that key must not get lost."""
    code = data["error_code"]
    if code in _RAN_AND_NOT_CHARGED:
        return data
    if code == "idempotency_key_reused":
        # The server's own text advises a new key, which would pay a second time.
        return {
            "error_code": code,
            "error": (
                "This idempotency_key belongs to an earlier call with other inputs, which may already have been "
                "charged. Call strale_execute again with the original inputs and this idempotency_key to collect "
                f"its result.{_not_kept(slug)} A call with a new key is a new paid call."
            ),
            "idempotency_key": key,
        }
    return {
        **data,
        "error": (
            f"Strale answered {code}. The earlier call may still have been charged. Once this is solved, call "
            "strale_execute again with the same inputs and this idempotency_key."
        ),
        "idempotency_key": key,
    }


def _says_what_happened(status_code: int, data: Any) -> bool:
    """Whether the body is Strale's own word on the call, not a gateway's or a server fault's."""
    if not isinstance(data, dict):
        return False
    code = data.get("error_code")
    if isinstance(code, str):  # Cloudflare's own error pages carry a number here
        return code != "internal_error"
    result = data.get("result", data)  # a replayed call is not nested
    return 200 <= status_code < 300 and isinstance(result, dict) and bool(result.get("transaction_id"))


def _warn_if_local_tools_is_ignored() -> None:
    found = re.match(r"(\d+)\.(\d+)", version("composio"))
    if found and (int(found[1]), int(found[2])) < (0, 32):
        warnings.warn(
            f"composio {version('composio')} ignores experimental={{'local_tools': ...}} without an error. "
            "Pass the Strale tools as 'custom_tools', or upgrade to composio 0.32 or later.",
            stacklevel=3,
        )


def _input_fields(schema: Any) -> str:
    """The inputs a tool takes, in the words the Strale MCP server uses."""
    schema = schema if isinstance(schema, dict) else {}
    fields, required = schema.get("properties"), schema.get("required")
    parts: dict[str, list[str]] = {"Required": [], "Optional": []}
    for name, field in (fields if isinstance(fields, dict) else {}).items():
        kind = field.get("type", "any") if isinstance(field, dict) else "any"
        kind = " or ".join(map(str, kind)) if isinstance(kind, list) else kind
        needed = isinstance(required, list) and name in required
        parts["Required" if needed else "Optional"].append(f"{name} ({kind})")
    return ". ".join(f"{label}: {', '.join(names)}" for label, names in parts.items() if names)


def _for_the_agent(tool: dict) -> dict:
    return {
        "slug": tool["slug"],
        "name": tool.get("name"),
        "description": tool.get("description"),
        "category": tool.get("category"),
        "price_cents": tool.get("price_cents"),
        "is_free_tier": tool.get("is_free_tier") is True,
        "input_fields": _input_fields(tool.get("input_schema")),
    }


def _euros(cents: int) -> str:
    return f"€{cents / 100:.2f} ({cents} cents)"


def _price_not_approved(data: dict, slug: str, app_limit: Optional[int], earlier_key: Optional[str]) -> Optional[dict]:
    """Strale refused the call for its price: say the price and who can approve it. None if it names no price."""
    details = data.get("details")
    price = details.get("actual_price_cents") if isinstance(details, dict) else None
    if not isinstance(price, int):
        return None
    why = f"'{slug}' costs {_euros(price)} a call and did not run. This call was not charged."
    if app_limit is not None and price > app_limit:
        why += f" This application allows at most {_euros(app_limit)} a call, and max_price_cents cannot raise that."
    else:
        same_call = " and the same idempotency_key" if earlier_key else ""
        why += (
            f" No price that high was approved. To run it, tell your user the price, then call strale_execute again "
            f"with max_price_cents {price}{same_call}."
        )
    out = {"error_code": "budget_exceeded", "error": why, "price_cents": price}
    if details.get("free_calls"):  # a free tool whose free calls are used up
        out["free_calls"] = details["free_calls"]
    if earlier_key:
        out["idempotency_key"] = earlier_key
    return out


class StraleSearchInput(BaseModel):
    query: str = Field(..., description="What the tool should do, in a few words (e.g., 'sanctions', 'IBAN', 'company data')")
    category: Optional[str] = Field(
        None,
        description=(
            "Only tools in this category, e.g. validation, company-data or compliance. Leave out to search all. "
            "An unknown category is answered with the list of valid ones."
        ),
    )


class StraleExecuteInput(BaseModel):
    capability_slug: str = Field(
        ...,
        description="The tool to run: its slug from strale_search (e.g., 'sanctions-check', 'iban-validate')",
    )
    inputs: dict = Field(
        ...,
        description="The tool's own inputs, by name. strale_search lists them for each tool in input_fields.",
    )
    max_price_cents: Optional[int] = Field(
        None,
        ge=1,
        description=(
            "The most this call may cost, in euro cents. Send the price_cents that strale_search showed to approve "
            "that price. Left out, a paid tool does not run unless the application approved a price beforehand: "
            "the answer names the price and nothing is charged."
        ),
    )
    idempotency_key: Optional[str] = Field(
        None,
        min_length=1,
        max_length=255,
        description=(
            "Leave out for a new call. Only after an answer that returned an idempotency_key: send that key with "
            "the same inputs to collect the result without a second charge."
        ),
    )


class StraleBalanceInput(BaseModel):
    pass


class StraleToolkit:
    """Your Strale key and the tools that use it. ``strale_tools`` is the short way in."""

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str = _BASE_URL,
        max_price_cents: int | None = None,
    ):
        self.api_key = (api_key or os.environ.get("STRALE_API_KEY", "")).strip()
        if self.api_key and not _HEADER_SAFE.fullmatch(self.api_key):
            raise ValueError(
                "The Strale API key contains a line break or another character that cannot be sent. Copy it again."
            )
        self.base_url = base_url.rstrip("/")
        if max_price_cents is not None and (
            type(max_price_cents) is not int or not 1 <= max_price_cents <= _MAX_PRICE_CAP_CENTS
        ):
            raise ValueError(f"max_price_cents must be a whole number of euro cents, from 1 to {_MAX_PRICE_CAP_CENTS}.")
        self.max_price_cents = max_price_cents

    def _headers(self) -> dict[str, str]:
        h: dict[str, str] = {"Content-Type": "application/json", "Accept": "application/json", "X-Strale-Client": f"composio-strale/{_client_version()}"}
        if self.api_key:
            h["Authorization"] = f"Bearer {self.api_key}"
        return h

    def _price_limit(self, asked: Optional[int]) -> int:
        """What this call may cost: never above the application's own limit, and nothing if nobody approved a price."""
        approved = [cents for cents in (asked, self.max_price_cents) if cents is not None]
        return min(approved, default=_NO_PRICE_APPROVED)

    def _get(self, path: str, **kwargs: Any) -> tuple[Optional[dict], str]:
        """The JSON object at ``path``, or None and why. Exception text stays here: it can quote a header."""
        try:
            resp = httpx.get(f"{self.base_url}{path}", headers=self._headers(), timeout=10, **kwargs)
        except (httpx.HTTPError, httpx.InvalidURL, ValueError) as exc:  # ValueError: a bad host name
            return None, type(exc).__name__
        try:
            data = resp.json()
        except (ValueError, RecursionError):
            data = None
        if isinstance(data, dict) and (resp.status_code == 200 or data.get("error_code")):
            return data, ""
        return None, f"HTTP {resp.status_code}"

    def tools(self, composio: Composio) -> list:
        """Build STRALE_SEARCH, STRALE_EXECUTE and STRALE_BALANCE for a Composio session."""
        toolkit = self  # capture for closures
        tool = getattr(getattr(composio, "experimental", None), "tool", None)
        if tool is None:
            raise RuntimeError(
                "This Composio client has no composio.experimental.tool, which composio-strale needs. The versions it "
                "is tested with are listed at https://pypi.org/project/composio-strale/. Without it, connect to the "
                "Strale MCP server instead: https://api.strale.io/mcp"
            )
        _warn_if_local_tools_is_ignored()

        @tool(preload=True)
        def strale_search(request: StraleSearchInput) -> dict:
            """Find a Strale tool by what it does. Free, and needs no API key. Strale runs pay-per-call tools for AI agents, such as company data, compliance checks, validation and web reading. Returns up to 10 matches, best first, each with the slug and input_fields that strale_execute needs and its price_cents (euro cents per call). is_free_tier marks tools that are free within the account's monthly free calls; after those they cost price_cents. Use this before strale_execute."""
            query = request.query.strip()
            if len(query) < 2:
                return {"error": "query must be at least 2 characters"}
            params = {"q": query, "limit": "10", **({"category": request.category} if request.category else {})}
            found, problem = toolkit._get("/v1/capabilities", params=params)
            if found is None:
                return {"error": f"Search failed: {problem}"}
            if "error_code" in found:
                return found
            hits = found.get("capabilities")
            hits = hits if isinstance(hits, list) else []
            return {"capabilities": [_for_the_agent(t) for t in hits if isinstance(t, dict) and t.get("slug")][:10]}

        @tool(preload=True)
        def strale_execute(request: StraleExecuteInput) -> dict:
            """Run one Strale tool and return its result. Paid tools spend money from the account's Strale wallet. Call strale_search first for the slug, the inputs and the price, tell your user the price, and send it as max_price_cents to approve it. A failed call is not charged. If the answer holds an idempotency_key, call again with the same inputs and that key instead of starting a new, second paid call."""
            if not toolkit.api_key:
                return {"error": "STRALE_API_KEY required. Get one at https://strale.io/signup (trial credits where eligible)."}
            earlier_key = request.idempotency_key
            if earlier_key is not None:
                earlier_key = earlier_key.strip()
                if not _HEADER_SAFE.fullmatch(earlier_key):
                    return {
                        "error": (
                            "idempotency_key is blank or has a character that cannot be sent. Nothing was sent. "
                            "Send the key exactly as the earlier call returned it."
                        )
                    }
            key = earlier_key or str(uuid.uuid4())
            slug = request.capability_slug
            try:
                body = json.dumps(
                    {
                        "capability_slug": request.capability_slug,
                        "inputs": request.inputs,
                        "max_price_cents": toolkit._price_limit(request.max_price_cents),
                    },
                    ensure_ascii=False,
                    allow_nan=False,
                ).encode("utf-8")
            except (TypeError, ValueError, RecursionError):
                return _not_sent("The inputs hold a value that JSON cannot carry, such as NaN or broken text.", earlier_key)
            # Set up apart from sending: what goes wrong here cannot have been charged.
            headers = {**toolkit._headers(), "Idempotency-Key": key}
            try:
                client = httpx.Client(timeout=_EXECUTE_TIMEOUT_SECONDS)
                paid_request = client.build_request("POST", f"{toolkit.base_url}/v1/do", content=body, headers=headers)
            except (httpx.InvalidURL, ValueError) as exc:
                return _not_sent(
                    f"The base_url or a proxy setting is not a usable web address ({type(exc).__name__}).", earlier_key
                )
            try:
                with client:
                    resp = client.send(paid_request)
            except _NOT_SENT as exc:
                return _not_sent(f"Could not reach Strale ({type(exc).__name__}).", earlier_key)
            except httpx.TimeoutException:
                return _no_clear_answer(f"No answer within {_EXECUTE_TIMEOUT_SECONDS} seconds.", key, slug)
            except Exception as exc:  # whatever it is, the request may have arrived
                return _no_clear_answer(f"The answer from Strale was lost ({type(exc).__name__}).", key, slug)
            try:
                data = resp.json()
            except (ValueError, RecursionError):
                data = None
            if not _says_what_happened(resp.status_code, data):
                return _no_clear_answer(f"HTTP {resp.status_code} came back without a result from Strale.", key, slug)
            if data.get("error_code") == "request_in_progress":
                # Also possible for a new call: something on the way can send it twice.
                return _still_running(data, "The call with this idempotency_key is still running.", key, slug)
            if data.get("error_code") == "budget_exceeded":
                refusal = _price_not_approved(data, slug, toolkit.max_price_cents, earlier_key)
                if refusal:
                    return refusal
            if isinstance(data.get("error_code"), str):
                return data if earlier_key is None else _error_on_retry(data, key, slug)
            # The key belongs to a call that already failed: sending it again
            # only repeats that failure. Failed calls are never charged.
            meta = data.get("meta")
            if data.get("status") == "failed" and isinstance(meta, dict) and meta.get("idempotency_replay"):
                return {
                    **data,
                    "error": (
                        "The call with this idempotency_key failed and was not charged. "
                        "To run it again, call strale_execute without idempotency_key."
                    ),
                }
            # Unwrap nested { result, meta } response shape
            if "result" in data and isinstance(data["result"], dict):
                flat = {**data["result"], "meta": data.get("meta", {})}
                data = flat
            # Slow tools are charged up front and finish after this answer.
            if data.get("status") == "executing":
                return _still_running(data, "The call is still running and is already paid for.", key, slug)
            return data

        @tool(preload=True)
        def strale_balance(request: StraleBalanceInput) -> dict:
            """Show how much money is left in the Strale wallet that strale_execute pays from, in euro cents. Free; changes nothing."""
            if not toolkit.api_key:
                return {"error": "STRALE_API_KEY required."}
            balance, problem = toolkit._get("/v1/wallet/balance")
            return {"error": f"Balance check failed: {problem}"} if balance is None else balance

        return [strale_search, strale_execute, strale_balance]


def strale_tools(
    composio: Composio,
    api_key: str | None = None,
    base_url: str = _BASE_URL,
    max_price_cents: int | None = None,
) -> list:
    """The Strale tools, ready to attach to a Composio session.

    ``max_price_cents`` approves, beforehand, calls up to that price in euro
    cents, and no call can cost more, whatever the agent sends. Without it the
    agent must send the price it accepts with each paid call.

    Usage::

        from composio import Composio
        from composio_strale import strale_tools

        composio = Composio()
        session = composio.create(
            user_id="user_1",
            experimental={"local_tools": strale_tools(composio, api_key="sk_live_...")},
        )
        session.execute("STRALE_SEARCH", arguments={"query": "iban"})

    Before composio 0.32 the option is called ``custom_tools``.
    """
    return StraleToolkit(api_key=api_key, base_url=base_url, max_price_cents=max_price_cents).tools(composio)
