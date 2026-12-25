Intent: make one Strale account work for a service that calls on behalf of several users or agents: the owner can see and change the account's own hourly spend limit, and every limit says what was hit and when it frees up.

## What lands
- `GET` and `PATCH /v1/account/spend-limit` (`routes/account.ts`), primary key only. `max_spend_per_hour_cents`, a whole number from 0 (blocks paid calls) to 1000000; it cannot be removed. Each change logs `account-spend-limit-changed` with the old and the new value. The default stays 10000 and no stored value changes.
- One wording and one helper (`lib/account-spend-limit.ts`) for the account-limit refusal on `/v1/do` (three places), `/v1/do/batch` and bundles. It adds `Retry-After` and `details.retry_after_seconds`: when enough earlier spending has left the rolling hour, if nothing else is bought meanwhile. Left out when waiting cannot help. The wait is worked out after the wallet lock is released; if that fails, the refusal is still sent, without it.
- The same for an additional key's own hourly cap. A key's lifetime cap says that waiting does not free it, and is named first when both caps block.
- The request-limit refusal names the limit and says that it is counted per key.
- A batch over its budget names `max_total_price_cents`, not `max_price_cents`.
- Docs pages and the quickstart point to the route instead of asking owners to write to us.

## Known limits
- Whoever holds the primary key can raise the limit, an agent included. Give agents an additional key.
- The limit is per account and the 10 requests a second are per key. That number is unchanged: code alone does not show what a higher one does to the 30-connection pool that free and x402 calls share. Measure the wait for a connection first; 20 a second is the suggested next step.
- `/v1/do`, bundles, wallet, transactions, jobs and monitors count in one bucket per key, so a key that calls tools fast can be refused a balance read. Separate buckets would fix it.
- The API description of `price_cents` still says "0 = free tier", which is wrong; `claude/free-calls-per-account` corrects that line and lands first, so it is left to that branch.
- A call already in progress finishes under the old limit.
- A batch refused by a spend limit has still used its units of the 300-items-a-minute allowance.

## Open for Petter
- `GET /v1/suggest/typeahead` returns `price_cents: null` for single tools because DEC-20261219-A says so. `POST /v1/suggest` already returns the price, which that decision's text says it does not. One of the two should change.

## Evidence
- `archive/receipts/2026-12-24-test-run-account-spend-limit-int.json` (real Postgres) and `archive/receipts/2026-12-24-test-run-account-spend-limit-unit.json`, both for the first version (4f3d0cf6). At that version all 14 tests in `routes/account-spend-limit.integration.test.ts` failed on main at 1467fd83.
- The changes after the first review were not run locally: a session hook refused vitest. CI on the pull request runs them. Nobody has yet broken the code on purpose to see the three tests added then turn red (failed wait lookup, held batch items, both key caps blocking).
