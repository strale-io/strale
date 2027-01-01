Intent: keep identifiers out of the public notes, and keep the daily digest comparison's log short.

- `npm run notes:check` reads `docs/`, `handoff/` and `archive/` and fails on an email address, wallet address, payer key or account id that is not in `scripts/note-identifiers-allowlist.txt`. It prints the file, the line and the kind, never the value. It runs in CI on every pull request, docs-only ones included, and in `npm run preflight`.
- The list holds supplier and authority contacts, our own addresses, public contracts and made-up examples, each with a reason. A line that no note uses any more fails the check.
- Existing notes now use descriptions ("the largest buyer", "one registered account"). Weekly totals and shares are kept; per-buyer figures come from `payerFacts`.
- `scripts/digest-shadow.mjs` prints counts, ids, file names and short keys. `titleKey()` turns a title into its key.
- Known limit: the check finds identifiers by shape. It cannot tell that a sentence describes one buyer too closely; `docs/company/DAILY-RUN.md` has the rule for that.

Next authorised action: none.
