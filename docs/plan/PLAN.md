# Strale plan

The one plan. It answers four questions: what is being done, what comes next, what waits on the founder, and what is parked. The long tail is in [BACKLOG.md](BACKLOG.md), so nothing found is lost. Program files under `docs/programs/` hold the detail of long work; they are records, not a second plan. Mail follow-ups live in `docs/company/OUTBOX.yaml` and routine work in `docs/company/RECURRING.yaml`.

Outcome: the first revenue bar in `docs/company/GOALS.md` held two weeks running, counted in cash (DEC-20261220-A)
Outcome date: 2027-01-31
As of: 2027-01-02. Last checked against code and production: 2027-01-02
Moat: not found yet; the candidate is official-source company and compliance data (DEC-20261023-B), together with a broad library that keeps growing at low cost
Distribution: agents that pay per call over x402, wallet users through MCP and the packages, and platforms that resell Strale's tools to their own users

Rules: only the master session edits this file, in a state PR. No revenue figures, no partner terms and no private research: the repository is public. An item is done with evidence, never by intention. Finished rows move to BACKLOG.md weekly.

**The full list.** On 2 January the open work of the earlier sessions was collected and checked: 380 items, each with one place. That list holds private research, so it is kept outside this repository, on the private bus in the channel `strale-plans`. Read it before choosing new work. This file carries its public part.

**The direction (DEC-20270102-L, [how we work](../company/HOW-WE-WORK.md)).** A large library, sold in more and more places, is the strategy: nobody knows where demand will come from. What is finished goes on sale at once. Agents find new tools, new channels and faults on their own. Wrong answers and wrong charges are still fixed first.

**The order.** Three tracks run side by side, and none waits for another: put finished work on sale, open more channels, and build the agents that keep both going (P-042, P-050, P-051).

**The bar for new items.** Something enters this file ahead of the queue only if it charges wrongly, gives a wrong compliance answer, leaks data or takes the service down. Everything else goes to BACKLOG.md first. New tools, channels and fixes that the routines find need no row before they start.

**What we keep.** A tool, page or offer that costs next to nothing to keep stays up, whether or not it has sold. Weak ones get a better text or another channel. A tool comes off sale only when its answers are wrong or it stops working, when its source forbids the use, or when a call costs us more than its price and the price cannot be raised.

## Milestones

| Id | Date | What is true |
|---|---|---|
| M1 | 2027-01-04 | Everything the founder approved on 2 January is live: five tools, the list page, the website texts, the source stops, and our own public pages corrected |
| M2 | 2027-01-10 | Everything already built is on sale; a tool goes on sale the day it passes; agents hand out work, find new tools and fix faults every day; the first round of listings that need a person is submitted |
| M3 | 2027-01-31 | New platforms and the referral offer are live; answers sold on every payment route are checked; the price changes of 1 February are ready |

## Items

Ids continue from the earlier plan. Rows that finished since 23 December are in BACKLOG.md.

| Id | Class | Milestone | Owner | Item | Done when | Status |
|---|---|---|---|---|---|---|
| P-030 | launch-blocker | M1 | fleet | A lost database connection no longer stops the API | live, and the error rate is unchanged | in-progress #1565 |
| P-031 | launch-blocker | M1 | fleet | Sources: Hacker News search off sale, five website endings stopped without charge, the Brazilian lookup back (DEC-20270102-D, DEC-20270102-G, DEC-20270102-H) | a stopped lookup costs nothing and the Brazilian one answers, both seen from outside | open |
| P-032 | soon-after | M1 | fleet | Five approved tools: local businesses, open jobs, free images, topic interest, public posts (DEC-20270102-E, DEC-20270102-F) | each is on sale and answers a live call | in-progress #1541 |
| P-033 | soon-after | M1 | fleet | The page where a customer uploads a list (DEC-20270102-J) | live, used once from start to finish, and the founder has seen it | open |
| P-034 | soon-after | M1 | fleet | Approved website texts: homepage questions, search titles, five example answers, where sign-ups come from (DEC-20270102-I) | live | in-progress #1473 |
| P-035 | soon-after | M1 | fleet | Our own public pages and install links corrected, with examples for x402 buyers | no page of ours carries an old address or count | open |
| P-020 | launch-blocker | M1 | fleet | Same-day launch: a tool goes on sale the day it passes its tests | one new tool launched that way | in-progress #1549 |
| P-036 | soon-after | M2 | fleet | The n8n page with three ready workflows, then a new node version | page live; the new version installs in a clean n8n | in-progress #1509 |
| P-037 | soon-after | M2 | fleet | Speech to text | on sale; two real recordings come back right | in-progress #1531 |
| P-038 | soon-after | M2 | founder | Monthly plans for website care. The Terms text, the alert mails and the VAT question go to the founder before any sale | the founder's answer, then live or dropped | in-progress #1524 |
| P-039 | launch-blocker | M2 | fleet | Company checks: no charge without a company record, and names compared with the company asked for | live; each case seen from outside | in-progress #1485 |
| P-040 | soon-after | M2 | fleet | Product recall texts survive a restart | live after one deploy | in-progress #1550 |
| P-008 | soon-after | M2 | founder | Release the new composio-strale. PyPI still has 0.1.6 | new version on PyPI, tested as a stranger would install it | open |
| P-012 | soon-after | M2 | fleet | Every finished tool goes on sale as soon as P-020 is live and it passes; none waits for a date | none waits without a fault that is being fixed | in-progress |
| P-014 | soon-after | M2 | fleet | The weekly readings: revenue, free callers, budget, failed calls, and buyers by source (with P-007 and P-016) | every weekly row in RECURRING.yaml is current | open |
| P-015 | soon-after | M2 | fleet | Resellers and platforms: draft each reply the same day, chase on the dates in OUTBOX.yaml | each platform is live, declined or closed | open |
| P-024 | soon-after | M2 | founder | Listings that need a person, done by the founder's browser agent with prepared prompts: first round Claude's connector directory, Zapier, Apify, Cursor, Cline and Context7 | each submitted, or dropped | in-progress |
| P-041 | soon-after | M2 | fleet | The daily mail check | it runs for three mornings; drafts only, nothing sent | open |
| P-042 | soon-after | M2 | fleet | The driver: every hour it reads the plan, starts the next work, restarts what has stalled and finishes merges after review. An alarm goes off if it goes quiet | one week without work standing still | open |
| P-050 | soon-after | M2 | fleet | The scout: every day it reads what sells on other marketplaces and what our own customers searched for without finding, checks the source's terms, and builds the next tools | new tools go on sale each week without the founder asking for them | open |
| P-051 | soon-after | M2 | fleet | The fixer: every day it reads failed calls, wrong answers and alarms, finds the cause and ships the fix after review | each new fault has a fix or a reason within a day | open |
| P-043 | soon-after | M3 | fleet | New platforms, listed right away and told the same day (DEC-20270102-N): Gemini CLI, Vercel's AI SDK registry, x402.org, gold-402 and Dify | each submitted, and Petter told the same day | open |
| P-044 | soon-after | M3 | fleet | Lists of 50 in one call | live on both payment routes | open |
| P-045 | soon-after | M3 | fleet | Rewards for people who bring buyers, inside the founder's limits | the founder has read the offer; live | open |
| P-046 | soon-after | M3 | fleet | New bundles from tools we already have | three on sale with a real answer each | open |
| P-025 | soon-after | M3 | fleet | Make supplier and invoice checks easy to find in our own search | "verify a supplier before paying" returns the right tools; in the search tests | open |
| P-047 | soon-after | M3 | fleet | Comparison pages and country guides, in small batches | live, and the next batch has started | open |
| P-023 | soon-after | M3 | founder | Release the other packages in one batch, without the old texts and the old default limit | published and tested; listings match | open |
| P-048 | launch-blocker | M3 | fleet | The four announced price rises, and the monthly allowance at the Belgian register | live on 1 February, neither earlier nor later | open |
| P-049 | launch-blocker | M1 | fleet | A bundle asked only for its price (`dry_run`) must not run or charge; the bundle route ignored it | a price request on a live bundle leaves the balance unchanged | in-progress |
| P-022 | soon-after | M2 | fleet | Refund at account closure: the closing answer says what the Terms promise (DEC-20270102-K) | a closed test account gets its balance, the last day to ask and the address | open |
| P-026 | soon-after | M3 | fleet | Reference answers for sanctions and PEP screening | a dated test set with its result on file | open |
| P-003 | soon-after | M3 | founder | Data agreement with the compliance-data supplier. Written permission covers us until it is signed | the founder has decided | open |
| P-021 | soon-after | M3 | fleet | Monitors paid per run: put on sale when the tests and the review pass | on sale, and one paid run seen from outside | open |

## Waiting on the founder

Ordered by what matters most. Codes come last.

1. Give the prepared prompts to the browser agent, one at a time. The Swedish register's fault report comes first, then the mail check. (P-024, P-041)
2. Send the drafts in Outlook when they are ready. (P-015, P-031)
3. Read the Terms text, the alert mails and the VAT question for the monthly plans. Drafts come first. (P-038)
4. Read the new texts for the company checks, old beside new. (P-039)
5. Start the package releases from written steps. (P-008, P-023, P-036)
6. Decide on the data agreement. Not urgent. (P-003)

Smaller questions that can wait are listed in BACKLOG.md.
