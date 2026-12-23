Intent: stop the Slovak, Latvian and French tools from presenting a bankrupt or liquidating company as clean, and fold in the follow-ups from the review of PR 1281.

## What changed

- Slovak: `status` now reads the register's legal-status codes (bankrupt, liquidation, restructuring, dissolved, unknown with a reason). Restructuring exists only as register text, so it is used only where the wording is unambiguous.
- Latvian: one extra free request to the CC0 insolvency dataset, with its own 10-second limit. If it does not answer, `status` is `unknown` and the reason says the insolvency register was not reached. `company-status-check` reports the Latvian proceedings too.
- French: a limitation says `status` does not show insolvency. KYB Essentials France gains `french-insolvency-check` at the same price. KYB Complete and Invoice Verify France already read the same gazette through `fr-bodacc-lookup`, so they get no second step.
- Follow-ups from PR 1281: the US bundles no longer claim registry existence or company status, an unchecked legal status is not a clean pass in the rule-based assessment, amended Form 15 notices do not re-date an end of reporting, and stale text and two removed limitation seeds are gone.
- Startup block 0188 (M128) carries the bundle changes to production.

## Evidence

- Fails on main's source: `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-before.json`. Passes: `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix.json`.
- One live free check per country on 2026-12-23: a Slovak company read `liquidation`, a Latvian one `bankrupt`, and the French gazette returned its notices.

- Second review round: `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-round2-before.json` fails on the reviewed source, `archive/receipts/2026-12-23-test-run-sk-lv-fr-status-fix-round2.json` passes.

## Second review round

- French notices are read by their whole judgment name (`lib/french-judgment-forms.ts`, taken from 145,949 live notices). Only an approved plan and a closing with the debts paid reassure. Openings and cancelled plans are high. Everything else is unclear.
- "Jugement mettant fin à la procédure …" is unclear on purpose: most cite the debts-paid article, but some closings under that name let creditors sue again.
- BODACC and the Latvian insolvency dataset must return a list and a count. Without them the French tools fail unbilled and the Latvian status is `unknown`.
- The Latvian lookup makes a second small free request for the size of the dataset, because an empty dataset looks the same as a clean company.
- The website example for Latvia is unchanged and still right. Its test failed because the stand-in answer said the insolvency dataset was empty; the test now uses what the register really returned. A live lookup of all six example fields, and of the known answers in the Slovak, Latvian and two gazette manifests, matched on 2026-12-23.

## Next

- PR 1273 edits `risk-narrative-generate.ts` at the same place. Merge it first; keep both sides of the one conflict (all declarations). A trial merge done that way passed the affected tests.
- After deploy, check in production that `kyb-essentials-fr` has five steps at 150 cents and that the four US bundle texts changed.
- `validate-capability`, the readiness check and the smoke test need a database and were not run here.
