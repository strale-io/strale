Intent: keep identifiers out of the public notes, and keep the daily digest comparison's log short.

- `npm run notes:check` reads `docs/`, `handoff/`, `archive/`, `design/`, `apps/api/docs/` and the files at the root. It fails on an email or IP address, wallet address, payment hash, payer key, or account or Stripe id that is not in `scripts/note-identifiers-allowlist.txt`. It prints the file, the line and the kind, never the value. It runs in CI on every pull request, docs-only ones included, and in `npm run preflight`.
- The list holds supplier and authority contacts, our own addresses, public contracts and made-up examples, each with a reason. A line that no note uses any more fails the check.
- Notes use descriptions ("the largest buyer", "one registered account"). Weekly totals and shares are kept; per-buyer figures come from `payerFacts`.
- `scripts/digest-shadow.mjs` and `apps/api/scripts/check-vendor-roster-drift.ts` print counts, page ids, file names and short keys, because their output is public. `titleKey()` in `scripts/public-log.mjs` turns a title or vendor name into its key.
- Known limits: the check finds identifiers by shape. It does not read IPv6 addresses, or an id with nothing around it that says whose it is. It cannot tell that a sentence describes one buyer too closely; `docs/company/DAILY-RUN.md` has the rule for that.

Next authorised action: none.
