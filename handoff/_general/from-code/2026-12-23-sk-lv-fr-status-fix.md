Intent: stop the Slovak and Latvian tools from presenting a bankrupt or liquidating company as registered or active, check insolvency in the quick French bundle, and fold in the follow-ups from the review of PR 1281.

## What changed

- Slovak: `status` now reads the register's legal-status codes (bankrupt, liquidation, restructuring, dissolved, unknown with a reason). Restructuring exists only as register text, so it is used only where the wording is unambiguous.
- Latvian: seven extra free requests, one for the size of the officers dataset and two for each of three CC0 datasets of the register (insolvency, liquidations, suspensions): the company's entries, and the size of the dataset, because an empty dataset looks the same as a clean company. They run in parallel under one 10-second limit. If a dataset does not answer and the others show nothing, `status` is `unknown` and the reason names the register that was not reached. `company-status-check` reports the Latvian proceedings too.
- French: `french-company-data` still answers `active` for a company in court-ordered liquidation, because its source holds the administrative status only. `status_note` in the answer and a limitation now say so and point to `french-insolvency-check`. KYB Essentials France gains `french-insolvency-check` at the same price. KYB Complete and Invoice Verify France already read the same gazette through `fr-bodacc-lookup`, so they get no second step.
- Follow-ups from PR 1281: the US bundles no longer claim registry existence or company status, an unchecked legal status is not a clean pass in the rule-based assessment, amended Form 15 notices do not re-date an end of reporting, and stale text and two removed limitation seeds are gone.
- Startup block 0188 (M128) carries the bundle changes to production.

## Evidence

- Fails on main's source: `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-before.json`. Passes: `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix.json`.
- One live free check per country on 2026-12-23: a Slovak company read `liquidation`, a Latvian one `bankrupt`, and the French gazette returned its notices.

- Fixes after the first review: `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-round2-before.json` fails on the reviewed source, `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-round2.json` passes.

## Fixes after the first review

- French notices are read by their whole judgment name (`lib/french-judgment-forms.ts`, taken from 145,949 live notices). Only an approved plan and a closing with the debts paid reassure. Openings and cancelled plans are high. Everything else is unclear.
- "Jugement mettant fin à la procédure …" is unclear on purpose: most cite the debts-paid article, but some closings under that name let creditors sue again.
- BODACC and the Latvian insolvency dataset must return a list and a count. Without them the French tools fail unbilled and the Latvian status is `unknown`.
- The website example for Latvia is unchanged and still right. Its test failed because the stand-in answer said the insolvency dataset was empty; the test now uses what the register really returned. A live lookup of all six example fields, and of the known answers in the Slovak, Latvian and two gazette manifests, matched on 2026-12-23.

## Fixes after the second review

- Latvia: companies in liquidation still read `Reģistrēts`, because only the insolvency dataset was read. The register's `liquidations` dataset gives `liquidation`, and `suspensions-prohibitions` gives `suspended`. Order: bankrupt, liquidation, restructuring, suspended, unknown. `register_entries` lists everything found.
- Both datasets hold current entries only and have no end date, so an ended liquidation or suspension disappears and the company reads `Reģistrēts` again. The portal says the suspensions dataset can also hold resumptions. None was in the 10,659 rows; one alone would read `unknown`.
- `company-status-check` maps `suspended` to `inactive`, because its list of statuses has no closer word. The company is still registered.
- France: any gazette finding now forces the rule-based narrative, not only a high one. A failed or skipped gazette step still goes to the model, like every other failed step.
- France: a notice filed as debts paid whose text says "insuffisance d'actif" is unclear, unless the text says that closing was the mistake being corrected. Corrections stand on their own text. Withdrawals are read from the gazette's own label too, because 126 of 2,300 call their judgment "initial". `fr-bodacc-lookup` returns that label as `notice_type`.
- `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-round3-before.json` fails on the reviewed source, `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-round3.json` passes.

## Fixes after the third review

- Latvia: a failed bank still read `Reģistrēts`. The three datasets list nothing for it, but the officers dataset names an administrator. All 222,817 registered companies were compared on 2026-12-23. 136 have an administrator or liquidator and no entry in the three datasets, and none of those 136 has a board member, so no company with a normal board is flagged. They now read `unknown` with a reason.
- A second failed bank has no administrator either, only an officer without a position. The open data does not mark banks: names mislead and 29 of 31 bank-named companies have no activity entry. What does show is a joint-stock company without a management board. Only 6 of 770 lack both a board and an entry in the datasets, that bank among them, so those read `unknown` too. A failed bank without either sign can still read `Reģistrēts`; the manifest, the guide and the tool page say so.
- Officers not reached: `unknown` as well, unless a dataset lists the company. About one registered company in 1,600 depends on this signal, and the lookup cannot tell which without the answer.
- New field `insolvency_unconfirmed_reason`. `company-status-check` answers `checked: false` for insolvency whenever it is set, also when a suspension or liquidation decides the status.
- 141 registered companies change from `Reģistrēts` to `unknown`. For 31 more the status stays, but insolvency no longer counts as checked.
- `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-round4-before.json` fails on the reviewed source, `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-round4.json` passes.

## Fixes after the fourth review (pass with small findings at 880c64b3)

- Latvia, ended insolvencies: two registered companies whose bankruptcy procedure was completed (outcome M06), and that list no officers, read as active. An ended insolvency with outcome M06, M08 (no assets, nobody funds the proceeding) or M09 (plan for paying the creditors carried out) now gives `unknown` when no management board is listed. With a board the company stays `Reģistrēts`. The other outcomes, such as a rejected application, a settlement or settled debts, are not flagged.
- All 222,817 registered companies compared again: exactly those two change to `unknown`, and neither has a board member. Every other company with one of these outcomes and no board already had another sign or an entry.
- Latvia, partly loaded datasets: each has a minimum size, about half of what it held on 2026-12-23. Below it the dataset counts as not reached. The officers dataset is included, so every lookup makes one more free request, in parallel.
- Latvia, renamed columns: an officer row without `position` or `governing_body` counts as not reached.
- France in `company-status-check`: an insolvency notice older than the 100 newest announcements was dropped although the lookup returned it. It is now listed.
- `company-status-check` returns `status_reason` and `status_note` from the registry lookup. Its limitations say that a French company in liquidation can still read `active`.
- Block 0188: the header says that undoing it takes a new block. Its first test gets 60 seconds, because it also loads the test database.
- `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-round5-before.json` fails on the reviewed source, `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-round5.json` passes.

## Next

- Four review rounds are done. The fourth passed and asked for no further full round.

- PR 1305 (Denmark, Sweden, Poland, Austria) is merged in. Its one conflict, in `risk-narrative-generate.ts`, keeps both sides.
- After deploy, check in production that `kyb-essentials-fr` has five steps at 150 cents and that the four US bundle texts changed.
- `validate-capability`, the readiness check and the smoke test need a database and were not run here.
