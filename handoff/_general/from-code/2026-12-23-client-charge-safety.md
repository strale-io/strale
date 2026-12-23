# Client packages: one charge per call, and a key to collect it (2026-12-23)

Branch `claude/client-charge-safety`: `strale-mcp`, `straleio` (npm) and `straleio` (PyPI). The other clients follow in a second pull request.

## What changed

- Every paid call sends an idempotency key. A caller can pass its own; otherwise one is made.
- When no clear answer comes back (gateway error, timeout, lost connection, cut-off or unreadable body, `internal_error`), the caller gets that key and is told that the call may have been charged. A request that never left says that nothing was charged.
- A slow tool is charged up front and answers 202 "executing". `strale-mcp` now returns the key with it. Both SDKs keep polling, and give the key if polling fails.
- A retry that meets another error, such as a rate limit, keeps its key. A key sent with other inputs asks for the original inputs, not for a new key.
- A new call that Strale says is already running gives its key too. Something on the way can send a call twice.
- Paid calls do not follow redirects. A redirect to a bad address comes after the request was sent, so the caller gets the key.
- The API key is trimmed. A key that cannot be sent is refused without being quoted, and no error text repeats it.

## Why a repeat cannot charge twice

`/v1/do`, `/v1/do/batch` and `/v1/solutions/{slug}/execute` look the key up before running and again under the wallet lock, and the database allows one transaction per account and key. The same key gives the recorded result, 409 `request_in_progress` while the call runs, or 409 `idempotency_key_reused` for other inputs. This holds for 90 days (`apps/api/src/lib/data-retention.ts`) or until the account closes. `/v1/web3-assurance` takes no account payment.

## For users of the hosted MCP server, from the merge

- `strale_execute` and the paid narrow tools take an optional `idempotency_key`.
- An unclear answer is an error with the key; before, a cut-off 200 looked like a success with no output.
- A slow tool's answer has the key and says that the call is running and already paid for.
- Repeating the key of a failed call is an error that says it was not charged.
- A call that is already running gives the key, new call or retry.
- Successful answers are unchanged.

## Releases needed afterwards

None is made here, and the version numbers are unchanged. Each needs Petter's yes: `strale-mcp`, `straleio` on npm, `straleio` on PyPI.

## Not fixed

`semantic-kernel-strale` is deprecated and keeps the old behaviour.

## Evidence

- `archive/receipts/2026-12-23-test-run-client-charge-safety-fail-before.json`: the new tests against the code on main and against the first round of this branch.
- `archive/receipts/2026-12-23-test-run-client-charge-safety-after.json`: the same tests and the existing ones, all passing.
- `archive/receipts/2026-12-23-test-run-client-charge-safety-odd-answers-fail-before.json` and `…-odd-answers-after.json`: the round that added bad redirects and new calls that are already running, before and after.
