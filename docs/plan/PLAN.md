# Strale plan

The one plan. It answers four questions: what is being done, what comes next, what waits on the founder, and what is parked. The long tail is in [BACKLOG.md](BACKLOG.md), so nothing found is lost. Program files under `docs/programs/` hold the detail of long work; they are records, not a second plan. Mail follow-ups live in `docs/company/OUTBOX.yaml` and routine work in `docs/company/RECURRING.yaml`.

Outcome: the first revenue bar in `docs/company/GOALS.md` held two weeks running, counted in cash (DEC-20261220-A)
Outcome date: 2027-01-31
As of: 2026-12-23. Last checked against code and production: 2026-12-23
Moat: not found yet; the candidate is official-source company and compliance data (DEC-20261023-B), together with a broad library that keeps growing at low cost
Distribution: agents that pay per call over x402, wallet users through MCP and the packages, and platforms that resell Strale's tools to their own users

Rules: only the master session edits this file, in a state PR. No revenue figures: the repository is public. An item is done with evidence, never by intention. Finished rows move to BACKLOG.md weekly.

**The order.** Three tracks run side by side: correct answers and clean source terms, revenue work, and new tools. New tools are a standing track, not spare-time work: we do not know in advance what will sell, and a tool that is cheap to build and run costs little to try. Each one still meets the four conditions of DEC-20261223-A (recorded in #1278): the source's terms are checked, relevant tests are in place, the website is updated, and the tool description and outside texts are updated. A new tool never delays a fix for a wrong answer or a wrong charge.

**Pause on new tools until 21 February 2027.** Petter decided this on 30 December 2026. Until then nothing new is built or put on sale, finished tools included, and the standing approval in DEC-20261223-A is not used. P-010, P-011, P-012 and P-020 wait. Fixes to tools already on sale continue.

**The bar for new items.** Something enters this file ahead of the queue only if it charges wrongly, gives a wrong compliance answer, leaks data or takes the service down. Everything else goes to BACKLOG.md first. Hardening continues, but it does not crowd out revenue, and legal work that can be fixed along the way does not block.

## Milestones

| Id | Date | What is true |
|---|---|---|
| M1 | 2026-12-31 | No tool on sale shows a failed company as active in the countries found on 23 December, the source-terms fixes are live, the finished tools are on sale, and the monitor trial is running |
| M2 | 2027-01-17 | The founder has the monitor trial's result, the weekly numbers are read every week, and the first two batches of new tools are on sale |
| M3 | 2027-01-31 | Answers sold on every payment route are checked automatically, every source has a terms record that is re-read on a schedule, and a merged tool goes on sale in one step |

## Items

| Id | Class | Milestone | Owner | Item | Done when | Status |
|---|---|---|---|---|---|---|
| P-001 | launch-blocker | M1 | fleet | Failed companies shown as active: Denmark, Sweden, Poland, Austria (#1305), then Germany (#1275), then France, Latvia and Slovakia (#1291). Belgium, the US and Lithuania (#1281) are merged | all merged, one live lookup per country | in-progress #1305 |
| P-002 | launch-blocker | M1 | fleet | Source terms, part 1: the three paused holiday tools come back on a permitted source (#1276); Brazil stays off sale until a source permits resale. The pause (#1280), email check (#1282) and weather (#1285) are live | the holiday tools answer a live call; one weather and one email answer seen from outside | in-progress #1276 |
| P-003 | launch-blocker | M1 | fleet | Source terms, part 2: the three crypto-data tools are off sale and their pages lead to the tool list (#1295); one may come back if its source agrees. The compliance-data supplier has given written permission to continue until the agreement is signed (was B-23) | the source's answer on the crypto tool is on file; the founder has decided on the agreement | in-progress #1295 |
| P-004 | soon-after | M2 | fleet | Source terms, part 3: run the page-speed test on our own Lighthouse | live on our own measurement; the three bundles that use it still pass; being built 23 December | open |
| P-005 | launch-blocker | M1 | founder | Put the 10-keyword ranking tool on sale. On sale since 23 December; a real answer still has to be seen from outside. The US carrier check moved to P-010 | it answers a live call and is in the catalogue | open |
| P-006 | soon-after | M1 | fleet | Paid monitors: one-week trial on our own account | result and recommendation given to the founder | in-progress #1277 |
| P-007 | soon-after | M1 | fleet | Failed paid calls: read the numbers after four rounds of fixes, then fix the biggest cause that is ours | weekly reading recorded; the next cause named and fixed | open |
| P-008 | launch-blocker | M1 | founder | Release composio-strale: the published version can charge twice after a slow answer; fixed in source (#1286); the founder has agreed to the release | new version on PyPI and tested as a stranger would install it | open |
| P-009 | soon-after | M1 | fleet | New tools, the standing rule and its check (DEC-20261223-A) | merged; a tool that misses a condition fails the check | in-progress #1278 |
| P-010 | soon-after | M1 | fleet | New tools, batch 1: US medical devices and US vehicle recalls (#1292), UK planning and flood limits (#1289), US carrier check (#1284 merged). The founder has classified the first, third and fourth as handling personal data | on sale and answering a live call | in-progress #1292 |
| P-011 | soon-after | M2 | fleet | New tools, batch 2: UK public tenders and security identifiers (#1301), official economic figures (#1300), then US federal awards and US bank check. Then a new batch about every week from the source list (#1274) while cost and upkeep stay low | batch 2 on sale; the next batch named here | in-progress #1301 |
| P-012 | soon-after | M2 | fleet | Finished tools that never went on sale, about a dozen: check terms and readiness of each, then list or retire it (includes B-8, C-8). The first six are in #1298 | every one is on sale or retired with a reason | in-progress #1298 |
| P-013 | soon-after | M1 | fleet | Charge the normal price when a domain lookup finds only mail or name-server records | live, checked with one call | done #1279 |
| P-014 | soon-after | M1 | fleet | Restart the routine: daily run, weekly revenue review, free callers, budget, failed calls (was B-25). The scheduled daily run starts but has no access to the repository | five weekly rows current; a scheduled run finishes by itself | open |
| P-015 | soon-after | M2 | fleet | Resellers and platforms: act on each reply the same day, chase on the dates in OUTBOX.yaml | each platform is live, declined or closed | open |
| P-016 | soon-after | M2 | fleet | Which channel brings paying customers, and which new tools get used (was B-10) | one weekly table with payers by source and first calls per new tool | open |
| P-017 | soon-after | M2 | fleet | Tests must not learn a wrong answer; each company register gets one failed company as a test case; seven registers that are free to test get a scheduled test | merged; a planted wrong answer fails | in-progress #1299 |
| P-018 | soon-after | M3 | fleet | Check answers sold over x402 the way wallet answers are checked | a bad answer over x402 is caught in a test and in production | in-progress #1297 |
| P-019 | soon-after | M3 | fleet | A terms record for every source, required by CI, and re-read every week by a scheduled check (was part of B-24) | no source without a record; the first weekly read has run | in-progress #1276 |
| P-020 | soon-after | M3 | fleet | One-step launch: a merged tool goes on sale and is checked without hand work | one new tool launched that way | open |
| P-021 | soon-after | M2 | founder | Launch paid monitors: price, wording, email alerts, prepaid x402 | the founder's decision, then live or dropped | open |
| P-022 | soon-after | M2 | fleet | Privacy and Terms text that matches what the system does; refund at account closure; an unsubscribe link in reminder emails | drafts approved by the founder and live | open |
| P-023 | soon-after | M2 | fleet | Release the other packages in one batch: strale-mcp, strale-capabilities, crewai-strale, and the texts that go with new tools | published and tested; directory listings match | open |
| P-024 | soon-after | M2 | founder | Listings that need a person: Claude connector directory, Zapier, the open directories (was B-11, B-14, A-11, B-17) | each submitted, or dropped | open |
| P-025 | soon-after | M2 | fleet | Make supplier and invoice checks easy to find in search | "verify a supplier before paying" returns the right tools; in the search tests | open |
| P-026 | soon-after | M3 | fleet | Reference answers for sanctions and PEP screening (was A-6) | a dated test set with its result on file | open |
| P-027 | nice-to-have | M3 | fleet | Shorter instruction files for sessions (#1241) | merged after the founder's yes | done #1241 |
| P-028 | launch-blocker | M1 | fleet | No charge without a usable answer or after a lost one: bundles whose only result is a summary (#1302), bundles that found nothing about the subject, and the other client packages (#1303), which can charge twice after a slow answer | merged; tests cover each case; the packages are released under P-023 | in-progress #1302 |
| P-029 | soon-after | M1 | fleet | Price the PEP check above what it costs us (#1304) | live on both payment routes | in-progress #1304 |

## Waiting on the founder

Ordered by what matters most. Codes come last.

1. Answer the eight yes-or-no questions of 23 December; 5 minutes. Recommended: yes to all. They cover a standby source for sanctions checks, one paid test of the US company lookup, the spam-list check, personal-data marking of six tools, headlines and snippets in the news tools, two compliance texts, a monthly paid test round, and what happens to a balance when an account closes. (P-012, P-022, P-026)
2. Start the monitor trial and set one Railway value; 5 minutes. Agreed 23 December, written steps sent. (P-006)
3. Start the composio-strale release from written steps; 10 minutes. Agreed 23 December; the steps come when #1286 is merged. (P-008)
4. Start one onboarding run for each batch of new tools; a few minutes each, steps sent when the batch is merged. (P-010, P-011, P-012)
5. Sign the data agreement with the compliance-data supplier. Not urgent: we may continue until it is signed. (P-003)
6. Decide on launching paid monitors, after the trial week. (P-021)
7. Approve the Privacy and Terms wording. Drafts come first. (P-022)
8. Submit the Claude connector and the Zapier app; about an hour together. Recommended: the connector first. (P-024)

Smaller questions that can wait are listed in BACKLOG.md.
