# Backlog: everything not in the plan's current items

Companion to [PLAN.md](PLAN.md). As of 2027-01-02. Nothing here is being worked on unless PLAN.md says so, or a routine picks it up (P-042, P-050, P-051). The master moves a row up when it earns its place under the plan's bar, and moves finished plan rows down to the last section.

Sources read to build it: the founder's requests since 18 December, 86 handoffs, the open parts of the 105 pull requests merged since 19 December, every program register, the decision queue, the ideas list, the mail log, the recurring list and all open issues.

## New tools: the source list

Tools already researched, in rough order. Each needs the four conditions of DEC-20261223-A.

- After batch 2: the rest of the usable sources in `docs/research/2026-12-23-api-expansion-backlog.md` (#1274).
- Sources that need a free sign-up, best done in one round by the founder: EPO, EUIPO, US Labor Department, USDA, openFDA key, EDINET, HMRC tariff, US Census.
- Office file parsing, service status check, x402 payee screen (research #1201).
- MCP server change monitor and product feed check (shortlist 5 and 7, #1177); free tests first.
- Weekly supplier re-check, "who runs this shop", tender winner lookup (shortlist 3, 4 and 6).
- Taiwan, Israel and Hong Kong company registers; Bulgaria, Cyprus and Romania open data; IP location (#1194, #1199).
- Japanese invoice-number check, when the tax agency answers. UK VAT and EORI checks, when HMRC answers.
- A source for stock prices whose terms allow resale. Two tools were switched off on 21 December for lack of one.
- Rebuild us-sec-filings-extended on the SEC's own free EDGAR data, then relist it (switched off 21 December, #1217).
- Rebuild eu-trademark-search on EUIPO's official Trademark Search API, then relist it (switched off 6 November, #959). It needs the free EUIPO developer account the founder approved that day (DQ-42).
- Audio transcription: approved 2026-12-21, self-hosted, not started.
- Website bundles such as a site audit (DEC-20261220-B layer 3). The first, website-launch-check, is built.
- Bank-account name check for the UK: works, but the supplier wants a fixed monthly fee, so it is a founder decision.

## Next in line, fleet

- The MCP server refuses `null` for optional fields such as `max_price_cents`, which breaks CrewAI's older adapter and perhaps other clients.
- `json-repair` cannot repair Python's `True`, `False` and `None`.
- Finish the Coinbase Bazaar comparison: which tools on sale over x402 are missing there, and tell the founder.
- Weekly free-allowance review, due 12 December and missed.
- Component totals shown on about 45 bundles do not match their steps.
- Trial-credit text of €2.00 is still in `openapi.ts` and `routes/welcome.ts`.
- x402 discovery: eight bundles held back by one privacy flag; many tools publish no example call.
- Model comparison: the daily job reports that no tool used both models, so it cannot decide anything.
- One transaction in a failed chain state (alert of 21 December) needs a look.
- Correctness alert of 23 December: check whether uk-gazette-notice-search (#1263) clears it.
- Other DNS tools still wait up to 21 seconds; page-speed-test stops at 30 seconds in batch.
- First live Cobalt lookup, first live Belgian lookup, first real officer PEP run in the seven bundles.
- SDKs: free tools still ask for a key; the Python SDK has no batch call.
- #1155 (check paid supplier answers, alert on refused keys): finish or close in January.
- Input checks from report to enforce (#786), after seven clean days (was B-20).
- About 82 AI tools without input fencing or output checks (left from #1153).
- risk-narrative-generate: check its price against its running cost.
- Measure the top-up bonus around 17 January.
- Tests that may still point at a blocked shop site; stored tests to refresh for code-convert, structured-scrape, prompt-optimize and workflow-security-audit.
- Small bugs: uptime-check returns a null status against an integer field; the job check misses the failure digest; browsers cannot PATCH or DELETE; x402 gateway verify has no time limit; charged-back top-ups count as cash.
- composio-strale follow-ups from #1270; leftovers of #1266 and #1269; block 0171's ledger gap; nl-housing-price-index; three manifests announcing strale.dev (was B-3).
- Dependency advisories left after #1206 (was B-21).
- Harvest about 30 usable tests from #1185, #1190 and #1197, then close the 40 research report pull requests, linking #1214, #1219, #1227 and #1192.
- Simplify: dead code, lighter CI, one path for a paid call, hollow tests (#1227, #1192).
- Older programs with work left: promise-audit T1 to T7, robustness T2 to T7, platform-hardening T6 and T8, cto-readiness T16 to T18, brand-website T3, T6 and T8, distribution T2, T3, T7 (the Vercel AI SDK registry pull request) and T8.
- Review the three narrow MCP servers on 21 January 2027: keep or retire (distribution T8).
- Issues 246 and 247 (was B-9), 881 to 884 (was B-8), 4, 690 and 695 (was C-9), 856 (was B-4).
- Stale branches: the founder said keep none (DEC-20261221-B); the deletion is not done (#687, was C-10).

## Smaller founder questions

Asked one at a time when they matter, not in a batch.

- May a session pause an earning tool the same day when its source's terms do not cover our use? Recommended: yes, reported the same day.
- One capped monthly live check of about 35 paid tools nobody has called yet? Recommended: yes; it changes DEC-20260503-B.
- One live lookup of the US company tool, about two dollars. Recommended: yes.
- Automatic refund for an x402 buyer who paid and got nothing.
- Point-in-time database recovery (costs money; today up to a day could be lost).
- The website build as a required check before a merge: approved 20 December, one GitHub setting still to click.
- Estonian register email: approved 20 December, in the founder's Outlook drafts since 23 December (was B-4).
- Past charges for failed lookups: refund or close (was B-6).
- Better Stack log store; Railway settings as a file; the daily AI cost cap (was B-19, C-5).
- Text approvals: aml-risk-score's own list of offshore centres; sanctions and PEP input descriptions (#1235); French insolvency tools and sole traders.
- ai-act-assess: relist or retire. Outside lawyer's review of the data-access rule. Four old public gists and eight articles with old claims.
- The line in CLAUDE.md that still calls Notion the only task list.
- Test rows in the production database: approved for deletion on 20 December, then dropped by a session; confirm or reopen.
- Passing on SpamCop answers in the paid email check (DQ-52, in #1282). Answered yes on 2 January 2027 (DEC-20270102-D).
- Two latency settings that need the database (DQ-27).
- Railway auto-redeploy token (platform-hardening T1), and deleting any old PyPI upload token (distribution T12).
- The five listing corrections in `handoff/_general/from-code/2026-12-23-weekly-listings.md` and the G2 account (distribution T2).
- CourtListener key and the read-only token for the old website repository (DQ-14 items 1 and 3); the Gazette report (item 2) closes if #1263 holds.
- The bus token for the alert job (was C-6), if it is still missing.

## Waiting for others

Dates and full rows are in `docs/company/OUTBOX.yaml`. n8n review by mid-January; mcp.so retry about 20 January; the EU Access2Markets team by 22 January (DQ-48); Activepieces #18512, Pipedream #22383 and awesome-remote-mcp #9214 have no date.

## Parked or dropped

- Coinbase featured tier: withdrawn 22 December; there is no form (was B-13).
- x402scan registration with an empty wallet: parked by the 19 December growth decisions (was B-12).
- Clay template: past its stop date of 13 December. Smithery: no listing exists (was A-10). Docker's registry is archived (was A-11).
- Moving the operating model out of Notion (#730, cto-readiness T7 to T9): parked. #1241 replaces only its instruction-file half; the digest readers and the end-session and vendor-switch flows are still owed (was C-11).
- Brand kit extras, wordmark, HSTS on subdomains (was C-3).
- The 204 price cuts proposed in #1202: no evidence that they raise volume.
- Portfolio plan's bulk and paid sources (2026-10-23): a source list, not a plan.
- Outside pitches #26, #34, #149, #702 and #1102, and the fixed issues #2, #3, #155 and #368: close them (was D-5, D-6).
- "Archive wow-core" (DQ-14, was D-8): it is in use.

## Where each old plan id went

| Old ids | Now |
|---|---|
| A-1 to A-5, A-7 to A-9 | Done, see the receipts and pull requests named in the version of PLAN.md at 9773d1da. One code test of dry-run prices is left from A-7; follow-ups to A-1 are in promise-audit T1 |
| A-6 | P-026 |
| A-10, A-11 | Parked; the open directories are in P-024 |
| B-1, B-2 | Alert and drift checks: read them in the restarted routine, P-014 |
| B-3, B-4, B-6, B-8, B-9, B-19, B-20, B-21 | This file; B-8 also in P-012 |
| B-5, B-7, B-15, B-16, B-18, B-27, B-30 | Done or sent; replies are in OUTBOX.yaml |
| B-10, B-25 | P-016, P-014 |
| B-11, B-14, B-17 | P-024 |
| B-12, B-13 | Parked |
| B-22, B-26, B-28, B-29 | Program registers promise-audit, robustness and brand-website |
| B-23, B-24 | P-003, P-022 and P-019; the unsourced list in aml-risk-score is a founder text approval above |
| C-1 | Done |
| C-2, C-4 | robustness T2 and cto-readiness T18 |
| C-3, C-5, C-9, C-10, C-11 | This file |
| C-6, C-7 | Mostly done; audio transcription and DQ-27 are above |
| C-8 | P-012 |
| D-1 to D-4, D-7 | Closed, apart from issue 240, which stays parked |
| D-5, D-6, D-8 | This file, parked |

## Finished since 23 December

Plan rows that left PLAN.md on 2 January 2027, with the change that closed them.

- P-001, failed companies shown as active: #1305, #1275 and #1291, after #1281.
- P-002, permitted sources for the holiday tools (#1276). The Brazilian lookup moved to P-031.
- P-003, its crypto half: #1295. The data agreement stays in the plan.
- P-004, the page-speed test runs on our own Lighthouse: the live catalogue names it as the source.
- P-005, the 10-keyword ranking tool is in the catalogue.
- P-009, the rule for new tools and its check: #1278.
- P-010 and P-011, the first two batches are built: #1292, #1289, #1300, #1301. What is still in its test days is P-012.
- P-013 (#1279), P-017 (#1299), P-018 (#1297), P-027 (#1241), P-029 (#1304).
- P-028, no charge without a usable answer: #1302 and #1303. The package releases are P-023.
- P-006, the monitor trial's limits: #1277. The test week itself is P-021.
- P-007 and P-016, the weekly readings, are part of P-014.

Left the plan unfinished, and stay open here:

- P-019, a terms record for every source: CI requires it since #1276; the weekly re-read is to be confirmed.

## Finished since 19 December

Kept short: about 105 pull requests, #1124 to #1272.

- Money: top-up bonus and automatic top-up (#1134, #1136); revenue counted in cash (#1137); refunds and disputes take back credit (#1143); spend caps and money edges.
- Failed calls: four rounds of fixes (#1160, #1180, #1257, #1270).
- x402: rate limit lifted (#1138), clearer refusals and better discovery (#1237, #1254, #1258, #1259).
- Compliance: person and company screening routed correctly, officers screened in seven company bundles (#1149, #1150), 24 tool texts approved and published (#1229), three tools switched off for their terms (#1217), three sites blocked (#1181).
- New or back on sale: address tools on an EU supplier (#1246, #1250, #1252), US company data (#1261), website-launch-check (#1260).
- Built, not yet on sale: 10-keyword ranking (#1260), US carrier check (#1182), paid monitors (#1256, #1268).
- Safety: backup restore tested (#1158), alerts reach a session first (#1159), safer deploys and CI guards, log privacy (#1234), dependency upgrades (#1206).
- Research: agentic shopping and four other sectors, with a shortlist (#1163 to #1177); triage of 40 outside reports.
