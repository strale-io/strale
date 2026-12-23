Intent: build `us-bank-check` (€0.02), which says whether a US bank is FDIC insured now, on free official FDIC data. Not on sale yet: it needs review, a merge, an onboarding run Petter approves, and its first green week.

## What is here

- `apps/api/src/capabilities/us-bank-check.ts`: lookup by FDIC certificate number, or by name with an optional state. One live request to FDIC BankFind for most calls, and at most three: a very common name with a state is searched again, and a closed bank's successors or the control below take one more. All of them share one limit of 12 seconds, inside the 15 a paid synchronous call has.
- `apps/api/src/capabilities/lib/fdic-names.ts`: how names are compared, and the search expression.
- Manifest, terms record, vendor register row, free-upstream label, release list row. The category `validation` puts it under "check" on the website.
- No startup migration. No listing block is needed: the tool is `free_unlimited`, so the scheduler runs its suites hourly and it reaches the promotion job's 40 results in the first days. `free_quota` tools cannot, which is why block 0191 exists.

## How it avoids the dangerous wrong answers

- **A verdict by name** needs exactly one institution with that legal name and no other whose legal, trade or former name is the same or nearly so. Otherwise the answer is a list, `fdic_insured` is null, and each candidate has its own status. "Silicon Valley Bank" is such a list: the bank that failed in 2023, and First-Citizens, which uses the name now.
- **A closed bank is never the answer while an insured one has its name.** Banks move their head office and the old charter stays in the data: PNC Bank, N.A. closed in Pennsylvania in 1996 and is insured in Delaware. So `fdic_insured: false` by name is given only when no insured institution in any state has that legal, trade or former name, exactly or nearly. Otherwise it is a list with the insured bank first. The first version looked only inside the given state and got this wrong (review, round 1).
- **A successor that carries the name is named in the summary** of a closed bank, with its certificate number.
- **"Not insured" is never said because a name was missed.** An empty search is `no_match` with `fdic_insured` null, and says what it does not prove, credit unions (NCUA) included.
- **An empty reply is not believed by itself.** BankFind answers HTTP 200 with no rows to a filter it does not understand. Each number lookup also asks for certificate 628, and a name search in which nothing matched, with rows or without, is followed by a search for JPMorgan Chase Bank. If the control does not come back, the call fails uncharged.
- **BankFind's own name search is not used.** The tool fetches every record whose name fields hold the words' letters, and compares them itself: "&"/"and", N.A./National Association, St./Saint, 1st/First, dots, apostrophes, accents, spacing, a leading "The". Legal, ten former and six trade names are read.
- **More than 2,000 records** for a name (First National Bank) is refused uncharged, asking for a state.
- **What a state does.** It picks an insured bank among its namesakes. Banks elsewhere with exactly or nearly the name are still listed (JPMorgan Chase Bank has its head office in Ohio, not New York). Looser matches elsewhere are listed only when the state has none. For a name in more than 2,000 records, closed banks in other states are not searched, and the answer says so.
- **Letters outside the Latin alphabet** are refused uncharged. Left out silently, they turned one name into another.
- Data older than 45 days, an unknown status combination, a record without a name, a short, doubled or oversized reply, or a count that does not fit the question fails uncharged.

## Checked against the whole register, 2026-12-23

A copy of all 27,839 records was read slowly to test the rules, and is not in the repository.

- Every record gets a status: 4,188 insured, 23,626 closed, 22 whose insurance ended, 3 open and uninsured.
- **Every name of every bank**, 37,093 distinct legal, trade and former names, was looked up without a state and with each state that has a bank of that name: 85,942 lookups. 6,280 said insured, 33,794 said not insured, 45,783 gave a list and 85 were refused. None of the 33,794 has an insured bank by that name, exactly or nearly, in any state; that was checked by comparing with every insured bank, without the tool's search.
- The 4,188 insured banks by their own legal name: 2,607 get a verdict, 1,537 a list, 44 are refused as too common. With the state: 3,503, 681 and 4. No verdict is about another bank. Without a state, 24 are not among the 25 listed (names such as First State Bank, 781 records); the answer says the list is cut.
- For ordinary names the search expression missed no record the comparison would accept. The exception is by design: initials and two-letter words (US Bank, M&T Bank) must stand in a row, and a loose ending such as "SSB" in "SSB Bank" is not searched.

## Terms

The FDIC's catalogue entry for its institutions dataset (https://catalog.data.gov/dataset/fdic-institutions-name-and-location) carries the US public domain label: "It may be copied, published, distributed, transmitted, cited, and adapted consistent with the stated license." Its data dictionary is the BankFind API's own. No label was found for the API's history and failures datasets, so they are not used: how a bank ended comes from the change code on its own record. The FDIC's wording for each code was looked up once while building. No FDIC logo or endorsement wording.

## Personal data

None. The records describe institutions and name no person; `processes_personal_data: false`.

## What the launch run needs

1. Review and merge. #1292 should be merged first: it fixes the promotion job reading "validating → probation" as a takedown. Without it the job flags this tool for a human instead of listing it.
2. `npm run new-tools:check -- --slug us-bank-check` on main, then the onboarding workflow for this slug, which Petter approves in GitHub. Do not tick the fixture options.
3. Readiness `ready: true`, then the smoke test.
4. After the green week, check the promotion job listed it, then `npm run tool:verify-live -- us-bank-check`.
5. The packages text waits for the next release batch (`docs/release/pending-tool-releases.yaml`).

## Known limits

- The FDIC publishes weekly, so a bank that closed days ago can still show as insured. `data_as_of` gives the date.
- BankFind is labelled a beta and publishes no request limit. The hourly suites are about 120 to 200 small requests a day.
- A trade name after the sixth is not read.
- "How it ended" comes from the change code, so some banks on the FDIC's failure list do not read "failed" (Superior Bank FSB, 32646).
- The bank named just "Bank" (Iowa, 14291) is found only by its number.

Test receipts: `archive/receipts/2026-12-23-test-run-us-bank-check-review-1.json` (the 11 related test files, 839 tests, all pass). The two earlier ones, `archive/receipts/2026-12-23-test-run-us-bank-check.json` and `archive/receipts/2026-12-23-test-run-us-bank-check-wide.json`, are from before the review.
