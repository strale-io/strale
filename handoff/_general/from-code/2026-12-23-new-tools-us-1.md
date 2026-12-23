Intent: build two free-source US tools, us-medical-device-check and us-vehicle-recall-search, list the first once it is ready, and stop the promotion job from listing any tool whose source terms are not recorded as permitted.

## What is here

- `us-medical-device-check` (€0.10): FDA 510(k) and De Novo decisions plus device registration and listing, from openFDA. Inputs: company, device name, 510(k) number, product code. The output says that registration, listing and a 510(k) are not FDA approval. GMDN terms, DUNS numbers, contacts, the US agent and the official correspondent are never mapped.
- `us-vehicle-recall-search` (€0.05): NHTSA recalls by make, model and year, or by recall number, from the Recalls Data dataset on data.transportation.gov. Each match is `stated` or `unclear` for the year asked, and the output says a recall covers a group of vehicles, not one car.
- `us-vehicle-recall-search` goes on sale through the daily promotion job (`apps/api/src/lib/capability-promotion.ts`) after a green week. `us-medical-device-check` cannot, so block 0191 (ledger M131) lists it once; see below.
- New gate in that job: a first listing needs a `permitted` record naming the tool in `vendor-terms.data.json`, or a manifest that says the tool fetches nothing. A `prohibited` or `unverified` record holds every listing. A tool the quality floor took down was already on sale, so a missing record alone does not stop its recovery. The admin publish endpoint is not changed. Today `email-deliverability-check` and `customs-duty-lookup` are on sale with an `unverified` record, so if the quality floor hides either, it will not come back by itself until its terms question is settled.

## What to know

- Each medical device call uses two of the 1,000 openFDA requests a day that `fda-safety-search` also uses. Used up, both tools fail uncharged until the next day. A free key would raise the limit; asking for one is a separate step.
- The recall dataset has no make, model or year column, so the tool reads the recall text. Trim names a text omits (for example "328i" for a 3 Series) are missed, and texts from before about 2008 often name no model or year. The results were not compared with NHTSA's own search page.
- `docs/release/pending-tool-releases.yaml` also exists on the open new-tool gate PR (#1278); whichever merges second keeps both parts.

## How the device check gets listed

`us-medical-device-check` is `free_quota`: the scheduler runs each live suite at most once in 24 hours, so five suites give at most 35 results in the promotion job's seven-day window, and the job needs 40. Block 0191 (`apps/api/src/startup-migrations/blocks/0191-list-us-medical-device-check.ts`) lists it instead, at a boot where all of this holds:

- onboarding finished: the hidden row onboarding leaves, at €0.10, with all five suites green;
- its source-terms record is `permitted`;
- everything `checkReadiness` asks for is there, a registered executor included.

Otherwise it writes nothing and looks again at the next boot. Once it has listed the tool, or finds the row was moved another way, it never acts again, so a later pause sticks.

Onboarding is started by hand and only after Petter's yes on the personal-data classification, so the block cannot list the tool before that yes: without onboarding there is no row.

## Personal data: approved

- **Question put to Petter in the master session:** "May these three tools go on sale marked as handling personal data?" (`us-medical-device-check`: names; `us-carrier-check`: name and address; `uk-planning-constraints-check`: address or postcode).
- **Answer:** "Yes to all three", 2026-12-23, about 16:33 CET. Relayed here by the master session.
- **What it covers for `us-medical-device-check`:** `processes_personal_data: true`, `personal_data_categories: [name]`, `gdpr_art_22_classification: data_lookup`, as the manifest has it. A wider category needs a new question. It does not start an onboarding run.

`us-vehicle-recall-search` is `processes_personal_data: false`.

## Known limits

- The admin publish endpoint does not check source terms. It is a manual step by a person with the admin key.
- A tool that uses two sources and has a record for only one reads as permitted. The register names tools, not which sources each one needs.

## Next

1. Independent review, then merge #1278 and this one, keeping both parts of the shared release list.
2. After the deploy, an onboarding run for both tools. Check readiness and the smoke test.
3. At the first boot after the device check's suites are green, read `startup_migration_ledger` for `0191_listUsMedicalDeviceCheck` with `rows_affected = 1`, and check the row is active, visible and on x402.
4. Before the first tick with the new gate, `npx tsx scripts/preview-promotions.ts` shows which hidden tools it holds.

## Evidence

- `archive/receipts/2026-12-23-test-run-new-tools-us-1-wide.json`: 20 files. Two tests in `vendor-terms.test.ts` ran past the ten-second limit on a loaded machine.
- `archive/receipts/2026-12-23-test-run-new-tools-us-1-final.json`: that file and the six closest to the change, all passing.
- `archive/receipts/2026-12-23-test-run-new-tools-us-1-merged-main.json`: eight files after merging main with #1282. One of the same slow tests timed out; `archive/receipts/2026-12-23-test-run-new-tools-us-1-vendor-terms-alone.json` is that file run alone, all passing.
- `archive/receipts/2026-12-23-test-run-promotion-source-terms-fail-before.json`: the promotion tests with the new gate removed; the five gate tests fail.
- `archive/receipts/2026-12-23-test-run-block-0191.json`: block 0191 on the real schema, with the promotion and migration tests.
- `archive/receipts/2026-12-23-test-run-block-0191-fail-before.json`: the block tests with the terms, executor, latency and act-once guards removed; those cases fail.
