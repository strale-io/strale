"""Sends one call that can cost money, and says what happened to it.

The same file in langchain-strale and crewai-strale. The sentences are in
_charge_safety.py.
"""

from __future__ import annotations

import ssl
from typing import Any, NamedTuple

import requests
from urllib3.exceptions import ConnectTimeoutError, NewConnectionError

from ._charge_safety import (
    FAILED_BEFORE,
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
    still_running,
    strange_answer,
    without_api_key,
)

KEY_DESCRIPTION = (
    "Only to repeat an earlier call: the idempotency_key it returned. Send the same inputs with it to collect "
    "the result without a second charge."
)

class Answer(NamedTuple):
    """``ok`` is False for every error; ``body`` then has error_code and message."""

    ok: bool
    status: int
    body: dict[str, Any]


def never_sent(exc: Exception) -> bool:
    """Whether the request failed before any of it left this machine.

    Not known from InvalidURL and its like, which a bad redirect in the answer
    raises too, nor from ProxyError alone: a connection through a proxy that
    drops after the request was sent raises it as well.
    """
    if isinstance(exc, requests.exceptions.ConnectTimeout):
        return True
    reason = getattr(exc.args[0], "reason", None) if exc.args else None
    reason = getattr(reason, "original_error", reason)  # what a ProxyError is about
    if isinstance(reason, (NewConnectionError, ConnectTimeoutError)):
        return True
    return any(isinstance(arg, ssl.SSLCertVerificationError) for arg in getattr(reason, "args", ()))


def post_charged(
    session: requests.Session,
    url: str,
    payload: dict[str, Any],
    *,
    api_key: str | None,
    timeout: float,
    idempotency_key: str | None = None,
    free: bool = False,
    again: str = "Call again",
) -> Answer:
    """POST ``payload`` with an Idempotency-Key.

    A lost connection or a timeout is raised as the same requests exception,
    with a message that says whether the call may have been charged.

    ``free``: the catalogue calls the tool free. That is not proof, because the
    catalogue may be out of date, so the caller gets the key all the same.
    """
    # Without an account there is no wallet to charge, and the API ignores the key.
    chargeable = bool(api_key)
    repeated = chargeable and idempotency_key is not None
    try:
        key = idempotency_key_for(idempotency_key)
    except ValueError as e:
        return Answer(False, 0, {"error_code": "invalid_request", "message": str(e)})
    with_key = {"idempotency_key": key}
    slug = payload.get("capability_slug")
    try:
        data = json_body(payload)
    except ValueError as e:
        message = nothing_was_sent(str(e), repeated, again)
        return Answer(
            False, 0, {"error_code": "invalid_request", "message": message, **(with_key if repeated else {})}
        )

    def unclear(what: str) -> dict[str, Any]:
        if chargeable:
            return {"message": may_have_been_charged(what, again, slug), **with_key}
        return {"message": not_charged(what)}

    headers = {"Content-Type": "application/json"}
    if api_key:
        headers.update({"Authorization": f"Bearer {api_key}", "Idempotency-Key": key})
    # Set up apart from sending: what goes wrong here cannot have been charged.
    # Redirects are not followed, because that can fail after the call ran.
    try:
        request = session.prepare_request(requests.Request("POST", url, data=data, headers=headers))
        session.get_adapter(request.url)
        settings = session.merge_environment_settings(request.url, {}, None, None, None)
    except requests.RequestException as e:
        message = nothing_was_sent(f"The base_url is not a usable web address ({type(e).__name__}).", repeated, again)
        raise type(e)(f"{message} idempotency_key: {key}" if repeated else message) from None
    try:
        resp = session.send(request, timeout=timeout, allow_redirects=False, **settings)
    except Exception as e:  # whatever it is, the request may have arrived
        if never_sent(e):
            message, give_key = nothing_was_sent(could_not_reach(e), repeated, again), repeated
        else:
            what = no_answer_within(timeout) if isinstance(e, requests.Timeout) else lost_answer(e)
            message, give_key = unclear(what)["message"], chargeable
        # The original text can quote a header, so it is not chained.
        kind = type(e) if isinstance(e, requests.RequestException) else requests.ConnectionError
        raise kind(f"{message} idempotency_key: {key}" if give_key else message) from None

    status = resp.status_code
    try:
        body = resp.json()
        if status >= 400:
            body = without_api_key(body, api_key or "")
    except (ValueError, RecursionError):
        return Answer(False, status, {"error_code": "non_json_response", **unclear(strange_answer(status))})
    # A keyless paid call answers with an x402 challenge, which has no error_code.
    if not says_what_happened(status, body) and not (status == 402 and isinstance(body, dict)):
        code = body.get("error_code") if isinstance(body, dict) else None
        return Answer(
            False,
            status,
            {"error_code": code if isinstance(code, str) else "unclear_answer", **unclear(strange_answer(status))},
        )
    if status >= 400:
        code = body.get("error_code", "")
        keeps_key = repeated or (chargeable and is_already_running(code))
        note = error_on_retry(code, body.get("details"), again, slug) if keeps_key else None
        if note:
            text, replaces = note
            body = {**body, "message": text if replaces else f"{body.get('message', 'Unknown error')} {text}", **with_key}
            if replaces:
                body.pop("details", None)
        return Answer(False, status, body)
    # A repeated key returns the recorded answer, also when that was a failure.
    if is_failed_replay(body):
        return Answer(False, status, {"error_code": "execution_failed", "message": FAILED_BEFORE})

    # Unwrap nested { result, meta } response shape
    if isinstance(body.get("result"), dict):
        flat = {**body["result"], "meta": body.get("meta", {})}
        if "free_tier" in body:
            flat["free_tier"] = body["free_tier"]
        body = flat
    if status == 202 and chargeable:
        running = {"what": "The call is still running."} if free else {}
        body = {**body, "message": still_running(again=again, slug=slug, **running), **with_key}
    return Answer(True, status, body)
