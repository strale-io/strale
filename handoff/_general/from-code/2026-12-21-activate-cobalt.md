Intent: build Petter's 2026-12-21 approval of Cobalt Intelligence US company lookups (DEC-20261221-C): `us-company-data-cobalt` at €2.50 a call on the wallet and x402, Strale's Cobalt spend hard-capped at USD 50 a month (25 lookups per UTC calendar month), switched on only once `COBALT_API_KEY` is set in Railway.

Branch `claude/activate-cobalt-us-company-data`, draft PR (number in the PR list; not merged, not marked ready).

## What changed

- **Decision record**: DEC-20261221-C appended to `docs/strategy/2026-12-21-founder-approvals.md`. DQ-50 added to `docs/company/DECISION-QUEUE.md` (OPEN, `your_call`): set the key, and put Cobalt's 2026-04-21 email in the repository.
- **Monthly cap**: `apps/api/src/lib/vendor-monthly-cap.ts`. `COBALT_MONTHLY_CAP` (25 a month, the only place the number lives) and `reserveMonthlyVendorCall`, which is one atomic capped upsert into `rate_limit_counters` (key `upstream-month:cobalt`, window = UTC month start). The executor (`apps/api/src/capabilities/us-company-data-cobalt.ts`) checks the key, validates the input and runs the paid-call guard, then takes a slot, then fetches. A 401 or 403 from Cobalt (an unbilled refusal) gives the slot back. Anything else that reached Cobalt keeps it. Over the cap, or when the database cannot be read, the call throws `UpstreamUnavailableError` with `ownBudget`: unbilled on both rails, at Strale's fault, and not counted against the capability. `jobs/db-retention.ts` now keeps `upstream-month:%` rows until month end.
- **Key gate**: the `cobalt-intelligence` provider in `apps/api/src/lib/dependency-manifest.ts` now carries `credentialsRequired: true`. Its health probe still uses `skipAuth`. `hasMissingRequiredCredential` therefore refuses the call before payment with 503 on `/v1/do` (`routes/do.ts:567`), on batch (`routes/do-batch.ts:182`) and on x402 (`routes/x402-gateway-v2.ts:1559`). The provider was also added to `lib/credential-health.ts`.
- **Listing**: startup-migration block 0170, `apps/api/src/startup-migrations/blocks/0170-list-cobalt-when-keyed.ts`, ledger id M113, run every boot.
  - Without the key, it withdraws a listed row and marks it.
  - With the key, it re-lists a row it withdrew itself. It also lists the dark onboarding row once (ledger key `0170_listCobalt`): active, visible, `x402_enabled`, `price_cents` 250, plus a `capability_promotion` event.
  - It is in `BLOCKS` in `apps/api/src/lib/startup-migrations.ts`, which `runStartupMigrations` runs from `apps/api/src/index.ts` (around line 190) at every boot.
- **Manifest**: `manifests/us-company-data-cobalt.yaml` has `price_cents: 250`, reliability for every output field, and two new limitations (the monthly budget; live state portals).
- **Registers**:
  - `config/vendors.yaml`: lifecycle row, plus pricing and redistribution as attestation-required. `docs/project/VENDORS.md` is regenerated.
  - `apps/api/src/lib/vendor-terms.data.json`: a Cobalt row with resale `unverified`, pointing at DQ-50.
  - `config/env-manifest.yaml`: the `COBALT_API_KEY` row.
  - The sweep denylist note and the coverage-matrix note are updated.

## Evidence

- After: `archive/receipts/2026-12-21-test-run-activate-cobalt.json` (31 files, all green).
- Fail-before, executor without the cap: `archive/receipts/2026-12-21-test-run-activate-cobalt-fail-before.json`. Four cap tests fail: 26th call, concurrency, slot kept, input before slot.
- Fail-before, provider without `credentialsRequired`: `archive/receipts/2026-12-21-test-run-activate-cobalt-key-gate-fail-before.json`.

## What Petter must do

1. Set `COBALT_API_KEY` in Railway (Strale API service). Railway restarts the service, and block 0170 lists the tool on that boot.
2. Put Cobalt's email of 2026-04-21 under `docs/operations/vendor-permissions/` (DQ-50), so the vendor-terms row can move to `permitted` with basis `written_permission`.

## What must run after the key is set

1. If production has no `us-company-data-cobalt` row, run the "Onboard capability" GitHub workflow (slug `us-company-data-cobalt`, mode onboard). DQ-30 says the row existed dark on 2026-09-03. The next boot lists it.
2. Verify in production:
   - The row reads `visible`, `x402_enabled`, `price_cents = 250`, `lifecycle_state = 'active'` and `deactivation_reason IS NULL`.
   - `startup_migration_ledger` has `0170_listCobalt`.
   - `GET /v1/capabilities/us-company-data-cobalt` shows €2.50.
   - `/x402/catalog` lists it.
3. Run `onboard.ts --backfill --discover` against live output. This could not run here: there is no key and no database, and each call costs USD 2.00 and uses one of the month's 25 slots. Then run `validate-capability.ts`, `checkReadiness` and `smoke-test.ts --slug us-company-data-cobalt`. Every live call counts against the cap.
4. Note: hosted per-tool MCP calls default to a 200-cent max price (`routes/mcp.ts`), so the €2.50 tool is not run through per-tool MCP unless the caller raises it. Unchanged.

## Not done or not verifiable here

- Whether the production row exists and at what price. There is no database access.
- The live Cobalt response shape.
- `onboard.ts --discover`, the readiness check and the smoke test.
- Merged with main after #1217, #1229 and #1236: block 0170 is ledger M113 (M110 is 0168, M111 is 0169, M112 is 0171).
  - PR #1217 (block 0168/M110) edits the same founder-approvals doc, `DECISION-QUEUE.md`, `vendors.yaml` and `vendor-terms.data.json`.
  - PR #1229 (block 0169/M110) edits the ledger, `BLOCKS` and `startup-migrations.test.ts`.
  - PR #1155 edits the Cobalt executor's 401/403 branch: it adds `reportVendorKeyRefusal`, and this PR adds `slot.release()` there; keep both. It also edits the same migration files.

## Review fixes (second commit, after the independent review passed e16c529d)

1. **Block 0170, first listing.** A boot without the key used to withdraw a dark row that had `x402_enabled = true` and mark it. On the first keyed boot, the re-list then made that row visible while it was still `validating` at the old price, and the once-only listing no longer matched.
   - The first listing now runs before the re-list. It accepts the block's own withdraw marker and matches any active row in lifecycle `validating`, `probation` or `active` with no other deactivation reason.
   - So on the first keyed boot the row always ends active, visible, on x402, at €2.50. Suspended, draft and otherwise-withdrawn rows are untouched.
   - Stateful sequence tests in `apps/api/src/lib/startup-migration-0170.test.ts` cover this. Receipt with fail-before (on e16c529d) and pass-after: `archive/receipts/2026-12-21-test-run-activate-cobalt-review-fixes.json`.
   - The block is still unmerged, so it was edited in place and only the block's sha256 in the ledger was rehashed. Its overlap notes were left as they were.
2. **HTTP 429.** A 429 from Cobalt's gateway now gives the cap slot back, because it is not billed.
3. **Key whitespace.** `COBALT_API_KEY` is trimmed before use.

Done: main merged and the block renumbered to M113; the price_cents overlap note now states the first listing's exact match.
- CI follow-up: x402-eligibility.guard.test.ts lists 0170 as a reviewed one-time lifecycle write (like 0111/0112).
