"""Lightweight HTTP client for the Strale API."""

from __future__ import annotations

from importlib.metadata import PackageNotFoundError, version

from typing import Any

import requests

from ._charge_call import Answer, post_charged
from ._charge_safety import clean_api_key

DEFAULT_BASE_URL = "https://api.strale.io"
# Longer than the server may run one call.
DEFAULT_TIMEOUT = 65.0


def _client_version() -> str:
    try:
        return version("crewai-strale")
    except PackageNotFoundError:
        return "unknown"


class StraleClient:
    """Thin wrapper around the Strale REST API."""

    def __init__(self, api_key: str, base_url: str = DEFAULT_BASE_URL, timeout: float = DEFAULT_TIMEOUT) -> None:
        self.api_key = clean_api_key(api_key)
        self.timeout = timeout
        self.base_url = base_url.rstrip("/")
        self._session = requests.Session()
        self._session.headers.update(
            {
                "Authorization": f"Bearer {self.api_key}",
                "X-Strale-Client": f"crewai-strale/{_client_version()}",
                "User-Agent": "crewai-strale/0.1.0",
            }
        )

    def list_capabilities(self) -> list[dict[str, Any]]:
        """Fetch all active capabilities (public, no auth required)."""
        resp = requests.get(f"{self.base_url}/v1/capabilities", headers={"X-Strale-Client": self._session.headers["X-Strale-Client"]}, timeout=self.timeout)
        resp.raise_for_status()
        return resp.json()["capabilities"]

    def execute(
        self,
        capability_slug: str,
        task: str | None = None,
        inputs: dict[str, Any] | None = None,
        max_price_cents: int | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        """Execute a capability via POST /v1/do.

        When no clear answer comes back, the call may have been charged. The
        error then names an ``idempotency_key``: call again with the same inputs
        and that key to collect the result without a second charge.
        """
        return self.run(capability_slug, task, inputs, max_price_cents, idempotency_key).body

    def run(
        self,
        capability_slug: str,
        task: str | None = None,
        inputs: dict[str, Any] | None = None,
        max_price_cents: int | None = None,
        idempotency_key: str | None = None,
        free: bool = False,
        again: str = "Call again",
    ) -> Answer:
        """Like :meth:`execute`, and says whether the answer is an error."""
        payload: dict[str, Any] = {"capability_slug": capability_slug}
        if task:
            payload["task"] = task
        if inputs:
            payload["inputs"] = inputs
        if max_price_cents is not None:
            payload["max_price_cents"] = max_price_cents

        return post_charged(
            self._session,
            f"{self.base_url}/v1/do",
            payload,
            api_key=self.api_key,
            timeout=self.timeout,
            idempotency_key=idempotency_key,
            free=free,
            again=again,
        )

    def get_balance(self) -> dict[str, Any]:
        """Get wallet balance via GET /v1/wallet/balance."""
        resp = self._session.get(f"{self.base_url}/v1/wallet/balance", timeout=self.timeout)
        resp.raise_for_status()
        return resp.json()
