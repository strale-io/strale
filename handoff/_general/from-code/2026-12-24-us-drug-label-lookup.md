Intent: build us-drug-label-lookup, the text of US drug labels by brand name, generic name or NDC, from openFDA. Its launch is approved; it is not on sale yet.

# us-drug-label-lookup

- It uses `apps/api/src/capabilities/lib/openfda-phrase.ts` and the openFDA terms record from #1292, which merged on 2026-12-25.
- Price €0.04: `pubmed-search` and `clinical-trials-search` are €0.03 for one request; a call here uses two to five of the 1,000 openFDA requests a day that `fda-safety-search` and `us-medical-device-check` also use.
- Two requests to start with, which never return the same label twice: the labels the FDA's data marks as an original packager's, then the other labels together with records that have no name data and are found by their own text. On 2026-12-24, 178,780 of 266,277 records had no name data, so a search on names alone would answer "no label" for drugs that have one. Every request must answer, or the call fails uncharged.
- No label is picked: the answer gives the total, the order and, for a label found only by its text, a note to check it.
- Combinations: the FDA writes "hydrocodone and acetaminophen" as "HYDROCODONE BITARTRATE AND ACETAMINOPHEN". A generic or brand name that joins several is searched whole and by its parts, all of which must match. `ingredients_not_named` and `brand_name_match` show where a match is wider than the name given, and a note says so. Checked on two of the fourteen files of openFDA's bulk download (40,000 of 266,277 records): among labels with name data, "hydrocodone and acetaminophen", "trimethoprim/sulfamethoxazole" and "hydrochlorothiazide and lisinopril" went from 0 matches each to 19, 7 and 8.
- Longer names: "trastuzumab" also matches TRASTUZUMAB EMTANSINE, another drug. `ingredients_with_longer_name` shows such names, with a note and a summary sentence. Salts, esters and solvates are not marked as longer. A salt or ester the caller did not give is named in a note, because it can differ in dose and use (haloperidol and its decanoate). The word list is from the USAN Council's modifiers list and the ingredient names in openFDA's bulk download of 2026-12-24, both read once: a new salt will be shown as longer until it is added, which is the safe direction.
- Labels with the name itself come first. When the first labels hold a longer name and there are more, one request lists the ingredient names and up to two more fetch the labels that have the name itself. No such requests when the first page is already right. The order stays as it was, and the summary says so, when no label has every ingredient under its own name, or when the request cannot name all the FDA's names and finds too few.
- Long input is bounded. A name joins at most eight names, and a search that would make the address too long for openFDA (over 8,000 characters; 8,150 worked and 8,273 did not) is refused before any request, uncharged.
- HCl and hydrochloride, HBr and hydrobromide are searched as the same, both ways.
- A label without a warnings section gets a note naming the sections that may hold warnings. In the bulk download 9,735 records have no warnings section, and 4,880 of them have at least one of the six sections named.
- `quota_cap` is 200: it counts calls, and one call makes two to five of the 1,000 requests a day. `manifests/us-medical-device-check.yaml` says 500 for the same reason: two requests a call.
- openFDA's 429 has one error code for both limits. Its Retry-After was 18,876 seconds when the day's allowance was used up; the answer names the daily limit only for a wait over two minutes.
- Each section says which label sections it is from, its full length and whether it was cut. A boxed warning is cut only beyond 10,000 characters.
- openFDA repeats a section's tables under "<section>_table". Such a field is left out only when the section itself is there. Otherwise it is in `other_sections` and in a note, and a boxed warning that is only a table has a note of its own. Tested with made-up records: openFDA's daily allowance was used up on 2026-12-31, so whether such records exist was not looked up.
- "Ethinyl estradiol" does not cover ESTRADIOL on a label that lists both.
- An 11-digit or unhyphenated NDC can be read in several ways. All are searched, and the answer lists them.
- Tests: `apps/api/src/capabilities/us-drug-label-lookup.test.ts`, on recorded replies; receipts `archive/receipts/2026-12-24-test-run-us-drug-label-lookup.json` and, for the review's first round, `archive/receipts/2026-12-24-test-run-us-drug-label-lookup-round-2-before.json` and `archive/receipts/2026-12-24-test-run-us-drug-label-lookup-round-2-after.json`; for the second, `archive/receipts/2026-12-24-test-run-us-drug-label-lookup-round-3-before.json` and `archive/receipts/2026-12-24-test-run-us-drug-label-lookup-round-3-after.json`; for the third, `archive/receipts/2026-12-24-test-run-us-drug-label-lookup-round-4-before.json` and `archive/receipts/2026-12-24-test-run-us-drug-label-lookup-round-4-after.json`. The onboarding dry run was not possible here: it asks for the write credential.
- Checked live on 2026-12-24: Eliquis 14 labels, ibuprofen 2,746, NDC 0003-0894-21 2, paracetamol 2 (by text only). With the second round's code: "sertraline HCl" 425 (3 before), propranolol HCl 378, venlafaxine HCl 505, diltiazem HCl 377, ciprofloxacin HCl 566; trastuzumab 13, the five shown all with trastuzumab itself; "estradiol and norethindrone" 264, the five shown all with estradiol itself.

- A refused input starts with "'field' must be": that is how the platform tells a caller's mistake from a fault of the tool. Three messages did not (too few letters, more than eight joined names, a search too long for openFDA), so callers were told to retry and the tool's health was counted down. The first of them is worded by the shared `cleanPhrase`, so `us-medical-device-check` still has it.
- The tool's schemas fill more than the 8 KB that a payment header may take, so the sample request is not in the x402 v2 payment challenge. It is in the answer to a call with missing input. Eighteen other tools have the same.
- `x instanceof Response` is false in the API server, because `@hono/node-server` replaces the global. This tool has no such check. Its known answer passed live on 2026-12-31 in a process with that replacement loaded.
- A tool with the personal-data label gets no sample request in x402 listings unless a reviewed one is listed. This one's is an NDC, which names no one (`apps/api/src/lib/x402-discovery-metadata.ts`).

## Decided

- **Launch, price and personal data.** The founder approved it on 2026-12-30: "Launch the five tools". That covers €0.04 a call and `processes_personal_data: true` with `name`, because a few manufacturers are named after a person. `fda-safety-search`, on the same source, gets the same label in #1338.

## Known

- **Label text and copyright.** openFDA's terms put its data under CC0 unless a warning in the documentation says otherwise, and the drug label page has none (read 2026-12-24). The terms also say that some data may be copies of copyrightable works made available by private entities, that rights to use such works may be limited, and that works outside CC0 are marked by a warning. Labels are written by companies. Recorded in `apps/api/src/lib/vendor-terms.data.json`.

## To get it listed

1. Merge this, then #1338.
2. An onboarding run for the tool. It stays hidden.
3. `free_quota` tools run each live suite once a day, so they cannot reach the 40 results in seven days that the promotion job needs. #1292 lists its tool with a startup block of its own (0191). This branch adds none: the branch `claude/list-us-openfda-tools` holds the listing step.
