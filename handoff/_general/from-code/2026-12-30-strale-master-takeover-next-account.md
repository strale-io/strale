Intent: cold-start note for the next Strale master, written 30 December 2026 about 12:30 Stockholm time, before Petter moves to his next Claude account. It supersedes the takeover notes of November. No switch had happened when this was written: the master holding the lease still runs everything below. Whoever holds the lease when a time comes, does the job.

All times are Stockholm time. Nothing here is a secret or customer data. Statements in quotation marks are Petter's own words.

## Update 2 January 02:45 (newest): every open pull request checked against this note

The founder asked whether all earlier work is picked up. All open pull requests and branches were compared with this
note. These were missing from it, so add them to the work:

- **Needs the founder's yes:** 1506 local business search (personal-data label), 1511 topic interest (personal-data
  label), 1512 free image search (DQ-59), 1507 search titles for the screening pages, 1502 one word for where a sign-up
  came from (DQ-58). 1501 (DQ-57) was already listed. One question at a time; finish the running launches first.
- **No question needed, needs main merged in and a review:** 1509 the n8n page, 1510 n8n node 1.1.0 (merging publishes
  nothing).
- **Finished, without a pull request:** `claude/translate-emoji-count` (81bd0df3). A translate call full of emoji can cost
  us more than its price. 1520, which it builds on, is live; only the last commit is missing on main.
- **From Christmas week, never listed:** 1343 (a company check is not charged without a company record), 1360 on top of
  it, 1364 on top of that. Check first how much main has solved since then.
- **From another thread, on top of 1371:** 1394, 1395, 1396 and 1397 (answer a name search only for the exact name).
  Each says it needs one more read. They wait for 1371.
- **Checked on the live site:** the Markdown pages, the redirects and the API's 404 hint work; the shipping cost tool is
  off sale; the four personal-data labels are live (1477); the price of 0.60 euros is live. `Accept: text/markdown` still
  gives HTML. The fourth fix, the homepage questions (1473), is not live.
- **Not ours:** 1552 to 1561 belong to a running project thread. 1155, 730 and the `google/*` branches stay alone.

## Update 2 January 01:35: new account, new master

- **The switch has happened.** The lease names a new Strale master on the account `1fg`. This note now lives on
  `claude/brave-rubin-0n1qry`; 1472 is the old account's copy.
- **1483 search-and-read:** its paid check passed (run 53219721496, answer in 1.0 s, cost 0.09 cents). The next restart or
  deploy before 9 January lists it. Then the website rebuild and one call as a customer.
- **1547 Privacy page:** still GO at c67ee4ce, checks green, receipt 0. Not merged yet: the merge call waits for a
  permission in the new session.
- **Independent reviews started 01:25** on 1548 (6f732f69), 1549 (`claude/same-day-launch`, 9d1d89a2) and 1550
  (`claude/recall-copy-kept`, 0a9eb0f1). 1549 and 1550 are new drafts. Both need their customer run before a merge.
- **Scheduled again on this account:** health check, daily run, the first mail-check run (2 January 06:25), the look
  after the 14:41 listing (3, 4, 6, 7 and 8 January 14:55) and the EU parcel price table (5 January 09:12).

## Update 2 January 01:05 (where it differs from the lists below, this wins)

- **1483 search-and-read:** merged 00:47 and live (2f91f478). Setup run 53219406767 started 00:56 (mode backfill, discover
  off, fix on, because the row already existed). Then: same workflow, mode **check** (one real search; if it fails, read
  the reason in the named test row first); a restart or deploy within 7 days lists it (log block 0213 says "listed");
  rebuild the website; one call as a customer; tell the founder.
- **1547 Privacy page:** GO at c67ee4ce, checks green, record complete. Merge it when the setup run above has ended. Then
  rebuild the website, read the page, send the founder the phone steps for the mail check.
- **1548 "not charged" wording:** finished at 6f732f69, checks green. Independent review started 00:57 (payment path).
- **Found while building 1548, not fixed:** if a database connection breaks between two statements of a transaction, the
  `postgres` package (3.4.8) throws where nothing can catch it and the API process stops. Needs its own small task: check
  whether a newer version fixes it.
- **1541 public posts:** waits for its short read, started when one of the running reviews has ended.

## Update 2 January 00:55 (read together with the list below)

- **1547 Privacy page:** now efb92323, with the founder's three corrections. Confirmation read started 00:52. After GO:
  checks green, merge, rebuild the website, read the page, send the phone steps. The supplier list keeps its old review
  date because several rows still need correcting; the list of them is in the pull request. They need the founder's yes.
- **1483 search-and-read:** GO at b8c31443, `find` flow done, merge queued 00:41. Launch steps are in its body.
- **1524 (d2cca1e5) and 1529 (c8e859e5):** builder finished, review of the new commits started 00:42.
- **1541 public posts (06fb143b):** builder finished; only the two expected red lines are left. Needs its short read, then
  the two questions to the founder.
- **1548:** the "not charged" wording fix, draft. Needs a fresh review (payment path).
- **After those, the growth plan's own machinery comes first,** in this order: the driver that keeps work moving without
  the founder or one long chat, the merge step that runs by itself once review and checks are recorded, and the Monday
  reading of what sells elsewhere and at what price.

## Status 2 January 00:25: resume here after an account switch

This account is nearly out of its weekly allowance. Every builder pushes after each step and keeps a "Resume" section in
its pull request or note. In this order:

1. `claude/privacy-mail-text` (approved texts; decisions F, G, H of 1 January and A of 2 January): review, merge, rebuild
   the website, read the page. Then send the founder the phone steps in `docs/operations/daily-mail-check.md`.
   **1547, first review NO-GO at 235fbaec.** The builder is fixing the 90-day clean-up. **The founder answered
   "Correct all three" (00:28)** to these texts on that page: (a) Claude Code row, purpose "Internal tooling for
   development, support and our mail", data "Mail sent to us, and account, usage and call details when we look into a
   problem or review how the Service is used"; (b) section 4, "AI inference providers (for AI-assisted capabilities and
   for mail sent to us), email providers"; (c) Microsoft's region "EU or US" instead of "EU". The builder is adding them
   (decision id C of 2 January). Then a confirmation read, the merge and the rebuild.
2. `claude/same-day-launch` (decision B of 2 January): a fresh review that asks first whether a tool taken off on purpose
   can come back. Merge, then watch the 15 waiting tools go on sale. Without it, the old rule still holds.
3. 1483 search-and-read at b8c31443, checks green: review of the change since 70fbdb40 started 00:18. Then run the `find`
   flow on that commit for the receipt, merge, and follow the launch steps in its body.
4. `claude/lost-commit-wording`: payment path, needs a fresh review. The logs of the last 30 days show no payment record
   that failed to save.
5. `claude/recall-copy-kept`: review and merge.
6. 1531 speech to text: its `image` check must be green again (red at 14c9bbf6: tests not yet updated). Then fresh short review, then the two 15-minute recordings on the real server, then launch.
7. 1524 and 1529 monthly plans: show the founder the Terms text, the alert mails and the VAT question before any sale.
8. 1541 public posts: `gates` may stay red only on CHECKS_PENDING and RESALE_NOT_PERMITTED. Then short read, then ask the founder DQ-61 and DQ-60 together, once.

No question to the founder is open. The health check and the launch reminders are tied to this account: recreate them
after a switch. Sale days under the old rule: 3, 4 and 7 January.

## Status 1 January 23:59

Newest first: where this section and an older one differ, this one is right.

- **Three yeses from the founder, about 23:50 CET** (decision ids F, G and H of 2027-01-01, recorded on
  `claude/privacy-mail-text`): website monitoring as two monthly plans, 25 websites for 15 euros and 100 for 39, checked
  every 5 minutes, with nothing sold before the founder has seen the Terms text, the alert mails and the VAT question;
  speech to text at 0.05 euros once its review and the 15-minute recordings on the real server pass; the mail text on
  the Privacy page, and then the daily mail check.
- **Approved 2 January 00:03 CET ("yes"):** (1) same-day launches: a new tool goes on sale after every test has passed
  three times in a row and one real call has worked, and is hidden when the same test fails twice in a row. Builder on
  `claude/same-day-launch`, decision id B of 2027-01-02, superseding only the "first green week" part of
  DEC-20260812-A. The 15 waiting tools go on sale as they pass, after the review and the merge. (2) Looser notice
  wording in Privacy sections 4 and 9, without mailing customers: id A, in the Privacy pull request.
- **US recall tool:** its copy is lost at each update; builder on `claude/recall-copy-kept`.
- **Live:** 1544 (the US bank check passes its tests), 1546 (texts for repeated calls). **1545** (late calls, stalled
  payments) is live as beba5f12.
- **Builders running:** Privacy text; monthly plans 1524 and 1529; 1531 (refused at 28481ec0, being fixed); 1541
  (refused in round 3, being fixed; held for DQ-61); 1483 (one more site to skip, then a review of the change);
  `claude/lost-commit-wording` (a bundle must never say "not charged" when the outcome is unknown; payment path, so it
  needs a fresh review).
- **After 06:10 CET on 2 January:** confirm that the first mail-check run ended as switched off.

## Status 1 January 22:55

- **Live:** 1515 (page speed, 22:39 CET) and 1538 (daily mail check, 22:47 CET, main 8dda3422). Health, 290 tools and
  33 jobs checked; `mail-check-watch` shows not ok until its first hourly run.
- **Railway service `strale-mail-check` created 22:50 CET, switched off.** Dockerfile build, schedule `10 5,6,7 * * *`,
  restart never, watch paths, nine variables (`MAIL_CHECK_ENABLED` is `false`). Missing: `MAIL_CHECK_CLIENT_ID` and
  `MAIL_CHECK_KEY`. The key must not pass through a session: the founder types a long random one in Railway.
- **Before it is switched on:** new Privacy page text (asked 22:55 CET), the phone steps, and the by-hand
  checks in `docs/operations/daily-mail-check.md`. SPF, DKIM and DMARC records are in place; the headers of a
  recent mail are still to be read.
- **1544** has a GO and waits for its author to merge main, then a short confirmation read.

## Status 1 January 22:40

Newest first: where this section and an older one differ, this one is right.

- **Live since 22:05:** #1542 and #1540 (answers made of other people's posts are not kept; the Hacker News page says so
  since a website rebuild at 22:32). A changed limitation reaches the tool page only after the deploy AND a website rebuild
  (`web-daily-rebuild.yml`).
- **In the merge queue:** #1515 (page speed) at c20e96a0. After the deploy: compare `execution-failed` for
  `page-speed-test` with the 5 of 1 January before it, and look for `page-speed-address-mismatch` and
  `page-speed-browser-not-ended`. Then #1538 (daily mail check) at 36279b49, alone.
- **In review:** #1544 at 213f4e0e (input fields that allow two types; one would stop the installed LangChain and CrewAI
  packages from loading any Strale tool). It must be live before `us-bank-check` can pass its tests.

## Status 1 January 22:05

Newest first: where this section and an older one differ, this one is right.

- **Live since 20:45:** #1537, #1534 (/platforms and the Terms paragraph, checked and told), #1543 (setup runs for new
  tools need no tap, DEC-20270101-E), #1528 (upload a list; switched off in `apps/api/src/lib/lists/config.ts`).
- **Going live, one at a time:** #1542 (permissions in code), then #1540 (posts aren't kept; GO at 29a34445, needs main
  merged in again after #1542: only the generated inventory conflicts), then #1515 (page speed; GO at c20e96a0, its
  verify receipt is being written).
- **Railway, service `chromium`:** since 21:56 it has the start command `/bin/sh -c "ulimit -c 0 && exec ./start.sh"` (it
  had none). It started normally. Way back: clear the command and redeploy, but not while #1515 is live.
- **Last reviews:** #1538 (daily mail check) at 36279b49. After the merge: a Railway cron service, off; then the Privacy
  sentence and the phone steps to Petter.
- **Being built:** #1531 (speech to text: accept only formats whose completeness can be proved), #1541 (public posts:
  topics only), `claude/late-call-tests` (follow-up to #1528), `claude/schema-check-type-lists` (our scheduled test
  refuses inputs that allow two types, which holds back `us-bank-check`).
- **Hidden, in tests since 21:28:** official-economic-indicators, security-identifier-lookup, us-bank-check,
  uk-planning-constraints-check, us-medical-device-check, besides the four EU statistics tools and website-popularity. Look
  on 6, 7 and 8 January after 14:41. `us-carrier-check` waits until its source's terms page has been read in a browser.
- **Open questions to Petter, each asked once; don't repeat them:** website monitoring as monthly plans (21:33), speech
  to text on sale (18:47). Next, not asked: DQ-61 with DQ-60.

## Status 1 January 20:45

- **Rules:** Petter said yes to all nine standing permissions (DEC-20270101-A, `docs/strategy/2027-01-01-standing-permissions.md`).
  Nothing we build may depend on one Claude account (DEC-20270101-B). Daily mail check on our own server, at most €10 a
  month, drafts only (C). Public posts on open networks may be sold per call (D, #1537).
- **Live today, besides the list in the older sections:** #1516, #1517, #1518, #1519, #1520, #1522, #1523, #1525, #1526,
  #1527, #1530, #1532, #1533, #1535 (connector: no €2.00 maximum of its own any more), #1539 (listing texts).
- **In the merge queue:** #1537, then #1534 (exceptions list for platforms and the Terms paragraph). Both have GO. After the
  deploy: open /platforms and /terms, then tell Petter the address and the real count (50 tools, 79 of 90 bundles).
- **Railway:** `railway.json` is not read any more since 1 January. The same settings now sit in the service itself:
  Dockerfile, /health/ready, 300 seconds. Seen working on two deploys.
- **Open questions to Petter, each asked once; don't repeat them:** speech to text on sale at €0.05 per call; may setup runs
  for new tools (`onboard-capability.yml`) go ahead without their tap. Until the second is answered, start no such run:
  GitHub does not stop to ask.
- **Next questions, not asked yet:** DQ-61 and DQ-60 together (the tool for public posts, and what Hacker News' owner allows),
  after the second review of #1541. Then upload a list, monthly plans and website monitoring, tools waiting.
- **Being fixed or reviewed:** #1515 (page speed), #1528 (upload a list), #1531 (speech to text), #1538 (mail check, second
  security review), #1540 and #1541 (public posts), and a branch `claude/permissions-in-code` with loose ends after #1532.
- **Hidden, in their first tests:** four EU statistics tools and `website-popularity`; on sale 5 or 6 January at the earliest.

## Status 1 January 13:25

- **LIVE:** #1480, #1477, #1486, #1496, #1484 (main and production 4a0d0598). Since #1484 every failed call writes an
  `execution-failed` line with tool and category: read those, find the cause, tell Petter.
- **Waiting only for the merge call, in this order:** #1497 (connector help page), #1487, #1490, #1489, #1494, #1481,
  #1482. Then #1483 (after #1481, needs main), #1488 (needs main), #1491 (after #1489). #1493 needs Petter's yes.
- **Petter: no prompts to paste into ChatGPT or Google, ever. Use the signed-in connections.** ChatGPT: the shared
  Codex dispatcher session runs one question for us now and sends the answer here. Google: only through a route on
  Petter's computer that the wow-core master is testing; they have our brief. Claim neither's answer before it is here.
- **Claude connector:** Petter's page showed "Nothing submitted yet" on the account used today. Asked whether another
  account was used in December. Once #1497 is live, send short submit steps; submitting and terms are Petter's.
- **n8n verified our node** on 1 January (its own data: official, published).
- **Draft pull requests in work:** #1498 (weekly table, review round 2 next), #1499 (round 2 running), #1500 (fixes
  after a NO-GO; compliance titles split out and need Petter's yes), #1501 (company open jobs, needs Petter's yes).
  Branches: `claude/signup-source-word`, `claude/recover-key-page`, `claude/apify-first-five`,
  `claude/local-business-search`, `claude/open-data-tools`, `claude/n8n-page-templates`, `claude/n8n-node-1-1`.

## Status 1 January 12:50

- **#1480 is LIVE** (main and production 679b3f2f). Petter knows: US drug label on sale 4 January about 14:45,
  FDA safety 7 January about 14:45.
- **Waiting only for the merge call, in this order:** #1486 (must be live before 4 January 14:41), #1496, #1477,
  #1484, #1487, #1490, #1489, #1494, #1481, #1482. Then #1483 (after 1481, needs main), #1488 (after 1484),
  #1491 (after 1489). #1493 needs Petter's yes to five example texts.
- **#1477** is ready at 0d81b8ba: main merged in, delta review GO, find flow rerun, receipt filled in. After the
  merge: website rebuild, check the four tool pages, tell Petter.
- **Petter's new request (1 January 12:23):** one joint growth plan from Claude, ChatGPT and Google, and a faster
  pace with bolder scope. They have the brief for the other two and will paste their answers back. Claude's own parts are
  private files, not in this repository. Never say the others were asked before their answers are here.
- **Claude connector:** Petter was asked which status the directory page shows. Form texts are ready; the public help
  page is being corrected on `claude/connector-help-page`.
- **Building now, one draft pull request each, none approved for launch:** `claude/payers-by-source`,
  `claude/first-call-after-signup`, `claude/search-ready-pages`, `claude/apify-first-five`.

## Status 1 January 02:50

- **Both 1 January price changes are LIVE and checked.** #1495 and #1314 are merged (7821c15f). At 02:46 the
  directors' check cost EUR 0.60 in the API and in all seven bundles that contain it (sums no 166, uk 163, de 176,
  fr 166, at/es/gr 161); no bundle price changed; the website followed at 02:47. Petter and the wow-core master are
  told. Way back: branch `claude/officer-pep-price-back` (take in main first) and `STRALE_ACCOUNT_FREE_CALL_LIMIT=off`.
- **#1496** (one claim at a time, for monitor alerts AND for customers' job callbacks, an older fault live today):
  GO with nits, rounds 2, head 2ea11967. Waits for checks and then only for the merge call.
- #1314 is in, so #1477, #1480, #1483, #1485 and #1493 need main merged in (migration ledger). #1477 first.
- **#1473** (homepage) may go after Petter's answer on its two sentences.

## Status 1 January 02:30

- **PR 1495** is reviewed (GO with nits, rounds 1, recorded in its description) and green at 7045e5de. Its merge
  call waits for Petter's permission in the app. After it lands, queue 1314 again.
- **PR 1496** (draft, head c9e25b1b, based on 1495): one claim could take several monitor alerts and send only the
  first. Monitors are switched off, so no customer is affected. In review. Merge after 1495.

## Status 1 January 02:15

- Petter allowed the merge call of PR 1314 at 01:56, as one exact command for the rest of this session. It was
  queued, and the queue dropped it at 02:00: two tests in `apps/api/src/lib/monitors/trial.integration.test.ts`
  fail in the first hours of every month, for every pull request. The price change itself is fine.
- **PR 1495** makes those tests independent of the date (tests only, head 7045e5de, in review). Without it the
  queue should work again by itself at about 14:25 on 1 January.
- **Next:** queue 1314 again once 1495 is on main, or after 14:30 (a reminder is set for 14:32). Then the
  after-merge steps under 01:10.

## Status 1 January 01:10

- Free calls: live. At 01:02 an account call to `iban-validate` cost nothing and the count went from 300 to
  299. Resets 1 February 01:00 Stockholm time.
- **PR 1314 (EUR 0.25 to 0.60) is NOT live.** The app's permission check refused the merge at 01:03; it
  waits for Petter's OK. Head b1e8130d, GO recorded, checks green, no conflict. Live price is still EUR 0.25,
  while the pricing page announces EUR 0.60: customers pay less, never more. After the merge: read the live
  price and all seven bundle sums, run `web-daily-rebuild`, check both pages, tell Petter and the wow-core master.
- The daily AI limit was never raised. It is EUR 5 and nothing has to be put back.

## Status 31 December 22:15

- Petter, about 20:05: "Raise it until 01:00" (daily AI spending limit, EUR 5 to EUR 25). NOT done: the
  Railway call needs a tap in the app, and the card closed unanswered twice. The setting is
  `AI_DAILY_SPEND_CAP_CENTS` on the `strale` service (whole cents; unset means 500). If it was raised
  to 2500, set it back to 500 just after 01:00 on 1 January; a reminder is set for 01:02.
- PR 1314 (1 January price): head b1e8130d, GO recorded, checks green, no conflict. Merge after 01:00.
- Health checks 20:36 and 22:11: nothing new. Production is main at 0d533574.

# Status 31 December 18:15

- **Still open:** the question about the daily AI limit (08:35 below). `translate` has had no paid traffic since about 10:10, so it is less urgent.
- **#1494** (UK Filing History links, dabc6132): GO in round 1, green, receipt 0. It joins the list under 13:10 that waits only for the merge call. Petter has been told that nine fixes wait for an OK in the app.
- **`swedish-company-data` is off the list.** The daily quality job hid it at 15:29, because Bolagsverket refuses our requests. The website was rebuilt at 16:19 and says 23 countries. When the register answers again: relist this tool by hand, and the four Swedish bundles (`2026-12-24-pause-swedish-bundles.md`). The tool list is 290 long.
- **Homepage (#1473):** the approved sentence says 24 countries; it must follow the computed number. Hong Kong changes the number again on 4 January.
- **Small fix for later:** `apps/api/src/lib/activation-emails.ts:171` names `swedish-company-data` by hand.
- **`company-news`:** the live search could not be made from the cloud container; the connection is dropped every time. The stored example has no sentiment for any article. Ask Petter about the text on that basis and say what was not tested.
- **#1314 (1 January price):** still merges cleanly at 18:11.

# Status 31 December 13:10

- **The question about the daily AI limit is still open** (see 08:35 below). No answer from Petter since 04:54. It goes first; then the politically-exposed-person wording in `aml-risk-score`, then the questions already listed.
- **Waiting only for the merge call** (GO, green, receipt 0): #1489 (examples closed by default, errors without our settings, 05e6aa3d), #1487 (translate, 6f9ea174), #1490 (records of paid calls, money path, abd0c89c), #1486 (before 4 January 14:41), #1484, #1477, #1481, #1482. After those: #1483 after #1481, #1488 (18cf1c48) after #1484, #1491 (423f7d24) after #1489. #1490 conflicts with #1489 in `solution-executor.ts`; whichever is second takes in main and gets a short read of the difference.
- **#1477 before midnight makes #1314 conflict again** in the migration ledger. Prefer it after the 1 January start.
- **#1493** (examples for five compliance tools, block 0215, ff9a56b6): GO, green. Merges only after Petter's yes to the five texts, and after #1491.
- **#1494** (UK Filing History returned broken links, dabc6132): green, in review. After the deploy call the tool once for a large listed company and open one link.
- **Found:** `company-news` promises sentiment estimates, but its source call does not seem to return any. Confirm with one live search, then ask Petter about the text.

# Status 31 December 10:40

- **#1314 (1 January price) is ready again:** head b1e8130df8dab0be947a002ccfbf01e276b871d7 with main 0d533574 merged in, GO after a fresh read of the merge, receipt complete. If another startup block reaches main before midnight, the ledger conflicts again: take main in once more and have the difference read (reminder at 20:35). After the merge, read all seven bundle sums (no 166, uk 163, de 176, fr 166, at, es and gr 161), not only the price.
- **#1488:** round 2 ended with two medium findings and no high ones; the builder fixes them, no third round. Record the outcome when the fixes are in and green.
- **In review:** #1489 (published example answers closed by default, 3ce48b74) and #1490 (a buyer's text the database can't store, 5ae5a481, money path). **Being built:** stored examples in the public tool list, on top of #1489.
- **Bundle texts:** the list of old and new texts is corrected and ready to show Petter in its turn.

# Status 31 December 10:20

- **The question about the daily AI limit is still open** (see 08:35 below); the limit has not been changed.
- **Waiting only for the merge call, in this order:** #1487 (translate reads plain text, 6f9ea174; after the deploy make one real €0.05 call and tell Petter), #1486 (samples for the two US tools, 02f94957; live before 4 January 14:41), #1484, #1477, #1481, #1482, then #1483 after #1481. All have GO, green checks and receipt 0.
- **#1488** (says honestly whether a failed call can work later, e786f805, on top of #1484): review round 2 is running. After GO: record it, check the receipt, merge after #1484.
- **#1485** (bundles look for the name the register gave, a3a660e3): GO. With #1368 and #1370 it merges only after Petter's yes to the changed texts, and the list of texts is being corrected before they see it.
- **Being built from main:** `claude/public-examples-closed` (published example answers closed by default for tools that return fetched content; errors no longer name our settings) and `claude/storable-inputs` (a broken character in a buyer's text must not leave a paid sale unrecorded). The second is a money path: fresh review.
- **#1314 (1 January price)** still needs main merged in and a short review of the difference before midnight; the reminder is at 20:35.
- **Health check 10:10:** production is main (0d533574), 291 tools. A few more failed calls; #1484 will show the tool and the cause.

# Status 31 December 08:35

- **Open question to Petter, before all others:** may the daily AI spending limit (Railway variable `AI_DAILY_SPEND_CAP_CENTS` on the `strale` service, default 500) go to 2500 until 01:00 on 1 January? The alerts at 50% and 80% came this morning. At the limit every AI tool refuses calls until 01:00, uncharged. DEC-20261221-A says the number is Petter's. On yes: set it, check that `translate` answers, set it back just after 01:00, then propose a lasting limit.
- **Being built:** a fix for `translate`, where a few answers can't be read by our code (probably broken JSON around long text); four review points on #1485; the second batch on failed calls.
- **#1483 has GO at 70fbdb40, round 2**, receipt 0. It merges after #1481.
- **#1486** (x402 samples for the two US tools) is green and needs its review. Merge before 4 January 14:41.

# Status 31 December 08:20

- **Waiting only for the merge call (Petter can allow each):** #1477, #1481, #1482, and now #1484 (failed calls leave a log line with tool and cause; GO round 1 at 8adf8a88, receipt 0).
- **Do not run the real paid check for `search-and-read` until #1483 is settled.** Review round 1 found that listing would have made the check's whole answer public through `example-output`. Fixed at 70fbdb40 (ledger id M153, only a hash is stored); round 2 is running.
- **Bundles:** #1368 (b98a7367) and #1370 (490cdb77) have GO, round 2. The list of old and new texts is corrected; Petter sees it as question 4, then they can merge. #1485 (b8dcc911, block 0214, ledger id M152) makes `vendor-onboard` and `enhanced-due-diligence` screen the name in the register first; first review running, and Petter hears about the changed results in the same question.
- **Being built:** true x402 samples for the two US tools, before 4 January; a second batch on failed calls, stacked on #1484.
- **#1314 (1 January price)** already conflicts with main in the migration ledger. Take main in on the evening of 31 December, after #1477 if it has landed by then.
- **Health check 08:10:** nothing new. Mail sweep done: only sales pitches. The o11 draft is still unsent.

# Status 31 December 06:15

- **On sale by themselves, if their daily tests keep passing:** link checker 3 January, UK tenders and Hong Kong 4 January, all in the 14:41 listing run. #1316, #1369 and #1478 are live; Hong Kong was onboarded in backfill mode with discover off (run 52904956996) and its known answer passed. Petter has all these dates. Scheduled checks: 3 and 4 January, 14:55.
- **Reviewed, green, GO and receipt recorded, waiting only for the merge call:** #1481 (paid test run, c32f2e4f), #1477 (labels on four tools, 68067379), #1482 (follow-up to #1479, 94a0e1d2). The permission check refused all three; Petter can allow each one.
- **After #1481:** a mode `check` run for `iban-validate` must be refused with "Nothing was run". Confirm that Serper answers normally (a 401 or 403 during a check suspends every tool that needs it), then run `check` for `search-and-read` (at most three calls, about one cent each). Then #1483, its listing block, needs a fresh review; then give Petter a date.
- **After #1477:** website rebuild, live check, tell Petter. Then the builder of #1480 merges main and points it at main, second review round, merge before 14:41 on 4 January, and add a check for 7 January 14:55 (FDA safety search).
- **1 January price start, #1314:** it will conflict with #1477 in the migration ledger only. Take main in before midnight, have a fresh reviewer read the difference, check the receipt, and only then merge after 01:00.
- **#1368 and #1370 (bundles):** GO with notes in round 1; the builder is closing the last gap and correcting the customer texts. Next: a short second review, then show Petter old and new texts as a question of its own. Nothing merges before the answer.
- **Questions to Petter after the first three below:** (4) the bundle texts.

# Status 31 December 05:10

- **Live and hidden from customers:** #1338 (FDA safety search; its reviewed known answer passed live, run 52898239216) and #1334 (search-and-read; onboarded with discover off, run 52898491577, result "unverified" as expected: our own tests never spend money, so a paid tool has no test results yet).
- **FDA safety search:** 7 January is the earliest listing date and still holds. It needs #1480.
- **Search-and-read, next:** review and merge #1481 (it runs a hidden paid tool's reviewed answers for real, about one cent each), run that check, then a listing branch, then give Petter a date.
- **With their builders, merging main:** #1477 (labels), #1316 (UK tenders), then #1480; each needs a short review of the difference. #1482 (follow-up to #1479) is reviewed after it takes in main. #1369, #1478 (Hong Kong) and #1368, #1370 (bundles) are being fixed.

# Status 31 December 05:00

- **Live and checked on the real site:** #1475 (all 485 pages in the sitemap answer as Markdown), #1476 (two refused sign-ups in a row gave the normal error; no real sign-up made), #1479 (the page reader works on normal pages; no page with the fault was available to test on).
- **Reviewed, green, GO and receipt recorded, not merged yet:** #1338 (FDA safety search, e451d854; merge first, before 14:41 today), #1334 (search-and-read, b4fcc10a), #1316 (UK tenders, a3e856af), #1477 (personal-data labels, ca301c8d). #1477 conflicts with #1338 in the migration lists; #1334, #1316 and #1477 conflict with each other in the generated authority inventory. This session's permission check refuses some merge calls; Petter is then asked and can allow them. Don't look for another way in.
- **Onboarding step:** an existing hidden tool is mode `backfill` with discover **off** and fix **on**. Discovery replaces the reviewed known answer with a check that fields are present. `us-drug-label-lookup` had that fault; the reviewed answer is back and passed live (run 52896322820). The link checker kept its reviewed answer, because discovery failed there and then changes nothing.
- **Being fixed:** #1480 (listing of the two openFDA tools: NO-GO round 1, the ledger doesn't cover the code that writes); #1369 and #1478 (Hong Kong: the personal-data label must name both name and address. On 24 December Petter was told only about addresses, so tell him that names are covered too).
- **Listing dates told to Petter:** US drug labels 4 January at the earliest; FDA safety search 7 January if it is live and hidden before 14:41 today, otherwise 8 January. Both need #1480. Check that the hidden FDA row is `validating` or `probation` before #1480 merges.

# Status 31 December 04:20

- **Live and told to Petter:** the shipping cost tool is off sale (#1351); guessed addresses lead to the right page (#1474, checked 24 addresses and the API hints).
- **#1350 (US drug label):** merged, onboarded hidden at 04:11 with "verification passed". First test day is 31 December UTC, so it can be listed from 4 January at the earliest. It needs a listing block of its own (builder of #1338 works on that). Petter has not been given a date yet.
- **#1476** (sign-up): GO round 1 at 76dbd8c8; two sentences are being corrected. Then check the difference, merge, check live without a real sign-up, tell Petter.
- **#1475** (text pages): GO with small notes at 98335958; fixes under way, then a short second review.
- **#1477** (personal-data labels): GO round 1 at 906c0eea; the walk-through receipt is being added. Then merge, rebuild the website, check, tell Petter.
- **#1316** (UK tenders): GO round 1 at c76e3075; the advice "raise limit for more" at the maximum is being fixed. Then a short check, merge, onboard.
- **#1334** (search and read): NO-GO round 1, one page could make a whole call fail; being fixed, then round 2.
- **#1369** with `claude/hong-kong-launch`, **#1338**, **#1368/#1370**: with their builders.
- **#1473** (homepage questions): two sentences are not fully true and Petter must see corrections first: Sweden's lookup is down, so 23 countries work, not 24; and the highest-price limit is only required with an API key. Merge only after the 1 January check.
- **Before every merge:** `node .claude/skills/verify/scripts/flows.mjs check --pr <n>` must exit 0, as a step of its own. Receipt lines must not stand in a code fence.
- **Questions to Petter, one per message, in this order:** (1) asked, no answer yet: may the note "Offshore countries come from two lists" go on the AML Risk Score page? (2) the two homepage sentences. (3) the Security page says that personal data comes back only where a court or registry publishes it; news headlines, package authors and WHOIS answers can hold it too, so the sentence needs a correction from him.

# Status 31 December 03:15: what is being built now

The weekly usage reset at 03:00. Started at once, each by its own builder, all as drafts until reviewed:

- Four agent fixes (section 3): branches `claude/signup-attempts`, `claude/web-text-pages`, `claude/guessed-addresses`, `claude/homepage-questions` (the last one is merged only after the 1 January check).
- Approved tools (section 4): #1369 with a second branch `claude/hong-kong-launch`, #1316, #1350, then #1338, with a listing block on `claude/list-us-openfda-tools`, and #1334.
- Off sale and labels (section 4, questions 3 and 4): #1351, then `claude/personal-data-labels`.
- Bundle rule "Stop and charge nothing": on #1368 and #1370. Not merged before Petter has approved the changed customer texts.

The scheduled jobs of 03:03 to 03:24 are these; they don't need to run again. Next for each: a fresh read-only review, merge, check live, tell Petter.

# 1. Scheduled jobs that stop at the switch

| Job | When | Where it is written down |
|---|---|---|
| 1 January price start | 1 January 2027, 01:07, once | section 2 below. **Urgent** |
| The four fixes for agents | 31 December 2026, 03:03, once | section 3 below |
| Take the shipping cost tool off sale (#1351) | 31 December 2026, 03:21, once | section 4, question 3 |
| Personal-data label on four tools | 31 December 2026, 03:24, once | section 4, question 4 |
| Look at the EU parcel price table again | 5 January 2027, 09:12, once | section 4, question 3 |
| Strale daily run | every day 07:43 | `config/claude-routines.yaml`, entry `strale-daily-run` |
| Strale master health check | every two hours at :07 | `config/claude-routines.yaml`, entry `strale-master-health-check` |

The last two were compared with the live tasks on 30 December: schedule and prompt are the same as in the file.

**Known gap in the daily run:** as created it starts a fresh session that has neither the repository nor the mail connector, so it can't do its work. Create it so that its session has both, or let it wake the master.

If the switch happens before a one-time job has run, create it again on the new account with the prompt below, or do the steps by hand at that time.

# 2. 1 January price start (01:07 on 1 January 2027)

## What Petter decided

- 28 December, 10:45: "implement it from 1st jan. no need for the 30 days notice this time."
- 28 December, 10:51: "Keep 1 January"
- 28 December, 10:54: "skip the customer email. we can't send email for every little change. we should rather update our terms."

He typed these in the wow-core master session. Don't raise the date or a customer email again.

Two changes start on 1 January 2027 for every account:

1. Free tools with an API key: 300 free calls a month per account, then the tool's normal price.
2. `officer-pep-screen`: €0.60 per call, up from €0.25. Bundles that include it keep their price.

Already live since 28 December: Terms section 11, the notice on the pricing page (`apps/web/src/content/price-changes.ts`) and the code for the free-call limit (strale-io/strale#1333, `apps/api/src/lib/free-calls-start.ts`). The limit starts by itself. Petter was promised: "I'll put it live just after 01:00 on 1 January" and "I'll check both that night and tell you how it went."

## Steps

1. Check the lease. Check that nothing from Petter since 28 December says otherwise.
2. **Free calls.** Confirm that production `/health` has a commit that contains #1333. With an account key, call one free tool (free tools only, no paid call) and read `GET /v1/wallet/balance`: the limit must show 300 for the month, counting from zero on 1 January.
3. **`officer-pep-screen`.** Merge strale-io/strale#1314 (branch `claude/officer-pep-price-clean`), not before 01:00 on 1 January.
   - Head must be `b1e8130df8dab0be947a002ccfbf01e276b871d7` (31 December, main merged in), or a later head whose merge of main has been read: see the GO line in the PR. It is a draft on purpose.
   - A new head, red CI or a conflict: stop, fix, and get a fresh review before merging.
   - Mark it ready: `gh api -X POST repos/strale-io/strale/pulls/1314/ccr/ready_for_review`. Then queue it: `gh api -X PUT repos/strale-io/strale/pulls/1314/ccr/auto_merge -f merge_method=squash`.
   - If a permission check refuses the merge, stop and ask Petter. Don't work around it.
4. Wait until `/health` shows the merge commit. Then `GET https://api.strale.io/v1/capabilities/officer-pep-screen` must show `price_cents` 60.
5. Rebuild the website: `gh api -X POST repos/strale-io/strale/actions/workflows/web-daily-rebuild.yml/dispatches -f ref=main` (about two minutes). Check strale.io/pricing and strale.io/tools/officer-pep-screen: €0.60, and no page still says €0.25 for it.
6. Tell Petter in a few plain lines what went live and what was checked. Send one line to the wow-core master.

## Way back

- Price: branch `claude/officer-pep-price-back` (`b9efbb58178dfadf0d37370423ddf656b3ca73d3`) puts €0.25 back through startup migration block 0207/M147. Open a pull request from it and review it as usual.
- Free calls: the Railway variable `STRALE_ACCOUNT_FREE_CALL_LIMIT=off` on the `strale` service switches the limit off.

## Prompt of the scheduled task

> 1 January price start. Petter decided "implement it from 1st jan" and "Keep 1 January" (28 Dec, typed in the wow-core session, verified). (1) Free calls: confirm that 1333 is live and that an account call to a free tool shows the 300 limit counting from zero (free tool only). (2) officer-pep-screen 25 to 60 cents: merge PR 1314 now only if it has a valid GO at its current head, CI is green, it is mergeable, and nothing from Petter since says otherwise. Then check GET /v1/capabilities/officer-pep-screen shows price_cents 60, start web-daily-rebuild, and check the pricing page and the tool page. If a merge is refused by a permission check, stop and ask Petter. (3) Way back: branch claude/officer-pep-price-back and STRALE_ACCOUNT_FREE_CALL_LIMIT=off (Railway setting). (4) Tell Petter in a few lines what went live and what was checked, and send one line to the wow-core master session.

# 3. The four fixes for agents (start 03:03 on 31 December)

**Changed by Petter on 30 December, about 22:05:** "Put the first three fixes (agent sign-up, text versions of pages, redirects) live as soon as each is reviewed and tested, instead of waiting for 1 January. Keep the homepage text for after the price change." So fixes 1, 2 and 3 are each merged as soon as their own review and checks pass, without waiting for one another. Fix 4 waits until the 1 January price changes have started and been checked. This replaces the 1 January date below, also in the prompt.

## What Petter approved

- 30 December, about 00:42: "Build the four fixes"
- 30 December, about 00:50, to "Can I use this wording and make the UK swap?": "yes"

He was told: building starts on 31 December at 03:20 (when the weekly usage resets), the fixes go live from 1 January after the price changes, each is tested on the live site and he hears how it went. If a homepage sentence has to change, he sees the new version before it goes live.

**Not approved:** the AX Check scan (it makes a public report), agent tests that cost money, any package release.

Nothing is built yet.

## The work

One worktree, one draft pull request and one fresh read-only reviewer per fix. Named tests, preflight, and a run on a local copy (`docs/VERIFY.md`) before each is marked ready.

**Fix 1. Signing up from an agent.** `POST /v1/signup` (`apps/api/src/app.ts`, about line 597) allows one attempt a day per address, and the limiter counts before the handler runs, so a mistyped request uses up the day. Wanted: still one new account a day per address, with a separate limit on attempts. Keep it failing closed. Handler: `agentSignupHandler` in `apps/api/src/routes/auth.ts`. Limiter: `apps/api/src/lib/db-rate-limit.ts`. Tests nearby: `account-lifecycle.integration.test.ts`, `do.core.test.ts`. Treat it as abuse-sensitive in review.

**Fix 2. Text versions of the website pages.** Serve every page as Markdown at its address plus `.md` (homepage at `/index.md`) and for `Accept: text/markdown`. Today both give HTML or a 404. The site is static Astro on Cloudflare Pages (`build.format: "file"`), so make them at build time, for all pages, from the page itself. Mention them in `apps/web/src/pages/llms.txt.ts`. The API's `/openapi.json` already answers `Accept: text/markdown`.

**Fix 3. Guessed addresses.** Redirect (301) to the closest real page in `apps/web/public/_redirects`, with tests in `apps/web/test/redirects.test.ts`. These gave a 404 on 30 December: `/docs/quickstart`, `/quickstart`, `/docs/getting-started`, `/docs/authentication`, `/docs/errors`, `/docs/pricing`, `/docs/python`, `/docs/cli`, `/connect`, `/mcp`, `/agents`, `/x402`, `/api`, `/faq`, `/kyb`, `/login`, `/dashboard`, `/blog`, `/changelog`, `/status`, `/skill`, `/SKILL.md`, `/skill.md`, `/llms-full.txt`, `/docs/llms.txt`, `/.well-known/llms.txt`. In the API, `app.notFound` (`apps/api/src/app.ts`, about line 248) says only that no route matches: add a next step, with a hint for guessed routes such as `/v1/tools`, `/v1/capability` and `/v1/execute`. `GET /v1/capabilities/<typo>` lacks the "did you mean" answer that `POST /v1/do` has. A missing page keeps status 404.

**Fix 4. Homepage questions and answers, and the UK swap.** Page: `apps/web/src/pages/index.astro`. Every number is computed at build time, never typed. Reuse the question markup of `apps/web/src/pages/pricing.astro` (about lines 178 to 190). Copy rules: `docs/company/VOICE.md`, `docs/programs/brand-website/MESSAGING-LEVELS.md`, `SITE-STRUCTURE.md`.

The approved wording. The numbers are those of 30 December:

1. **What is Strale?** A library of tools your AI agent can use and pay for per call. You connect once instead of opening an account with each provider.
2. **What can my agent do with it?** Search and read the web, read documents, check VAT numbers, IBANs and email addresses, look up companies in 24 countries, screen against sanctions lists, and check websites and domains. There are 292 tools today.
3. **What does it cost?** Paid tools cost from €0.02 to €2.50 per call. There is no subscription, and a failed call to a tool costs nothing.
4. **Can I try it for free?** Yes. 11 tools are free for up to 300 calls a month, with no account. New accounts can start with €2.00 in trial credit, and no card is needed.
5. **How do I connect my agent?** Use MCP with Claude, Cursor or any other MCP client, call the REST API, or install the TypeScript or Python package.
6. **Can my agent sign up on its own?** Yes. It can create an account with your email address and gets a key straight away. With a crypto wallet it can also pay per call on most tools, with no account.
7. **Where does the data come from?** Each tool page names its source. Company records come from official registers wherever we can get them.
8. **How do I keep spending under control?** You set the highest price you'll pay on every call. A tool that costs more is refused before it runs.

Check every sentence against the code before the merge. Done so far: answer 6 holds through `POST /v1/auth/register` (the key is in the 201 answer, no free call first). `/v1/signup` needs one completed free call in the last seven days, so link the answer to the `/signup` page, not to that route. Still to check: answer 7 against DEC-20261023-B.

The swap: in `apps/web/src/components/SwitchboardHero.astro` (about line 25) the top spot shows "Swedish companies" (`swedish-company-data`). While the Swedish lookup is down it becomes "UK companies" (`uk-company-data`, source Companies House, with that tool's own input and fields). Leave a note in the code to restore it.

## Prompt of the scheduled task

> Petter said "Build the four fixes" on 30 Dec, and "yes" the same night to the homepage wording and to showing UK instead of Swedish companies in the top spot. Approved wording and details: section 3 of handoff/_general/from-code/2026-12-30-strale-master-takeover-next-account.md. Check that the weekly usage has reset, then build in separate worktrees from origin/main: (1) /v1/signup: failed attempts must not use up the day's one sign-up; still one new account a day per address, with a separate limit on attempts; (2) text (.md) versions of all website pages, also for Accept: text/markdown; (3) redirects for guessed addresses, and a next step in the API's 404 answer; (4) the homepage questions and answers in the approved wording, numbers computed at build time, plus the UK swap while the Swedish lookup is down (note to restore it). Check every sentence against the code first (for example: does /v1/signup need a free call before it gives a key?); if a sentence has to change, show Petter the new version before it goes live. Each: named tests, preflight, verify on a running copy, draft PR, fresh read-only reviewer, then merge. Put them live from 1 January, after the price changes have started and been checked. Not approved: the AX Check scan (public report), agent tests that cost money, any package release. Afterwards check each fix live as an agent would and tell Petter in a few plain lines.

(The live task points to a file in the old session for the wording and to its task list for the details. Both are in this section.)

# 4. Waiting for Petter's answer

Silence is not a yes. Don't repeat these in full.

**How to ask (Petter, 30 December, about 22:05):** "Then ask me the open questions from 24 December one at a time, most valuable first, each with your recommendation. Ask separately about anything that costs money or means accepting terms." One question per message; the next one when the last is answered. Asked first: search-and-read (#1334), about 22:10, with these parts named: on sale at €0.15, may read pages that a search picked (new under DEC-20261023-A, so it needs a decision entry), personal-data label.

- **A.** There is no pause on new tools. Petter wants new tools to keep coming, with onboarding as automatic as possible and little upkeep (30 December, evening). A pause was in the plan for about an hour that day and was a misunderstanding. New tools follow DEC-20261223-A as before. The six-week test he was asked about is on hold until he has looked at it again; the plan for it is in his chat with the old master and, at his request, not in this repository. He also asked for research on companies that sell data and how they reach customers; that is private too.
- **Approved 30 December ~18:47 ("Launch the five tools"):** Hong Kong companies (#1369, €0.05), UK tenders (#1316, €0.05), US drug labels (#1350, €0.04) and US food and drug safety (#1338, €0.05), these four with the personal-data label (#1338's manifest still says `false`: change it before the merge), and broken-link-check (#1329, €0.05). For the four: merge `main` in, fresh review, merge; #1350 before #1338. Then run the `onboard-capability` workflow. A new tool is first tested hidden and goes on sale after its first green week (40 results on five days, DEC-20260812-A), counted from onboarding. Hourly-tested tools (`cost_class: free_unlimited`) are then listed by the daily job; `free_quota` tools (#1350, #1338) can't reach 40 results a week and need a listing block like 0191. Tell Petter when each one is on sale and what a live call showed.
  - broken-link-check: #1329, #1466 and the fix #1467 are live (19:42 Stockholm, 30 December), onboarded hidden at 19:15. Its first scheduled tests failed before the fix (two seen: dependency health 19:18, known answer 19:36). Since the fix, known answer (20:37), schema, edge case and negative passed; dependency health is due about 21:20 (same page as the known answer; Railway logs, `@capability_slug="broken-link-check"`). Listing date if the tests stay green: Sunday 3 January at the daily promotion job, 14:41 Stockholm (13:41 UTC on 28, 29 and 30 December; deploys do not move it). Test days are UTC days, so a tool onboarded on 31 December reaches five on 4 January. After the listing: `npm run tool:verify-live -- broken-link-check`, website rebuild, tell Petter. Background: `2026-12-30-broken-link-live-server.md`.
  - Before the other four are merged: run each one's known answer in a process with `getRequestListener` from `@hono/node-server` loaded.
- **Approved 30 December ~22:13 ("Sell search-and-read"):** search-and-read (#1334) on sale at €0.15 per call; an exception to the data rules so that it can read public pages the search picks, within the limits in the pull request; the personal-data label. Left to do, from 03:05 on 31 December: merge `main` in, a new decision entry for the exception to DEC-20261023-A, the terms check from pending to recorded, an entry in `APPROVED_CALLER_PAGE_TOOLS`, fresh review, merge, onboard hidden. It is a `paid_prepaid` tool, which the daily job never lists by itself: it needs a listing block after its hidden tests pass (precedent 0177).
- **Approved 30 December ~22:20 ("Stop and charge nothing"):** when a register gives no company name, a company bundle stops at the register step and charges nothing; the customer still gets what the register returned and the reason (48 bundles). To build on #1370, stacked on #1368, from 03:18 on 31 December. He was told that he sees the changed customer texts of #1368 (old beside new, with the three UK descriptions) before anything goes live: don't merge before he has approved those.
- **B.** "Should I turn the Estonian import alarm back on, and then refresh the saved test answers for the eight tools on the live system?" On yes: merge strale-io/strale#1424 (`edfeda2b05ba49c7a9cd209697bc864c383cc81f`, GO, rounds 2; a permission check refused the merge on 26 December, so it needs his yes by name), then run the `onboard-capability` workflow once on `main` with mode `backfill`, discover off, fix on (corrected 2 January: this keeps the reviewed answers), slugs `port-lookup,shipping-track,company-id-detect,marketplace-fee-calculate,country-trade-data,timezone-lookup,swift-message-parse,website-carbon-estimate`. No deploys during that run.
- **C.** Asked 24 December, none approved. The recommendation is yes to each unless noted:
  - **question 3, shipping cost tool (#1351). Answered 30 December ~22:30:** "do a screen first to see if we can find alternative sources. if not, take it off." Screened the same evening. Best candidate: the European Commission's yearly table of parcel prices (Regulation 2018/644; JSON at `https://postal-statistics.ec.europa.eu/parcel/tariff/export/{from}/{to}/{category}?exercise=2026`, categories j, k, l = 1, 2, 5 kg standard and m, n, o = 1, 2, 5 kg tracked). It covers EU and EEA routes up to 5 kg, with no express and hardly any worldwide. Not yet checked: which carriers it lists and whether the reuse licence covers it, since its server is down over the holidays (notice: 23 December to 4 January). Not usable: the UPS interface (its agreement bars passing rates on), EasyPost (bars resale and use for third parties), DHL Germany's price pages (no reproduction without consent). Not readable: PostNord's price lists (403, don't retry) and the terms of the DHL Express interface. Re-check scheduled for 5 January 09:12. **Approved 30 December ("yes", to "Should I take the shipping cost tool off sale while I check and rebuild it?"):** take it off sale now, through #1351: merge main in, record his exact words under `docs/strategy/` and in the DEACTIVATED entry, fresh review, merge, check that the tool answers 404, rebuild the website. He was told that work starts after 03:00 on 31 December.
  - **question 4, personal-data label. Answered 31 December ~00:35, his words: "Mark all four". Asked:** "Should I mark these four tools as handling personal data?" The four: `company-news`, `lei-lookup`, `npm-package-info`, `pypi-package-info` (their manifests say `processes_personal_data: false`; the receipt repeats that). He was told: new receipts say yes and name the kind of data, prices and answers stay the same, no cost, a fresh review first. A labelled tool loses its sample request in the x402 listings (`inputPrivacyFailure` in `apps/api/src/lib/x402-discovery-metadata.ts`), so add a safe sample for each to `REVIEWED_PUBLIC_INPUT_EXAMPLES`, as promised.
  - refund unused paid balance when an account closes, if asked within 60 days
  - a monthly test of paid tools nobody has used, at most €25 a month
  - merge the EU trademark tool, still off sale (#1366), then his setup of the GitHub environment `euipo-sandbox`
  - an own stablecoin tool (€0.02), off sale until the source agrees in writing
  - let the email check read one policy file (#1346)
  - accept the GLEIF/SWIFT bank file licence (#1347) and the DB-IP Lite licence
  - Belgian bank names now, Austrian after asking the central bank (#1358)
  - a backup source for sanctions checks, built but switched off
  - keep SpamCop in the email check
  - news tools: headlines, short snippets and links, never article text
  - **question 5, privacy documents (#1471).** Where the screening supplier processes data, on the Privacy page and in two assessments under `docs/dpia/`. Answered 31 December: "Correct all of them". Review then found "names the source of each match" untrue for PEP matches, so section 4 of both assessments now reads: "Dilisense, a Swiss company, processes the data in the EU, in Frankfurt, Germany." Answered the same night: "Use the new sentence". Merged and read on the live page 31 December 01:52; he has been told. Style he asked for: nothing that sounds internal.
  - **question 6, asked 31 December ~01:45, not answered yet:** add this limitation to `aml-risk-score` (this wording, not the longer one in #1269). Title: "Offshore countries come from two lists". Text: "A country adds 10 points if it is on the EU's list of non-cooperative tax jurisdictions or on Strale's own list of 13 offshore financial centres. The answer says which list was used." Scores and price stay the same. On yes: manifest plus a startup block (as 0169), review, website rebuild, check the page, tell him.
  - one real test of the US company lookup, about $2
- **D.** Later, each with old and new wording shown: #1368 with #1370, #1365 with #1367, #1371, #1324.
- **Only he can do:** the GitHub launch approval for the finished tools of #1301, #1300, #1289, #1317 and #1292; the Bolagsverket form or call (closed 31 December; don't nag); the data agreement with the compliance-data supplier; sending the drafts in his Outlook.

# 5. Promised to Petter, not done yet

- Report after the 1 January start, and after each of the four fixes.
- A draft request to technology lawyers about two data questions. He decides whether it goes out.
- `web-extract`: calls failed because the page service answered HTTP 400 before the page was read. Told on 30 December. Find out why, fix it after 31 December, tell him.
- Before every price rise or smaller free allowance: a row on the pricing page first (Terms section 11).
- Relist the academic paper search when its key is in place: he makes the final sign-up click in January.
- Relist the Swedish bundles when Bolagsverket answers us again: `2026-12-24-pause-swedish-bundles.md`.
- Ask before releasing the remaining client packages, as one question.
- Test composio-strale 0.2.0 and update the help page (#1296) the day it is on PyPI.

# 6. Open pull requests of the Strale master

Approved for launch, need `main` merged in and a new review: #1369 `711b326c`, #1316 `9f34251c`, #1350 `74c6ad4e`, #1338 `90406096`. Reviewed, waiting for an answer in section 4: #1314 (1 January), #1424, #1366 `81e29680`, #1368 `dc05cd24`, #1370 `56ee26f9`, #1365 `2784c79a`, #1367 `fe3cb82f`, #1334 `4688f2dc`, #1346 `b59d95d5`, #1347 `60b6c505`, #1358 `4b607682`, #1351 `d8e00e7e`, #1324 `5468fd29`. Not ready: #1371 `cec05762` (first review NO-GO). Documents only: #1274, #1344.

`main` has moved since most of these were reviewed. Merge `main` in and get a fresh review of the difference before asking for a merge. Known overlaps: #1324 with #1388, #1437 and #1461; #1368 and #1370 with #1437, #1448 and #1462; #1365 and #1367 with #1427 and #1430; #1351 with #1415 and #1431.

Unfinished work, kept as a backup only: branch `claude/guaranteed-fields-15` (part of a batch of 15 tools whose promised fields are sometimes missing). No pull request.

Leave alone: other sessions' pull requests, #1155, #730, the `google/*` branches and the `claude/project-thread-*` branches. The last group makes `npm run handoff:check` fail; they belong to another project of Petter's.

# 7. After the usage reset on 31 December, 03:00

1. The four fixes (section 3).
2. Log the tool name and the kind of failure on failed calls, with no customer data. Today a failure in the log can't be tied to a tool.
3. `web-extract` and HTTP 400 from the page service. Also: when many pages arrive at once, the page converter refuses at once with "busy" and the caller gets a server error. Wait briefly instead.
4. Belgian register supplier: its free allowance changes on 1 February. `quota_cap` for `belgian-company-data` becomes 5,000 a month before then.
5. Small fixes: `GET /v1/transactions/{id}` with an id that isn't a UUID answers 500, should be 404 or 400; the daily failure report is logged as a failed job because it returns a field called `failed` (`apps/api/src/lib/failure-digest.ts`); the Estonian role code `DOKH` is unknown to us; keep the US recall copy when the server restarts; Latvian lookup sometimes says "not found" wrongly; stop the daily test of `danish-company-data`, which is off sale.
6. Move off the Browserless image. Repair the four bundles with wrong inputs (#1331).

# 8. Waiting for others

viaSocket 5 January. FlyMy, Orthogonal and Apify 8 January. Composio form 9 January. Japan's tax agency 12 January. OpenRegister 15 January. mcp.so about 20 January. growthepie and Access2Markets 22 January. EUIPO 25 January. HMRC 1 February. Bolagsverket: no date.

# 9. Known noise in the health check

Not new faults: failing tests for `company-id-detect`, `marketplace-fee-calculate`, `shipping-track`, `port-lookup` and the Croatian lookup (old saved answers, question B); `danish-company-data`; one false "not found" in the Latvian lookup; `slovak-company-data` now and then (the register allows 60 requests a minute); `job-coordinator-job-reported-failure` for `failure-digest` once a day; two to four `process.unhandled_rejection` TimeoutErrors in two hours; `swedish-company-data`; 503 from `/v1/web3-assurance*` (switched off on purpose).
