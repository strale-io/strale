Intent: build `us-bank-check` (€0.02), which says whether a US bank is FDIC insured now, on free official FDIC data. Not on sale yet: it needs review, a merge, an onboarding run Petter approves, and its first green week.

## What is here

- `apps/api/src/capabilities/us-bank-check.ts`: lookup by FDIC certificate number, or by name with an optional state. One live request to FDIC BankFind for most calls, and at most three: a very common name with a state and a name of initials are searched again, and a closed bank's successors or the control below take one more. All of them share one limit of 12 seconds, inside the 15 a paid synchronous call has.
- `apps/api/src/capabilities/lib/fdic-names.ts`: how names are compared, and the search expression.
- Manifest, terms record, vendor register row, free-upstream label, release list row. The category `validation` puts it under "check" on the website.
- No startup migration. No listing block is needed: the tool is `free_unlimited`, so the scheduler runs its suites hourly and it reaches the promotion job's 40 results in the first days. `free_quota` tools cannot, which is why block 0191 exists.

## How it avoids the dangerous wrong answers

- **A verdict by name** needs exactly one institution with that legal name and no other whose legal, trade or former name is the same or nearly so. Otherwise the answer is a list, `fdic_insured` is null, and each candidate has its own status. "Silicon Valley Bank" is such a list: the bank that failed in 2023, and First-Citizens, which uses the name now.
- **A closed bank is never the answer while an insured one has its name.** Banks move their head office and the old charter stays in the data: PNC Bank, N.A. closed in Pennsylvania in 1996 and is insured in Delaware. People also cut names short: Stockman Bank closed in 2001, and Stockman Bank of Montana is insured. So `fdic_insured: false` by name is given only when no insured institution in any state has that legal, trade or former name, exactly, nearly, or as part of a longer name. Otherwise it is a list with the insured banks first, and the summary names them. The first version looked only inside the given state (review, round 1), the second missed the longer names (round 2).
- **The insured successor of a closed bank is named** in the summary, with its certificate number, and again beside the count of closed namesakes (Eastern Bank and Trust Company, now Eastern Bank).
- **"Not insured" is never said because a name was missed.** An empty search is `no_match` with `fdic_insured` null, and says what it does not prove, credit unions (NCUA) included.
- **An empty reply is not believed by itself.** BankFind answers HTTP 200 with no rows to a filter it does not understand. Each number lookup also asks for certificate 628, and a name search in which nothing matched, with rows or without, is followed by a search for JPMorgan Chase Bank. If the control does not come back, the call fails uncharged.
- **BankFind's own name search is not used.** The tool fetches every record whose name fields hold the words' letters, and compares them itself: "&"/"and", N.A./National Association, St./Saint, 1st/First, dots, apostrophes, accents, spacing, a leading "The". "Bank" and "Banking" tell no bank from another. Legal, ten former and six trade names are read.
- **More than 2,000 records** for a name (First National Bank) is refused uncharged, asking for a state.
- **What a state does.** It picks an insured bank among its namesakes. Banks elsewhere with exactly or nearly the name are still listed (JPMorgan Chase Bank has its head office in Ohio, not New York). Looser matches elsewhere are listed when the state has none, or when they are insured and nothing else is. For a name in more than 2,000 records, closed banks in other states are not searched, and the answer says so.
- **Letters outside the Latin alphabet** are refused uncharged. Left out silently, they turned one name into another.
- Data older than 45 days, an unknown status combination, a record without a name, a short, doubled or oversized reply, or a count that does not fit the question fails uncharged.

## Checked against the whole register, 2026-12-23

A copy of all 27,839 records was read slowly to test the rules, and is not in the repository.

- Every record gets a status: 4,188 insured, 23,626 closed, 22 whose insurance ended, 3 open and uninsured.
- **Every name of every bank**, legal, trade and former, was looked up as written, without a state and with the state of its bank: 83,309 lookups. 6,385 said insured, 31,069 said not insured, 45,670 gave a list, 82 found nothing and 103 were refused. Each "not insured" was compared directly with every name of every insured bank, without the tool's search. The only one that shares letters with an insured bank is "Bank VI" (closed, Kansas), and BankVista is another bank.
- **Everyday short forms of every insured bank**, with and without its state: the name cut before "& Trust", at a comma, after "Bank", before "of …", "Banking Company" for "Bank", and so on. 25,285 lookups, none of which said not insured. The reviewer's own 2,892 short forms gave 31 wrong "not insured" before this change and 0 after it.
- The 4,188 insured banks by their own legal name: 2,604 get a verdict, 1,540 a list, 44 are refused as too common. With the state: 3,500, 684 and 4. No verdict is about another bank. Without a state, 27 are not among the 25 listed (names such as First State Bank); the answer says the list is cut.
- Initials and short words (US Bank, M&T Bank) are first searched in a row. When that brings no insured bank, the open banks are searched for each word anywhere in a name, so "U.S. National Bank" (closed) also brings U.S. Bank National Association.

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

Test receipts: `archive/receipts/2026-12-24-test-run-us-bank-check-review-2.json` (the 11 related test files, 856 tests, all pass). The three from 2026-12-23 are from before the second review.
