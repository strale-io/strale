# The other client packages: one charge per call, and a key to collect it (2026-12-23)

Branch `claude/client-charge-safety-2`, on top of `claude/client-charge-safety` (#1303): `langchain-strale`, `crewai-strale`, `strale-cli`, `strale-ai-sdk`, `straleio-langchain`, `n8n-nodes-strale` and `zapier-strale`. What changed and why a repeat cannot charge twice is in `2026-12-23-client-charge-safety.md`. This note has only what differs.

## Per package

- **langchain-strale, crewai-strale:** every tool takes an optional `idempotency_key`; an unclear or still running call returns it. Tools the catalogue calls free too: the catalogue is read once and may be out of date.
- **All seven:** a repeat answered by `execution_failed` or `timeout_exceeded` without a transaction keeps its key, as in #1303.
- **strale-cli:** the error has `idempotency_key`, and its fix is to run the same command with `--idempotency-key`. `retryable` is false when the same command could be charged again.
- **strale-ai-sdk:** `strale_execute` takes an optional `idempotency_key`. Errors that are thrown keep their name and carry the key.
- **straleio-langchain:** the key goes on the last line of the input, `idempotency_key: <key>`.
- **n8n-nodes-strale, zapier-strale:** a new optional Idempotency Key field. One key covers all checks of an item or action run; each check sends it with its own name added. A repeat collects the paid checks and runs a check that failed without a charge anew. This matters for name screening, which has two paid checks.
- **zapier-strale:** an answer that may follow a charge now halts the action. Before, a gateway error was an ordinary error, which Zapier can replay by itself with a second charge.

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
