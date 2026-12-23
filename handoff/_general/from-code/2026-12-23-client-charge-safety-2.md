# The other client packages: one charge per call, and a key to collect it (2026-12-23)

Branch `claude/client-charge-safety-2`, on top of `claude/client-charge-safety` (#1303): `langchain-strale`, `crewai-strale`, `strale-cli`, `strale-ai-sdk`, `straleio-langchain`, `n8n-nodes-strale` and `zapier-strale`. What changed and why a repeat cannot charge twice is in `2026-12-23-client-charge-safety.md`. This note has only what differs.

## Per package

- **langchain-strale, crewai-strale:** every tool takes an optional `idempotency_key`; an unclear or still running call returns it. Tools the catalogue calls free too: the catalogue is read once and may be out of date.
- **All seven:** a repeat answered by `execution_failed` or `timeout_exceeded` without a transaction keeps its key, as in #1303.
- **strale-cli:** the error has `idempotency_key`, and its fix is to run the same command with `--idempotency-key`. `retryable` is false when the same command could be charged again.
- **strale-ai-sdk:** `strale_execute` takes an optional `idempotency_key`. Errors that are thrown keep their name and carry the key.
- **straleio-langchain:** the key goes on the last line of the input, after `idempotency_key: `.
- **n8n-nodes-strale, zapier-strale:** a new optional Idempotency Key field. One key covers all checks of an item or action run; each check sends it with its own name added. A repeat collects the paid checks and runs a check that failed without a charge anew. This matters for name screening, which has two paid checks.
- **zapier-strale:** an answer that may follow a charge now halts the action. Before, a gateway error was an ordinary error, which Zapier can replay by itself with a second charge.

## What the first review found (it failed at c7e8b151)

- **Zapier and n8n could not collect a paid result with its key.** `/v1/do` answers a repeated key with a flat record, not one nested in `result`. Both clients read only the nested form, and their test mocks had the same wrong shape. Fixed. The mocks of a repeated key in all seven packages now come from one file, `apps/api/src/lib/do/__fixtures__/replayed-call.json`, and `apps/api/src/lib/do/idempotency.test.ts` checks that file against the server's own answer. The clients of #1303 already read and mocked the flat form.
- **langchain-strale and crewai-strale said "nothing was charged" when an answer was lost through a proxy.** `requests` raises `ProxyError` for that too. Now only the error behind it counts: a proxy that cannot be reached means nothing was sent, anything else gives the key. A proxy that refuses the tunnel (407) is therefore reported as "may have been charged".
- **Smaller:** n8n makes a key where the global `crypto` is missing (Node 18); a repeated n8n item or Zapier run that ends without a charge keeps its key; the key fields say that deleting the transaction ends the key; straleio-langchain trims the end of the input in the first call and the repeat alike.

## What the second review found (pass with nits at 3d085029)

- **straleio-langchain could charge a repeat again** when the model wrote the key line in another way, for example with quotes or a full stop. The line is now read with quotes, backticks, brackets, `=`, capitals and trailing punctuation. A text that mentions an idempotency key but does not end with one readable key is not sent and gets an error. A new task that only mentions the words is sent with the last line `idempotency_key: none`; the error says so. The description shows the line exactly, with an example key that is refused if copied.
- **strale-cli:** a recorded failure always exits 1.
- **n8n and Zapier:** the key field accepts a key pasted with its label or quotes, and refuses one with whitespace inside before sending. The n8n field says that a key belongs to one item.
- **API, a repeated key of a bundle:** the answer left out that the bundle was stopped, failed in part or was refunded, so a stopped bundle collected by key read as a success. `apps/api/src/lib/solution-replay.ts` now builds it from the stored run. No migration. The shared file has `bundle_stopped`, checked against that function.

Two things the first answer says are not stored, so the replay leaves them out: whether a retry could help, and, when the refund rule needs more than the results, the reason (`charged: false` is always there). After #1315 that second case covers a bundle that returned only general information. Storing the reason with the run would close it.

## Known limits

- n8n's **Retry On Fail** and a replay in Zapier without the key are new paid runs. The READMEs and the fields say so.
- Wallet payments over x402 in `strale-ai-sdk` have no idempotency key: the API has none on that route. That path is unchanged.
- `semantic-kernel-strale` is deprecated and keeps the old behaviour.

## Releases needed afterwards

None is made here, and the version numbers are unchanged. Each needs Petter's yes: `langchain-strale`, `crewai-strale`, `strale-cli`, `strale-ai-sdk`, `n8n-nodes-strale`, and `straleio-langchain` after `straleio` (raise its minimum `straleio` version in that release). `zapier-strale` is not published yet; the first push will have the change.

## Evidence

- `archive/receipts/2026-12-23-test-run-client-charge-safety-2-fail-before.json`: the new tests against the code on main.
- `archive/receipts/2026-12-23-test-run-client-charge-safety-2-after.json`: the same tests and the existing ones, all passing. Skipped tests make a real call and need an API key.
- `archive/receipts/2026-12-23-test-run-client-charge-safety-2-key-kept-fail-before.json` and `…-2-key-kept-after.json`: the round on repeats that never reached the earlier call, and on free tools, before and after.
- `archive/receipts/2026-12-23-test-run-client-charge-safety-2-replay-and-proxy-fail-before.json` and `…-2-replay-and-proxy-after.json`: the fixes after the failed review, before and after.
- `archive/receipts/2026-12-23-test-run-client-charge-safety-2-key-line-and-bundle-fail-before.json` and `…-2-key-line-and-bundle-after.json`: the fixes after the second review, before and after.
