Intent: ship reliability and commercial-reporting fixes prompted by the 2026-12-18 revenue audit (Anthropic credit-exhaustion alerting, real-cash vs trial-credit reporting, attribution-rollup SQL fix, and Nominatim geocoding cache + burst cap).

# 2026-12-18 revenue reliability & metrics fixes

Branch: `fix/revenue-reliability-and-metrics` (isolated worktree `strale-wt-revenue-reliability` cut from `origin/main` `670ce9ec`). No production writes; all DB verification strictly read-only. No customer PII or private business figures recorded here.

## Changes

1. **Anthropic credit-exhaustion tripwire** (`apps/api/src/lib/anthropic-client.ts`, `apps/api/src/lib/anthropic-client.test.ts`):
   - Added `isAnthropicCreditExhaustedError()` detecting Anthropic HTTP 400 billing/credit-balance errors across raw SDK and nested error shapes.
   - Wired a non-blocking, synchronous in-process cooldown + 6-hour-deduplicated DB `alertOnce("anthropic-credit-exhausted", ...)` CRITICAL alert on rejection (wrapped in `try/catch`) so an empty Anthropic credit balance pages immediately without bursting duplicate alerts on concurrent failures. Original error is always rethrown untouched.
   - Added 6 discriminating unit tests covering detection, alert dispatch, non-billing error exclusion, alert-failure resilience, and 5-way concurrent burst collapse.

2. **Attribution rollup SQL fix** (`apps/api/scripts/attribution-rollup.ts`):
   - Wrapped the `/mcp:*` funnel step query in a `WITH steps AS (...)` CTE so `ORDER BY array_position(..., step)` resolves `step` cleanly in Postgres (previously failed with `column "step" does not exist`).
   - Verified read-only against live production (`--days 7`, exit 0).

3. **Real cash vs trial-credit reporting** (`apps/api/src/lib/metrics/commercial.ts`, `apps/api/src/lib/metrics/commercial.test.ts`, `apps/api/src/lib/metrics/cash-vs-trial.test.ts`, `apps/api/scripts/commercial-brief.ts`):
   - Added `summarizeCashVsTrial()` and `cashVsTrialBreakdown(window)` (ISO string binds only, canonical `externalCustomers` filter, null actors excluded from synthetic payer counts while kept in the real-cash denominator) to separate real cash payers (x402 settlements + accounts with a `top_up` in `wallet_transactions`) from welcome-trial-credit-only accounts, reporting real-cash top-1 and top-2 share explicitly.
   - Added discriminating unit and SQL bind-shape tests (`commercial.test.ts`, `cash-vs-trial.test.ts`) and verified read-only via `commercial-brief.ts`.

4. **Nominatim geocoding cache & burst tolerance** (`apps/api/src/capabilities/address-geocode.ts`, `apps/api/src/capabilities/address-validate.ts`, `apps/api/src/capabilities/nominatim-throttle.test.ts`, `manifests/address-geocode.yaml`, `manifests/address-validate.yaml`):
   - Added a bounded short-TTL cache (`ResultCache`, max 1000, 15m TTL, dynamic clock, deep-copied `bounding_box`, empty `found: false` misses not cached) for normalized `address-geocode` queries per OSM Nominatim's caching policy, preserving original `fetched_at` provenance and sparing throttle slots on repeat lookups.
   - Raised default `createNominatimThrottle` `maxWaitMs` from `4000` to `8000` ms (still strictly enforcing 1.1 s spacing and staying under the 20 s sync envelope), and updated both `manifests/address-geocode.yaml` and `manifests/address-validate.yaml` limitations to match.
   - Added discriminating tests in `nominatim-throttle.test.ts` covering `fetched_at` preservation across time, nested mutation isolation, TTL expiry, and non-caching of empty misses.

## Verification

- Vitest suites green (`anthropic-client.test.ts`, `nominatim-throttle.test.ts`, `commercial.test.ts`, `cash-vs-trial.test.ts`).
- `npm --workspace=packages/mcp-server run build` and `apps/api` `tsc --noEmit` green.
- Static & register gates (`check-anthropic-client`, `check-no-new-console`, `check-no-committed-secrets`, `check-pii`, `check-fetch-timeout-coverage`, `check-no-bare-catch`, `check-manifest-guaranteed-consistency`, `refdata:check`, `claims:check`, `models:check`, `env:check`, `docs:check`, `receipts:check`) green.
- Live read-only checks (`attribution-rollup.ts --days 7` and `commercial-brief.ts`) ran cleanly end-to-end.
- Independent code review: round 1 NO-GO (5 MEDIUM, 3 LOW), all resolved; round 2 confirmation on final fake-timer + `fetchedAt` polish.

## Next session

1. Merge PR after CI green; verify live deploy commit on `/health` and confirm `address-geocode` queue refusals drop over the next 7 days.
2. Scope and implement Stripe off-session auto-top-up (`setup_future_usage` + low-balance trigger) as a dedicated Tier-2 PR with ephemeral-Postgres integration tests (`REVIEW.md` wallet checklist).
