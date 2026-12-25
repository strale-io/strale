Intent: build one new paid tool, `uk-planning-constraints-check` (€0.05), up to a draft PR. Not merged, not onboarded, not live.

## What it does

Takes a UK postcode or a latitude and longitude in England. Returns the planning constraints covering the point (planning.data.gov.uk, with source dataset and entry date per item), listed buildings and protected trees nearby, and the Environment Agency's flood warnings and alerts now in force. Scotland, Wales, Northern Ireland, the Channel Islands and the Isle of Man are refused uncharged.

An empty list never reads as "no constraints apply": the answer names every dataset checked, says how many records in force come from the council itself, and carries a coverage notice. A source that fails is reported as unavailable, not as none.

## Go-live, in order

1. Done: the personal-data classification is approved (below).
2. Merge the PR.
3. Dispatch `onboard-capability.yml` for the slug; the founder approves the run in GitHub. This creates the row hidden, with x402 closed.
4. The test harness runs it, because `cost_class` is `free_unlimited`. After a green week the promotion job (`apps/api/src/lib/capability-promotion.ts`) lists it and opens x402. It needs at least 40 test results over 5 days at 95% or better. The job lists at most three tools a run.
5. Check the served catalogue and one paid call.

There is no listing block. x402 opens only for tools on the immediate path, which means an average of at most 10 seconds. The manifest says 2.1 seconds, measured over 12 places with empty caches (longest 4.8 seconds). The harness does not rewrite that figure.

## Personal-data classification: approved

The tool is marked as handling personal data because a listed building's or tree's name can be a home address.

Petter approved it on 2026-12-23, at about 16:33 CET. The question was: "May these three tools go on sale marked as handling personal data?" (this tool, described as planning and flood information tied to an address or postcode, and two US tools). His answer: "Yes to all three".

It covers exactly what the manifest says: `processes_personal_data: true`, category `address`, `gdpr_art_22_classification: data_lookup`. A wider category needs a new question. It does not start an onboarding run.

## Upkeep

- Council counts use the council's own organisation number and records in force. Counting by boundary was wrong: it gave Newham 7 article 4 areas and Blaby 8 trees that belong to neighbours or have ended.
- `ea-flood-area-centres.data.json` holds the centre of each of the 4,225 flood areas, read 2026-12-23 and tracked in `config/reference-data.yaml`. Areas added since are looked up one at a time.
- Flood warnings centred more than 100 km away are not examined, and the answer says so. The largest distance from an area's centre to its boundary is 58.7 km (121WAC921), over all 4,225 areas, from the Agency's published boundaries on 2026-12-23.
- The Agency's guide advises keeping a local copy of the outlines instead of downloading them on demand. All 4,225 come to about 150 MB, so the tool reads only those of warnings in force within 100 km: at most 40 per call, each kept in memory for a day (200 at a time). An outline can be about 1.2 MB, and calls that arrive before a download finishes each make their own. If the Agency objects or volume grows, hold a copy.
- The Agency's map service is not an open option: `robots.txt` on `environment.data.gov.uk` disallows `/geoservices`.
- The list of current warnings is asked for with a limit of 2,000. A limit of 5,000 is refused with a 503. A list that reaches the limit makes the flood part incomplete.
- planning.data.gov.uk writes coordinates under 0.0001 with an exponent (`POINT (6.5e-5 50.873085)`), which happens along the Greenwich meridian. A position that cannot be read marks the count as a minimum, and so does a record without its dataset or with latitude and longitude swapped.

## Not verified

- Onboarding, the database-backed readiness check and production behaviour.
- How the flood part behaves on the live service when hundreds of warnings are in force.

Evidence: `archive/receipts/2026-12-23-test-run-uk-planning-constraints-check-review-fixes-3.json` covers the current version. `archive/receipts/2026-12-23-test-run-uk-planning-constraints-check-review-fixes-2.json` and `archive/receipts/2026-12-23-test-run-uk-planning-constraints-check-review-fixes.json` cover the two before it. `archive/receipts/2026-12-23-test-run-uk-planning-constraints-check.json` covers the first version, including tests of a listing block that has since been removed.
