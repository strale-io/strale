Intent: build hong-kong-company-data, a lookup in the Hong Kong Companies Registry's open data, as the founder approved on 24 December 2026.

# Hong Kong company lookup

- The approval, with the question and the answer as given, is in `docs/strategy/2026-12-24-hong-kong-register-approval.md`. It covers the liability clause of the DATA.GOV.HK terms for this one source.
- The founder approved the launch on 30 December 2026 ("Launch the five tools"): EUR 0.05, with the personal-data label. No categories were listed then. The manifest has `name` and `address`: the registered office can be somebody's home, and a company name can contain a person's name. `name` was added on 31 December after review, so that the receipt states everything an answer can hold.
- The register answers a search without a match and a request it does not accept with the same HTTP 400 page. A "no match" is therefore stated only after searches with a known answer got one and the question itself was asked once more: 21318567 (CLP Holdings, by number or by name), 00047436 (Bank of East Asia, for a name search with a comma in it) and, for a number, 75698252 on the list of foreign companies. If one of them leaves the register, every "no match" of its kind becomes an uncharged supplier failure, and `KNOWN` in the executor needs another company.
- The foreign list can be searched by number only. Its name search gave the 400 page for all five names tried.
- The register shows 100 companies at most for a name and does not say that it cut. A cut list is never read as complete.
- 19 live reads were made on 24 December, all that were allowed. "&", a dot and a comma work in a name search ("JOHNSON & JOHNSON", "SUN HUNG KAI & CO.", "BANK OF EAST ASIA, LIMITED"). "A.S. WATSON" got the 400 page; whether the register writes that name another way or stumbles over the dots is not known, so a name with a sign in it is never called absent. Not tried live: the narrower search right after a cut list, in one call.
- The whole call has 30 seconds, the platform's retry included, over x402 and with a longer `timeout_seconds` too; the register gets 25 of them. A timeout is not retried (`apps/api/src/lib/do/timeout.ts`). A bundle sets no time limit for its steps; this tool is in no bundle. Before it goes into one, that needs a look: the retry after a quick failure would get a fresh 25 seconds.
- Every record must have a number of eight digits, or C and seven digits: all 204 companies seen do. If the register has another form somewhere, a name search whose list holds such a record fails uncharged.

## Before launch

The database may have a row for this slug from an early seed (deactivated, 80 cents, category data-extraction). That could not be read from here: the public API answers 404 for a hidden row and for a missing one. The onboarding mode `onboard` skips a slug that exists, and `backfill` stops on the old category and does not write price or lifecycle. The start-up block 0206 on the branch `claude/hong-kong-launch` corrects such a row and keeps it hidden. That branch also names Hong Kong among the countries `company-status-check` does not cover, because this source gives no company status. Its own note says which onboarding mode to run.

`apps/api/src/jobs/fix-lifecycle-anomalies.ts`, a script from April that is run by hand, would have switched the tool off again. It no longer names it.

Tests: `archive/receipts/2026-12-24-test-run-hong-kong-company-data.json`, after the first review `archive/receipts/2026-12-24-test-run-hong-kong-review-round-1.json`, and after the second `archive/receipts/2026-12-24-test-run-hong-kong-review-round-2.json`. After `main` of 31 December was merged in: `archive/receipts/2026-12-31-test-run-hong-kong-after-main.json`. That day the known answer was also run, on the saved real answers and without a call to the register, in a process where `@hono/node-server` has replaced the global `Request` and `Response`: it passed.

`risk-narrative-generate` says in its summary that this register gives no company status, on the model route and on the fallback: `archive/receipts/2026-12-24-test-run-hong-kong-narrative-status.json`. The Slovenian register has no status either and gets no such sentence yet.

After `name` was added to the label, with `main` of that day: `archive/receipts/2026-12-31-test-run-hong-kong-name-label.json`.
