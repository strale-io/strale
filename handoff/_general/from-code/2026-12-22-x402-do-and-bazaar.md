Intent: fix three x402 gaps on branch `claude/x402-do-and-bazaar`: the /v1/do budget fallback, bundle billing after a dispatcher refusal, and empty Bazaar discovery for solutions.

## What changed

1. **POST /v1/do with x402 and no `max_price_cents`** (`apps/api/src/routes/do.ts`).
   - The problem: the budget fell back to 0, so a verified payment was answered 402 `budget_exceeded`.
   - The fix: once the payment verifies against the tool's price, that price is the budget. An explicit `max_price_cents` still wins, and a price above it is still refused before settlement. The wallet path is unchanged.
   - Tests: `apps/api/src/routes/do.x402-budget.test.ts`, one regression and four controls.
2. **A step refused by the dispatcher gate no longer bills the bundle** (`apps/api/src/lib/solution-executor.ts`).
   - Refusal by the allow matrix, an unclassified capability, or an exhausted budget now marks the step `platform_withheld: true`, so `aggregateSolutionOutcome` returns `billable: false` with fault `strale` on both rails.
   - This closes the item the PR #1237 handoff left open. Partial upstream failures still bill, as before.
   - Tests: `apps/api/src/lib/solution-executor-retry.test.ts`, two regressions and one control.
3. **x402 solutions publish Bazaar discovery.**
   - `ensureCache` in `apps/api/src/routes/x402-gateway-v2.ts` now reads each solution's `category` and `example_input`, plus its components (`solution_steps`, then `capabilities`).
   - It builds metadata with `metadataFromSolution` in `apps/api/src/lib/x402-discovery-metadata.ts`.
   - The screen is never laxer than the components' own: every component must be found and must pass the tool-class screen (no personal data, no compliance or screening, no person lookup). The example must then pass the public-example screen, the size cap and the schema.
   - A failed component read withholds every solution's example. It does not touch the payment catalogue.
   - Tests: `apps/api/src/routes/x402-solution-discovery.test.ts`. The route tests drive the real refresh and the solution 402, and check the extension with `validateDiscoveryExtension` from `@x402/extensions/bazaar` and with the offline validator. There are screen unit tests, and a guard that a POST tool with a screened manifest example sends a valid extension.

## Evidence

- `archive/receipts/2026-12-22-test-run-x402-do-and-bazaar.json`: 39 related files, all passed.
- `archive/receipts/2026-12-22-test-run-x402-do-budget-and-bundle-gate-fail-before.json`: items 1–2 against main's code. Only the 3 new regressions fail; the controls pass.
- `archive/receipts/2026-12-22-test-run-x402-solution-bazaar-fail-before.json`: item 3 against main's gateway. The 4 route tests fail; the screen units pass.
- The checks were tsc (api and scripts), receipts, models, env, claims, migrations, no-bare-catch, upstream-catches, no-new-console and column-access, and all passed.

## Deploy

Code only: no migration block and no env var. The solution metadata is rebuilt on every catalogue refresh (5 min TTL). After merge:
1. Check `GET /health/version` for the merge sha.
2. Send an unpaid `POST /x402/v2/solutions/<slug>` for a solution whose components are all non-personal and whose `example_input` is public. Confirm that `extensions.bazaar.info.input.body` is present.

## Left open

- **How many solutions publish is decided by data, not code.** KYB, invoice-verify and other compliance solutions stay withheld: their category is compliance and their components process personal data. Publishing them would be a change to the privacy screen policy, not a bug fix.
- **POST tools without an example.** No usable example remains in the manifests without editing them. The other causes are personal data (111), placeholder examples (56), personal-data fields (26), compliance category (22) and possible names (11). Ten POST tools have only a `known_answer`, which is never published, and no `health_check_input`; among those with required inputs are contract-verify-check, phishing-site-check, token-security-check, protocol-fees-lookup, protocol-tvl-lookup, stablecoin-flow-check, vasp-non-compliant-check and vasp-verify. Adding one is a manifest edit under the onboarding protocol, with validation and readiness, which need a DB.
- **The @x402/core upgrade.** 2.10.0 strips serviceName, tags and iconUrl (the conformance report, finding 1). Not upgraded here, per the brief.

## Review fixes (PR 1254, review verdict PASS WITH NITS)

- **Discovery can no longer stall the payment catalogue.** Each solution's metadata build has its own try/catch. If one throws, only that solution's example is withheld ("discovery metadata failed"), with one log line per refresh (`x402-solution-discovery-metadata-failed`); the capability and solution payment caches still swap. Test: "a discovery build that throws never stops the payment catalogue" in `apps/api/src/routes/x402-solution-discovery.test.ts`.
- **A test case for `BudgetExhaustedError`** in the gate-refusal `it.each` of `apps/api/src/lib/solution-executor-retry.test.ts`.
- **Neutral refund advice for a withheld step** in `apps/api/src/routes/solution-execute.ts`. The old text said a retry "stops the same way", which is wrong for a budget refusal, since that one clears when the window resets.
- **Receipts.** These are condensed: counts, per-file results and failing test names. The earlier 1 MB receipt stays as committed.
  - `archive/receipts/2026-12-22-test-run-x402-do-and-bazaar-review-fixes.json`: 40 files, all passed.
  - `archive/receipts/2026-12-22-test-run-x402-do-and-bazaar-review-fail-before.json`: before the fix, the 3 gate-refusal cases and the throwing-metadata test fail.
