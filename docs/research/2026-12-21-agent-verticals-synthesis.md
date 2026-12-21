---
doc_type: research
type: product
topic: agent-verticals-synthesis
question: Taking the sector screen, the four sector deep dives and the retail shortlist together, what are the at most eight tools Strale should build for AI agents next, and what does each need from Petter?
date: 2026-12-21
status: current
sources:
  - docs/research/2026-12-21-agentic-commerce-synthesis.md
  - docs/research/2026-12-21-agent-verticals-screen.md
  - docs/research/2026-12-21-agent-verticals-procurement.md
  - docs/research/2026-12-21-agent-verticals-agent-buying.md
  - docs/research/2026-12-21-agent-verticals-trade.md
  - docs/research/2026-12-21-agent-verticals-tenders.md
  - docs/research/2026-12-21-agentic-commerce-standards.md
  - docs/research/2026-12-21-agentic-commerce-rules.md
  - docs/research/2026-12-21-agentic-commerce-merchant.md
  - docs/research/2026-12-21-agentic-commerce-buyer-agent.md
  - docs/research/2026-12-21-agentic-commerce-trust.md
  - docs/research/2026-12-21-agentic-commerce-market.md
  - https://api.strale.io/v1/capabilities
  - https://api.strale.io/v1/solutions
  - https://mobile.fmcsa.dot.gov/QCDevsite/docs/qcApi
---

# Agent verticals: one shortlist

Track T3 of `docs/programs/agent-verticals/`, merged with track T2 of
`docs/programs/agentic-commerce/`. Research is evidence, not a decision.

## For Petter

**What to do next, in order:**

1. **Make the supplier checks easier to find.** Strale already sells
   supplier and invoice checks per country, but an agent searching "verify
   supplier before payment" may not find them. No build, no cost; I can do it.
2. **US carrier check.** A freight broker's agent enters a trucking company's
   number and gets back, from the US government register, whether it exists,
   is active and may haul. A January rule and a May Supreme Court case make
   brokers want proof they checked. €0.05 a call. First I must read the
   government's terms of use.
3. **Weekly supplier re-check.** Strale re-checks each supplier's VAT number,
   company status and insolvency every week and reports only changes. About
   €0.30–€0.75 per supplier per run, with a spending cap.
4. **"Who really runs this shop?"** From a web address, find the legal company
   in the official register and check its VAT number and domain age. Nobody
   we found does this from official registers. €0.15–€0.50.
5. **MCP server change monitor.** A few cents a run: tells a team when a tool
   server they approved changes.
6. **Tender winner check.** About €0.50: is the company that won a public
   contract real and solvent?
7. **Product feed check** for shops selling through AI assistants.

There are seven, not eight. Three ideas tied for eighth place and each has a
blocker, so none is listed.

**Honest caveat:** no one has shown us an agent paying for any of these yet.
Agent shopping made under 1% of Black Friday orders. Each item has a free
test, so we learn before we build.

**Needs your decision:**

- **Build items 2 to 4 and 6 before a buyer appears?** They are company data,
  which your 20 December decision holds until a buyer appears. My
  recommendation: keep that order, run their free tests now, and allow only
  the US carrier check (small, €0.05) once its test passes.
- **Prices above €1:** sixteen ideas in the lanes, listed below. None is
  on the shortlist.
- **Sites to block:** amazon.com, Ticketmaster and equasis.org. Only you can
  add them.
- **Accounts in your name, optional:** an HMRC developer account (UK EORI
  checks), a Login.gov key for the US carrier API, SAM.gov (not recommended).
- **Compliance gate:** every sanctions or screening part (items 3, 4 and 6),
  a wallet sanctions check, the agent operator check, the merchant trust
  bundle, the seller traceability bundle, the shop compliance audits, and the
  Russian-ownership, bidder-exclusion and trade-counterparty screens.

**What I can do without you:** item 1, the free tests for items 1, 5, 6 and
7 (items 2 and 4 need you to open two pages or name ten shops; item 3's test
needs the master session's check), reading the US and EU terms, and building items 5 and 7 once their tests pass. Both
come after the failed-call fixes and web-tool monitors.

## How this list was made

Four sector deep dives (procurement, agents buying from agents, trade and
logistics, public tenders) followed an 18-sector screen. The six commerce
lanes were merged in `2026-12-21-agentic-commerce-synthesis.md`. Every
candidate is scored on the same seven columns as that file (demand, fit,
data lane, build size, price, recurring, defensibility; 0–3 each, out of 21).
The scale is defined there. Data lane is scored strictly: if a source the
tool needs has terms nobody has read, it scores 1, whatever the source is.

Four rules shape the list:

- **Wholly gated items are not ranked.** Anything that only works as a
  compliance screen (DEC-20260812-A) or as a data service Strale builds
  itself (DEC-20260428-B) goes to "Needs your decision". An item with a gated
  part is ranked on its ungated part.
- **Ties** go to the smaller build that reuses more existing tools.
- **One exception to the order:** V2 needs no build, so it does not compete
  for build time and is listed first.
- **The rank is not the build order.** DEC-20261220-B puts failed-call fixes,
  then web-tool monitors, then website bundles first, and holds company-data
  work until a buyer appears. The rank says which items have the best
  evidence; the authority line on each says when it may be built.

The screen's sector scores (out of 21 on its own scale) set the order of the
deep dives: business purchasing and supplier onboarding 29, cross-border
trade 26, logistics 25, insurance and lending 25 (gated), agent trust
infrastructure 25, software and API buying 24, crypto 24, public tenders 23.
Travel, healthcare, energy, cars, hiring, restaurants and ticketing scored
19 or lower and got no deep dive.

## Scorecard: sector candidates and the retail candidates

| # | Candidate | Source lane | Demand | Fit | Lane | Size | Price | Recurring | Defens. | **Total** |
|---|---|---|---|---|---|---|---|---|---|---|
| V1 | US carrier check plus re-check monitor | trade | 2 | 3 | 1 | 3 | 3 | 3 | 2 | **17** |
| V3 | Supplier status re-check monitor | procurement | 1 | 3 | 2 | 2 | 3 | 3 | 2 | **16** |
| R1 | Shop and seller identity check | buyer, trust, market, rules; agent-buying | 1 | 3 | 2 | 2 | 3 | 2 | 3 | **16** |
| V2 | Make the existing supplier packs findable (no build) | procurement | 2 | 3 | 3 | 3 | 1 | 1 | 2 | **15** |
| V5 | MCP server change monitor | agent-buying | 1 | 2 | 2 | 2 | 3 | 3 | 2 | **15** |
| V4 | Tender winner check | tenders | 1 | 3 | 1 | 3 | 3 | 1 | 2 | **14** |
| R3 | Product feed and markup check | standards, merchant | 1 | 2 | 3 | 2 | 3 | 2 | 1 | **14** |
| R2 | Landed-cost estimate with a tariff-change re-check | rules, buyer, market, trade | 2 | 2 | 1 | 2 | 3 | 2 | 1 | **13** |
| V7 | UK EORI validation plus UK duty lookup | trade | 1 | 2 | 3 | 3 | 3 | 0 | 1 | **13** |
| R4 | x402 wallet check (sanctions part gated) | trust | 1 | 2 | 2 | 3 | 3 | 1 | 1 | **13** |
| V6 | Tender watch monitor | tenders | 1 | 1 | 1 | 3 | 3 | 3 | 0 | **12** |
| V8 | Peppol participant lookup | procurement | 1 | 2 | 1 | 3 | 3 | 1 | 1 | **12** |
| R5 | GTIN validation | standards, buyer, market | 1 | 2 | 3 | 3 | 3 | 0 | 0 | **12** |
| — | Russian-ownership screen for tenders | tenders | — | — | — | — | — | — | — | gated |
| — | Bidder exclusion screen | tenders | — | — | — | — | — | — | — | gated |
| — | Trade counterparty screen | trade | — | — | — | — | — | — | — | gated |
| — | Wallet sanctions check | agent-buying, trust | — | — | — | — | — | — | — | gated |
| ✗ | Tender discovery, bank-detail change monitor, name-to-IBAN match, SAM.gov exclusions, an "AI readiness score" | tenders, procurement, merchant | — | — | — | — | — | — | — | rejected by its lane |

Notes:

- **V1** scores 1 on lane: the FMCSA census file is US government open data,
  fetched without a key, but its licence and attribution page returned 403
  and is unread. It ranks highest on everything else. If the terms forbid
  reuse, it drops out.
- **V2** scores 1 on price because the packs it surfaces are already priced
  above the band (`kyb-essentials-{cc}` and `vendor-onboard` €1.50,
  `vendor-risk-assess` €1.80, `invoice-verify-{cc}` €2.50). Those prices are
  already set; this item changes none of them.
- **V3** scores 2 on lane: VIES is preferred, but the procurement lane did not
  re-check every registry's terms, and sanctions use Dilisense under vendor
  terms (allowed with checks).
- **V4** and **V6** score 1 on lane: the TED API's licence for notice data is
  not confirmed (tenders lane).
- **R2** scores 1 on lane: its duty step reads Access2Markets, whose terms are
  unchecked (trade lane). TARIC itself is closed to automated reading:
  `ec.europa.eu/robots.txt` disallows `/taxation_customs/dds2/`, including
  `taric/`.
- **Ties:** V3 and R1 tie at 16; both are M and reuse existing tools, so the
  supplier monitor goes first because its sector scored highest in the
  screen (29). V4 and R3 tie at 14; V4 is the smaller build.
- **The eighth place** is a three-way tie at 13: R2 (Access2Markets terms
  unread; TARIC closed), V7 (needs Petter's HMRC account) and R4 (its useful
  part, sanctions, is gated, and wallet age is already sold as
  `wallet-age-check`). The list stops at seven rather than pick one.
- The gated screens are not scored, so they are not compared with the list.

## The final shortlist (seven items)

### 1. Make the supplier checks findable (V2, 15)

- **What it is:** search changes so that an agent asking for supplier checks
  finds the right country pack: `kyb-essentials-{cc}` (20 countries),
  `invoice-verify-{cc}`, and `vendor-onboard` for Swedish suppliers (it runs
  on Swedish company data only).
- **Who calls it:** procurement and accounts-payable agents.
- **Price:** unchanged (€1.50–€2.50, already set).
- **Build:** none. Search ranking and golden queries only; no new wording
  that sells these as compliance products (DEC-20260812-A).
- **Data and lane:** existing tools.
- **Evidence:** the procurement lane found onboarding agents to be the most
  mature use case (vendor-reported).
- **Cheap test (Claude session):** add "verify supplier before payment",
  "onboard vendor" and "check invoice fraud", each with and without a
  country, as golden queries in
  `apps/api/src/lib/search/search-quality.test.ts`, and record where the
  packs rank today. Pass: the matching country pack is in the top three
  after the change, and a non-Swedish query never gets `vendor-onboard` first.
- **Authority:** inside Claude's authority.

### 2. US carrier check, then a re-check monitor (V1, 17)

- **What it is:** given a US trucking company's DOT or MC number, or its
  name, return its legal name, status, authority, safety rating, fleet size
  and any flags from the federal register.
- **Who calls it:** a freight broker's or shipper's agent before booking a load.
- **Price:** €0.05 per check; €0.02–€0.05 per monitor run, with a cap.
- **Build:** S.
- **Data and lane:** the FMCSA Company Census file on data.transportation.gov,
  keyless (preferred once its terms are read). The QCMobile API is optional
  and needs a Login.gov key in Petter's name. The census file holds no live
  insurance filings or revocation detail.
- **Evidence:** the FMCSA broker bond rule took effect on 16 January 2026;
  the Supreme Court let negligent-hiring claims against brokers proceed in
  *Montgomery v. Caribe Transport II* (14 May 2026). Incumbents (Descartes
  MyCarrierPortal, Highway, Carrier411) sell subscriptions; no per-call
  seller was found.
- **Cheap test (Petter, or a session whose browser loads the pages
  normally; nobody routes around the 403):** read the FMCSA attribution
  notice and the data.transportation.gov terms; then pull ten census records
  and check whether one record answers "does it exist, is it active, may it
  haul". Pass: yes, and the terms allow reuse.
- **Authority:** the test is inside Claude's authority. Building it is
  company-data work, which DEC-20261220-B holds until a buyer appears, so the
  build needs Petter's yes. The QCMobile key needs Petter. Any public claim
  about carrier "compliance" goes through the claims register.

### 3. Weekly supplier re-check (V3, 16)

- **What it is:** for each supplier on a list, re-check VAT number, company
  status and insolvency on a schedule and report only changes. A sanctions
  re-check is the gated part.
- **Who calls it:** an accounts-payable or onboarding agent that holds a
  supplier list.
- **Price:** €0.30–€0.75 per supplier per run, with a spending cap per
  monitor (the DEC-20261220-B billing model).
- **Build:** M.
- **Data and lane:** VIES and statutory registries; the insolvency tools
  already in the catalogue; `sanctions-check` on Dilisense for the gated
  part. `invoice-counterparty-check` has a manifest but is **not in the live
  catalogue**, so the monitor cannot use it yet.
- **Evidence:** supplier fraud and onboarding pain is documented
  (secondary); **no public repeat-call evidence**. Trustpair and Eftsure sell
  this to enterprises and banks. Overlaps the 2026-10-27 "watch this company"
  idea in `docs/company/IDEAS.md`.
- **Cheap test (master session, anonymous aggregate only):** count how often
  the same VAT number or company is looked up again within 30 days across
  all callers, with no names and no follow-up. DEC-20260815-A allows
  telemetry to give anonymous product insight only; the master confirms that
  this count qualifies before running it. If it does not, there is no test
  and the item waits for item 1's results.
- **Authority:** company-data work held by DEC-20261220-B, so building it
  needs Petter's yes. The sanctions part is behind the DEC-20260812-A gate.

### 4. Who really runs this shop or seller (R1, 16)

- **What it is:** given a shop's web address or an API seller's domain,
  return the legal company behind it, its registry status, VAT validity and
  domain age, and a plain pass, review or stop.
- **Who calls it:** shopping agents before paying; a company's agent before
  approving an x402 or MCP vendor.
- **Price:** €0.15–€0.50.
- **Build:** M (the missing step is reading the imprint and matching it to a
  registry; the rest exists).
- **Data and lane:** the seller's own imprint page, one fetch when the
  customer asks (allowed with checks); registries, VIES and RDAP (preferred).
- **Evidence:** fake-shop reports (vendor-sourced) and incidents in agent
  payments. The trust lane cites an estimate, from a search summary, that
  25–30% of x402 traffic is gamed. No buyer found. No one found doing it from
  registries.
- **Cheap test (Claude session; Petter or the accounts list supplies the ten
  shops):** ten EU shops Moonlighter itself buys from, so Strale is the
  customer directing the fetch. Read each imprint once and look it up by hand
  in the free registry and VIES. Pass: seven of ten resolve to one company
  without guessing.
- **Authority:** the test is inside Claude's authority. Building it is
  company-data work held by DEC-20261220-B, so it needs Petter's yes. Adding
  sanctions, or selling it as a compliance check, is behind the
  DEC-20260812-A gate.

### 5. MCP server change monitor (V5, 15)

- **What it is:** on a schedule, record a remote MCP server's tool list and
  descriptions and flag when they change or start asking for new secrets.
- **Who calls it:** a team that approved an MCP server for its agents.
- **Price:** €0.02–€0.05 per run, with a spending cap.
- **Build:** S–M.
- **Data and lane:** the server's public endpoint, fetched because the
  customer asks (allowed with checks); the official MCP Registry API
  (preferred if its terms permit per-call use; not yet read).
- **Evidence:** security incidents, and vetting guidance that says to re-scan
  on change. Install-time scanners exist; no hosted re-check found.
- **Cheap test (Claude session):** first read the MCP Registry's terms; if
  they do not permit this use, there is no test. The agent-buying lane proposed fetching 30
  servers daily for a week. That is a sweep, not a fetch a customer asked
  for, so it is replaced: read the official MCP Registry's public version
  history for 30 servers and count how often they change in a month. This is
  a weak stand-in, because a server's tool list can change without a new
  registry version. Pass: a meaningful share change at least monthly.
- **Authority:** inside Claude's authority. It is a monitor on web and
  developer tools, so it fits the DEC-20261220-B order.

### 6. Tender winner check (V4, 14)

- **What it is:** given a TED award notice number, return who won, their
  registry record and status, and an insolvency flag. A sanctions result is
  the gated part.
- **Who calls it:** agents for public buyers, auditors, journalists and
  competing bidders.
- **Price:** about €0.50. That is the lane's assumption: `ted-procurement`
  alone costs €0.50, so the parts may cost more.
- **Build:** S by the lane's estimate, but it needs new code:
  `ted-procurement` has no notice-type filter and no winner fields, so
  reading award notices from the TED API is new work.
- **Data and lane:** the TED API, anonymous (preferred once the licence for
  notice data is confirmed); existing registry tools.
- **Evidence:** TED publishes the winner's registry number (confirmed on a
  live Swedish notice, 831978-2026); Open Contracting names untraceable
  winners as a red flag. No agent buyer found.
- **Cheap test (Claude session):** confirm the TED notice-data licence; then
  pull 100 award notices from the free API and count how many carry a winner
  identifier in a format an existing Strale registry tool accepts, without
  calling paid tools. Pass: at least 60%.
- **Authority:** company-data work held by DEC-20261220-B, so building it
  needs Petter's yes. The sanctions part is behind the DEC-20260812-A gate.

### 7. Product feed and markup check (R3, 14)

- **What it is:** check a merchant's product feed, or its own product page,
  against what ChatGPT's feed spec, UCP and Google's return and shipping
  markup require.
- **Who calls it:** merchants' and agencies' agents.
- **Price:** €0.05–€0.25.
- **Build:** M.
- **Data and lane:** the customer's own feed or page (preferred, or allowed
  with checks for the page); public specifications.
- **Evidence:** weak. ChatGPT's checkout had about a dozen merchants before
  it was retired; the feed spec survives. Free readiness scanners exist, so
  this checks the spec rather than giving a score.
- **Cheap test (Claude session):** run the published required fields against
  the sample feeds in the public ACP and UCP repositories, by hand. Pass:
  the samples give real findings.
- **Authority:** inside Claude's authority. It is a website tool, which fits
  the website-bundle layer of DEC-20261220-B.

## Every price above €1 in the lanes

Each is **above current band (founder decision)**. None is on the shortlist;
item 1 only surfaces packs whose prices are already set.

| Idea | Price in the lane | Lane |
|---|---|---|
| Store agent-readiness report | €1–€5 | standards |
| Feed translator, large feeds | €1–€3 | standards |
| Feed monitor | €5–€15 a month | standards |
| Accessibility, cookie and privacy bundle | €1–€3 | rules |
| Full-store compliance audit | €3–€5 | rules |
| Guaranteed landed-cost quote per order | above €1 (Zonos-style) | rules |
| Shop compliance monitor | about €19 per shop a month | rules |
| Outcome bundle for buyer agents | €1–€2 | buyer |
| Agent-readiness full-site audit | €1.50–€3.00 | market |
| Agent-readiness monitor | €10–€25 a month | market |
| Seller verdict | up to €1.50 | market |
| Agent operator check, top of range | €1.50 | trust |
| Merchant trust bundle | €1.50–€2.50 | trust |
| CSDDD due-diligence file | €5 or more | procurement |
| Bidder exclusion screen | €0.80–€1.50 | tenders |
| Business-customer re-screen | above band | screen |

## The compliance and engineering gates

- **DEC-20260812-A (customer discovery first):** the sanctions parts of
  items 3, 4 and 6; the wallet sanctions check; the agent operator check;
  the merchant trust bundle; the seller traceability KYB bundle; the
  Russian-ownership, bidder-exclusion and trade-counterparty screens; and the
  rules lane's shop compliance page audits.
- **DEC-20260428-B (the bar for data services Strale builds itself):** a
  wallet sanctions list Strale builds itself; the Russian-ownership screen if
  Strale builds its own ownership graph (size L, tenders lane); the
  trade-counterparty screen if Strale builds its own list data (trade lane).
  Using Dilisense as now does not trigger it.

## Sites to block

`apps/api/src/lib/tos-blocklist.ts` says adding a host is a policy decision
that needs a decision entry, which is why only Petter can add these:

- **amazon.com** (buyer lane): Amazon is still suing over an AI shopping
  agent, and DEC-20261023-A puts litigating platforms in the never lane.
- **Ticketmaster** (screen lane).
- **equasis.org** (trade lane): secondary sources say its terms rule out
  robots and bulk reuse; its own terms were not retrieved.

## Not on the list, and why

- **Tied for eighth (13):** landed cost (Access2Markets terms unread; TARIC
  closed to automated reading; the €3 duty is charged per tariff
  classification, not per physical item, and the fee basis is unconfirmed),
  UK EORI and duty (needs Petter's HMRC account; the EU `eori-validate`
  already exists, so this is UK-only), and the x402 wallet check (useful part
  gated).
- **Below:** Peppol lookup (12, terms page returned 403), GTIN validation (12,
  no demand, free elsewhere), tender watch (12, Tenderlake and TendeRadar
  already sell alerts).
- **Honesty fixes, no build:** the `shipping-track` data source field still
  overstates a carrier fetch; session #123 is fixing it. `hs-code-lookup` is
  already labelled as a suggestion.
- **Rejected by the lanes:** tender discovery (crowded), bank-detail change
  monitor (needs data Strale must not hold), name-to-IBAN matching (not
  resellable), SAM.gov (needs an account), an "AI readiness score" (free
  elsewhere).
