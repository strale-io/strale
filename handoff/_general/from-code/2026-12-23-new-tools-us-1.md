Intent: build two free-source US tools, us-medical-device-check and us-vehicle-recall-search, and give each a way on sale.

## What is here

- `us-medical-device-check` (€0.10): FDA 510(k) and De Novo decisions plus device registration and listing, from openFDA. Inputs: company, device name, 510(k) number, product code. The output says that registration, listing and a 510(k) are not FDA approval. GMDN terms, DUNS numbers, contacts, the US agent and the official correspondent are never mapped.
- `us-vehicle-recall-search` (€0.05): NHTSA recalls by make, model and year, or by recall number, from the Recalls Data dataset on data.transportation.gov. Each match is `stated` or `unclear` for the year asked, and the output says a recall covers a group of vehicles, not one car.
- How each goes on sale. `us-vehicle-recall-search` is `free_unlimited`: its suites run hourly, so the daily promotion job can list it after about five green days. It has no block. `us-medical-device-check` is `free_quota`: five suites once a day give at most 35 results in the job's seven-day window, below its floor of 40, so block 0186 (M126) lists it. The block waits, with no ledger row, until onboarding has finished cleanly, the row is ready and all five suites have a recent green result; then it acts once.
- Numbers 0181 to 0184 are reserved by other open branches; 0185 was given up by #1284.

## What to know

- Each medical device call uses two of the 1,000 openFDA requests a day that `fda-safety-search` also uses. Used up, both tools fail uncharged until the next day. A free key would raise the limit; asking for one is a separate step.
- The recall dataset has no make, model or year column, so the tool reads the recall text. Trim names a text omits (for example "328i" for a 3 Series) are missed, and texts from before about 2008 often name no model or year. The results were not compared with NHTSA's own search page.
- `docs/release/pending-tool-releases.yaml` also exists on the open new-tool gate PR (#1278); whichever merges second keeps both parts.

## Next

1. Petter: a yes or no on the personal-data classification of `us-medical-device-check` (`processes_personal_data: true`, categories `[name]`, `data_lookup`). Classifying personal data stays his in `docs/company/CHARTER.md` and DEC-20261223-A, and no approval is on record. Do not onboard it before that. `us-vehicle-recall-search` is `processes_personal_data: false`.
2. Independent review, then merge #1278 and this one, keeping both parts of the shared release list.
3. Onboarding run for `us-vehicle-recall-search`, and for `us-medical-device-check` after the yes. Check readiness and the smoke test. The device tool then needs its suites to run and one more boot; edge_case can take up to three days.
