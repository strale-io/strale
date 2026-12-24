Intent: make beneficial-ownership-lookup and uk-companies-house-officers answer only about the company asked for, and say what the UK register holds when it lists no owner.

# UK owners and officers lookups

Branch `claude/uk-people-lookups-exact`. Code, tests and startup block 0203 (M143). No live call was made: the register needs a key that is not in the build environment, so every test uses made-up answers in the shapes Companies House documents.

## Rules now in the code

- `lib/uk-company-lookup.ts` finds the company for both tools. A number is read by `lib/uk-company-number.ts` and decides. A name is answered only when exactly one company found has it; case, punctuation, accents and the legal form do not count, and a legal form in the request decides between two companies. Status never decides.
- Everything else is an uncharged refusal: several companies with the name, only close names, no company with the number, no officers on the register. A failed read of any register resource is the register's failure.
- Digits inside a `company_name` that has words are part of the name.
- Without a current owner, the owners tool reads the exemptions and the filed statements and quotes the register (`no_owners_reason`, `register_exemptions`, `register_statements`, `note`). The texts are in `lib/uk-psc-texts.ts`.
- Lists are read in pages of 100, five pages at most; `owners_list_complete`, `active_list_complete` and `resigned_list_complete` say whether the lists are whole.
- `has_psc_data` is now true only when the register lists a current or former owner.

## Merge

- `lib/register-number.ts` and `lib/uk-company-number.ts` are copies of PR 1357 at cad791d2. If that pull request changes them, its version wins. For `uk-companies-house-officers.ts` this branch wins.
- Block 0203 is numbered after the blocks of the other open branches. Its registration lines conflict with theirs; keep both sides.

## Open

- After the deploy, one call per tool by name and by number, and one owners call for a listed company, to compare the live answers with the documented shapes.
- `enhanced-due-diligence` passes only `company_name` and the country to the owners tool, so a name that does not fit exactly fails that step even when the buyer sent the number. Passing `company_number` too is the smallest change; it belongs to PR 1364.
- `packages/strale-capabilities/capabilities.json` is a snapshot of the live catalogue and follows at its next release.
- Stored test suites with a bare company name are changed only by onboarding or a block.
