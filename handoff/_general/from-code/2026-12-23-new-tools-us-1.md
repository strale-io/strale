Intent: build two free-source US tools, us-medical-device-check and us-vehicle-recall-search, with a one-shot listing each.

## What is here

- `us-medical-device-check` (€0.10): FDA 510(k) and De Novo decisions plus device registration and listing, from openFDA. Inputs: company, device name, 510(k) number, product code. The output says that registration, listing and a 510(k) are not FDA approval. GMDN terms, DUNS numbers, contacts, the US agent and the official correspondent are never mapped.
- `us-vehicle-recall-search` (€0.05): NHTSA recalls by make, model and year, or by recall number, from the Recalls Data dataset on data.transportation.gov. Each match is `stated` or `unclear` for the year asked, and the output says a recall covers a group of vehicles, not one car.
- Block 0186 (M126) lists each tool once, on the first boot after its own onboarding, with one ledger row per tool. Numbers 0181 to 0185 are reserved by other open branches.

## What to know

- Each medical device call uses two of the 1,000 openFDA requests a day that `fda-safety-search` also uses. Used up, both tools fail uncharged until the next day. A free key would raise the limit; asking for one is a separate step.
- The recall dataset has no make, model or year column, so the tool reads the recall text. Trim names a text omits (for example "328i" for a 3 Series) are missed, and texts from before about 2008 often name no model or year. The results were not compared with NHTSA's own search page.
- `docs/release/pending-tool-releases.yaml` also exists on the open new-tool gate PR (#1278); whichever merges second keeps both parts.

## Next

1. Independent review, then merge #1278, #1284 and this one in any order, fixing the small list conflicts.
2. Onboarding run for `us-medical-device-check` and `us-vehicle-recall-search`, then check readiness and the smoke test, then one boot for block 0186.
3. `us-carrier-check` (#1284) still waits for its source terms.
