Intent: a Singapore name search returns the company that was asked for, or refuses. Branch `claude/singapore-name-match`, stacked on `claude/singapore-screening-name` (#1319).

## What was wrong
- **`singapore-company-data` returned the first result of a loose search.** The other register tools refuse when no name fits, or when several do. This one charged for whatever came first.
- **The search itself was wrong too.** It asked the source for records with any of the words in any field, 20 of them, in no useful order. On 2026-12-24 the documented example "DBS BANK" did not have DBS BANK LTD. among its 20 records, and a name with a comma, an ampersand or "Ltd." in it was rejected by the source. With refusals alone, the name search would have refused almost every name.

## What changed
- **The search asks for records whose name has all the words,** up to 500, without the legal form, accents and signs.
- **The same name wins,** give or take a left-out legal form. When several records have it and only one of them is Registered, that one is returned.
- **Otherwise one near match is returned,** by the shared name matcher (`lib/company-name-match.ts`): "DBS Group" gives DBS GROUP HOLDINGS LTD. Not for a name of one word, not with another legal form than the one sent, and not when the register has more records than it returned. Records whose name differs in initials count as near, not as exact.
- **Anything else is refused and not charged.** With several matches, `details.candidates` lists up to five with their UENs, and the caller sends the right one as `uen`.
- `company_name` keeps the rule of #1319: only when the name is certain.
- The manifest's input text, the tool page and the guide follow. `foldDiacritics` is exported from the shared matcher; nothing else in it changed.

## Choices to know about
- **The other register tools do not look at the status** when names tie. This one does, because the ACRA list keeps every closed business and "DBS BANK" is also the name of a closed one.
- **A name of one word is stricter here than in the other tools.** There, "Microsoft" would match MICROSOFT HOLDINGS, a company that is closed in Singapore.
- **A bundle with a name that is refused** lists the register step in `errors` and screens the typed name, as it did when the register found nothing.

## Evidence
- `archive/receipts/2026-12-24-test-run-singapore-name-match-before.json`: the tests with the tool of #1319.
- `archive/receipts/2026-12-24-test-run-singapore-name-match.json`: the same tests on this branch.
- `archive/receipts/2026-12-24-test-run-singapore-name-match-wide.json`: every test file that reaches the tool or the matcher, or scans the source.
- `archive/receipts/2026-12-24-test-run-singapore-name-match-mutations.json`: parts of the code changed one at a time, each caught by a test.
- The search was tried by hand against the free public source with names of large companies. That is not a receipt; the tests use a stubbed source.

## Next
- Merge after #1319. Then sync the manifest, as for that one.
- After the deploy, call the tool with "DBS BANK": it must return UEN 196800306E.
