Intent: make beneficial-ownership-lookup and uk-companies-house-officers answer only about the company asked for, and say what the UK register holds when it lists no owner.

# UK owners and officers lookups

Branch `claude/uk-people-lookups-exact`. Code, tests and startup block 0203 (M143). No live call was made: the register needs a key that is not in the build environment, so every test uses made-up answers in the shapes Companies House documents.

## Rules now in the code

- `lib/uk-company-lookup.ts` finds the company for both tools. A number in `company_number` is read by `lib/uk-company-number.ts` and decides. A `company_number` with content but no number in it ("unknown", "2065", a name) is refused before any read, also when a name was sent beside it; null and blank text count as not sent. The officers tool still reads its free text `task` as a number or a name when neither field was sent. A name is answered only when exactly one of the companies the register's search returns has it; case, punctuation, accents and the legal form do not count, and a legal form in the request decides between two companies. Symbols count: `$`, `£`, `#`, and the `+` in C++. `&`, and a `+` between two words, stand for AND. Status never decides.
- A common name has more hits than one page of 100. The search is then asked a second time with Companies House's `restrictions=legally-equivalent-company-name`, and both answers count. A second read that fails, or that does not show every company it counts, is the register's failure.
- Everything else is an uncharged refusal: several companies with the name, only close names, no company with the number, no officers on the register. A failed read of any register resource is the register's failure, and so is an answer in another shape (no list, no total, not a record, a list that ends before its total, a profile with another company number than the one asked for). Only HTTP 404 means that something is absent, and never for the search. All reads of one call share 25 seconds, or less when the caller's own deadline is nearer.
- Digits inside a `company_name` that has words are part of the name.
- The owners tool always reads the filed statements. It returns those in force (`register_statements`), quotes them in `note`, and `owners_reported_missing` says whether one of them says that an owner is missing, unidentified or unconfirmed (null when a statement could not be read or understood). Without a current owner it also reads the exemptions (`no_owners_reason`, `register_exemptions`). The texts are in `lib/uk-psc-texts.ts`.
- Lists are read in pages of 100, five pages at most; `owners_list_complete`, `active_list_complete` and `resigned_list_complete` say whether the register's lists were read to the end, not whether every owner is known.
- `has_psc_data` is now true only when the register lists a current or former owner.

## Merge

- `lib/register-number.ts` and `lib/uk-company-number.ts` are copies of PR 1357 at b9c24949. If that pull request changes them, its version wins. For `uk-companies-house-officers.ts` this branch wins.
- Block 0203 is numbered after the blocks of the other open branches. Its registration lines conflict with theirs; keep both sides.
- With PR 1364, one of its tests runs the real owners tool on a made-up register (`company-bundle-record.pglite.test.ts`, "asks for the owners of the company that the register step found"). Whichever branch merges second changes three things there: `total_results: 0` beside `items: []`, a 404 for `/exemptions`, and `/exemptions` and `/persons-with-significant-control-statements` in the list of paths read. With these it passes.

## Open

- After the deploy, live calls to compare the answers with the documented shapes. Per tool: one by number and one by a common name (more than 100 search hits), which is the first live use of the search restriction. Owners: a company with no current owner, one with a filed statement, and a listed company. Officers: a company with more than 100 officers.
- `enhanced-due-diligence` passes only `company_name` and the country to the owners tool. PR 1364 passes `company_number` too.
- `uk-company-data` and `uk-filing-events` compare names with `lib/company-name-match.ts`, which leaves symbols out. Not changed here.
- `packages/strale-capabilities/capabilities.json` is a snapshot of the live catalogue and follows at its next release.
- Stored tests: block 0203 moves the two inputs that ask by a bare name (owners "Tesco", officers "Google") to a company number, guarded on the exact old input. If its outcome says one was left alone, look at that row. To bring the known-answer checks in line with the manifests as well, an operator runs `npx tsx scripts/sync-known-answer-fixtures.ts --slugs beneficial-ownership-lookup,uk-companies-house-officers --dry-run` from `apps/api`, then without `--dry-run`.
