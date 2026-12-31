Intent: give each account 300 free calls a month, shared by all free tools, then charge the tool's normal price (DEC-20261224-A).

**Now:** `apps/api/src/lib/account-free-calls.ts` holds the count and the texts. A call to a free tool with a key takes a free call in the same database transaction that records the call. A failed or unbillable call gives it back. When none is left, the call goes through the ordinary paid path if `max_price_cents` covers the price. The limit starts on 1 January 2027 (00:00 UTC) for every account; before that nothing is counted or charged (`2026-12-24-free-calls-start.md` in this folder).

**Merge before 1 January 2027 UTC.** Merged later, the limit starts with the deploy.

**Start decided by Petter on 2026-12-28.** His words, the Terms point and what existing customers signed up under are in `docs/strategy/2026-12-24-free-calls-per-account-decision.md`, "Start date". The new Terms section 11 and the price-change notice on the pricing page come in a separate pull request, to be live before 1 January.

**Switch:** `STRALE_ACCOUNT_FREE_CALL_LIMIT=off` (or `false` or `0`, any case) in Railway makes free tools free for every account again, without a release, and the API's texts then name no account limit.

**After the deploy, before 1 January, check:**
1. One free-tool call with an internal account: `free_calls` has `limit_starts_at: 2027-01-01T00:00:00.000Z` and no `used`, and the wallet balance is unchanged. `GET /v1/wallet/balance` shows the same.
2. `strale.io/pricing` and a free tool's page say the limit starts on 1 January 2027 (the website builds on its own).

**On 1 January, after 00:00 UTC, check:**
1. The same call: `free_calls` has `used: 1`, and the wallet balance is unchanged. `GET /v1/wallet/balance` shows the same count.
2. The same call with `dry_run: true` says `would_be_charged: false` and uses nothing.

**Published packages (wait for the next release):** the MCP server package that is out now sends its default maximum (€2.00) with every call, and so do the clients with a default maximum. After the 300 free calls their users are charged the list price without having typed a maximum themselves. The next `strale-mcp` release made from a commit that has this change fixes that in the package: a free tool is then charged only when the call sets a maximum, or `STRALE_MAX_PRICE_CENTS` holds another value than the default. On 2026-12-28 npm has 0.3.0 and the repo prepares 0.3.1. If 0.3.1 is published before this is merged, it lacks the fix and the next release needs a new number. `packages/mcp-server/README.md` is right either way: it names 0.3.0 and says how to tell from the tool's own description. The README changes in `packages/` wait for the same releases. `strale.io/docs/mcp` describes the package that is out now: when the new one is out, change its sentences on the installed package.

**Known and small:** a process that dies mid-call leaves its free call taken. It comes back the next time the allowance looks full, once the call is 15 minutes old, so only calls cut off in the last 15 minutes can be missing. The answer to a retry with the same `Idempotency-Key` is the recorded one and has no `free_calls`.

Receipts: `archive/receipts/2026-12-24-test-run-free-calls-per-account-fail-before.json` (old routes) and `archive/receipts/2026-12-24-test-run-free-calls-per-account-pass-after.json`; for the answer after a charge and the month boundary, `archive/receipts/2026-12-24-test-run-free-calls-answer-after-charge-{fail-before,pass-after}.json`.
