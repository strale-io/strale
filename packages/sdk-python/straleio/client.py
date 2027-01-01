"""Strale Python SDK client."""

from __future__ import annotations

from importlib.metadata import PackageNotFoundError, version

import asyncio
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Union

import httpx

from ._charge_safety import (
    FAILED_BEFORE,
    clean_api_key,
    could_not_reach,
    error_on_retry,
    idempotency_key_for,
    is_already_running,
    is_failed_replay,
    json_body,
    lost_answer,
    may_have_been_charged,
    no_answer_within,
    not_charged,
    nothing_was_sent,
    says_what_happened,
    strange_answer,
    without_api_key,
)
from .errors import ExecutionFailedError, InvalidRequestError, StraleError, TimeoutExceededError, create_error
from .types import (
    BalanceResponse,
    Capability,
    DoRequest,
    DoResponse,
    DryRunResponse,
    Provenance,
    Transaction,
    TransactionDetail,
)

DEFAULT_BASE_URL = "https://api.strale.io"
DEFAULT_TIMEOUT = 60.0
DEFAULT_POLL_INTERVAL = 2.0
DEFAULT_MAX_POLL_WAIT = 120.0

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


@dataclass
class _Charge:
    """A call that can cost money: its idempotency key, and whether the caller brought it."""

    key: str
    repeated: bool
    dry_run: bool
    slug: Optional[str]  # None when the API picks the tool from a task

    def unclear(
        self, what: str, error_code: str, status_code: int, transaction_id: Optional[str] = None
    ) -> StraleError:
        """The error for an answer that does not say what happened to the call."""
        if self.dry_run:
            message, details = not_charged(what), {}
        else:
            message = f"{may_have_been_charged(what, slug=self.slug)} idempotency_key: {self.key}"
            details = {"idempotency_key": self.key, "retryable": True}
            if transaction_id:
                details["transaction_id"] = transaction_id
        if error_code == "timeout_exceeded":
            return TimeoutExceededError(message, details)
        return StraleError(error_code, message, status_code, details)

    def not_sent(self, what: str, cls: Any = None) -> StraleError:
        """The error for a request that never left."""
        repeated = self.repeated and not self.dry_run
        message = nothing_was_sent(what, repeated)
        details: Dict[str, Any] = {} if cls else {"retryable": True}
        if repeated:
            message += f" idempotency_key: {self.key}"
            details["idempotency_key"] = self.key
        if cls:
            return cls(message, details)
        return StraleError("execution_failed", message, 0, details)

    def refused(self, data: Dict[str, Any], status_code: int) -> StraleError:
        """One of the API's own errors; on a retry it keeps the key of the earlier call."""
        code, message = data["error_code"], data.get("message", "Unknown error")
        details = data.get("details")
        keeps_key = not self.dry_run and (self.repeated or is_already_running(code))
        note = error_on_retry(code, details, slug=self.slug) if keeps_key else None
        if note:
            text, replaces = note
            details = {**(details if isinstance(details, dict) else {}), "idempotency_key": self.key}
            if replaces:
                details.pop("fix", None)
            message = f"{'' if replaces else message + ' '}{text} idempotency_key: {self.key}"
        return create_error(code, message, status_code, details)


def _client_version() -> str:
    try:
        return version("straleio")
    except PackageNotFoundError:
        return "unknown"


class Strale:
    """Strale API client.

    Args:
        api_key: API key (starts with sk_).
        base_url: Base URL of the Strale API.
        default_max_price_cents: Default max_price_cents for do() calls.
        timeout: HTTP request timeout in seconds. Defaults to 60.
        poll_interval: Poll interval in seconds for async responses. Defaults to 2.
        max_poll_wait: Max wait in seconds for async polling. Defaults to 120.
    """

    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = DEFAULT_BASE_URL,
        default_max_price_cents: Optional[int] = None,
        timeout: float = DEFAULT_TIMEOUT,
        poll_interval: float = DEFAULT_POLL_INTERVAL,
        max_poll_wait: float = DEFAULT_MAX_POLL_WAIT,
    ):
        self._api_key = clean_api_key(api_key)
        if not self._api_key:
            raise ValueError("api_key is required")
        self._base_url = base_url.rstrip("/")
        self._default_max_price_cents = default_max_price_cents
        self._timeout = timeout
        self._poll_interval = poll_interval
        self._max_poll_wait = max_poll_wait
        self._client = httpx.Client(
            base_url=self._base_url,
            timeout=self._timeout,
            headers={
                "Authorization": f"Bearer {self._api_key}",
                # Channel attribution: identifies this SDK on the API side.
                "X-Strale-Client": f"straleio-python/{_client_version()}",
            },
        )

    def close(self) -> None:
        """Close the underlying HTTP client."""
        self._client.close()

    def __enter__(self) -> "Strale":
        return self

    def __exit__(self, *args: Any) -> None:
        self.close()

    # ─── Core: execute a capability ────────────────────────────────────────────

    def do(self, request: DoRequest) -> Union[DoResponse, DryRunResponse]:
        """Execute a capability.

        If the server returns status "executing" (async), auto-polls until
        completed or failed.

        Every call carries an idempotency key. If no clear answer comes back,
        the error's ``details["idempotency_key"]`` collects the result without
        a second charge: pass it as ``idempotency_key`` with the same inputs.
        """
        body: Dict[str, Any] = {
            "max_price_cents": request.max_price_cents
            or self._default_max_price_cents,
        }

        if request.task is not None:
            body["task"] = request.task
        if request.capability_slug is not None:
            body["capability_slug"] = request.capability_slug
        if request.inputs is not None:
            body["inputs"] = request.inputs
        if request.timeout_seconds is not None:
            body["timeout_seconds"] = request.timeout_seconds
        if request.dry_run:
            body["dry_run"] = True

        try:
            key = idempotency_key_for(request.idempotency_key)
        except ValueError as e:
            raise InvalidRequestError(str(e)) from None
        charge = _Charge(key, request.idempotency_key is not None, bool(request.dry_run), request.capability_slug)

        data = self._request(
            "POST", "/v1/do", json=body, extra_headers={"Idempotency-Key": key}, charge=charge
        )
        if is_failed_replay(data):
            raise ExecutionFailedError(
                FAILED_BEFORE, {"transaction_id": data.get("result", data).get("transaction_id")}
            )

        # Dry run returns immediately
        if data.get("dry_run"):
            return DryRunResponse(
                dry_run=True,
                would_execute=data["would_execute"],
                price_cents=data["price_cents"],
                wallet_balance_cents=data["wallet_balance_cents"],
                wallet_sufficient=data["wallet_sufficient"],
            )

        response = self._parse_do_response(data)

        # If async (status: "executing"), auto-poll until terminal state
        if response.status == "executing":
            return self._poll_transaction(response, charge)

        return response

    # ─── Capabilities ──────────────────────────────────────────────────────────

    def capabilities(self) -> List[Capability]:
        """List all available capabilities."""
        data = self._request("GET", "/v1/capabilities")
        return [self._parse_capability(c) for c in data["capabilities"]]

    def capability(self, slug: str) -> Capability:
        """Get details for a specific capability."""
        data = self._request("GET", f"/v1/capabilities/{slug}")
        return self._parse_capability(data)

    # ─── Wallet ────────────────────────────────────────────────────────────────

    def balance(self) -> BalanceResponse:
        """Get current wallet balance."""
        data = self._request("GET", "/v1/wallet/balance")
        return BalanceResponse(
            balance_cents=data["balance_cents"],
            currency=data["currency"],
        )

    # ─── Transactions ──────────────────────────────────────────────────────────

    def transactions(self) -> List[Transaction]:
        """List recent transactions."""
        data = self._request("GET", "/v1/transactions")
        return [
            Transaction(
                id=t["id"],
                status=t["status"],
                capability_slug=t["capability_slug"],
                price_cents=t["price_cents"],
                latency_ms=t["latency_ms"],
                created_at=t["created_at"],
                completed_at=t.get("completed_at"),
            )
            for t in data["transactions"]
        ]

    def transaction(self, id: str) -> TransactionDetail:
        """Get details for a specific transaction."""
        data = self._request("GET", f"/v1/transactions/{id}")
        prov = data.get("provenance")
        return TransactionDetail(
            id=data["id"],
            status=data["status"],
            capability_slug=data["capability_slug"],
            input=data.get("input", {}),
            output=data.get("output"),
            error=data.get("error"),
            price_cents=data["price_cents"],
            latency_ms=data["latency_ms"],
            provenance=Provenance(
                source=prov["source"], fetched_at=prov["fetched_at"]
            )
            if prov
            else None,
            created_at=data["created_at"],
            completed_at=data.get("completed_at"),
        )

    # ─── Auto-poll for async responses ─────────────────────────────────────────

    def _poll_transaction(self, initial: DoResponse, charge: _Charge) -> DoResponse:
        deadline = time.monotonic() + self._max_poll_wait
        last_status = initial.status

        while time.monotonic() < deadline:
            time.sleep(self._poll_interval)

            try:
                detail = self.transaction(initial.transaction_id)
            except StraleError as e:
                # The call was accepted and only the look-up failed.
                raise charge.unclear(
                    str(e), e.error_code, e.status_code, initial.transaction_id
                ) from e
            except Exception as e:  # an odd answer: no JSON object, a missing field
                raise charge.unclear(lost_answer(e), "execution_failed", 0, initial.transaction_id) from e

            if detail.status == "completed":
                return DoResponse(
                    transaction_id=detail.id,
                    status="completed",
                    capability_used=detail.capability_slug,
                    price_cents=detail.price_cents,
                    latency_ms=detail.latency_ms,
                    wallet_balance_cents=initial.wallet_balance_cents,
                    output=detail.output or {},
                    provenance=detail.provenance
                    or Provenance(source="unknown", fetched_at=""),
                )

            if detail.status == "failed":
                raise StraleError(
                    "execution_failed",
                    detail.error or "Capability execution failed",
                    500,
                    {"transaction_id": detail.id},
                )

            last_status = detail.status

        raise charge.unclear(
            f"Timed out waiting for transaction {initial.transaction_id} (last status: {last_status}).",
            "timeout_exceeded",
            408,
            initial.transaction_id,
        )

    # ─── HTTP layer ────────────────────────────────────────────────────────────

    def _network_error(self, exc: Exception) -> str:
        return f"Network error: {without_api_key(str(exc), self._api_key)}"

    def _request(
        self,
        method: str,
        path: str,
        *,
        json: Optional[Dict[str, Any]] = None,
        extra_headers: Optional[Dict[str, str]] = None,
        charge: Optional[_Charge] = None,
    ) -> Dict[str, Any]:
        headers = dict(extra_headers or {})
        body = None
        if json is not None:
            try:
                body = json_body(json)
            except ValueError as e:
                if charge:
                    raise charge.not_sent(str(e), InvalidRequestError) from None
                raise InvalidRequestError(f"{e} Nothing was sent.") from None
            headers["Content-Type"] = "application/json"
        # Set up apart from sending: what goes wrong here cannot have been charged.
        # The errors below come "from None": the text of an httpx error can quote
        # a header, and a traceback would show it.
        try:
            request = self._client.build_request(method, path, content=body, headers=headers)
        except (httpx.InvalidURL, ValueError) as e:
            what = f"The base_url is not a usable web address ({type(e).__name__})."
            if charge:
                raise charge.not_sent(what) from None
            raise StraleError("execution_failed", what, 0) from None
        try:
            response = self._client.send(request)
        except _NOT_SENT as e:
            if charge:
                raise charge.not_sent(could_not_reach(e)) from None
            if isinstance(e, httpx.TimeoutException):
                raise StraleError(
                    "timeout_exceeded",
                    f"Request timed out after {self._timeout}s",
                    408,
                ) from None
            raise StraleError("execution_failed", self._network_error(e), 0) from None
        except httpx.TimeoutException:
            if charge:
                raise charge.unclear(no_answer_within(self._timeout), "timeout_exceeded", 408) from None
            raise StraleError(
                "timeout_exceeded",
                f"Request timed out after {self._timeout}s",
                408,
            ) from None
        except httpx.HTTPError as e:
            if charge:
                raise charge.unclear(lost_answer(e), "execution_failed", 0) from None
            raise StraleError("execution_failed", self._network_error(e), 0) from None
        except Exception as e:  # whatever it is, the request may have arrived
            if charge:
                raise charge.unclear(lost_answer(e), "execution_failed", 0) from None
            raise StraleError("execution_failed", f"Network error: {type(e).__name__}", 0) from None

        try:
            data = response.json()
            if not response.is_success:
                data = without_api_key(data, self._api_key)
        except Exception:
            if charge:
                raise charge.unclear(
                    strange_answer(response.status_code), "execution_failed", response.status_code
                )
            raise StraleError(
                "execution_failed",
                f"Invalid JSON response (HTTP {response.status_code})",
                response.status_code,
            )

        if charge and not says_what_happened(response.status_code, data):
            code = data.get("error_code") if isinstance(data, dict) else None
            raise charge.unclear(
                strange_answer(response.status_code),
                code if isinstance(code, str) else "execution_failed",
                response.status_code,
            )

        if not response.is_success:
            if charge:  # says_what_happened: an error with one of the API's own codes
                raise charge.refused(data, response.status_code)
            if isinstance(data, dict) and "error_code" in data:
                raise create_error(
                    data["error_code"],
                    data.get("message", "Unknown error"),
                    response.status_code,
                    data.get("details"),
                )
            raise StraleError(
                "execution_failed",
                f"HTTP {response.status_code}: {without_api_key(str(data), self._api_key)}",
                response.status_code,
            )

        return data

    # ─── Parsers ───────────────────────────────────────────────────────────────

    @staticmethod
    def _parse_do_response(data: Dict[str, Any]) -> DoResponse:
        # Support nested { result, meta } shape
        r = data.get("result", data)
        m = data.get("meta", {})
        prov = r.get("provenance")
        if not isinstance(prov, dict):
            prov = None
        return DoResponse(
            transaction_id=r["transaction_id"],
            status=r["status"],
            capability_used=r.get("capability_used", ""),
            price_cents=r.get("price_cents", 0),
            latency_ms=r.get("latency_ms", 0),
            output=r.get("output", {}),
            provenance=Provenance(
                source=prov.get("source", "unknown"), fetched_at=prov.get("fetched_at", "")
            )
            if prov
            else Provenance(source="unknown", fetched_at=""),
            wallet_balance_cents=r.get("wallet_balance_cents"),
            meta=m if m else None,
            free_tier=data.get("free_tier"),
        )

    @staticmethod
    def _parse_capability(data: Dict[str, Any]) -> Capability:
        return Capability(
            slug=data["slug"],
            name=data["name"],
            description=data["description"],
            category=data["category"],
            price_cents=data["price_cents"],
            input_schema=data.get("input_schema"),
            output_schema=data.get("output_schema"),
        )
