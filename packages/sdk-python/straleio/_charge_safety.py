"""What a client says and sends so that nobody pays twice for one call.

Every paid call carries an Idempotency-Key. When no usable answer comes back,
the caller gets that key and can collect the result with it: the API returns
the recorded result and does not charge again. It keeps the key for 90 days
(apps/api/src/lib/data-retention.ts), or until the transaction is deleted or
the account closes.

The sentences are the same as in packages/mcp-server/src/charge-safety.ts.
"""

from __future__ import annotations

import json
import re
import uuid
from typing import Any, Optional, Tuple

# With a transaction, these say that the call with this key ran, failed and was
# not charged. Without one, the API did not get as far as the earlier call.
_RAN_AND_NOT_CHARGED = ("execution_failed", "timeout_exceeded", "transaction_finalization_failed")
# Header values these clients accept: printable ASCII.
_SENDABLE = re.compile(r"[\x20-\x7e]+")

API_KEY_REFUSED = (
    "The Strale API key contains a line break or another character that cannot be sent. Copy it again."
)
IDEMPOTENCY_KEY_REFUSED = (
    "idempotency_key is blank or has a character that cannot be sent. Nothing was sent. "
    "For a new call, leave idempotency_key out. "
    "For a retry, send the key exactly as the earlier call returned it."
)
INPUTS_REFUSED = "The inputs hold a value that JSON cannot carry, such as NaN or broken text."
FAILED_BEFORE = (
    "The call with this idempotency_key failed and was not charged. "
    "To run it again, call without idempotency_key."
)


def clean_api_key(api_key: Optional[str]) -> str:
    """The API key without surrounding whitespace. Raises, without quoting it, when it cannot be sent."""
    key = (api_key or "").strip()
    if key and not _SENDABLE.fullmatch(key):
        raise ValueError(API_KEY_REFUSED)
    return key


def without_api_key(value: Any, api_key: str) -> Any:
    """``value``, a text or a JSON value, with any copy of the API key taken out of its texts."""
    if isinstance(value, str):
        return value.replace(api_key, "[API key]") if api_key else value
    if isinstance(value, list):
        return [without_api_key(v, api_key) for v in value]
    if isinstance(value, dict):
        return {k: without_api_key(v, api_key) for k, v in value.items()}
    return value


def idempotency_key_for(given: Optional[str]) -> str:
    """The caller's key, or a new one. Raises when the caller's key cannot be sent as it is."""
    if given is None:
        return str(uuid.uuid4())
    if not given.strip() or not _SENDABLE.fullmatch(given):
        raise ValueError(IDEMPOTENCY_KEY_REFUSED)
    return given


def json_body(payload: Any) -> bytes:
    """``payload`` as JSON. Raises ValueError when it holds something JSON cannot carry."""
    try:
        return json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
    except (TypeError, ValueError, RecursionError):
        raise ValueError(INPUTS_REFUSED) from None


def says_what_happened(status_code: int, data: Any) -> bool:
    """Whether the answer says what happened to the call.

    That is an error with one of the API's own codes, or a result with its
    transaction. A gateway's error page or a cut-off body does not say whether
    the call ran, and neither does ``internal_error``.
    """
    if not isinstance(data, dict):
        return False
    if status_code >= 400:
        code = data.get("error_code")
        return isinstance(code, str) and code != "internal_error"
    if not 200 <= status_code < 300:
        return False
    if data.get("dry_run") is True:
        return True
    result = data.get("result", data)  # a replayed call is not nested
    return isinstance(result, dict) and bool(result.get("transaction_id")) and bool(result.get("status"))


def is_failed_replay(data: Any) -> bool:
    """True for the recorded answer of an earlier call that failed."""
    if not isinstance(data, dict) or not isinstance(data.get("meta"), dict):
        return False
    result = data.get("result", data)
    return data["meta"].get("idempotency_replay") is True and result.get("status") == "failed"


def no_answer_within(seconds: Any) -> str:
    """First sentence for a request that timed out after it may have left."""
    if isinstance(seconds, (int, float)):
        return f"No answer within {seconds:g} seconds."
    return "No answer within the time limit."


def lost_answer(exc: BaseException) -> str:
    """First sentence for a request that failed after it may have left.

    Names the error only: its text can quote a header.
    """
    return f"The answer from Strale was lost ({type(exc).__name__})."


def strange_answer(status_code: int) -> str:
    """First sentence for an answer that does not say what happened."""
    return f"HTTP {status_code} came back without a result from Strale."


# Tools whose answer holds posts written by other people. Strale keeps none, so a
# retry cannot return them. The same slugs as in apps/api/src/lib/not-kept-outputs.ts,
# whose test compares the lists.
_ANSWERS_NOT_KEPT = ("hacker-news-search", "public-posts-search")


def _not_kept(slug: Optional[str]) -> str:
    """Follows a promise of the result, for a tool that cannot keep it. Empty for every other or unknown tool."""
    if slug not in _ANSWERS_NOT_KEPT:
        return ""
    return (
        " Exception: the posts this tool returns are sent once and not kept, so a retry returns only a record of "
        "the call."
    )


def may_have_been_charged(what: str, again: str = "Call again", slug: Optional[str] = None) -> str:
    """The call may have been charged. Give the idempotency key next to this. ``slug``: the tool that was called."""
    return (
        f"{what} The call may still have completed and been charged. {again} with the same inputs and "
        f"this idempotency_key to collect the result without a second charge.{_not_kept(slug)}"
    )


def not_charged(what: str) -> str:
    """For a call that cannot cost anything, such as a dry run."""
    return f"{what} Nothing was charged. Try again."


def still_running(
    what: str = "The call is still running and is already paid for.",
    again: str = "Call again",
    slug: Optional[str] = None,
) -> str:
    """The call was accepted and has no result yet.

    The API charges a slow tool up front and answers before it is done; only
    the same key collects the result without paying again.
    """
    return (
        f"{what} {again} with the same inputs and this idempotency_key in a few seconds to collect the "
        f"result without a second charge.{_not_kept(slug)}"
    )


def is_already_running(code: Any) -> bool:
    """True when Strale says that this call is running already.

    That can happen to a new call too: something on the way can send it twice.
    """
    return code == "request_in_progress"


def error_on_retry(
    code: str, details: Any, again: str = "Call again", slug: Optional[str] = None
) -> Optional[Tuple[str, bool]]:
    """What to add when a retry meets one of the API's own errors, so that the key does not get lost.

    Returns the note and whether it replaces the error's own text, which can
    advise a new key and so a second payment. None when the error settles the
    call.
    """
    ran = isinstance(details, dict) and bool(details.get("transaction_id"))
    if ran and code in _RAN_AND_NOT_CHARGED:
        return None
    if is_already_running(code):
        return still_running("The call with this idempotency_key is still running.", again, slug), True
    if code == "idempotency_key_reused":
        return (
            "This idempotency_key belongs to an earlier call with other inputs, which may already have been "
            f"charged. {again} with the original inputs and this idempotency_key to collect its result."
            f"{_not_kept(slug)} A call with a new key is a new paid call."
        ), True
    return (
        f"The earlier call may still have been charged. Once this is solved, {again[0].lower()}{again[1:]} "
        "with the same inputs and this idempotency_key."
    ), False


def could_not_reach(exc: BaseException) -> str:
    """First sentence for a request that never left. Names the error only."""
    return f"Could not reach Strale ({type(exc).__name__})."


def nothing_was_sent(what: str, repeated: bool, again: str = "Call again") -> str:
    """The request never left. ``repeated``: the caller brought the key, so an earlier call may have used it."""
    if not repeated:
        return f"{what} Nothing was sent, so nothing was charged."
    return (
        f"{what} Nothing was sent this time. An earlier call with this idempotency_key may still have been "
        f"charged. {again} with the same inputs and this idempotency_key."
    )
