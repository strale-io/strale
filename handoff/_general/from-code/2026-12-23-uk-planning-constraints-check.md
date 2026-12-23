Intent: build one new paid tool, `uk-planning-constraints-check` (€0.05), up to a draft PR. Not merged, not onboarded, not live.

## What it does

Takes a UK postcode or a latitude and longitude in England. Returns the planning constraints covering the point (planning.data.gov.uk, with source dataset and entry date per item), listed buildings and protected trees nearby, and the Environment Agency's flood warnings and alerts now in force. Scotland, Wales, Northern Ireland, the Channel Islands and the Isle of Man are refused uncharged.

An empty list never reads as "no constraints apply": the answer names every dataset checked, says how many records in force come from the council itself, and carries a coverage notice. A source that fails is reported as unavailable, not as none.

## Go-live, in order

1. The founder settles the personal-data classification (below).
2. Merge the PR.
3. Dispatch `onboard-capability.yml` for the slug; the founder approves the run in GitHub. This creates the row hidden, with x402 closed.
4. The test harness runs it, because `cost_class` is `free_unlimited`. After a green week the promotion job (`apps/api/src/lib/capability-promotion.ts`) lists it and opens x402. It needs at least 40 test results over 5 days at 95% or better. The job lists at most three tools a run.
5. Check the served catalogue and one paid call.

There is no listing block. x402 opens only for tools on the immediate path, which means an average of at most 10 seconds. The manifest says 2.1 seconds, measured over 12 places with empty caches (longest 4.8 seconds). The harness does not rewrite that figure.

## Awaiting the founder

The manifest proposes `processes_personal_data: true` with category `address`, because a listed building's or tree's name can be a home address. This is a proposal, not an approved classification.

## Upkeep

- Council counts use the council's own organisation number and records in force. Counting by boundary was wrong: it gave Newham 7 article 4 areas and Blaby 8 trees that belong to neighbours or have ended.
- `ea-flood-area-centres.data.json` holds the centre of each of the 4,225 flood areas, read 2026-12-23 and tracked in `config/reference-data.yaml`. Areas added since are looked up one at a time.
- Flood warnings centred more than 100 km away are not examined, and the answer says so. The furthest reach seen is 58.7 km, on a sample; the maximum over all areas has not been computed.
- Possible later change: the Agency's flood-area map service answers "which areas cover this point" directly (one alert-area query took 0.6 seconds on 2026-12-23). Using it would remove the distance limit, the 40-outline limit and the held copy of centres.

## Not verified

- Onboarding, the database-backed readiness check and production behaviour.
- How the flood part behaves on the live service when hundreds of warnings are in force.

Evidence: `archive/receipts/2026-12-23-test-run-uk-planning-constraints-check-review-fixes.json` covers the current version. `archive/receipts/2026-12-23-test-run-uk-planning-constraints-check.json` covers the first version, including tests of a listing block that has since been removed.
