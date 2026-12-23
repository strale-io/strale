Intent: Items 6 and 7 of the 2026-12-22 research triage (DEC-20261220-B layer 3): a batch keyword-rank tool and a website-launch-check bundle (draft PR 1260, branch claude/keyword-batch-launch-bundle).

What changed:
- New capability `keyword-rank-batch` (€0.20 flat; up to 10 keywords for one domain). It is a new slug because price is a column on the capabilities row and x402 quotes the same column. The ranking logic moved into `apps/api/src/capabilities/lib/keyword-rank.ts`, so the single tool and the batch tool give the same answer for the same results page. `keyword-rank-check` behaves as before; its body reads are now bounded.
- Billing is all or nothing. A call that answers every keyword is billed. If any keyword stays unanswered, the call throws and is not billed. After a definite failure no new searches start, and no retry starts either (review F5). Pool of 5, 13 s budget inside the 15 s sync wall.
- Retries (429/5xx/opaque redirect) share one budget of 2 per call, so a call makes at most 12 Serper searches: 10 keywords plus at most 2 retries (review round 3, L1). Once the two are spent, a keyword that would need a retry counts as failed. Before this a call could make 20.
- The error names failed keywords by position ("keywords 3 and 7: Serper returned HTTP 503"), never by their text, and carries no domain or Serper body (review round 3, M1). /v1/do hands err.message to the circuit breaker, which classifies by substring. A keyword like "301 redirect" or "403 forbidden error" opened the breaker for every caller for 30 minutes. One containing "not found" hid a real outage from it. The keywords, labels and raw upstream errors are on the error's `failedKeywords` field, which the breaker never reads. A test runs the real message for adversarial keywords through `categorizeFailureReason`, `isUserInputError` and `isPlatformRefusal`. `serper-input-validation.test.ts` now finds the fetch-spy error on `failedKeywords[].detail` for the batch.
- Failure labels (review round 4). A network failure (fetch failed, an errno, DNS) reads "could not reach Serper (network error)". The call's own budget reads as a timeout. Both classify as transient. Strale's own refusals, `VendorUnavailableError` and `PaidCallBlockedError`, are rethrown unchanged rather than blamed on Serper. Each failed batch logs one warn line, `keyword-rank-batch-unanswered`. The line carries positions, labels, Serper's HTTP status and up to 200 characters of its body with the domain and keywords replaced by `[input]`. It holds no caller input. Tests run each label through `categorizeFailureReason`.
- The error it throws is an `UpstreamUnavailableError` with `retryable: false` (review F1). The rail's `executeWithTransientRetry` used to re-run the whole batch on "HTTP 503" text, doubling the searches; a test now wraps the executor in it and counts the searches.
- New solution `website-launch-check` (€0.75; its eight components sum to €0.59) in `apps/api/src/db/solution-catalogue.ts`. Step 1, uptime-check, is gated on status "down", so an unreachable site is not charged. A bare host is accepted (uptime-check adds https:// since PR 1257); a test runs an unreachable bare host through the gate (review F4).
- Startup block 0177 (ledger M117). #1259 holds 0176/M116. The Cobalt relist (#1261, 0178/M118) is merged and was merged in here: BLOCKS runs 0177 then 0178, and the ledger known_overlaps are unioned. It has two parts, each running every boot until it acts and then once, under its own exact ledger key (review F2):
  1. Inserts the website-launch-check row and its eight steps, gate_condition included, from frozen literals (`apps/api/src/startup-migrations/data/website-launch-check-0177.ts`; a test holds them equal to the catalogue). It acts only when all eight components are servable, sets x402 when both sibling web bundles are on x402, and leaves any hand-seeded row alone.
  2. Lists keyword-rank-batch, writing its capability_promotion event, once onboarding has created the dark row at €0.20. It matches only the exact dark shape.
- PGlite tests use the real schema, generated from `src/db/schema.ts` by drizzle-kit (`apps/api/src/test-helpers/real-schema-pglite.ts`).
- `solution-gate.test.ts` now expects both gated bundles: page-seo-check and website-launch-check.

Tests, round 3: archive/receipts/2026-12-23-test-run-keyword-batch-review-round3.json (pass-after). Its fail-before is archive/receipts/2026-12-23-test-run-keyword-batch-review-round3-fail-before.json: the round-3 tests ran against the round-2 executor, 14 fail, including "expected 20 to be less than or equal to 12" and every adversarial-keyword breaker case. Round 2: archive/receipts/2026-12-23-test-run-keyword-batch-review-round2.json. Fail-before receipts:
- F1/F5 reverted: archive/receipts/2026-12-22-test-run-keyword-batch-review-f1-fail-before.json.
- Block 0177 guards removed: archive/receipts/2026-12-22-test-run-block-0177-fail-before-guards-removed.json and archive/receipts/2026-12-22-test-run-block-0177-fail-before-price-guard-removed.json.
- From round 1: archive/receipts/2026-12-22-test-run-keyword-batch-launch-bundle.json and archive/receipts/2026-12-22-test-run-keyword-rank-batch-guard-perturbed.json.

Needs Petter, then production (not done here):
- The Serper question below needs an answer first. Then keyword-rank-batch needs the manual `.github/workflows/onboard-capability.yml` dispatch, which is Petter's. It runs onboarding with a live Serper call and creates the dark row. Until then the block reports "waiting" every boot and writes nothing.
- **The dispatch is the go-live.** No further gate follows. On the next boot after the dispatch, block 0177 lists keyword-rank-batch as active, visible and x402-enabled, and it is sellable from then on. Dispatch only when you want it on sale.
- After deploy, check:
  - block 0177's boot outcome;
  - that `solutions` has website-launch-check with 8 `solution_steps`, step 1 carrying gate_condition;
  - `x402_enabled` on it and on both siblings;
  - after the dispatch, keyword-rank-batch is active, visible and x402_enabled, with one capability_promotion event.

For Petter:
- The Serper permission record says "one search per request". The batch makes up to 12 searches per paid call (10 keywords plus at most 2 retries). I read this as still processed results in Strale's schema, not raw access resold. Confirm or overrule before dispatching onboarding.
- Serper cost at depth above 10 is unknown. serper.dev (read 2026-12-23) pairs one credit with one query and says nothing about `num`. `docs/research/2026-10-26-serp-vendor-replacement.md` did not verify it either. Serper was not called. At one credit per search, 12 searches cost about €0.014. Even at three credits per search they cost about €0.042, well under the €0.20 price, so depth stays capped at 100 and the price is unchanged. The manifest's external_cost_cents stays 3.

Follow-ups:
- Add keyword-rank-batch to the monitors allowlist at 20 cents.
- Block 0171's `// migration-data:` line sits above its function, so the ledger hash does not cover `bundle-repairs-0171.ts` (it reports no data files). Block 0177 puts the line inside the body, as 0132 does.
