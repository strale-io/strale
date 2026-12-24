Intent: give each account 300 free calls a month, shared by all free tools, then charge the tool's normal price (DEC-20261224-A).

**Now:** `apps/api/src/lib/account-free-calls.ts` holds the count and the texts. A call to a free tool with a key takes a free call in the same database transaction that records the call. A failed or unbillable call gives it back. When none is left, the call goes through the ordinary paid path if `max_price_cents` covers the price. The count starts when this is live.

**Open question for Petter, before merging:** section 11 of the Terms says material changes, pricing included, are emailed at least 30 days before they take effect. This starts at the deploy. Whether that sentence covers it is a legal question; the pull request puts it to him.

**Switch:** `STRALE_ACCOUNT_FREE_CALL_LIMIT=off` in Railway makes free tools free for every account again, without a release.

**After the deploy, check:**
1. One free-tool call with an internal account: `free_calls` is in the answer with `used: 1`, and the wallet balance is unchanged.
2. `GET /v1/wallet/balance` shows the same `free_calls`.
3. The same call with `dry_run: true` says `would_be_charged: false` and uses nothing.
4. `strale.io/pricing` and a free tool's page show the new sentences (the website builds on its own).

**Published packages (wait for the next release):** the MCP server package that is out now sends its default maximum (€2.00) with every call, and so do the clients with a default maximum. After the 300 free calls their users are charged the list price without having typed a maximum themselves. The next `strale-mcp` release fixes that in the package: a free tool is then charged only when the call sets a maximum, or `STRALE_MAX_PRICE_CENTS` holds another value than the default. The README changes in `packages/` wait for the same releases. `strale.io/docs/mcp` describes the package that is out now: when the new one is out, change its sentences on the installed package.

**Known and small:** a process that dies mid-call leaves its free call taken. It comes back the next time the allowance looks full, once the call is 15 minutes old, so only calls cut off in the last 15 minutes can be missing. The answer to a retry with the same `Idempotency-Key` is the recorded one and has no `free_calls`.

Receipts: `archive/receipts/2026-12-24-test-run-free-calls-per-account-fail-before.json` (old routes) and `archive/receipts/2026-12-24-test-run-free-calls-per-account-pass-after.json`; for the answer after a charge and the month boundary, `archive/receipts/2026-12-24-test-run-free-calls-answer-after-charge-{fail-before,pass-after}.json`.
