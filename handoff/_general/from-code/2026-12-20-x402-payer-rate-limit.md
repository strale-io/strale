Intent: fix failed paid calls, step 1 of DEC-20261220-B: stop the x402 rail limiter turning away paying agents.

## What changed

- The `/x402/*` rail limiter was a flat 60 requests a minute per IP. Every x402 call is two requests (challenge, then paid retry).
- From Railway's http logs, 2026-12-13 to 2026-12-20: the largest x402 payer (about 97% of successful x402 calls) got 1,838 HTTP 429s against 5,573 successful calls.
- An IP with a payment settled in the last 15 minutes now gets 300 a minute. Everyone else keeps 60.
- The mark is set after settlement, not verification. An authorization that verified but never settled can be replayed and verify again; a settled one has burnt its nonce.
- The rail has its own per-IP bucket ("x402-rail"). Accepted trade-off: an IP can force 60 verifications a minute on the rail plus 60 through `/v1/do`'s x402 branch, where both used to share one 60.
- Test: `apps/api/src/lib/x402-rail-limit.test.ts`.

## Review

A same-provider review in a separate context (a fresh read-only Claude agent).

- **Round 1: FAIL.** Two findings:
  - The mark was set at verify, so it was replayable for free.
  - The shared bucket starved `/mcp` and the catalogue.

  Both were fixed.
- **Round 2: PASS,** with one low finding: the verification bound doubled per IP. It is now documented in `app.ts`.

## Other failed-paid-call findings (not fixed here)

- **x402 400s** (failed priced attempts, never charged) are now about 50 a day, spread across many tools.
  - tech-stack-detect had about 600 in a week, almost all between 2026-12-13 and 2026-12-16. It has had nearly none since.
  - Causes are in the `transactions.error` and `failed_requests` rows. The business summary email from PR 1137 breaks these down by class; start the next fix from it.
- **sanctions-check `/entity_type` input-schema mismatches** (58 a week) do not fail today: the executor auto-detects unknown values. Map the synonyms before H6 enforce mode turns them into 400s.
- **Stale 404 crawler** on deactivated tools: about 1,550 a week each. Low revenue impact.

## Next

After deploy, check the main payer's 429 count in Railway http logs for a day. Then go to DEC-20261220-B step 2 (paid recurring monitors).
