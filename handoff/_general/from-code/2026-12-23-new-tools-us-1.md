Intent: build us-medical-device-check on free FDA data, list it after its first green week, and stop the promotion job from listing any tool whose source terms are not recorded as permitted.

## What is here

- `us-medical-device-check` (€0.10): FDA 510(k) and De Novo decisions plus device registration and listing, from openFDA. Inputs: company, device name, 510(k) number, product code. The output says that registration, listing and a 510(k) are not FDA approval. GMDN terms, DUNS numbers, contacts, the US agent, the official correspondent and every part of an address (city, state and country included) are never mapped.
- `us-vehicle-recall-search` was built here first and taken out after review: matching the free text of recalls can answer "no recalls" when there are some. It is not built again yet; see "The recall tool: stopped".
- The daily promotion job cannot list `us-medical-device-check`, so block 0191 (ledger M131) lists it once; see below.
- New gate in the promotion job (`apps/api/src/lib/capability-promotion.ts`): a first listing needs a `permitted` record naming the tool in `vendor-terms.data.json`, or a manifest that says the tool fetches nothing. A `prohibited` or `unverified` record holds every listing. A tool the quality floor took down was already on sale, so a missing record alone does not stop its recovery. The admin publish endpoint is not changed. Today `email-deliverability-check` and `customs-duty-lookup` are on sale with an `unverified` record, so if the quality floor hides either, it will not come back by itself until its terms question is settled.

## What to know

- Each medical device call uses two of the 1,000 openFDA requests a day that `fda-safety-search` also uses. Used up, both tools fail uncharged until the next day. A free key would raise the limit; asking for one is a separate step.
- openFDA answers an accented letter with HTTP 400. The tool searches both plain spellings, because FDA records use either: 109 registrations for "Draeger" and 0 for "Drager", but 109 for "Molnlycke" and 0 for "Moelnlycke". A name in another script is refused as the caller's input, uncharged, before any request.
- **Company names.** openFDA matches exact words, so the first version could charge for a wrong "nothing found": "Radiometer A/S", "B. Braun SE" and "Fresenius Medical Care AG & Co. KGaA" all gave 0. The tool takes the legal ending off the name as the caller wrote it (list read from openFDA's own registrant and applicant names, then widened in review), and searches "&" and "and", accents and initials ("B. Braun", "B.Braun") in every spelling. A name ending in Holding or Group is searched with and without that word, because "Zimmer Biomet Holdings" finds 0 clearances and "Zimmer Biomet" 27. A name of only everyday words keeps its ending, searched long and short: "Diagnostic Products Corporation" finds 3 and "Diagnostic Products Corp" 321.
- Every company answer names the phrases searched and says that records under other names of the group are not counted. A leading form such as "Koninklijke" is not removed; an empty answer then suggests the telling word ("Philips").
- The name rules are in one file, `apps/api/src/capabilities/lib/openfda-phrase.ts`, for `fda-safety-search` to use next.
- **`fda-safety-search` has the same fault and must not be listed before it is fixed.** It is not on sale (`GET /v1/capabilities/fda-safety-search` answers 404). Checked live on device recalls, 2026-12-23: "Radiometer A/S" 0 and "Radiometer" 51; "Fresenius Medical Care AG & Co. KGaA" 0 and "Fresenius Medical Care" 183; "Smith and Nephew" 4 and "Smith & Nephew" 315; "Karl Storz SE & Co. KG" 4 and "Karl Storz" 90. "Dräger" and a curly apostrophe fail with HTTP 400, uncharged. Its fix is a separate pull request. Until then the device check sends people to the FDA's own public recall database, not to that tool.
- **Every new tool was affected by a fault in the promotion job, fixed here.** `validate-capability.ts --apply` logs "validating → probation: ..." for a tool that passes. The job read that as a takedown and flagged the tool for a human instead of listing it. Moves between `draft`, `validating` and `probation` are now ignored, in the SQL and in its JS copy (`LISTING_EVENT_MATCH_SQL`, `isListingStateEvent`). The event before such a move still counts, so a tool that was suspended or unpublished and then validated again is still flagged. Block 0191 uses the same query, so it had the same fault.
- The new-tool gate (#1278) is on main and `npm run new-tools:check` passes for this tool.
- #1298 also recorded openFDA's terms for `fda-safety-search`. The device check is now a second tool on that one record.

## How the device check gets listed

`us-medical-device-check` is `free_quota`: the scheduler runs each live suite at most once in 24 hours, so five suites give at most 35 results in the promotion job's seven-day window, and the job needs 40. Block 0191 (`apps/api/src/startup-migrations/blocks/0191-list-us-medical-device-check.ts`) lists it instead, at a boot where all of this holds:

- promotion is armed: `CAPABILITY_PROMOTION_ENFORCE` is `true`, the switch that also holds the promotion job back;
- the first green week of DEC-20260812-A is met. The block runs the promotion job's own evidence query and `evaluatePromotion()`: results on at least 5 days, at least 95% passing (overall, known_answer and the last 24 hours), a closed circuit breaker, `marketplace_eligible`, no earlier takedown. One number differs: at least 20 results, not 40, which is its four daily suites over five days;
- onboarding finished: the hidden row onboarding leaves (`validating`, or `probation` once `validate-capability.ts` passes it), at €0.10, with the latest result of all five suites a recent pass;
- its source-terms record is `permitted`;
- everything `checkReadiness` asks for is there, a registered executor included.

Otherwise it writes nothing and looks again at the next boot. Once it has listed the tool, or finds the row was moved another way, it never acts again, so a later pause sticks.

Onboarding is started by hand and only after Petter's yes on the personal-data classification, so the block cannot list the tool before that yes: without onboarding there is no row. The block checks only at a boot, so the listing comes with the first deploy or restart after the fifth green day.

## Personal data: approved

- **Question put to Petter in the master session:** "May these three tools go on sale marked as handling personal data?" (`us-medical-device-check`: names; `us-carrier-check`: name and address; `uk-planning-constraints-check`: address or postcode).
- **Answer:** "Yes to all three", 2026-12-23, about 16:33 CET. Relayed here by the master session.
- **What it covers for `us-medical-device-check`:** `processes_personal_data: true`, `personal_data_categories: [name]`, `gdpr_art_22_classification: data_lookup`, as the manifest has it. That is why the answer leaves out where a company is. A wider category needs a new question. It does not start an onboarding run.

## Known limits

- The source-terms check is in the promotion job and in block 0191 only. These can make a tool visible without it: the publish endpoint (`POST /capabilities/:slug/publish`), the general capability update (`PATCH /v1/admin/capability-schema`, which takes `visible` and `lifecycle_state`), and the operator script `apps/api/scripts/lifecycle-transition.ts --slug <slug> --to active`. The endpoints need the admin key and the script needs database access. Older listing blocks also write visibility directly. `create-capability` cannot: a new row always starts hidden.
- A tool that uses two sources and has a record for only one reads as permitted. The register names tools, not which sources each one needs.

## The recall tool: stopped

Checked 2026-12-23 with about 260 slow reads of api.nhtsa.gov from a cloud address.

- **Terms allow it.** NHTSA's open-data catalogue entry for this API carries the US public-domain label. The API's own policy page rules out one use, bulk VIN lookups, and gives no numeric limit. The host has no robots file. The general terms page on www.nhtsa.gov refuses our requests, so it was not read first hand.
- **The service cannot support "no recalls".** `recallsByVehicle` never gave an empty HTTP 200. An unknown car and a known car with nothing under that name both get HTTP 400 with the text "Results returned successfully".
- **NHTSA's model lists do not use the names its recalls are filed under.** Mercedes-Benz C-CLASS 2015 is on the list and answers empty, while C300 2015 has 11 recalls. Nissan FRONTIER CREW CAB 2006 is on the list and answers empty, while FRONTIER, which is not listed, has 7. In a sample of 50 common vehicles, 8 were not on the list by their everyday name, and 6 of those 8 have recalls under it.
- **A found list can be partial too.** GMC SIERRA 2016 gives 2 recalls and SIERRA 1500 gives 8.
- **Not examined:** NHTSA's bulk recall files, refreshed daily, which hold make, model and year per campaign. They would need a stored copy and a daily job.

## Next

1. Independent review, then merge.
2. After the deploy, an onboarding run for the tool. Check readiness and the smoke test.
3. At the first boot after the device check's green week, read `startup_migration_ledger` for `0191_listUsMedicalDeviceCheck` with `rows_affected = 1`, and check the row is active, visible and on x402.
4. Before the first tick with the new gate, `npx tsx scripts/preview-promotions.ts` shows which hidden tools it holds.

## Evidence

- `archive/receipts/2026-12-23-test-run-us-medical-device-check-company-names.json`: the current state, with main (#1278) merged; 7 files, all passing.
- `archive/receipts/2026-12-23-test-run-us-medical-device-check-company-names-fail-before.json`: the new name and probation tests on the code reviewed at eb7a19b5; 30 fail.
- `archive/receipts/2026-12-23-test-run-us-medical-device-check-merged-0193.json`: the round before, 7 files, all passing.

Receipts before the split also count tests of the recall tool, which are no longer here.

- `archive/receipts/2026-12-23-test-run-new-tools-us-1-wide.json`: 20 files. Two tests in `vendor-terms.test.ts` ran past the ten-second limit on a loaded machine.
- `archive/receipts/2026-12-23-test-run-new-tools-us-1-final.json`: that file and the six closest to the change, all passing.
- `archive/receipts/2026-12-23-test-run-new-tools-us-1-merged-main.json`: eight files after merging main with #1282. One of the same slow tests timed out; `archive/receipts/2026-12-23-test-run-new-tools-us-1-vendor-terms-alone.json` is that file run alone, all passing.
- `archive/receipts/2026-12-23-test-run-promotion-source-terms-fail-before.json`: the promotion tests with the new gate removed; the five gate tests fail.
- `archive/receipts/2026-12-23-test-run-block-0191.json`: block 0191 on the real schema, with the promotion and migration tests.
- `archive/receipts/2026-12-23-test-run-block-0191-fail-before.json`: the block tests with the terms, executor, latency and act-once guards removed; those cases fail.
- `archive/receipts/2026-12-23-test-run-new-tools-us-1-review-fixes.json` and `archive/receipts/2026-12-23-test-run-new-tools-us-1-review-fixes-vendor-terms.json`: the review fixes with main merged (#1292 round 2), 12 files, all passing.
- `archive/receipts/2026-12-23-test-run-block-0191-green-week-fail-before.json`: the new block and device tests on the reviewed code; 11 fail.
- `archive/receipts/2026-12-23-test-run-us-medical-device-check-split.json` and `archive/receipts/2026-12-23-test-run-us-medical-device-check-split-vendor-terms.json`: after the split, with main (block 0190) merged, 11 files, all passing.
- `archive/receipts/2026-12-23-test-run-us-medical-device-check-split-fail-before.json`: the accent, other-script and promotion-switch tests on the code before; 5 fail.
