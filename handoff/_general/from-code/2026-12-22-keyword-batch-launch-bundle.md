Intent: Items 6 and 7 of the 2026-12-22 research triage (DEC-20261220-B layer 3): a batch keyword-rank tool and a website-launch-check bundle (draft PR 1260, branch claude/keyword-batch-launch-bundle).

What changed:
- New capability `keyword-rank-batch` (€0.20 flat; up to 10 keywords for one domain). It is a new slug because price is a column on the capabilities row and x402 quotes the same column. The ranking logic moved into `apps/api/src/capabilities/lib/keyword-rank.ts`, so the single tool and the batch tool give the same answer for the same results page. `keyword-rank-check` behaves as before; its body reads are now bounded.
- Billing is all or nothing. A call that answers every keyword is billed. If any keyword stays unanswered after one retry (429/5xx/opaque redirect), the call throws, is not billed, and names the keywords that failed. After a definite failure no new searches start, and no retry starts either (review F5). Pool of 5, 13 s budget inside the 15 s sync wall.
- The error it throws is an `UpstreamUnavailableError` with `retryable: false` (review F1). The rail's `executeWithTransientRetry` used to re-run the whole batch on "HTTP 503" text, doubling the searches; a test now wraps the executor in it and counts the searches.
- New solution `website-launch-check` (€0.75; its eight components sum to €0.59) in `apps/api/src/db/solution-catalogue.ts`. Step 1, uptime-check, is gated on status "down", so an unreachable site is not charged. A bare host is accepted (uptime-check adds https:// since PR 1257); a test runs an unreachable bare host through the gate (review F4).
- Startup block 0177 (ledger M117; #1259 holds 0176/M116, and 0178/M118 is expected for the Cobalt relist). It has two parts, each running every boot until it acts and then once, under its own exact ledger key (review F2):
  1. Inserts the website-launch-check row and its eight steps, gate_condition included, from frozen literals (`apps/api/src/startup-migrations/data/website-launch-check-0177.ts`; a test holds them equal to the catalogue). It acts only when all eight components are servable, sets x402 when both sibling web bundles are on x402, and leaves any hand-seeded row alone.
  2. Lists keyword-rank-batch, writing its capability_promotion event, once onboarding has created the dark row at €0.20. It matches only the exact dark shape.
- PGlite tests use the real schema, generated from `src/db/schema.ts` by drizzle-kit (`apps/api/src/test-helpers/real-schema-pglite.ts`).
- `solution-gate.test.ts` now expects both gated bundles: page-seo-check and website-launch-check.

Tests: archive/receipts/2026-12-22-test-run-keyword-batch-review-round2.json. Fail-before receipts:
- F1/F5 reverted: archive/receipts/2026-12-22-test-run-keyword-batch-review-f1-fail-before.json.
- Block 0177 guards removed: archive/receipts/2026-12-22-test-run-block-0177-fail-before-guards-removed.json and archive/receipts/2026-12-22-test-run-block-0177-fail-before-price-guard-removed.json.
- From round 1: archive/receipts/2026-12-22-test-run-keyword-batch-launch-bundle.json and archive/receipts/2026-12-22-test-run-keyword-rank-batch-guard-perturbed.json.

Needs Petter, then production (not done here):
- The Serper question below needs an answer first. Then keyword-rank-batch needs the manual `.github/workflows/onboard-capability.yml` dispatch, which is Petter's. It runs onboarding with a live Serper call and creates the dark row. Block 0177 lists it on the next boot. Until then the block reports "waiting" every boot and writes nothing.
- After deploy, check:
  - block 0177's boot outcome;
  - that `solutions` has website-launch-check with 8 `solution_steps`, step 1 carrying gate_condition;
  - `x402_enabled` on it and on both siblings;
  - after the dispatch, keyword-rank-batch is active, visible and x402_enabled, with one capability_promotion event.

For Petter:
- The Serper permission record says "one search per request". The batch makes up to 10 searches per request. I read this as still processed results in Strale's schema, not raw access resold. Confirm or overrule before dispatching onboarding.

Follow-ups:
- Add keyword-rank-batch to the monitors allowlist at 20 cents.
- Block 0171's `// migration-data:` line sits above its function, so the ledger hash does not cover `bundle-repairs-0171.ts` (it reports no data files). Block 0177 puts the line inside the body, as 0132 does.
