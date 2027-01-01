Intent: check Petter's Dilisense invoice for November 2026 (1,445 AML calls + 4 adverse-media calls, EUR 134.90) against paid customer traffic, and stop any internal spend found.

## Finding

Most of the bill was not customers. The free, unauthenticated Trust Index
(`GET /v1/web3-assurance/trust-index`) ran the Dilisense sanctions name search
for each of its 25 protocols whenever its in-memory 6-hour cache was empty.
Two outside crawlers hit it: one daily, and `Agent402` several times a day in
early November. They
close the connection after 5-8 s, but the refresh runs to the end anyway, and
every redeploy empties the cache.

Railway HTTP logs for November show about 50 refresh-triggering requests
(slow or 499 responses, deduplicated per in-flight window): 50 x 25 = about
1,250 Dilisense calls. Paid customer sanctions traffic in the daily-run
records is about 140 calls, plus a handful of x402 calls. Total about
1,400 against 1,445 billed. Confidence: moderate-high. The exact split needs
the vendor-usage rows in production Postgres, which cloud sessions cannot
reach (orchestrator-carryover-facts §2).

## Fix

`refresh()` in `apps/api/src/web3-assurance/trust-index.ts` now runs inside
`runWithoutPaidCalls("free_public_page", ...)` (new `NonCustomerKind`), so
Dilisense, Serper, Anthropic and the other guarded vendors refuse; the verdict
already notes "sanctions evidence unavailable". Regression test:
`apps/api/src/web3-assurance/trust-index.paid-call.test.ts` (fails with the
wrap removed, passes with it).

## Next

- After deploy: the 20:00 UTC crawler hit should produce no
  `api.dilisense.com` DNS lookup burst (Railway dns stream).
- A key-holding PC session can confirm the November split from the vendor
  usage table (provider `dilisense`, by caller context) if Petter wants the
  exact number.
- December's Dilisense bill should be roughly paid traffic only.
