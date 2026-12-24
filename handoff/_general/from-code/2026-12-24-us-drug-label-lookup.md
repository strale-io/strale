Intent: build us-drug-label-lookup, the text of US drug labels by brand name, generic name or NDC, from openFDA. Not on sale yet.

# us-drug-label-lookup

- Stacked on PR #1292 (`claude/new-tools-us-1`): it uses that branch's `apps/api/src/capabilities/lib/openfda-phrase.ts` and openFDA terms record. Merge after it.
- Price €0.04: `pubmed-search` and `clinical-trials-search` are €0.03 for one request; a call here uses two of the 1,000 openFDA requests a day that `fda-safety-search` and `us-medical-device-check` also use.
- Two requests, which never return the same label twice: the original packager's labels, then repackagers' labels together with records that have no name data and are found by their own text. On 2026-12-24, 178,780 of 266,277 records had no name data, so a search on names alone would answer "no label" for drugs that have one. Both requests must answer, or the call fails uncharged.
- No label is picked: the answer gives the total, the order and, for a label found only by its text, a note to check it.
- Each section says which label sections it is from, its full length and whether it was cut. A boxed warning is cut only beyond 10,000 characters.
- An 11-digit or unhyphenated NDC can be read in several ways. All are searched, and the answer lists them.
- Tests: `apps/api/src/capabilities/us-drug-label-lookup.test.ts`, on recorded replies; receipt `archive/receipts/2026-12-24-test-run-us-drug-label-lookup.json`. The onboarding dry run was not possible here: it asks for the write credential.
- Checked live on 2026-12-24: Eliquis 14 labels, ibuprofen 2,746, NDC 0003-0894-21 2, paracetamol 2 (by text only).

## Waiting for a decision

- **Personal data.** The manifest says `processes_personal_data: true` with `name`, as `us-medical-device-check` does, because a few manufacturers are named after a person. That classification needs Petter's yes. `fda-safety-search`, on the same source, says `false`; the two should agree.
- **Label text and copyright.** openFDA's terms put its data under CC0 unless a warning in the documentation says otherwise, and the drug label page has none (read 2026-12-24). The terms also say that some data may be copies of copyrightable works made available by private entities, and labels are written by companies. Recorded in `apps/api/src/lib/vendor-terms.data.json`.

## To get it listed

1. Merge #1292, then this.
2. After the yes on personal data, an onboarding run for the tool.
3. `free_quota` tools run each live suite once a day, so they cannot reach the 40 results in seven days that the promotion job needs. #1292 lists its tool with a startup block of its own (0191). This branch adds none: listing needs a separate step.
