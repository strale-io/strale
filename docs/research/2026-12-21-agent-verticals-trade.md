---
doc_type: research
type: market
topic: agent-verticals-trade
question: Which agent jobs in cross-border trade, customs and freight could Strale tools or paid monitors serve, who would call them, and what should be built first?
date: 2026-12-21
status: current
sources:
  - https://rulings.cbp.gov/api/getdoc/hq/2026/H350722.pdf
  - https://www.govinfo.gov/content/pkg/FR-2024-12-31/pdf/2024-30509.pdf
  - https://regulations.justia.com/regulations/fedreg/2024/12/31/2024-30509.html
  - https://commission.europa.eu/news-and-media/news/ensuring-fairness-and-safety-eur3-customs-duty-low-value-parcels-2026-06-29_en
  - https://eur-lex.europa.eu/eli/reg/2026/382/oj
  - https://www.freightwaves.com/news/flexport-mcp-server-ai-agents-freight-booking
  - https://supplychaindigital.com/articles/c-h-robinson-brings-lean-ai-to-ocean-shipping
  - https://www.federalregister.gov/documents/2025/11/12/2025-19846/one-year-suspension-of-expansion-of-end-user-controls-for-affiliates-of-certain-listed-entities
  - https://globalsanctions.com/2026/11/us-bis-extends-suspension-50-rule-coming-into-force-until-10-january-2027/
  - https://www.law.cornell.edu/supct/cert/24-1238
  - https://www.law.cornell.edu/cfr/text/49/387.307
  - https://mobile.fmcsa.dot.gov/QCDevsite/docs/qcApi
  - https://data.transportation.gov/resource/az4n-8mr2.json
  - https://api.gov.uk/hmrc/gov-uk-trade-tariff-api
  - https://www.descartes.com/resources/news/new-auditlog-capability-descartes-helps-organizations-create-auditable-transparent-carrier-selection
  - https://www.ajot.com/news/descartes-adds-audit-logging-to-carrier-vetting-as-supreme-court-ruling-raises-liability-stakes
  - https://www.freightwaves.com/news/transforming-carrier-review-management-into-defensible-documentation
  - https://www.capterra.com/p/10030775/Descartes-MyCarrierPortal/
  - https://ec.europa.eu/robots.txt
  - https://bellingcat.gitbook.io/toolkit/more/all-tools/equasis
  - https://www.emsa.europa.eu/publications/download/4464/2863/23.html
  - https://www.lloydslistintelligence.com/terms
---

# Agent verticals: cross-border trade, customs and freight

Lane: T2 deep dive, `trade`. Date: 21 December 2026. Read-only research: no sign-ups, emails, forms or paid tools were used.

## 1. Answer first

- **Build a US carrier check, then a carrier-change monitor.** Two things happened in January and May 2026. The FMCSA broker bond rule took effect on 16 January 2026. The US Supreme Court, in *Montgomery v. Caribe Transport II*, then let negligent-hiring claims against freight brokers go ahead (14 May 2026). A broker's agent now has a reason to check, and to record that it checked, who it hands a load to. Strale has no US carrier tool today.
- **It fits Strale's band.** The data is US government open data and can be read without a key. A check at about €0.05 and a monitor billed per run (DEC-20261220-B) would sit in the €0.02–€1.00 range. Build size is small.
- **Second: fix what we already sell.** `shipping-track` does not track anything. It pattern-matches the tracking number and returns carrier links, with no carrier lookup. Its catalogue source line says it uses carrier APIs and portals; that label is being corrected in PR 1176. `hs-code-lookup` is a language-model guess, but it is already labelled as one in the live catalogue ("a suggestion, not an official customs classification"), so it needs no fix.
- **Third: a UK and US duty lookup, but price it low.** Official UK tariff data is free under the Open Government Licence. Rival x402 tools charge about $0.004–$0.10 a call. Strale's €0.20 `customs-duty-lookup` would not win on price in those countries.
- **The CBP ruling H350722 is real, and Strale's line is safe, as long as the tool stays general and separate from any entry portal (H272798).** CBP says an AI tool that stops at six-digit codes is not "customs business". Past six digits, tied to a real import, it generally needs a licensed broker. Keep Strale's classification at six digits.
- **Two of the screen's "unverified" items are now confirmed (ruling, rule date). The Supreme Court ruling is confirmed from several law-firm and trade-press summaries, not from the opinion itself.**
- **Most of this sector is compliance-adjacent.** Carrier vetting and restricted-party screening fall under the DEC-20260812-A customer-discovery gate. The cheap tests below involve no contact with anyone.

## 2. Findings

### 2.1 Who the agents are, and who builds, buys and pays

Three groups, in order of how real they are today.

**Platform agents run by the forwarder or carrier itself.** These are live and sold as part of a service.
- Flexport's MCP server (FreightWaves, 29 September 2026) lets an agent track, quote, search rates and book freight. Exceptions go to a human. Claude, ChatGPT and Copilot are named. No price per call was found. Flexport has over 13,000 customers. The same coverage mentions a customs tool that audits entries before filing (a "Winter 2026" release with tariff-refund agents, seen earlier, could not be confirmed).
- C.H. Robinson launched ocean booking agents in China in August 2026, with Asia in Q4 2026 and global in Q1 2027. It says it handles 40+ document types and cut customs processing time by 23%. That is the company's claim, not independently checked.
- Maersk announced an AI customs tool in June 2025 (reported by S&P Global).
- Descartes sells agentic document handling to customs brokers.

These buyers are large and build in-house. They are not likely Strale customers for core work. They may call outside data tools they do not want to maintain (a check on a carrier, a restricted-party list, a tariff in a small country).

**Software vendors who sell to brokers and shippers.** Zonos, Digicust, Avalara and similar sell classification and landed-cost. Vendors claim 70–95% classification accuracy. None of those numbers were verified. These are competitors first, possible resellers second.

**Independent builders.** Shopify-style sellers, small forwarders and developers use agents to answer "what will this cost to land in the UK?" and "is this carrier safe to book?". They pay per call or by monthly plan. Their agents appear in directories as MCP and x402 tools. This is where Strale's pricing model fits best.

Who pays is mostly a business (broker, 3PL, seller) through an API key or wallet. Direct agent wallets show up in x402 listings, but no evidence of volume was found.

### 2.2 What agents do today (dated)

| Job | Status | Source and date |
|---|---|---|
| Track, quote and book freight through an agent | Live (Flexport MCP) | FreightWaves, 29 Sep 2026 |
| Ocean booking by agent | Pilot, rolling out | C.H. Robinson, Aug 2026 (China), global Q1 2027 |
| Customs document processing | Live, vendor claim of -23% time | C.H. Robinson, 2026 |
| AI customs tool | Announced | Maersk, Jun 2025 |
| Carrier-selection logging for audits | Live | Descartes AuditLog, 23 Jun 2026 |
| HS code and duty lookup as paid agent tools | Listed in directories, price and use unverified | x402 and MCP listings, Dec 2026 |

### 2.3 Checkable facts at each step

1. **Classify the goods.** The first six digits of an HS code are international. EU (TARIC, 10 digits), UK (10 digits) and US (HTS, 10 digits) add national digits. In the US, the ten-digit code is what goes on the entry.
2. **Work out duty and landed cost.** Needs the destination tariff, origin (preferences, extra duties), customs value, VAT, and any flat fees.
3. **Check the parties.** EORI for EU and UK importers. VAT numbers. Restricted-party lists (OFAC, EU, UN, UK, BIS).
4. **Prepare paperwork.** Invoice, packing list, origin proof, export declaration. Mostly document work for a model, not a data lookup.
5. **Dangerous goods.** UN number, class, packing group and transport rules (ADR, IMDG, IATA).
6. **Book and vet freight.** For US trucking: carrier identity, authority, insurance, safety record, ownership change, double-brokering signals. For ocean: carrier and forwarder licence.
7. **Track.** Parcel and container status from the carrier.

### 2.4 Rules that create demand

- **EU €3 duty on low-value parcels.** From 1 July 2026 until 1 July 2028, parcels of €150 or less pay a flat €3 per item category (Commission news, 29 June 2026; Council Regulation (EU) 2026/382 of 11 February 2026 on EUR-Lex). It applies to low-value consignments in the IOSS and postal flows; business-to-business flows are outside it and pay the normal tariff. The declarant must classify each item. The EU says nearly 5.9 billion low-value parcels entered in 2025. A "handling fee from 1 November 2026" seen in one summary could not be confirmed; what was found for that date is mandatory product identifiers. Dropped.
- **FMCSA broker financial responsibility (US).** Federal Register notice 89 FR 107021 (31 Dec 2024; docket FMCSA-2024-0280): the compliance date for a $75,000 bond or trust was extended to **16 January 2026**. If the balance falls below $75,000 and is not restored within 7 days (FMCSA's own pages differ on business or calendar days; check 49 CFR 387.307), operating authority is suspended. The provider must tell FMCSA within 2 business days. Cancellation needs 30 days' notice. Federal Register text read. FMCSA's own compliance page was not readable (403).
- ***Montgomery v. Caribe Transport II, LLC* (US Supreme Court, 14 May 2026).** Unanimous. State-law claims that a broker negligently chose a carrier fall within the federal safety exception, so they are not pre-empted. It does not set the duty of care, which stays with state law. Summaries report a concurrence (Kavanaugh, with Alito; seen in few summaries) saying a broker with a reasonable process that "asks the hard questions" should face little liability. It says nothing on shippers. Read in law-firm summaries (DLA Piper, Crowell, Husch Blackwell, Clyde & Co, WTW) and trade press (FreightWaves, Insurance Journal, Bloomberg Law). **The opinion itself was not retrieved.**
- **Market reaction.** Descartes launched AuditLog in MyCarrierPortal on 23 June 2026, tied in its own release to the ruling. It records a carrier's profile, safety record and authority status as they were at the moment of approval. Descartes' claim.
- **BIS 50% "affiliates" rule.** Suspended on 10 November 2025 for a year, extended to 10 January 2027 per four law-firm notes. Not repealed. The Federal Register notice was not read. What happens after January 2027 is unknown.
- **CBP and AI classification.** Ruling H350722 below.
- **Freight fraud.** Trade press describes double brokering, identity theft and AI-driven impersonation of carriers (FreightWaves, TT News and others). No loss figures were verified.

### 2.5 CBP ruling HQ H350722 (checked from the primary text)

- Dated **16 January 2026**. Internal advice about an unlicensed online platform; the platform's name is withheld.
- An AI tool that only derives HTSUS **six-digit** subheadings is not customs business.
- Beyond six digits, a broker's licence is generally required if the result will or may be used for an entry. Ten digits are needed for an entry.
- A disclaimer does not fix it if the tool covers specific goods being imported (cites HQ H290535, 2022).
- A general classification database with a real disclaimer, kept separate from the importer-to-broker entry portal, is allowed (cites HQ H272798, 2017).
- A tool that produces entry data needs a licensed broker to define its decision rules. A tool is not a "person" under 19 CFR 111.1.
- It also covers certifying CBP Form 5106 for importers. That section was not fully read.

For Strale: `hs-code-lookup` (six digits, general) is on the permitted side. `customs-duty-lookup` is EU-only, so US licensing is not engaged. Any new tool that returns ten-digit US codes tied to a shipment should not be built without legal advice (a spend decision for Petter, not taken here).

### 2.6 What Strale already has, and what it really is

Live prices read from `api.strale.io/v1/capabilities` on 21 December 2026.

| Tool | Price | What it actually is |
|---|---|---|
| `hs-code-lookup` | €0.03 | Claude Haiku suggestion at six digits, with alternatives. No customs database. Provenance says `llm-classification`. The manifest calls it "a suggestion, not an official customs classification" |
| `customs-duty-lookup` | €0.20 | EU import duty. Reads the Access2Markets results through a browser service. TARIC data is under CC BY 4.0. Output has `vat_rate: null`. Freshness "aging" |
| `eori-validate` | €0.05 | EU Commission EORI service. EU prefixes and XI only. Points GB numbers to gov.uk |
| `incoterms-explain` | €0.03 | Fixed table |
| `dangerous-goods-classify` | €0.02 | Embedded table of 200+ UN entries (class, packing group, ERG guide). Accuracy and completeness not checked against a source |
| `port-lookup` | €0.05 | Static UN/LOCODE, 175+ ports |
| `shipping-track` | €0.02 | **Pattern-matches the tracking number to guess the carrier and returns links. It fetches nothing and returns no status.** Its catalogue description says "HTTP fetch (carrier tracking APIs and portals)". The manifest says `computed` / `algorithmic`. The catalogue wording is wrong |
| `container-track` | not listed | Code exists; slug absent from the live catalogue, so probably switched off (not confirmed) |
| `shipping-cost-estimate` | €0.15 | Algorithmic estimate for PostNord, DHL, UPS |
| `country-trade-data` | €0.20 | World Bank totals plus embedded 2023 estimates |
| `sanctions-check` | €0.20 | Dilisense, 120 lists including OFAC SDN, EU, UN, UK, SECO, BIS |
| `vat-validate` | €0.02 | VIES |
| `lei-lookup`, GLEIF tools | €0.05 | GLEIF |
| KYB solutions | €1.50 / €2.50 | ×20 countries |

Gaps: no US carrier tool, no GB EORI check, no real parcel status, no UK or US tariff, no ocean-licence tool, no restricted-party list beyond Dilisense.

### 2.7 Who already sells tools for this, and at what price

- **Carrier vetting.** Descartes MyCarrierPortal: Capterra lists the Standard plan from about $500 a month (may be out of date; AuditLog price not found). Highway, Carrier411, MyCarrierPackets and PLS CarrierCheck sell to brokers; no per-check prices found. These sell by subscription to people who vet many carriers. An agent that vets a few a day has no good option today.
- **Classification and landed cost.** Zonos Classify: search snippets of Zonos pages show a $250 a month platform plan including 10,000 classifications and about $0.02 each at a 250,000 tier. A rival blog gave different tiers. The pricing page would not load and some hits were mirror sites. Verify before quoting.
- **Agent-native tools (directory listings, prices and uptime unverified).**
  - An x402 "HTS Lookup" built on USITC HTS data: search free, code lookup and duty estimates about $0.005–$0.01, landed cost with Section 301 duties.
  - "HS Code Classifier" MCP at $0.10 a call, and a UK/US duty lookup at $0.004.
  - TradeCheck MCP: tariff lookup $0.03, freight landed cost $0.07.
  - Several free ones.

**What that means.** Tariff look-ups are going to be near-free. Strale cannot win there on price. Carrier vetting has few agent-native sellers and a clear new legal reason to do it.

### 2.8 Data sources checked

**FMCSA QCMobile API.** Endpoints under `/qc/services/`: carriers by name, DOT number or docket number, plus basics, cargo carried, operation classification, out-of-service, docket numbers and authority. It needs a WebKey from a Login.gov account. That is an account sign-up, so only Petter can do it. No terms, fees or rate limits are stated on the pages read. A third-party guide says about five requests a second triggers errors (unofficial). **FMCSA's copyright and attribution page returned 403, so the terms of use are unread.**

**FMCSA Company Census File on data.transportation.gov (keyless).** One record fetched without a key as JSON. Fields include DOT number, legal name, docket prefix and number, docket status, status code, safety rating and date, carrier operation, power units, physical and mailing addresses, MCS-150 fields, hazmat flag and fleet size. It is updated daily from a database that is a day old, so it is not real time. It holds active, pending and inactive entities. **Its licence and attribution notice are unread.** It does not carry live insurance filings or authority-revocation detail. Those sit in other FMCSA data sets not checked here.

**UK Trade Tariff API (api.gov.uk).** Open Government Licence v3, JSON. Open access and coming rate limits come from secondary sources, not the cited page; not tested here.

**HMRC "Check an EORI number" API.** GB-prefixed numbers. Needs a developer account and keys, which only Petter can create.

**US Consolidated Screening List (trade.gov).** Free key from a developer portal, 11 lists, JSON and CSV. The site says the API has an issue for entries added or changed after 21 April 2025 and points users to the source lists. A reason not to rely on it.

**USITC HTS REST API.** Not verified. EU TARIC web services, AEO and REX registers: not checked.

**Site checks (rule: per-call reads).**
- `ec.europa.eu/robots.txt` disallows `/taxation_customs/dds2/` paths for all agents, including `taric/`, `eos/` and `ebti/`. Strale's `customs-duty-lookup` reads Access2Markets, not those paths. Access2Markets' own robots.txt and terms were not checked here; that read needs the same check. **Flag: the EORI service `dds2/eos/` page is disallowed in robots.txt. Strale's `eori-validate` uses the SOAP web service, not the web page. This is allowed in principle but should be confirmed in the code review for this tool.**
- **Equasis** (vessel and company data). Secondary sources (Bellingcat's tool list, an EMSA-hosted page) say it rules out web robots for automated or regular download and bulk reuse without permission. Equasis's own terms were not retrieved. Treat as forbidding. **Blocklist candidate: equasis.org.**
- **Lloyd's List Intelligence** terms prohibit bulk and scraped use without written permission. Commercial vendor; never.
- **Parcel and tracking aggregators (17track, parcelsapp).** `shipping-track` links to them. Terms not read. Strale does not fetch them today, so there is no issue now. Any upgrade must not scrape them.

## 3. Opportunities for Strale

Lanes are from DEC-20261023-A. Build size S/M/L. "Overlap" is against the live catalogue.

| # | Tool or monitor | Who calls it | The job | Data source and lane | Size | Price that fits | Demand evidence | Who already offers it | Strale overlap |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **`us-carrier-check`** | A broker or shipper's agent, before booking a load | Given a DOT or MC number or a name, return legal name, status, authority, safety rating, fleet size, address, and flags (inactive, status code, recent change). Insurance and revocation detail is not in the census file | FMCSA Company Census on data.transportation.gov (keyless), optionally QCMobile (needs Petter's Login.gov key). **Lane: preferred, pending terms read** (US government open data). Licence and attribution notice unread; must be read first. Sole proprietors' names are returned as published | S | €0.05 | FMCSA rule in force 16 Jan 2026; *Montgomery* 14 May 2026; Descartes AuditLog launch 23 Jun 2026; fraud coverage | Descartes MyCarrierPortal (about $500 a month on Capterra, may be dated), Highway, Carrier411, MyCarrierPackets, PLS; none found at per-call prices | None |
| 2 | **`us-carrier-monitor`** (paid recurring) | The same agent, or a broker's compliance routine | Watch a list of carriers. Report changes in status, authority, safety rating, address or fleet. Keep a dated record of each check (the "I asked the hard questions" record) | Same as 1. **Lane: preferred.** Daily refresh of the source limits it to daily runs | S–M (needs a change store and a per-monitor spend cap, DEC-20261220-B) | €0.02–€0.05 per run per carrier | Same as 1; Descartes sells the record-keeping as a feature | Descartes AuditLog (bundled), subscription tools | None |
| 3 | **`gb-eori-validate`** | Seller's agent shipping to the UK | Check a GB or XI EORI number | HMRC Check an EORI API (government, OGL). **Lane: preferred.** Needs a developer account: Petter | S | €0.05 | Strale's EU tool tells users to go to gov.uk for GB numbers (a visible gap) | HMRC (free) | Extends `eori-validate` |
| 4 | **`uk-duty-lookup`** and **`us-duty-lookup`** | Seller's or forwarder's agent | Duty rate for an HS code and origin, UK and US | UK Trade Tariff API (OGL); USITC HTS (terms not verified). **Lane: preferred** for UK; US to be confirmed | S–M | €0.02–€0.05 | EU €3 duty news; agent-native tools already priced $0.004–$0.10 | Several x402 and MCP tools; official sites free | `customs-duty-lookup` (EU only, €0.20) |
| 5 | **`landed-cost-estimate`** (bundle) | Seller's agent | Given product, origin, destination and value: six-digit code, duty, VAT, flat fees, a total with stated limits | Tariff data (as 4) plus EU VAT rates, Strale's own tools. **Lane: allowed with checks** (the duty step reads Access2Markets; its terms are unchecked). Six digits only (H350722) | M | €0.10–€0.50 | EU €3 rule from 1 Jul 2026; Zonos and others sell it | Zonos, Avalara, Digicust; agent tools at $0.07–$0.10 | Combines `hs-code-lookup`, `customs-duty-lookup`, `vat-rate-lookup` |
| 6 | **`trade-counterparty-screen`** (bundle) | Forwarder's or exporter's agent | Run the counterparty through sanctions lists, plus EORI or VAT and company checks | Dilisense (vendor, resale terms must be confirmed), VIES, EORI, registries. **Lane: allowed with checks.** Compliance-specific: **DEC-20260812-A customer-discovery gate applies.** If Strale builds its own list data: **DEC-20260428-B bar applies.** Using Dilisense as now does not trigger it | S–M | €0.30–€1.00 | BIS rule; sanctions pressure; no per-call volume evidence | Many | `sanctions-check`, `vat-validate`, `eori-validate`, KYB solutions |
| 7 | **Real parcel tracking** | Seller's customer-service agent | Status and last event for a tracking number | Official carrier APIs (UPS, FedEx, DHL developer programmes) or a licensed aggregator. Terms not read. **Lane: allowed with checks until carrier developer terms are read; never if scraping a portal** | M–L (a key per carrier; account sign-ups are Petter's) | €0.02–€0.05 | Flexport and others show agents tracking; no volume evidence for third-party tools | 17track, parcelsapp (free to people), carrier APIs | `shipping-track` (guess only) |
| 8 | **Tariff-change monitor** (paid recurring) | Seller's or broker's agent | Watch an HS code and origin pair and report any rate or measure change | UK Trade Tariff API (daily); EU data under CC BY 4.0 via the existing route; **Lane: preferred / allowed with checks** | M | €0.02–€0.05 per run | EU €3 duty period; tariff volatility; no direct demand evidence | Vendor subscriptions | Partly `customs-duty-lookup` |
| 9 | **Fix `shipping-track` source wording** (in PR 1176; `hs-code-lookup` is already labelled honestly) | (internal) | Make the catalogue say what the tool does | n/a | S | no price change | Claims register rule; honesty | n/a | Same tools |
| 10 | **`dangerous-goods-classify` source check** | Forwarder's agent | Confirm the table matches the UN Model Regulations | UN publication (licence unknown) | S | €0.02 | A wrong packing group is a safety and legal risk | IATA, ADR sellers | Same tool |

## 4. Top three picks and a cheap test for each

**Pick 1: `us-carrier-check`, then `us-carrier-monitor` (rows 1 and 2).**
- *Why:* the only idea with a dated legal reason (16 Jan 2026 rule, 14 May 2026 ruling), a keyless official source, small build, and none found at per-call prices (from searches only). It also fits the "paid recurring monitor" plan.
- *Cheap test, no spend, no outreach:* (a) read the FMCSA copyright and attribution notice from a browser that is not blocked, and the data.transportation.gov terms; (b) pull ten carrier records from the census file and compare the fields with what a broker needs; (c) write three example agent prompts ("is this carrier safe to book?") and see what the answer would lack. If insurance and authority revocation detail is needed and sits in another data set, note that. Success: the census file answers "does this carrier exist, is it active, does it have authority" with one call.
- Gate: carrier vetting is compliance-adjacent. DEC-20260812-A customer-discovery applies before any marketing claim. Building a free-to-read check is not a compliance product by itself; selling it as "broker due diligence" is.

**Pick 2: correct what we already sell (row 9, plus the `eori-validate` robots note). The `shipping-track` label fix is in PR 1176.**
- *Why:* a customer who pays €0.02 for tracking and gets a guess is a refund and a trust problem. The fix costs nothing.
- *Cheap test:* grep the catalogue, manifests and `platform-facts.ts` for "carrier tracking APIs"; run the claims check; list every place that says or implies live status. Confirm `container-track` is off.

**Pick 3: `gb-eori-validate` and `uk-duty-lookup` as a UK pair (rows 3 and 4).**
- *Why:* both sources are official and free, and the UK is the biggest gap next to the EU tools. The EU `eori-validate` already tells users to go elsewhere for GB numbers.
- *Cheap test:* call the UK Trade Tariff API for twenty common commodity codes without a key and check the answer against the GOV.UK tariff page by eye; read the OGL attribution text. For the EORI part, only the sign-up is needed, and that is Petter's.
- Price warning: rivals sell at $0.004–$0.10. Keep the UK pair cheap or make it part of the landed-cost bundle (row 5).

## 5. Rejected ideas and why

- **Scraping carrier portals or parcel aggregators for tracking status.** Lane: never (getting around blocks, terms not read). Tracking needs official APIs or a licence.
- **Equasis or Lloyd's List vessel data per call.** Terms rule out automation (secondary reading for Equasis, terms page for Lloyd's List). Blocklist candidate: equasis.org.
- **Ten-digit US HTS classification for specific shipments.** CBP H350722 puts it in broker territory. Not without legal advice.
- **Competing with Zonos-style subscription classification.** Needs accuracy evidence and a customs-grade dataset Strale does not have. `hs-code-lookup` is a language-model guess.
- **Commercial aggregators for company data** (allabolag, northdata). Already in the never lane.
- **Using trade.gov's Consolidated Screening List as a primary source.** The site flags an API issue; Dilisense is already integrated.
- **A broad "customs paperwork agent" tool.** The job is mostly document work for a model; there is no checkable data source to sell.
- **Selling carrier checks to named brokers using call history.** Barred by DEC-20260815-A.

## 6. Open questions

1. FMCSA copyright and attribution terms, and the data.transportation.gov licence for the census file. Unread (403).
2. Does the census file show insurance filings and authority revocations, or is that another FMCSA dataset? Not checked.
3. The text of *Montgomery* itself. Only summaries read.
4. Whether any EU handling fee exists beyond the €3 duty. Not confirmed.
5. BIS affiliates rule: the Federal Register notice for the extension, and what happens after 10 January 2027.
6. USITC HTS API terms; EU TARIC web service terms; AEO and REX registers. Not checked.
7. Carrier developer terms (UPS, FedEx, DHL) for a real tracking tool.
8. Per-check prices for Highway, Carrier411 and MyCarrierPackets. Not found.
9. Whether the rival x402 tools have real use. Directory listings only.
10. Did a customer ever ask for any of this? No evidence either way. This is a gap that DEC-20260812-A says to close before a compliance product.
11. The `dangerous-goods-classify` table has no stated source or review date.
12. Is `container-track` deliberately off? Not confirmed.
