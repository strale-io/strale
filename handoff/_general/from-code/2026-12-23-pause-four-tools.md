Intent: pause four paid tools whose vendor terms do not permit Strale's resale, until their sources are replaced. Petter approved this on 2026-12-23 ("Pause all four tools").

Branch `claude/pause-four-tools`. Builder lane; the master session reviews and merges.

## What changed

- `brazilian-company-data`, `public-holiday-lookup`, `holiday-calendar` and `business-day-check` are in DEACTIVATED (`apps/api/src/capabilities/auto-register.ts`). The boot sync clears is_active, visible and x402_enabled on the next deploy.
- New startup-migration block 0181 (`apps/api/src/startup-migrations/blocks/0181-pause-vendor-terms-tools.ts`, ledger M121, run every boot), with block 0168's shape and guards. It records the reasons and withholds any solution with one of the four as a step. The repository catalogue has none.
- `receitaws.com.br` and `date.nager.at` are prohibited upstream hosts, with `prohibited` records in `vendor-terms.data.json`. This is a check on the source tree; it blocks nothing at runtime.
- Manifests: all four descriptions start with "Currently unavailable.".
- `website-to-company` no longer routes `.br` to the Brazilian lookup. It passed a company name to a tool that takes only a CNPJ, so the route never resolved. That tool is itself off sale since 2026-06-12.
- Website: the reference-data job card shows `country-tax-rates` instead of `public-holiday-lookup`, and no longer says "public holidays". A new test keeps switched-off tools out of the job examples.
- Recorded upstream answers: the `holiday-calendar` and `public-holiday-lookup` recordings are deleted, because the replay contract test refuses a recording of a switched-off tool. `meta-extract` and `url-to-text` are recorded in their place, so the count stays at the tests' floor of 30.
- `config/reference-data.yaml`: the `business-day-check` weekend table is marked `active: false`, as its checker requires.
- Approval record: `docs/strategy/2026-12-23-founder-approvals.md`.

## Evidence

- `archive/receipts/2026-12-23-test-run-pause-four-tools.json` (after)
- `archive/receipts/2026-12-23-test-run-pause-four-tools-before.json` (the same tests with the product files at origin/main)

## Left alone, on purpose

- The four executors. `claude/source-terms-fixes` proposes new sources for all four; it changes some of the same files, so it merges `main` after this lands.
- `packages/mcp-server/src/entry-points.ts` still lists `brazilian-company-data`: the server registers only the listed tools that the live catalogue has.
- `config/vendors.yaml` has no ReceitaWS or Nager.Date row, so nothing to change there.
- `EXCLUDED_COUNTRIES.BR` in `company-status/routing.ts`: Brazil is not routed today either; the test's production country list is a dated snapshot.
- History and cost-reporting references, as in the 2026-12-21 pause: `free-upstreams.ts`, `seed-limitations.ts`, the frozen search fixture and golden queries, `packages/strale-capabilities/capabilities.json` (regenerated at publish).

## Relisting a tool

One change does all of this for each slug:

1. Remove its DEACTIVATED entry. Otherwise the boot sync clears the flags again on every boot.
2. Add a later block, run once through its own ledger row (block 0178 is the pattern): set is_active, visible and x402_enabled to true and deactivation_reason to NULL, only where the reason is the one block 0181 wrote. Block 0181 then matches nothing.
3. Drop "Currently unavailable." from the manifest, and take the slug out of `DELISTED_AFTER_0124` (or `NARROWED_AFTER_0124`) in `startup-migrations.test.ts`.
4. Take the slug out of `PAUSED` in `startup-migration-0181.test.ts`.
5. In `vendor-terms.data.json`, take the slug out of the old vendor's `capabilities`. The test holds that list to exactly the executors that still name the host. Keep the host prohibited, and leave no `https://date.nager.at` or `https://receitaws.com.br` string in a relisted executor's code.
6. `business-day-check` only: if it still fetches its holidays, put it back in `NOT_OFFLINE` in `apps/api/src/capabilities/offline-contract.test.ts`. That test refuses entries for switched-off tools, so the pause removed it. Also set `active: true` again on its row in `config/reference-data.yaml`.
7. `holiday-calendar` and `public-holiday-lookup`, optional: if the new source is fetched, record it with `scripts/record-upstream.ts` (see the README in `apps/api/src/capabilities/__fixtures__/upstream/`).

## Next

- After deploy, check production: `GET /v1/capabilities/<slug>` answers 404 for all four, `/x402/catalog` omits them, and the four rows carry the block 0181 reason with all three flags false.
- Relist each tool by the steps above once its new source is merged (`claude/source-terms-fixes`). That branch lowers the replay tests' floor from 30 to 28; with the two replacement recordings here, 30 still holds.
