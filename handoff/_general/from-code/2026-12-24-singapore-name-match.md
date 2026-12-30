Intent: a Singapore name search returns the company that was asked for, or refuses. Branch `claude/singapore-name-match`, stacked on `claude/singapore-screening-name` (#1319).

## What was wrong
- **`singapore-company-data` returned the first result of a loose search.** The other register tools refuse when no name fits, or when several do. This one charged for whatever came first.
- **The search itself was wrong too.** It asked the source for records with any of the words in any field, 20 of them, in no useful order. On 2026-12-24 the documented example "DBS BANK" did not have DBS BANK LTD. among its 20 records, and a name with a comma, an ampersand or "Ltd." in it was rejected by the source. With refusals alone, the name search would have refused almost every name.

## What changed
- **The search asks for records whose name has all the words,** up to 500, without the legal form, accents, "and" and "Company". Signs that only separate words go too. The source reads "/" inside a word (A/S, 24/7), "-" or "+" before a digit (TOK3D-1, N+1) and "-" in a web address as part of the word, so those stay.
- **The same name wins,** give or take a left-out legal form. "And" is "&", "Company" is "Co". When several records have it and only one of them is Registered, that one is returned.
- **Otherwise one near match is returned,** by the shared name matcher (`lib/company-name-match.ts`): "DBS Group" gives DBS GROUP HOLDINGS LTD. Not for a name of one word, where Singapore, "(S)", Asia and Asia Pacific do not count as a word ("Nestle Asia"), not with another legal form than the one sent, and not when the register has more records than it returned. A name with other initials or another number is another company. A closed company does not win from a registered one that comes near too.
- **When the register has more records than it returned,** a second call looks the name itself up, in the spellings the register uses. Only a Registered company with that name is returned then. The source answers 403 to that call for a name with an apostrophe, so for those the first answer decides, and `company_name` is left out.
- **Input of more than 300 characters is refused,** in all three fields, with the field named. It is not charged.
- **`match_confidence` says how a name search matched,** as in the other register tools: `exact` for the name that was sent, `high` for a near one. A UEN lookup does not have it.
- **An answer of the source without a list of records is an error,** for UEN lookups too. It was reported as "not found".
- **Anything else is refused and not charged.** With several matches, `details.candidates` lists up to five with their UENs, and the caller sends the right one as `uen`.
- `company_name` keeps the rule of #1319: only when the name is certain.
- The manifest, the tool page and the guide follow. The manifest has a new limitation: former names are not in the data. `foldDiacritics` is exported from the shared matcher; nothing else in it changed.

## Choices to know about
- **The other register tools do not look at the status** when names tie. This one does, because the ACRA list keeps every closed business and "DBS BANK" is also the name of a closed one.
- **A name of one word is stricter here than in the other tools.** There, "Microsoft" would match MICROSOFT HOLDINGS, a company that is closed in Singapore.
- **A bundle with a name that is refused** lists the register step in `errors` and screens the typed name, as it did when the register found nothing.

## Evidence
- `archive/receipts/2026-12-24-test-run-singapore-name-match-before.json`: the tests with the tool of #1319.
- `archive/receipts/2026-12-24-test-run-singapore-name-match.json`: the same tests on this branch.
- `archive/receipts/2026-12-24-test-run-singapore-name-match-wide.json`: every test file that reaches the tool or the matcher, or scans the source.
- `archive/receipts/2026-12-24-test-run-singapore-name-match-mutations.json`: parts of the code changed one at a time, each caught by a test.
- The first review said NO-GO at f000b82d. `archive/receipts/2026-12-24-test-run-singapore-name-match-review-1.json` has the tests after the fixes, `…-review-1-before.json` the same tests with the tool of f000b82d, and `…-review-1-mutations.json` the parts of the code that were changed one at a time.
- The second review said NO-GO at 2e058412. `…-review-2-after.json` has the tests after the fixes, `…-review-2-before.json` the same tests with the tool of 2e058412, and `…-review-2-mutations.json` the parts that were changed one at a time. Many tests in the before run fail only because the wording of one message changed.
- Which signs belong to a word was checked on 23,272 names from the register with PostgreSQL's own text parser, which gives the same words as the source in the live requests we made. The old search words missed 171 of those names, the new ones none. This was a check by hand, not a receipt.
- The search was tried by hand against the free public source with names of large companies. That is not a receipt; the tests use a stubbed source.

## Left as it is
- A name typed with another sign than the register has is not found when that sign is part of a word: "TOK3D 1" or "ASIA PACIFIC" for ASIA/PACIFIC. The refusal says that the search found none, not that none exists.
- "Société Générale" is found, but marked `high` and without `company_name`, because the register has no accents.
- "JPMorgan Chase Bank" is refused, because the N and A of JPMORGAN CHASE BANK, N.A. count as initials. The refusal names the company it found. Other foreign branches (S.A., N.A.) can have the same.

## Next
- Merge after #1319. Then sync the manifest, as for that one.
- After the deploy, call the tool with "DBS BANK": it must return UEN 196800306E.
