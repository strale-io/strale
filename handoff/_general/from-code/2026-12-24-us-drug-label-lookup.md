Intent: build us-drug-label-lookup, the text of US drug labels by brand name, generic name or NDC, from openFDA. Not on sale yet.

# us-drug-label-lookup

- Stacked on PR #1292 (`claude/new-tools-us-1`): it uses that branch's `apps/api/src/capabilities/lib/openfda-phrase.ts` and openFDA terms record. Merge after it.
- Price €0.04: `pubmed-search` and `clinical-trials-search` are €0.03 for one request; a call here uses two of the 1,000 openFDA requests a day that `fda-safety-search` and `us-medical-device-check` also use.
- Two requests, which never return the same label twice: the labels the FDA's data marks as an original packager's, then the other labels together with records that have no name data and are found by their own text. On 2026-12-24, 178,780 of 266,277 records had no name data, so a search on names alone would answer "no label" for drugs that have one. Both requests must answer, or the call fails uncharged.
- No label is picked: the answer gives the total, the order and, for a label found only by its text, a note to check it.
- Combinations: the FDA writes "hydrocodone and acetaminophen" as "HYDROCODONE BITARTRATE AND ACETAMINOPHEN". A generic or brand name that joins several is searched whole and by its parts, all of which must match. `ingredients_not_named` and `brand_name_match` show where a match is wider than the name given, and a note says so. Checked on two of the fourteen files of openFDA's bulk download (40,000 of 266,277 records): among labels with name data, "hydrocodone and acetaminophen", "trimethoprim/sulfamethoxazole" and "hydrochlorothiazide and lisinopril" went from 0 matches each to 19, 7 and 8.
- `quota_cap` is 500: it counts calls, and one call makes two of the 1,000 requests a day. `manifests/us-medical-device-check.yaml` (PR #1292) needs the same change, for the same reason.
- openFDA's 429 has one error code for both limits. Its Retry-After was 18,876 seconds when the day's allowance was used up; the answer names the daily limit only for a wait over two minutes.
- Each section says which label sections it is from, its full length and whether it was cut. A boxed warning is cut only beyond 10,000 characters.
- An 11-digit or unhyphenated NDC can be read in several ways. All are searched, and the answer lists them.
- Tests: `apps/api/src/capabilities/us-drug-label-lookup.test.ts`, on recorded replies; receipts `archive/receipts/2026-12-24-test-run-us-drug-label-lookup.json` and, for the review's first round, `archive/receipts/2026-12-24-test-run-us-drug-label-lookup-round-2-before.json` and `archive/receipts/2026-12-24-test-run-us-drug-label-lookup-round-2-after.json`. The onboarding dry run was not possible here: it asks for the write credential.
- Checked live on 2026-12-24: Eliquis 14 labels, ibuprofen 2,746, NDC 0003-0894-21 2, paracetamol 2 (by text only). The split names were not checked live: the day's allowance was used up.

## Waiting for a decision

- **Personal data.** The manifest says `processes_personal_data: true` with `name`, as `us-medical-device-check` does, because a few manufacturers are named after a person. That classification needs Petter's yes. `fda-safety-search`, on the same source, says `false`; the two should agree.
- **Label text and copyright.** openFDA's terms put its data under CC0 unless a warning in the documentation says otherwise, and the drug label page has none (read 2026-12-24). The terms also say that some data may be copies of copyrightable works made available by private entities, that rights to use such works may be limited, and that works outside CC0 are marked by a warning. Labels are written by companies. Recorded in `apps/api/src/lib/vendor-terms.data.json`.

## To get it listed

1. Merge #1292, then this.
2. After the yes on personal data, an onboarding run for the tool.
3. `free_quota` tools run each live suite once a day, so they cannot reach the 40 results in seven days that the promotion job needs. #1292 lists its tool with a startup block of its own (0191). This branch adds none: listing needs a separate step.
