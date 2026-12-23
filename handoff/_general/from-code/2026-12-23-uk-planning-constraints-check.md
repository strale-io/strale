Intent: build one new paid tool, `uk-planning-constraints-check` (€0.05), up to a draft PR. Not merged, not onboarded, not live.

## What it does

Takes a UK postcode or a latitude and longitude in England. Returns the planning constraints covering the point (planning.data.gov.uk, with source dataset and entry date per item), listed buildings and protected trees nearby, and the Environment Agency's flood warnings and alerts now in force. Scotland, Wales, Northern Ireland, the Channel Islands and the Isle of Man are refused uncharged.

An empty list never reads as "no constraints apply": the answer names every dataset checked, says how many records the council has published, and carries a coverage notice. A source that fails is reported as unavailable, not as none.

## Go-live, in order

1. Merge the PR.
2. Dispatch `onboard-capability.yml` for the slug. This creates the row, dark.
3. The next boot lists it once, through block `0187_listUkPlanningConstraintsCheck`.
4. Check the served catalogue and one paid call, and measure latency.

Block 0187 (ledger M127) leaves 0181 to 0186 free for other open branches. The ledger check accepts the gap. "Block numbers only ever increase" means a lower-numbered branch merged later has to place its block above 0187 in the `BLOCKS` list, and the pinned highest number in `startup-migrations.test.ts` stays 187.

## Upkeep

- `ea-flood-area-centres.data.json` holds the centre of each of the 4,225 flood areas, read 2026-12-23 and tracked in `config/reference-data.yaml`. The Agency's own full index answered 503 on six of six tries. Areas added since are looked up one at a time.
- The council figures count records per dataset. They do not prove a council has published everything.

## Not verified

- Onboarding, the database-backed readiness check and production behaviour.
- How the flood part behaves when hundreds of warnings are in force.

Evidence: `archive/receipts/2026-12-23-test-run-uk-planning-constraints-check.json`.
