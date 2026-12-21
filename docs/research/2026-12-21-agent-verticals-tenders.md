---
doc_type: research
type: market
topic: agent-verticals-tenders
question: Which jobs around public tenders and public procurement would AI agents pay Strale per call to do, and which of them fit Strale's catalogue, rules and price band?
date: 2026-12-21
status: current
sources:
  - https://single-market-economy.ec.europa.eu/single-market/public-procurement_en
  - https://ted.europa.eu/en/simap/european-public-procurement
  - https://data.consilium.europa.eu/doc/document/ST-12115-2026-INIT/en/pdf
  - https://docs.ted.europa.eu/api/latest/index.html
  - https://ted.europa.eu/en/help/about-ted
  - https://ted.europa.eu/en/help/ted-account
  - https://ted.europa.eu/en/legal-notice
  - https://eur-lex.europa.eu/eli/dec/2011/833/oj
  - https://github.com/noble-ronin/ted-tenders-api
  - https://op.europa.eu/documents/d/ted-together/ask_ted_then_ask_again4
  - https://hermix.com/2026-a-year-of-good-questions/
  - https://api.reyda.ai/mcp
  - https://mcpservers.org/servers/reyda-ai
  - https://github.com/bernardoforcillo/tedmcp
  - https://github.com/kasey6801/TED-Search-API
  - https://github.com/ProgresjaIT/ted-mcp
  - https://www.legislation.gov.uk/eudr/2014/24/article/57
  - https://www.legislation.gov.uk/eudr/2014/24/article/59
  - https://www.legislation.gov.uk/eudr/2014/24/article/60
  - https://finance.ec.europa.eu/sanctions-and-restrictive-measures_en
  - https://www.open-contracting.org/wp-content/uploads/2024/12/OCP2024-RedFlagProcurement-1.pdf
  - https://www.worldbank.org/en/projects-operations/procurement/debarred-firms
  - https://www.data.gouv.fr/datasets/api-boamp
  - https://assets.publishing.service.gov.uk/media/Debarment_List.pdf
  - https://www.find-tender.service.gov.uk
  - https://sam.gov
  - https://open.gsa.gov/api/exclusions-api/
  - https://single-market-economy.ec.europa.eu/single-market/public-procurement/digital-procurement/tenders-electronic-daily_en
  - https://techcrunch.com/2024/06/25/tengo
  - https://www.nav.gov.hu
  - https://tengo.cc
  - https://www.bidskim.com/compare
  - https://gettenderalerts.com
  - https://tenderadar.eu
  - https://autorfp.ai
decisions:
  - DEC-20261023-A
  - DEC-20261023-B
  - DEC-20261220-B
  - DEC-20260812-A
  - DEC-20260428-B
  - DEC-20260815-A
---

# Agent verticals: public tenders and procurement

Lane T2, "tenders". Read-only desk research on 2026-12-21, plus a few anonymous test calls to the public TED API. No account was created, nobody was contacted, nothing was paid for.

## 1. Answer first

- **The screen is half right.** T1 ranked public tenders #8 of the sectors with 23 points. The part it got right: the data is official, free and carries no lane risk. The part it did not see: finding tenders is the crowded half of this market, and much of it is already free or sold as an MCP server.
- **Do not build a tender-finding product.** At least five commercial tools, several free open-source MCP servers and the EU's own saved searches already do it. Strale's existing `ted-procurement` (€0.50 a search) is a worse deal than those for a buyer who wants alerts.
- **Strale's gap is the checking half.** After a tender is found or awarded, someone has to check the company: does it exist, is it insolvent, is it on a sanctions or debarment list, is it owned by Russians (a legal bar in EU public contracts), is it a brand-new shell that just won. That is what Strale's company, insolvency and sanctions tools already do. I found no per-call, agent-facing tool that sells it as a tender step. (TendeRadar, a Baltic-focused product at €49–149 a month, bundles tender alerts with company checks, so the gap is the per-call form, not the idea.)
- **The best idea is an award-winner check.** TED publishes who won each contract with the winner's registry number. I confirmed this on a live Swedish award notice. That number feeds straight into tools Strale already sells. A bundle of existing tools at about €0.50 is a small build.
- **Verdict on the screen: confirm it as a small, cheap add-on, not as a vertical.** Public tenders should stay out of the top deep dives as a lead market. It is worth one small bundle and one monitor test, because the data is clean and it tests DEC-20261220-B (paid recurring monitors) without lane risk.
- **Demand for the checking half is not proven.** The evidence I found is for tender discovery. For checks, the evidence is the legal duty on buyers, not agents paying for it. Section 6 lists what I could not establish.

## 2. Findings

### 2.1 How big, and who the players are

The Commission says about 250,000 public authorities in the EU spend about €2.6 trillion a year, about 15% of EU GDP (single-market-economy.ec.europa.eu). The TED site says it carries about 800,000 notices a year worth more than €815 billion (ted.europa.eu/en/simap/european-public-procurement). A Council document puts the 2024 value of above-threshold contracts covered by the WTO procurement agreement at €659.7 billion (data.consilium.europa.eu, ST-12115-2026). The figures are not directly comparable (different scope and years). Together they say the same thing: a large volume of notices, in a structured and official format.

Who is involved, in plain terms:

| Role | What they do | Who pays |
|---|---|---|
| **Buyer** (contracting authority) | Publishes a notice, receives bids, checks bidders, awards | Public money; pays for software only if procurement platforms include it |
| **Bidder** (supplier) | Finds tenders, qualifies them, writes the bid, signs a declaration of eligibility | Pays for tender alerts and bid-writing help; this is where most vendor revenue is |
| **Intermediary** | Tender-alert and bid-writing vendors | Sells subscriptions to bidders |
| **Watchdog / auditor** | Looks for fraud and red flags in awards | Public funding; NGOs; the Commission's own tool (ARACHNE, not public) |

I did not find a single case of an AI agent that submits a bid on its own. Submitting a bid is a legally binding act and every vendor I read frames its AI as assistance: find, rank, summarise, draft. That is consistent with the sector, but it is an absence of evidence in a few vendor pages, not a proven fact.

### 2.2 What agents do today (live, pilot, announced)

Everything below is "live" in the sense that a vendor says it is for sale; I could not verify use or revenue for any of it.

| What | Status | Date and source |
|---|---|---|
| **Tenderlake**: monitoring and analysis products, an MCP server for Claude and ChatGPT, TED plus UK, national, US, Canada and World Bank tenders, award-history and re-tender questions. Says "everything runs on open data" and supports open reuse in the proposed new EU procurement law | Live (vendor claim). Founded 2016 per its own talk (talk date 25 Nov 2026 not seen in the extracted slide text; taken from the conference listing) | TED Together conference talk "Ask TED, then ask again", 25 Nov 2026 (op.europa.eu) |
| **Hermix** MCP connector for tender search; names Fujitsu, Accenture and KPMG as customers | Live (vendor claim); no price | hermix.com, "2026: a year of good questions" |
| **Reyda**, **BidSkim**, **Tenda**, **GovTribe**, **TenderHunt**, **Vertice** listed as MCP servers or agent tools | Listed in MCP directories; usage unknown | mcpservers.org listing for Reyda; api.reyda.ai/mcp; others in directory listings |
| **Free and hobby TED MCP servers** (bernardoforcillo/tedmcp, kasey6801/TED-Search-API, ProgresjaIT/ted-mcp and others) | Live, free, open source | The GitHub repositories named |
| **Apify TED actors** | Live, pay per result | Apify store listings (price not recorded) |
| **Tengo** (Paris): AI tender search and bid support; €3M seed round led by Point Nine, 2024 | Live; source count unverified (two different figures seen in secondary sources) | tengo.cc; TechCrunch coverage of the seed round |
| **TED's own saved searches, alerts and RSS** | Live and free with an EU Login; free-ness of alerts not confirmed | ted.europa.eu/en/help/about-ted, /ted-account |

What is announced rather than live: the Commission's proposed Public Procurement Act (COM(2026) 590, 9 Sep 2026), which would replace the three 2014 directives with one regulation. It is a proposal, not law, and I did not read the text itself, only legal-firm and parliamentary summaries.

The pattern: tender discovery as an agent tool exists, is mostly free or cheap, and runs on the same free TED API Strale would use. Strale has no edge there.

### 2.3 The jobs, step by step, and what is checkable

| Step | Who does it | The checkable fact | Official source |
|---|---|---|---|
| 1. Find open tenders | Bidder agent | Notice exists; deadline; CPV code (the EU product code); buyer; country | TED API, national portals |
| 2. Qualify the tender | Bidder agent | Value, deadline, selection criteria, language | The notice; the tender documents (PDF) |
| 3. Check own eligibility | Bidder agent | Own exclusion grounds (Art 57); own registry, tax and insolvency status | National registries |
| 4. Prepare the bid | Bidder agent | Mostly writing; few checkable facts | Tender documents |
| 5. Check competitors | Bidder agent | Who won similar tenders before and at what value | TED award notices |
| 6. Check bidders | Buyer agent | Exclusion grounds, insolvency, sanctions, debarment, Russian ownership | Registries, EU and national lists |
| 7. Check the winner | Buyer, auditor, journalist | Does the winner exist, how old is it, is it traceable, is it alone in the bidding | TED award notice, registries |
| 8. Monitor the supplier after award | Buyer | Insolvency, sanctions, ownership change | Registries, lists |

Steps 1, 2 and 4 are where today's vendors compete. Steps 3, 6, 7 and 8 are factual checks against official data, which is Strale's strength.

### 2.4 Rules that create demand

**Exclusion grounds, Directive 2014/24/EU Article 57** (read via legislation.gov.uk's retained text). A buyer must exclude a bidder with a final conviction for criminal organisation, corruption, fraud, terrorism, money laundering or child labour and trafficking, including board members and people with powers of representation, decision or control. It must also exclude for tax or social-security breach where a final binding decision exists. A buyer may exclude for bankruptcy or insolvency, grave professional misconduct, competition distortion, conflict of interest, prior-involvement distortion, earlier contract failure, misrepresentation and undue influence. The time limits (five years from a final conviction, three years from the event) are maximums that apply where no final judgment sets the period. An operator can get back in by paying what is owed or agreeing to. Article 59 lets a bidder declare compliance by self-declaration (the ESPD form) and Article 60 sets which proof the winner must supply (the e-Certis list of document types).

What this means for agents: the buyer still needs evidence, and several of these grounds are checkable against public registers (insolvency, tax-debt lists in some countries). Criminal-conviction grounds are mostly not checkable in public data. I did not find a public EU-wide conviction source.

**Russia ban, Regulation 833/2014 Article 5k.** From the Commission's FAQ (document dated 26 Jan 2024; its entries show last-update dates in 2022 and later): public contracts may not go to Russian nationals or companies established in Russia, to companies owned more than 50% by them, directly or indirectly up to the ultimate beneficial owner, or to anyone who uses Russian subcontractors, suppliers or capacity providers above 10% of the contract value anywhere in the supply chain. Ownership is summed across levels (the FAQ's example: 30% direct plus 70% through a company that is 40% Russian-owned gives 58%, so exclude). Buyers are "strongly advised" to request a declaration of no Russian involvement and may ask for ultimate-owner information. A search summary says a 2026 Council amendment adds a prohibition on LNG terminal services that ends automatically on 1 January 2027; I did not read the act and have not relied on it.

What this means for agents: an ownership check is exactly what the Commission FAQ says buyers should be able to do. It is also the only rule in this sector that creates a repeated, mechanical check across a large number of contracts.

**UK Procurement Act 2023**, in force 24 Feb 2025 (gov.uk debarment guidance and Debarment Protocol v2.3 of 4 Sep 2026): a central debarment list (up to five years), supplier information on the Central Digital Platform, a mandatory cartel ground. The list is published as a PDF on GOV.UK. A "Debarment Protocol v2.3 of 4 Sep 2026" noted earlier was not verified and is not relied on.

**Commission proposal COM(2026) 590** (9 Sep 2026): a proposal only. It could change the rules and the open-data duty. Nothing here should be built on it.

### 2.5 Official data sources, and their terms

| Source | What it gives | Access | Terms I could confirm | Lane (DEC-20261023-A) |
|---|---|---|---|---|
| **TED API v3** (api.ted.europa.eu) | Contract and award notices, buyer, CPV, deadline, winner id and country | Anonymous, no key (docs.ted.europa.eu) | Reuse under Commission Decision 2011/833/EU, "free reuse with attribution". Site editorial content is CC BY 4.0. Notice-data licence in the API docs: not confirmed. Rate limit: not documented; third parties report about 3 requests a second, with bursts of about 25 in 10 seconds drawing HTTP 429 | **Preferred**, subject to confirming the licence for notice data |
| **EDES public list** (Commission early-detection and exclusion system) | Companies excluded from EU-funded contracts | Public page on commission.europa.eu | The public list holds only decisions chosen for publication; the full database is restricted. The European Court of Auditors found few excluded contractors in 2022. Machine-readable form and reuse terms: not confirmed | **Allowed with checks**, terms to read first |
| **World Bank Listing of Ineligible Firms** | Debarred firms | Public searchable page; an API was not found on the page | API terms not verified | **Allowed with checks** |
| **UK debarment list** | UK debarred suppliers | PDF on GOV.UK | OGL licence assumed from GOV.UK default; not confirmed for this list | **Allowed with checks**; PDF parsing is fragile |
| **UK Find a Tender / Contracts Finder** | UK notices in OCDS | OCDS endpoints; the Find a Tender API needs an API key | Terms of use not read in full; a keyless route is claimed only by third-party scrapers | **Allowed with checks** at most; the key means a sign-up, which is Petter's step |
| **France BOAMP** | French notices | Open data via DILA | Licence Ouverte 2.0 (Etalab); keyless claimed by a third party only | **Preferred** (official open licence) |
| **Norway Doffin** | Norwegian notices | NLOD / CC BY claimed by third parties only | API terms unverified | Unknown until read |
| **Germany** | German notices | Not researched | Unknown | Unknown |
| **SAM.gov exclusions API** (US) | US federal exclusions | Needs a personal API key from a registered account, 10 requests a day for a non-federal account without a SAM role, 1,000 with a role (open.gsa.gov exclusions API) | Terms bar bots and data mining under a login, and redistribution of restricted data | **Not now**: the key requires a sign-up and the terms are restrictive. Never lane if it ends up requiring a login for access |
| **Hungary NAV public tax-debt-free taxpayer list; Slovakia tax-debtor list (XML); Czech unreliable VAT payer list** | Tax-compliance status, an Article 57 ground | Public lists | Czech list is already in the catalogue (`cz-unreliable-vat-payer`). Hungary and Slovakia terms not read | **Allowed with checks** |
| **Sweden** | Tax-debt equivalent | Not public | None | Unknown, probably nothing |

Commercial aggregators such as Tenders.guru or Tussell, and company-data aggregators in the Creditsafe class, sit in the "never" lane even per call under DEC-20261023-A, so none of them is a source here.

I found no named procurement site that forbids and enforces against automated access among the official sources above. I did not read every portal's terms, so I cannot propose a blocklist addition. No site I looked at needs to be added to `tos-blocklist.ts`.

### 2.6 What I tested on the live TED API

Anonymous POST calls to `api.ted.europa.eu/v3/notices/search` worked through the sandbox proxy.

- A query for Swedish award notices (`notice-type = can-standard`, buyer country SWE, published on or after 1 Dec 2026) returned, for notice 831978-2026 (buyer Region Jönköpings län), a winner identifier `5564786555`, which looks like a Swedish organisation number, winner country SWE and winner size "small". A `winner-name` field was requested but I did not see it returned, so I would not plan on a name being present.
- Date filtering works (`publication-date >= ...`). Contract notices carry the tender deadline.
- Volume: 4,727 notices on 18 Dec 2026 and 5,070 notices from 20 Dec onward in a single count.
- I tested one notice, in one country. How often winners carry an identifier, and how many map to a registry Strale supports, is unknown. That is the first cheap test below.

### 2.7 What Strale already sells, and what it lacks

From the live catalogue on 2026-12-21 (prices in euros):

| Need | Existing tool | Price |
|---|---|---|
| Find tenders | `ted-procurement` (keyword, country, CPV; 10 results; no date or notice-type filter, no winner fields) | €0.50 |
| Company record from a registry number | About 30 per-country `*-company-data` tools | varies by country, see catalogue |
| Insolvency | `insolvency-check` | €0.02; plus `no-bankruptcy-check` €0.05, `french-insolvency-check` €0.08 |
| Status of a company | `company-status-check` | in catalogue |
| VAT and customs numbers | `vat-validate` €0.02, `eori-validate` €0.05, `cz-unreliable-vat-payer` | as listed |
| Sanctions, PEP, adverse media | `sanctions-check` €0.20, `pep-check` €0.05, `officer-pep-screen` €0.25, `adverse-media-check` €0.20 | as listed |
| Ownership | `beneficial-ownership-lookup` €0.25, `gleif-l2-ubo-lookup` €0.05, `gleif-l2-children-lookup` €0.05, `lei-lookup` €0.05 | as listed |
| Read tender documents | `pdf-extract` €0.30, `contract-extract` €0.50, `translate` €0.05 | as listed |
| Bundles | `vendor-onboard` €1.50, `vendor-risk-assess` €1.80, `kyb-essentials-{cc}` €1.50, `kyb-complete-{cc}` €2.50, `enhanced-due-diligence` €3.00, `customer-risk-screen` €1.00 | as listed |

Not in the catalogue: any EDES, World Bank, SAM.gov exclusions or UK debarment check; any award-notice or winner lookup; any "Russian ownership percentage" calculation. (`vendor-onboard` is described as "everything a procurement agent needs to onboard a new vendor", which is the closest existing match; it is not tied to tenders.)

Sanctions and PEP come from one vendor (Dilisense), per the project's own records.

### 2.8 Who sells this today, at what price

All prices below are from secondary sources (comparison pages and vendor-summary sites) that conflict with each other. Treat them as unverified.

| Vendor | Reported price | Notes |
|---|---|---|
| Tender Radar (UK) | £30 a month | secondary source |
| Stotles | Free plan; paid tiers reported at £50–£150 a month (Basic) and from £495 a month (Growth) | sources disagree |
| Tenders Direct | From £1,359 a year | secondary source |
| Mercell | €195–€310 a month in one source; "not published" in another | unconfirmed |
| Get Tender Alerts | $5 / €5 / £5 a month, UK and 43 European countries | gettenderalerts.com |
| TendeRadar EU | Pro €49 a month, Business €149 a month | tenderadar.eu |
| Tenders.guru, Tengo, Tenderlake, Hermix | No price found | |
| Free MCP servers and TED's own alerts | €0 | |

The prices say bidders pay about €5 to €500 a month for discovery and alerts, with the low end near free. A Strale per-call price of €0.50 a search cannot beat a €5-a-month flat alert. The verification half has no per-call competitor that I could find; TendeRadar bundles company checks with alerts at the monthly prices above. That may mean a gap, or it may mean buyers do the checks inside their own procurement platforms. I could not tell which.

## 3. Opportunities for Strale

Build size: S = a bundle or small change on existing tools, M = new executor plus tests, L = new data service under the DEC-20260428-B bar.

| Tool or monitor | Who calls it | The job | Data source and lane | Size | Price that fits | Demand evidence | Who already offers it | Strale overlap |
|---|---|---|---|---|---|---|---|---|
| **A. `tender-winner-check`** (bundle). Input: a TED notice number, or winner identifier plus country. Output: who won, registry record, status, insolvency flag, sanctions result, notice facts (buyer, value, date) | Buyer, auditor and bidder agents; competitor-research agents | Check that an awarded winner is real and clean | TED API (preferred) plus existing registry, insolvency and sanctions tools (preferred) | S | About €0.50 (assumption; the parts cost about €0.30–0.50); under the band | Indirect: OCP red-flag guide names untraceable winners; Tenderlake sells award history. No agent buyer evidenced | Tenderlake (award history only, not winner checks); Open Contracting red-flag tools; ARACHNE (Commission, not public) | `ted-procurement` partly; `vendor-onboard` for the checks |
| **B. `bidder-exclusion-screen`** (bundle). Input: company and country, optional board members. Output: insolvency, tax-debt list status (CZ, HU, SK where available), sanctions, PEP of officers, debarment lists once added | Buyer-side agents, bidder agents checking themselves | Evidence for Article 57 grounds that are checkable | Registries and lists as in 2.5 (preferred or allowed with checks). Debarment lists need terms read first | S now, M with debarment lists | €0.80 (current parts) up to €1.50 (once lists are added) | Legal duty on buyers (Art 57, 59, 60). No agent buyer evidenced | Procurement platforms (inside their own suites); price unknown | `vendor-onboard`, `kyb-essentials-{cc}`, `insolvency-check`, `cz-unreliable-vat-payer` |
| **C. `russia-ownership-screen`** (Article 5k). Input: bidder and optional subcontractors. Output: ownership chain to the ultimate owner, percentage by Russian nationals or Russia-based entities, 50% and 10% flags | Buyer-side agents; bidders preparing their own declaration | Mechanical check the Commission FAQ tells buyers to do | Registries, GLEIF, beneficial-ownership data (preferred). Ownership gaps are common; the output must say where the chain breaks | M (L if Strale builds the ownership graph itself) | €0.50–€1.00 | Rule itself is strong evidence of need. No evidence of agents buying it | Compliance vendors (price not found) | `beneficial-ownership-lookup`, `gleif-l2-ubo-lookup` |
| **D. `tender-watch`** (monitor). Input: CPV codes, countries, since-date. Output: new notices since last run, with a cap and a spending limit | Bidder agents | Alerting | TED API (preferred) | S–M | €0.10–€0.20 a run to be near free alternatives | Strong for discovery in general; Strale has no edge | Many; some free | Upgrade of `ted-procurement` |
| **E. `winner-red-flags`** (monitor). New awards in a country or CPV class, flagged for newly registered winner, no registry trace, single bidder | Watchdog, auditor, journalist agents | Early warning | TED API plus registries | M | €0.20–€0.50 a run | OCP guide names these flags; paying demand not shown | Open-source red-flag tools exist (a Hungarian one exists; source not recorded) | Builds on A |
| **F. `ted-procurement` v2** | Same callers as D | Add since-date, notice type, winner fields, more than 10 results | TED API | S | Keep €0.50 or lower | Our own call data would show; I have not looked | Free TED MCP servers | Replaces current tool |
| **G. Debarment-list lookup** (EDES public list, World Bank, UK list) | Buyers, bidders | Exclusion evidence | Lists as in 2.5; terms to read | M; L if Strale keeps a versioned copy (DEC-20260428-B bar) | €0.10–€0.20 | The lists exist because rules require use. Paying demand not shown | OpenSanctions mirrors EDES and World Bank (as a data provider) | None |
| **H. Bid drafting** | Bidders | Write bid | Tender documents plus an LLM | M | Unknown | Crowded; vendors named above | Tengo, Tenderlake, many | `pdf-extract` only |

Compliance flag: **B, C and G are compliance-specific products**. They fall under the DEC-20260812-A gate: customer discovery on the compliance track must happen before any of them is built beyond a test. A is a factual lookup bundle and arguably not compliance-specific, but it will be sold to the same buyers, so I would treat it as the cheapest way to get discovery evidence rather than as proof of demand.

Self-built bar: **C and G become self-built data services** the moment Strale stores ownership graphs or a versioned debarment dataset. DEC-20260428-B then applies: versioned dataset, stale-data circuit breaker, source manifest per response, dispute endpoint, methodology page. Calling the source live on each request (no stored dataset) keeps them outside the bar, but only where the source allows per-call use.

Customer-data boundary: none of these may use Strale transaction evidence to find or contact buyers (DEC-20260815-A). Named prospects must come from public research.

## 4. Top three picks, and a cheap test for each

None of the tests spends money or contacts anyone.

**Pick 1. A: `tender-winner-check`.**
Why: smallest build, official source, plugs into tools already sold, and nobody I found sells the check.
Cheap test: pull 100 recent award notices from TED across five countries Strale already supports (for example SE, NO, DK, FI, FR), using the anonymous API. Count how many carry a winner identifier, and how many of those resolve in the matching `*-company-data` tool through a dry run. Pass if at least about 60% resolve (my own threshold, not derived from evidence). If fewer, the product is a niche (fine for a few countries) and the pick drops to "later". Also read the TED licence text in the API docs for the notice data itself.

**Pick 2. C: `russia-ownership-screen`, but only as a gated discovery test.**
Why: it is the one rule that creates a repeat mechanical check, and the Commission itself tells buyers to ask for ownership evidence. Strale already has ownership tools.
Cheap test: take 20 companies (use public ones: large listed groups and a handful of small registry companies found from public notices), run the existing ownership tools, and record how often the chain reaches an ultimate owner in the Commission's meaning. If it reaches the end in fewer than half the cases, the product cannot honestly promise a percentage, and the pick becomes "ownership with stated gaps" at best. The DEC-20260812-A customer-discovery gate applies before any build; I am not proposing outreach here, only that the gate is named.

**Pick 3. D: `tender-watch` as the test of DEC-20261220-B monitors.**
Why: the data has no lane risk and the work is mostly the monitor mechanics (since-date, deduplication, spending cap), which would be reused by every later monitor. I am not recommending it as a revenue bet. Free and near-free alternatives exist, so expect it to prove the monitor mechanics, not the market.
Cheap test: replay the last seven days of TED for three CPV classes and three countries, and measure notices per day, duplicates and cost per run, and look at our own aggregate counts of `ted-procurement` calls over the last 90 days. Pass if the mechanics run unattended within a €0.02-per-run cost and our own `ted-procurement` call count is non-trivial. If `ted-procurement` has had almost no calls, that is itself evidence against D.

## 5. Rejected ideas, and why

| Idea | Why not |
|---|---|
| Tender discovery as the flagship | Crowded, with free MCP servers and €5-a-month alerts. Strale's per-call price cannot compete. |
| **Bid writing or submission** (H) | Submitting is a legally binding act, and no vendor I found does it autonomously. Drafting is crowded by LLM wrappers. No catalogue strength to bring. |
| **SAM.gov exclusion lookup** | Needs a personal API key from a registered account, terms bar bots and data mining under a login. The key means a sign-up that only Petter may do under DEC-20261027-C. If Petter ever signs up, re-read the terms first; if they bar this use, SAM.gov is a blocklist candidate. |
| **Scraping national portals** | Many portals' terms are unread. Where they forbid automated access, that is the never lane. Official APIs exist for the larger ones. |
| **Commercial aggregators** (Tenders.guru, Tussell, Creditsafe-class) as a source or resale | Never lane under DEC-20261023-A, even per call. |
| **Reselling a vendor's tender feed** | Against vendor terms in most cases; never lane. |
| **A criminal-conviction check** (Art 57(1)) | I found no public EU-wide source. Without one, any answer would be invented. |
| **Building on COM(2026) 590** | A proposal, not law. |

## 6. Open questions

1. **Do agents or their owners pay for the checking half?** Everything I found on demand is about discovery. This is the biggest gap, and it can only be closed through the compliance-track discovery gate, not by research.
2. **How complete is TED's winner data?** One notice in one country was tested. A hundred is the first test in section 4.
3. **TED notice-data licence and rate limit.** The reuse decision (2011/833/EU) says free reuse with attribution; I did not find a statement for the notice data in the API docs. The rate limit is undocumented; third parties report about 3 requests a second.
4. **Terms for the EDES public list, World Bank API and UK debarment list.** Not read.
5. **Doffin (Norway) API terms** and **Germany's procurement data service**: not researched.
6. **Vendor prices.** All from secondary sources that conflict. None confirmed on a vendor's own pricing page.
7. **Does the TED notice include a winner name?** I requested `winner-name` and did not see it returned.
8. **Our own call data for `ted-procurement`.** Not looked at. It is the cheapest piece of demand evidence Strale has.
9. **Does a Sweden-style tax-debt check exist?** I found no public list. Unknown.
10. **The 2026 Russia-sanctions amendment** is known to me only from a search summary. Not relied on.
