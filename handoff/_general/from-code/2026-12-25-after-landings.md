Intent: tidy up after the approved changes of 24 December went live.

- `scripts/receipts-lib.mjs`: a receipt added twice with the content it still has is untouched. It happens when a branch holds both a pull request's own commit and its squash on `main`; the check then failed with `RECEIPT_HISTORY_UNREADABLE` although nothing was edited. Any edit, delete, rename or other content still goes to the slower check of that one receipt. That slower check used `git log --follow`, which reads a new receipt that resembles an older one as a copy and could miss an edit to it (found in review). It now looks at every commit that adds the path, merges included.
- Four output fields that came with those changes now have a reliability level: `performance_score_missing_reason` (page-speed-test), `registered` (whois-lookup), `errors_note` (json-schema-validate, llm-output-validate).
- `failure-classifier.ts` no longer looks for the PageSpeed key; no tool reads it. The key and its row in `config/env-manifest.yaml` stay until page-speed-test has run on our own engine for a while.
- `country-economic-indicators` is on the list of texts that wait for a package release.
- `2026-12-24-guaranteed-fields.md` and `docs/operations/fetch-access-rules-review.md` say what is true now.

page-speed-test, five heavy pages timed in production on 25 December at 22:01 Stockholm time, one after another: stripe.com 20 s, ikea.com/se/sv 23 s, theverge.com 25 s, bbc.com/news 17 s, edition.cnn.com 24 s. All five got a score, so the switch stays.
