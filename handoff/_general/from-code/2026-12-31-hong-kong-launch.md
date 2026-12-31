Intent: prepare the launch of `hong-kong-company-data`, which the founder approved on 2026-12-30 ("Launch the five tools": €0.05, personal-data label). Stacked on the tool itself (PR 1369); merge that one first.

# 2026-12-31: Hong Kong launch, second part

## What changed

- **Startup block 0206 (M151, once).** The tool's old row was kept, switched off, at 80 cents and in category `data-extraction` (DEC-20260422-B). Onboarding cannot repair that row: mode `onboard` skips a slug that exists, and mode `backfill` refuses a row that disagrees with the manifest and never writes the price or the lifecycle. The block gives the row the values onboarding gives a new tool: 5 cents, `company-data`, the personal-data label (`name` and `address`), `validating`. It switches off the old test suites and closes the old circuit breaker. The tool stays hidden and off x402.
- **`company-status-check`:** Hong Kong is on the list of countries it does not cover, with the reason, and the manifest limitation names it.

## Which way the tool goes on sale

1. Deploy. `runStartupMigrations()` in `apps/api/src/index.ts` runs the block; the boot log line `startup-migration-block 0206_hongKongRowForOnboarding` says what it found.
2. "ready for onboarding in mode backfill": run the onboarding workflow for `hong-kong-company-data` in mode `backfill`, discover off and fix on. "no row": use mode `onboard`, discover off. Discover must stay off: it replaces the reviewed known answer with checks that a field is there. After the run, the stored known answer must be the one in the manifest, and "fix" must have changed no expected value. "fix" also writes the manifest's known answer into the old, switched-off suite, which stays switched off; that is expected. "left alone": the row was on in some way; look before doing anything.
3. The scheduled tests run while the tool is hidden. The daily promotion job puts it on sale, x402 included, after its green week: at least 40 results on 5 different days, 95% passed (DEC-20260812-A).
4. If the log line names a takedown as the last listing event, the promotion job asks for a person instead of listing the tool. If it says `marketplace_eligible is false`, the job passes the tool over without a word. Either then needs a listing block of its own.

## Not verified

- The production row was not read. The block is written for the state in the decision record and leaves any other state alone.
- The register itself was not called; its allowed calls are used up. Local runs used the answers saved on 24 December.

## Open

- `company-status-check` counts as a compliance text, so the boot text sync only reports its new limitation. It reaches the live page through an approved publication, as block 0169 did for others.

Tests: `archive/receipts/2026-12-31-test-run-hong-kong-launch.json`, and after the review `archive/receipts/2026-12-31-test-run-hong-kong-launch-review.json`.
