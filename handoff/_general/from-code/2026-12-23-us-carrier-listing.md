Intent: give the merged us-carrier-check tool a one-shot listing step, and check whether it is ready for onboarding.

# us-carrier-check listing — 2026-12-23

## What was built

- Block 0185 / ledger M125 (`apps/api/src/startup-migrations/blocks/0185-list-us-carrier-check.ts`). On the first boot after onboarding it sets the row active, visible and on x402, writes the `capability_promotion` event, and records its own ledger row. It acts only on the exact dark onboarding shape at €0.05, once. Same pattern as block 0177 part 2.
- M121 to M124 (0181 to 0184) belong to other open branches, so the ledger has a gap until they merge. `migrations:check` accepts the gap.
- `search_tags` in the manifest, and `[success]`, `[not-found]` and `[upstream-failure]` tags on four existing test titles (DEC-20261223-A form).

## Open before onboarding: source terms

`us-carrier-check` has no record in `apps/api/src/lib/vendor-terms.data.json`, and this session could not write an honest `permitted` one.

- Portal metadata, read 2026-12-23: `az4n-8mr2`, `inys-ebih` and `p2mt-9ige` give no licence, only "Rights: public". `b7hi-urve` says "Rights: CC0 1.0".
- FMCSA's copyright and attribution notice, its website policies and DOT's web policies all answer 403 to our reader. That was not worked around.
- `docs/programs/agent-verticals/tracks.yaml` says the terms were read and passed on 2026-12-21, but no sentence was recorded anywhere in the repo.

What closes it: someone opens https://www.fmcsa.dot.gov/mission/copyrightattribution-notice in an ordinary browser and records the deciding sentence, with the date, as a `permitted` record for these four datasets. Under DEC-20261223-A unclear counts as no, so do not dispatch onboarding before that. The listing block does nothing until onboarding runs.

An `unverified` record was not added: `vendor-terms.test.ts` requires each one in use to have an open founder decision, and a page anyone can open is not a founder question yet.

## Next

1. Record the FMCSA terms.
2. After merge and deploy, dispatch onboarding for `us-carrier-check`. `checkReadiness`, `onboard.ts` and the smoke test need a database and were not run.
3. After the next boot, read `startup_migration_ledger` for `0185_listUsCarrierCheck` with `rows_affected = 1`, and check the row is active, visible and on x402.

## Evidence

- Tests: `archive/receipts/2026-12-23-test-run-us-carrier-listing.json`.
- The same block tests with the price guard and the act-once guard removed: `archive/receipts/2026-12-23-test-run-us-carrier-listing-fail-before.json` (they fail, as they should).
