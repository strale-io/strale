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

**What to build next, in order:**

1. **Make the supplier tools easier to find.** Strale already sells supplier
   onboarding (€1.50) and invoice checks (€2.50), but an agent searching
   "verify supplier before payment" may not find them. Fixing the search
   costs no build and no money. I can do it.
2. **US carrier check.** A freight broker's agent types a trucking company's
   number and gets back from the US government register whether it exists,
   is active and is allowed to haul. A US rule from January and a Supreme
   Court case from May make brokers want proof that they checked. €0.05 a
   call, then a weekly re-check. Small build. I need to read the
   government's terms of use first.
3. **Weekly supplier re-check.** An accounts-payable agent hands over a
   supplier list, and Strale re-checks VAT number, company status,
   insolvency and sanctions each week, reporting only what changed. This is
   the same per-run, capped billing you approved on 20 December, applied to
   company data. €0.30–€0.75 per supplier per run.
4. **"Who really runs this shop?"** A shopping agent gives a web address;
   Strale finds the legal company behind it in the official register and
   checks its VAT number and how old the domain is. Nobody we found answers
   this from official registers. €0.15–€0.50.
5. **Tender winner check.** €0.50: is the company that won a public contract
   real, solvent and not sanctioned?
6. **MCP server change monitor.** A few cents a run: tells a team when a tool
   server they approved changes.
7. **Delivered-cost estimate** for the new EU €3 parcel duty and €2 handling fee.
8. **Product feed check** for shops selling through AI assistants.

**Honest caveat:** no one has yet shown us an agent paying for any of these.
Agent shopping made under 1% of Black Friday orders. Each item has a test
that costs nothing, so we learn before we build.

**How it fits your 20 December order:** fixing failed paid calls and the
web-tool monitors still come first. Items 6 and 8 are web tools and fit
that order. Items 2 to 5 are company data, which that decision said waits
for a buyer.

**Needs your decision:**

- **Build company-data items 2 to 5 before a buyer appears?** Your 20
  December decision says company data waits for a buyer. My recommendation:
  keep that order, run their free tests now, and allow only the US carrier
  check (a small build at €0.05) once its test passes.
- **Prices above €1**, each above the current band (founder decision): the
  full-site agent-readiness audit (€1.50–€3.00); a readiness monitor (€10–€25
  a month); a shop compliance monitor (about €19 per shop a month); the
  merchant trust bundle (€1.50–€2.50); the top of the agent operator check
  (€1.50); the bidder exclusion screen (€0.80–€1.50). None is on the
  shortlist; these are only for if you want them.
- **Sites to block:** amazon.com (still suing an AI shopping agent),
  Ticketmaster and equasis.org. Only you can add them to the blocklist.
- **Accounts in your name**, only if we want more than the free data: an
  HMRC developer account (UK EORI checks), a Login.gov key for the US
  carrier API (QCMobile), and SAM.gov (US debarment; not recommended now).
- **Compliance gate:** the sanctions parts of items 3 and 4, a crypto-wallet
  sanctions check, a Russian-ownership screen for tenders, a bidder
  exclusion screen and a trade-counterparty screen. They are sold as
  compliance and so need customer discovery first; a wallet sanctions list
  Strale builds itself also needs the regulatory-grade engineering bar.

**What I can do without you:** item 1 now; the free tests for all eight;
reading the US and EU terms; and building items 6, 7 and 8 if their tests
pass, after the failed-call fixes and web-tool monitors.

## How this list was made

Four sector deep dives (procurement, agents buying from agents, trade and
logistics, public tenders) followed an 18-sector screen. The six commerce
lanes were merged in `2026-12-21-agentic-commerce-synthesis.md`. Every
candidate here is scored on the same seven columns as that file (demand,
fit, data lane, build size, price, recurring, defensibility; 0–3 each, total
out of 21). The scale is defined there.

Three rules shape the ranking:

- **Wholly gated items are not ranked.** Anything that only works as a
  compliance screen (DEC-20260812-A) or as a data service Strale builds
  itself (DEC-20260428-B) goes to "Needs your decision". An item with a gated
  part is ranked on its ungated part.
- **Ties** go to the smaller build that reuses more existing tools.
- **The rank is not the build order.** DEC-20261220-B puts failed-call fixes,
  then web-tool monitors, then website bundles first, and holds company-data
  work until a buyer appears. The ranking says which items have the best
  evidence; the authority line on each says when it may be built.

The screen's sector scores (out of 21 on its own scale) set the order of the
deep dives: business purchasing and supplier onboarding 29, cross-border
trade 26, logistics 25, insurance and lending 25 (gated), agent trust
infrastructure 25, software and API buying 24, crypto 24, public tenders 23.
Travel, healthcare, energy, cars, hiring, restaurants and ticketing scored
19 or lower and got no deep dive.

## Scorecard: sector candidates and the retail shortlist

| # | Candidate | Source lane | Demand | Fit | Lane | Size | Price | Recurring | Defens. | **Total** |
|---|---|---|---|---|---|---|---|---|---|---|
| V1 | US carrier check plus re-check monitor | trade | 2 | 3 | 2 | 3 | 3 | 3 | 2 | **18** |
| V2 | Make `vendor-onboard` and `invoice-verify-{cc}` findable for procurement searches (no build) | procurement | 2 | 3 | 3 | 3 | 3 | 1 | 2 | **17** |
| V3 | Supplier status re-check monitor | procurement | 1 | 3 | 3 | 2 | 3 | 3 | 2 | **17** |
| R1 | Shop and seller identity check | buyer, trust, market, rules; agent-buying (seller-identity check) | 1 | 3 | 2 | 2 | 3 | 2 | 3 | **16** |
| V4 | Tender winner check | tenders | 1 | 3 | 2 | 3 | 3 | 1 | 2 | **15** |
| V5 | MCP server change monitor | agent-buying | 1 | 2 | 2 | 2 | 3 | 3 | 2 | **15** |
| R2 | Landed-cost estimate, with a tariff-change re-check | rules, buyer, market; trade (landed cost, tariff monitor) | 2 | 2 | 3 | 2 | 3 | 1 | 1 | **14** |
| R3 | Product feed and markup check | standards, merchant | 1 | 2 | 3 | 2 | 3 | 2 | 1 | **14** |
| V6 | Tender watch monitor | tenders | 1 | 1 | 3 | 3 | 3 | 3 | 0 | **14** |
| V7 | UK EORI validation plus UK duty lookup | trade | 1 | 2 | 3 | 3 | 3 | 0 | 1 | **13** |
| R4 | x402 wallet check (sanctions part gated) | trust | 1 | 2 | 2 | 3 | 3 | 1 | 1 | **13** |
| V8 | Peppol participant lookup | procurement | 1 | 2 | 1 | 3 | 3 | 1 | 1 | **12** |
| R5 | GTIN validation | standards, buyer, market | 1 | 2 | 3 | 3 | 3 | 0 | 0 | **12** |
| — | Russian-ownership screen for tenders | tenders | 2 | 3 | 2 | 2 | 3 | 1 | 3 | gated |
| — | Bidder exclusion screen | tenders | 1 | 3 | 2 | 2 | 2 | 1 | 2 | gated |
| — | Trade counterparty screen | trade | 1 | 3 | 2 | 2 | 3 | 1 | 1 | gated |
| — | Wallet sanctions check | agent-buying, trust | 1 | 2 | 2 | 2 | 3 | 1 | 2 | gated |
| ✗ | Tender discovery, bank-detail change monitor, name-to-IBAN match, SAM.gov exclusions, "AI readiness score" | tenders, procurement, merchant | — | — | — | — | — | — | — | rejected by its lane |

Notes:

- **V1** scores 2 on lane, not 3: the FMCSA census file is US government open
  data fetched without a key, but its licence and attribution page returned
  403 and is unread. It stays at 2 until that is read; if the terms forbid
  resale it drops out.
- **V2** is not a tool. It ranks first in the shortlist although V1 scores
  one point higher, because it costs nothing and acts on tools that already
  earn money.
- **V6** ties with R2 and R3 at 14, but it loses the tie on defensibility:
  Tenderlake and TendeRadar (€49–€149 a month) already sell tender alerts.
  The tenders lane keeps it only as a test of monitor mechanics.
- **R2** absorbs the trade lane's landed-cost estimate and tariff-change
  monitor; they are one tool and a re-run of it.

## The final shortlist (eight items)

### 1. Make the supplier tools findable (V2, 17)

- **What it is:** search changes so that agents asking for supplier checks
  find `vendor-onboard` (€1.50) and `invoice-verify-{cc}` (€2.50).
- **Who calls it:** procurement and accounts-payable agents.
- **Price:** unchanged; both are existing solutions.
- **Build:** none. A search ranking change and golden queries.
- **Data and lane:** existing tools (preferred sources).
- **Evidence:** the procurement lane found onboarding agents to be the most
  mature use case (vendor-reported), and Strale already sells the pack.
- **Cheap test (Claude session):** add "verify supplier before payment",
  "onboard vendor" and "check invoice fraud" as golden queries in
  `apps/api/src/lib/search/search-quality.test.ts` and see where the two
  tools rank today. Pass: both appear in the top three after the change.
- **Authority:** inside Claude's authority.

### 2. US carrier check, then a re-check monitor (V1, 18)

- **What it is:** give a US trucking company's DOT or MC number, or its name,
  and get its legal name, status, authority, safety rating, fleet size and
  any flags from the federal register.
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
- **Cheap test (Claude session):** read the FMCSA attribution notice and the
  data.transportation.gov terms from a browser that is not blocked; pull ten
  census records; check whether they answer "does it exist, is it active,
  may it haul". Pass: yes from one record, and the terms allow reuse.
- **Authority:** the test and the terms read are inside Claude's authority.
  Building it is company-data work, which DEC-20261220-B holds until a buyer
  appears, so the build needs Petter's yes. The QCMobile key needs Petter. Marketing it as carrier "compliance" falls under the
  DEC-20260812-A claims gate.

### 3. Weekly supplier re-check (V3, 17)

- **What it is:** for each supplier on a list, re-check VAT number, company
  status, insolvency and sanctions on a schedule and report only changes.
- **Who calls it:** an accounts-payable or onboarding agent that holds a
  supplier list.
- **Price:** €0.30–€0.75 per supplier per run, with a spending cap per
  monitor (DEC-20261220-B).
- **Build:** M.
- **Data and lane:** VIES and statutory registries (preferred), insolvency
  sources already in the catalogue, `sanctions-check` on Dilisense (vendor
  terms, allowed with checks). `invoice-counterparty-check` has a manifest
  but is **not in the live catalogue**, so the monitor cannot wrap it yet.
- **Evidence:** supplier fraud and onboarding pain is documented
  (secondary); **no public repeat-call evidence**. Trustpair and Eftsure sell
  this to enterprises and banks.
- **Cheap test (master session, anonymous aggregate only):** count how often
  the same VAT number or company is looked up again within 30 days across
  all callers, with no names and no follow-up. DEC-20260815-A allows
  telemetry to yield anonymous product insight only; the master confirms
  that this count qualifies before running it. If it does not, there is no
  test and the item waits for item 1's results.
- **Authority:** the price is inside the band, but this is company-data
  work held by DEC-20261220-B until a buyer appears, so building it needs
  Petter's yes. Selling the sanctions part as a compliance product needs the
  DEC-20260812-A gate.

### 4. Who really runs this shop or seller (R1, 16)

- **What it is:** give a shop's web address or an API seller's domain; get
  the legal company behind it, its registry status, VAT validity and domain
  age, and a plain pass, review or stop.
- **Who calls it:** shopping agents before paying; a company's agent before
  approving an x402 or MCP vendor.
- **Price:** €0.15–€0.50.
- **Build:** M (the missing step is reading the imprint and matching it to a
  registry; the rest exists).
- **Data and lane:** the seller's own imprint page, one fetch when the
  customer asks (allowed with checks); registries, VIES and RDAP (preferred).
- **Evidence:** fake-shop reports (vendor-sourced) and incidents in agent
  payments; the trust lane cites estimates that 25–30% of x402 traffic is
  gamed (a Coinbase executive, via CoinDesk). No buyer found. No one found
  doing it from registries.
- **Cheap test (Claude session):** ten EU shops Moonlighter itself buys from;
  read each imprint once and look it up in the free registry and VIES by
  hand. Pass: seven of ten resolve to one company without guessing.
- **Authority:** the test is inside Claude's authority. Building it is
  company-data work held by DEC-20261220-B, so it needs Petter's yes. Adding sanctions, or calling it a compliance check, needs the
  DEC-20260812-A gate.

### 5. Tender winner check (V4, 15)

- **What it is:** give a TED award notice number; get who won, their
  registry record and status, insolvency flag and sanctions result.
- **Who calls it:** agents for public buyers, auditors, journalists and
  competing bidders.
- **Price:** about €0.50 (the parts cost about €0.30–€0.50).
- **Build:** S (a bundle of `ted-procurement` and existing registry,
  insolvency and sanctions tools).
- **Data and lane:** the TED API, anonymous (preferred, once the licence for
  notice data is confirmed); existing registry tools.
- **Evidence:** TED publishes the winner's registry number (confirmed on a
  live Swedish notice, 831978-2026); Open Contracting names untraceable
  winners as a red flag. No agent buyer found.
- **Cheap test (Claude session):** pull 100 TED award notices from the free
  API and count how many carry a winner identifier in a format an existing
  Strale registry tool accepts, without calling the paid tools. Pass: at
  least 60%.
- **Authority:** the test is inside Claude's authority. Building it is
  company-data work held by DEC-20261220-B, so it needs Petter's yes; the
  sanctions part carries the same claims gate as item 4.

### 6. MCP server change monitor (V5, 15)

- **What it is:** on a schedule, record a remote MCP server's tool list and
  descriptions and flag when they change or start asking for new secrets.
- **Who calls it:** a team that approved an MCP server for its agents.
- **Price:** €0.02–€0.05 per run, with a spending cap.
- **Build:** S–M.
- **Data and lane:** the server's public endpoint, a customer-directed fetch
  (allowed with checks); the official MCP Registry API (preferred, if its
  terms permit per-call use; not yet read).
- **Evidence:** security incidents and vetting guidance that says to re-scan
  on change. Install-time scanners exist; no hosted re-check found.
- **Cheap test (Claude session):** the agent-buying lane proposed fetching 30
  servers daily for a week. That is a sweep, not a customer-directed fetch,
  so it is replaced: read the official MCP Registry's public version history
  for 30 servers and count how often they change in a month. Pass: a
  meaningful share change at least monthly.
- **Authority:** inside Claude's authority.

### 7. Delivered-cost estimate (R2, 14)

- **What it is:** give a 6-digit HS code, value, origin and destination; get
  duty, the EU €3 low-value duty where it applies, the €2 handling fee and
  VAT. A re-run flags tariff changes.
- **Who calls it:** shopping agents and cross-border sellers' agents.
- **Price:** €0.10–€0.30.
- **Build:** M.
- **Data and lane:** TARIC and the Commission's published rules (preferred);
  existing `customs-duty-lookup` and `vat-rate-lookup`. Strale's
  `hs-code-lookup` is an AI suggestion and must be labelled so if used.
- **Evidence:** the €3 duty from 1 July 2026 and the €2 fee from 1 November
  2026; priced per-call sellers exist (Zonos, tariffsapi).
- **Cheap test (Claude session):** ten realistic questions worked by hand
  from official sources. Pass: each is answerable in one call. The fee basis
  (per item or per consignment) must be read in the regulation first.
- **Authority:** inside Claude's authority.

### 8. Product feed and markup check (R3, 14)

- **What it is:** check a merchant's product feed or its own product page
  against what ChatGPT's feed spec, UCP and Google's return and shipping
  markup require.
- **Who calls it:** merchants' and agencies' agents.
- **Price:** €0.05–€0.25.
- **Build:** M.
- **Data and lane:** the customer's own feed or page (preferred or allowed
  with checks); public specifications.
- **Evidence:** weak. ChatGPT's checkout had about a dozen merchants before
  it was retired; the feed spec survives. Free readiness scanners exist, so
  this checks the spec, not a score.
- **Cheap test (Claude session):** run the published required fields against
  the sample feeds in the public ACP and UCP repositories by hand. Pass: the
  samples yield real findings.
- **Authority:** inside Claude's authority.

## Not on the list, and why

- **Next in line:** UK EORI and duty (13, needs Petter's HMRC account), the
  x402 wallet check (13, best part gated), Peppol lookup (12, terms page
  returned 403), GTIN validation (12, no demand, free elsewhere).
- **Honesty fixes, no build:** the `shipping-track` data source field still
  overstates a carrier fetch; session #123 is fixing it. `hs-code-lookup` is
  already labelled as a suggestion.
- **Gated:** see "Needs your decision" above.
- **Rejected by the lanes:** tender discovery (crowded), bank-detail change
  monitor (needs data Strale must not hold), name-to-IBAN matching (not
  resellable), SAM.gov (needs an account), an "AI readiness score" (free
  elsewhere).
