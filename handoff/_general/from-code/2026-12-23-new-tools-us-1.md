Intent: build two free-source US tools, us-medical-device-check and us-vehicle-recall-search, and stop the promotion job from listing any tool whose source terms are not recorded as permitted.

## What is here

- `us-medical-device-check` (€0.10): FDA 510(k) and De Novo decisions plus device registration and listing, from openFDA. Inputs: company, device name, 510(k) number, product code. The output says that registration, listing and a 510(k) are not FDA approval. GMDN terms, DUNS numbers, contacts, the US agent and the official correspondent are never mapped.
- `us-vehicle-recall-search` (€0.05): NHTSA recalls by make, model and year, or by recall number, from the Recalls Data dataset on data.transportation.gov. Each match is `stated` or `unclear` for the year asked, and the output says a recall covers a group of vehicles, not one car.
- No startup listing block. Tools go on sale through the daily promotion job (`apps/api/src/lib/capability-promotion.ts`) after a green week.
- New gate in that job: a first listing needs a `permitted` record naming the tool in `vendor-terms.data.json`, or a manifest that says the tool fetches nothing. A `prohibited` or `unverified` record holds every listing. A tool the quality floor took down was already on sale, so a missing record alone does not stop its recovery. The admin publish endpoint is not changed. Today `email-deliverability-check` and `customs-duty-lookup` are on sale with an `unverified` record, so if the quality floor hides either, it will not come back by itself until its terms question is settled.

## What to know

- Each medical device call uses two of the 1,000 openFDA requests a day that `fda-safety-search` also uses. Used up, both tools fail uncharged until the next day. A free key would raise the limit; asking for one is a separate step.
- The recall dataset has no make, model or year column, so the tool reads the recall text. Trim names a text omits (for example "328i" for a 3 Series) are missed, and texts from before about 2008 often name no model or year. The results were not compared with NHTSA's own search page.
- `docs/release/pending-tool-releases.yaml` also exists on the open new-tool gate PR (#1278); whichever merges second keeps both parts.

## Open: how the device check gets listed

`us-vehicle-recall-search` is `free_unlimited`: its suites run hourly, so it can qualify after about five green days. `us-medical-device-check` is `free_quota`: the scheduler runs each live suite at most once in 24 hours, so five suites give at most 35 results in the job's seven-day window, and the job needs 40. It will stay hidden until someone decides how such tools are listed. Block 0112 solved the same case with a listing block; a one-off block for this tool, written and tested on this branch at commit 5c68bd8a and then removed, can be brought back.

## Next

1. Petter: a yes or no on the personal-data classification of `us-medical-device-check` (`processes_personal_data: true`, categories `[name]`, `data_lookup`). No approval is on record. Do not onboard it before that. `us-vehicle-recall-search` is `processes_personal_data: false`.
2. Independent review, then merge #1278 and this one, keeping both parts of the shared release list.
3. Onboarding run for `us-vehicle-recall-search`, and for `us-medical-device-check` after the yes. Check readiness and the smoke test.
4. Before the first tick with the new gate, `npx tsx scripts/preview-promotions.ts` shows which hidden tools it holds.

## Evidence

- `archive/receipts/2026-12-23-test-run-new-tools-us-1-wide.json`: 20 files. Two tests in `vendor-terms.test.ts` ran past the ten-second limit on a loaded machine.
- `archive/receipts/2026-12-23-test-run-new-tools-us-1-final.json`: that file and the six closest to the change, all passing.
- `archive/receipts/2026-12-23-test-run-new-tools-us-1-merged-main.json`: eight files after merging main with #1282. One of the same slow tests timed out; `archive/receipts/2026-12-23-test-run-new-tools-us-1-vendor-terms-alone.json` is that file run alone, all passing.
- `archive/receipts/2026-12-23-test-run-promotion-source-terms-fail-before.json`: the promotion tests with the new gate removed; the five gate tests fail.
