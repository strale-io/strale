---
doc_type: research
type: market
topic: agent-verticals-procurement
question: Which checkable facts and recurring jobs in business purchasing, supplier onboarding and accounts payable would AI agents pay Strale for per call, and which Strale tools, bundles or monitors fit?
date: 2026-12-21
status: current
sources:
  - https://www.aap.com.au/aapreleases/cision20260724ae10996/
  - https://thepaypers.com/payments/news/lianlian-digitech-and-visa-complete-agent-initiated-b2b-payment
  - https://itbrief.com.au/story/visa-lianlian-launch-ai-led-business-payments-in-asia
  - https://paymentsjournal.com/visa-tests-ai-agents-for-supplier-payments
  - https://ramp.com/blog/ramp-ap-agents-announcement
  - https://www.grantthornton.nl/en/insights-en/tax/btw/recent-e-invoicing-developments-in-europe/
  - https://eftsure.com/statistics/business-email-compromise-statistics/
  - https://www.electronicpaymentsinternational.com/comment/how-ap-leaders-can-stop-phony-account-change-requests/
  - https://www.bitdefender.com/en-us/blog/hotforsecurity/supplier-bank-details-changed-scam
  - https://www.ecb.europa.eu/paym/retail/instant_payments/html/instant_payments_regulation.en.html
  - https://kpmg.com/de/en/home/insights/2025/10/verification-of-payee.html
  - https://taxnews.ey.com/news/2025-0955
  - https://www.dihk.de/en/service-portal/for-business-owners-and-entrepreneurs/e-invoicing-general-transitional-period-ends-in-2027-for-larger-companies-194854
  - https://www.sap.com/estonia/products/financial-management/partners/trustpair-trustpair-payment-fraud-prevention.html
  - https://trustpair.com/pricing/
decisions:
  - DEC-20261023-A
  - DEC-20261023-B
  - DEC-20261220-B
  - DEC-20260812-A
  - DEC-20260815-A
---

# Procurement: what agents would pay Strale to check

Written 2026-12-21. Read-only research: no sign-ups, emails, forms or paid
tools. Evidence tags: **[P]** primary page read in this lane, **[S]** search
summary or secondary source only, **[V]** vendor's own marketing, **[C]** the
Strale repo or the live catalogue pulled from api.strale.io on 2026-12-21.
Vendor and fraud-vendor figures are directional, not audited. This file widens
and replaces the first-pass supplier-change note from the same PR.

## 1. Answer first

1. **The agents are real but early, and the money they move is mostly
   undisclosed.** Visa and Lianlian ran a first live agent-initiated B2B payment
   in July 2026; Visa, BILL and Billtrust ran a live pilot where agents paid
   invoices through supplier portals. Neither release says anything about
   checking the supplier first. [P]/[S]
2. **The gap Strale can fill is "is this supplier who they say they are, and
   still fine to pay?"** That is a set of cheap public-record lookups an agent
   cannot do from its own head: VAT status, company status, insolvency,
   sanctions, bank-code sanity.
3. **Buyers pay enterprise prices for bank-account controls, but I could not
   confirm a figure.** One search summary gave about €39,000 a year for
   Trustpair; the reviewer found no page carrying it (the SAP listing returned
   403, Trustpair's own page says "get a quote"). Treat it as **unconfirmed**.
   Strale's per-call tools cover the company, not the bank account, so the
   comparison is not like for like. [S]
4. **Strale's catalogue already covers most of it.** `vat-validate`,
   `iban-validate`, `sanctions-check`, `vendor-onboard` (€1.50),
   `invoice-verify-{cc}` (€2.50) and the KYB bundles exist. The new thing is
   *repeat* use, not new data. [C]
5. **Best bet: a "supplier status re-check" monitor** (weekly re-run of tax
   ID, company status, insolvency and sanctions on a supplier list, billed per
   run with a spending cap). It fits DEC-20261220-B and needs no new data
   source. It does **not** detect changed bank details; Strale cannot see those.
6. **Do not build:** a bank-detail change monitor, a name-to-IBAN match, or
   anything that reads a customer's mailbox or ERP.
7. **Demand is unproven.** I found no public number of agent calls to any
   verification API. The cheapest proof is Strale's own call logs (section 4).

## 2. Findings

### 2.1 Who the agents are, and who builds, buys and pays

Three groups, from the evidence:

- **Payment networks and fintechs building the rails.** Visa and Lianlian
  (LoopXPay, listed in Visa's Agentic Directory); Visa with BILL and Billtrust;
  Visa with Ramp; Mastercard Agent Pay expanding into business purchasing.
- **Spend and AP platforms building the agents.** Ramp AP agents; AppZen;
  Melio; Coupa, Ivalua, Zycus and Levelpath supplier-onboarding agents.
- **Finance teams as the buyer.** The agent acts for a company's AP or
  procurement team, inside controls the team set (limits, approvals).

Who pays Strale in this picture is **not the end company**. It is the
*builder* of the agent or workflow: a platform, a fintech, or a developer who
wires Strale tools into an agent that onboards or pays suppliers. Today the
named platforms already have their own checks or vendor partners, so the
realistic first buyers are smaller builders without such partners.

### 2.2 What they do today (live, pilot, announced)

| Item | Status | What happened | Source |
|---|---|---|---|
| Visa + Lianlian LoopXPay | **Live**, one transaction | First live agentic B2B payment, 24 July 2026, within preset controls; amount undisclosed; release is silent on supplier vetting. | https://www.aap.com.au/aapreleases/cision20260724ae10996/ [P]; also https://thepaypers.com/payments/news/lianlian-digitech-and-visa-complete-agent-initiated-b2b-payment [S], https://itbrief.com.au/story/visa-lianlian-launch-ai-led-business-payments-in-asia [S] |
| Visa + BILL + Billtrust | **Live pilot** | Agents paid invoices via supplier portals using tokenised credentials; no supplier or bank-detail checks mentioned; no volumes. Dated 20 Oct 2026. | https://paymentsjournal.com/visa-tests-ai-agents-for-supplier-payments [P] |
| Ramp AP agents | **Live** (vendor claim) | Agents code bills, run "60-plus fraud signals", recommend approvals and pay by card in the vendor's portal. The page does not say how vendor data or bank-detail changes are checked. Auto-coding and approval recommendations for Ramp Plus; others on a waitlist. | https://ramp.com/blog/ramp-ap-agents-announcement [P][V] |
| Supplier-onboarding agents (Coupa, Ivalua, Zycus, Levelpath) | Announced / vendor-reported | Coupa Sept 2026; Ivalua says onboarding fell from 21 days to under 24 hours (vendor claim). I could not open the Coupa page (403). | screen note, PR #1171 [S][V] |
| Mastercard Agent Pay in business purchasing | Announced | Expansion toward business purchasing; ANZ named as a partner on procurement from approved suppliers. No link to commercial cards confirmed. | secondary press, in the screen note [S] |
| Melio | Self-reported | Claims 30,000+ agentic payments and $100m+ annualised volume. Unaudited. | secondary press [S][V] |

My read: payment *execution* is what is moving. Supplier *verification* is the
step the announcements skip, which is the opening, but also the step where the
big platforms may add their own checks.

### 2.3 The checkable facts and jobs at each workflow step

| Step | Question the agent must answer | Public checkable fact | Strale tool today |
|---|---|---|---|
| 1. Find / shortlist supplier | Is this a real, active company in the claimed country? | Registry status, legal form, address | 18+ `*-company-data` tools (€0.05 to €0.80) [C] |
| 2. Onboard supplier | Is the tax ID valid and does the name match? | VIES result; tax-ID format | `vat-validate` €0.02, `tax-id-validate` €0.02, `vat-format-validate` €0.02 [C] |
| 3. Onboard supplier | Is the entity or its owners sanctioned? | Sanctions lists | `sanctions-check` €0.20 (Dilisense, 120 lists) [C] |
| 4. Onboard supplier | Is the bank account plausibly this company's? | IBAN structure, bank name from code | `iban-validate` €0.05, `iban-to-bank` €0.02, `bank-bic-lookup`, `swift-validate` [C]. Name-to-account match: not available (see 2.5) |
| 5. Receive invoice | Does the invoice match a real supplier and a valid VAT number? | VAT validity, required invoice fields | `invoice-extract` €0.50, `invoice-validate` €0.02 [C] |
| 6. Pay invoice | Any red flag right now (insolvency, tax-reliability flag)? | Insolvency registers; Czech unreliable-payer flag | `insolvency-check` (UK), `french-insolvency-check`, `no-bankruptcy-check`, `cz-unreliable-vat-payer` €0.05 [C] |
| 7. Ongoing | Did anything change since onboarding? | Same facts, re-run | Nothing recurring today; this is the monitor idea |
| 8. E-invoice receipt | Is the sender reachable on the e-invoice network? | Peppol participant lookup | No Strale tool in the live list [C] |

Bundles already stitching steps 1 to 6: `vendor-onboard` €1.50,
`invoice-process` €0.50, `kyb-essentials-{cc}` €1.50, `kyb-complete-{cc}`
€2.50, `invoice-verify-{cc}` €2.50 (about 25 countries), `vendor-risk-assess`
€1.80. [C]

The repo also holds a manifest for `invoice-counterparty-check` at €0.75
(tax ID, official status and sanctions with evidence per check) [C]. It did
**not** appear in the live catalogue I pulled on 21 Dec. Whether it is live is
**unknown**; check before anyone quotes it.

### 2.4 Which rules create demand

- **Instant payments and Verification of Payee.** Euro-area banks have had to
  offer name-to-IBAN matching since 9 Oct 2025; non-euro EEA states follow by 9 July 2027 (ECB; KPMG's page says 1 Jan 2027 for the extension, so that date is **disputed**). This *reduces* the value of a bank-account check Strale could
  sell, because the bank offers it, and Strale is not a payment provider.
  https://www.ecb.europa.eu/paym/retail/instant_payments/html/instant_payments_regulation.en.html
  [S]; https://kpmg.com/de/en/home/insights/2025/10/verification-of-payee.html
  [S]
- **E-invoicing mandates.** Poland: KSeF mandatory from 1 Feb 2026 for
  taxpayers with 2024 sales above PLN 200 million and from 1 April 2026 for
  others, with the smallest "digitally excluded" taxpayers to 1 Jan 2027, as
  the Ministry of Finance told parliament on 31 March 2025 (reported by EY, and
  by Orbitax/Pagero for the later dates). Germany: every domestic business
  must be able to *receive* structured e-invoices since 1 Jan 2025; *issuing*
  is mandatory from 1 Jan 2027 above about EUR 800,000 prior-year turnover and
  from 1 Jan 2028 for all (reported by DIHK and others). Belgium: domestic B2B
  mandatory from 1 Jan 2026; France from Sept 2026; EU cross-border from 1 July
  2030 (ViDA), per one Dutch advisory note whose German dates were internally
  inconsistent.
  https://www.grantthornton.nl/en/insights-en/tax/btw/recent-e-invoicing-developments-in-europe/
  [S]; https://taxnews.ey.com/news/2025-0955 [S];
  https://www.dihk.de/en/service-portal/for-business-owners-and-entrepreneurs/e-invoicing-general-transitional-period-ends-in-2027-for-larger-companies-194854
  [S]. **The Polish and German dates now agree across several secondary
  sources, but I read no Ministry of Finance or BMF text. Treat all of them as
  unverified against an official source before any public use**, and the
  Germany "exceeding vs at least EUR 800,000" wording as unsettled. These
  mandates create invoice *volume* in structured form, which helps automation;
  they do not by themselves require a supplier check.
- **Supply-chain due diligence (CSDDD).** Transposition reportedly moved from
  26 July 2026 to 26 July 2027, first application 2028. Sources conflict.
  Unverified. Relevant mainly to large companies, not to small agent builders.
- **UK failure-to-prevent-fraud offence** (large organisations, from 1 Sept
  2025). From memory only; **unverified**. Do not cite it publicly.
- **Fraud pressure, not law, is the strongest driver.** The AFP 2025 survey, as reported, says over a third of payment-fraud attacks were fake bank-change requests, and 71% of organisations were targeted by payment fraud (not BEC). A figure of $3.05bn US business-email-compromise losses in 2025 came via a vendor summary the reviewer could not open or confirm: **unverified**. The standard
  control is a call-back to a number already on file.
  https://eftsure.com/statistics/business-email-compromise-statistics/ [S][V];
  https://www.electronicpaymentsinternational.com/comment/how-ap-leaders-can-stop-phony-account-change-requests/
  [S]; https://www.bitdefender.com/en-us/blog/hotforsecurity/supplier-bank-details-changed-scam
  [S] (cited for the call-back control only)

### 2.5 Who already sells tools for this, and at what price

| Seller | What | Price evidence |
|---|---|---|
| Trustpair | Account and supplier controls | **Price unconfirmed.** A search summary gave about €39,000 a year plus €3,500 setup for 2,500 controls; the cited SAP page returned 403 and Trustpair's page says "get a quote". Another SAP listing says price on request. https://www.sap.com/estonia/products/financial-management/partners/trustpair-trustpair-payment-fraud-prevention.html [S]; https://trustpair.com/pricing/ [S] |
| Eftsure, Tipalti, Kyckr, Sanctions.io | Payee verification, AP, KYB, sanctions | No public per-check price found. |
| Creditsafe | Credit and company reports | Pay-per-report roughly £5 to £15 for UK reports; a median buyer about $25,830 a year (Vendr, third party) [S] |
| Dun & Bradstreet | Company and credit data | Quote-based. An Apify actor lists $0.05 per profile and $0.08 per credit score but needs a D&B subscription [S] |
| SurePay, iPiD, MonitorPay, TrueLayer | Name-to-IBAN match | See `docs/diligence/payee-assurance-v1-section-1-iban-name-match.md` [C]. Needs licensed bank-data access Strale does not have. |
| Coupa, Ivalua, Zycus, Ramp, AppZen | Suites with built-in checks | Bundled in platform pricing. |

Reading: two price points exist. Enterprise annual contracts (tens of
thousands of euros) and tiny per-record API fees. The €0.02 to €2.50 Strale
range sits in the second, which suits agents but is also where commodity
pricing bites. Trustpair verifies bank accounts and detects change; Strale would verify the company, so the two are **not like for like**.

### 2.6 Data sources and their lanes (DEC-20261023-A)

| Source | Use | Lane | Check |
|---|---|---|---|
| VIES (EU Commission) | VAT validity, name | **Preferred** (official API) | Privacy statement says use is monitored daily and abusive IPs blocked; no numeric limit found. A weekly re-check of a few hundred suppliers is far below abuse levels, but limits are **unknown**; batch politely. |
| Statutory registries (Companies House, Brønnøysund, Bolagsverket, etc.) | Company status, insolvency | **Preferred** where an official API exists; **allowed with checks** where it is a per-call page read | Terms **not re-checked in this lane (unverified)**; record each registry's terms before launch. |
| Dilisense | Sanctions screening | **Allowed with checks** (vendor data, resale terms recorded per DEC-20261023-A) | Already in production. |
| IBAN structure data | IBAN validity, bank name | **Preferred** (public standard and registry) | No site is read per call. |
| Czech MF ČR web service | Unreliable payer flag and published accounts | **Preferred** (official service) | In production. |
| Peppol Directory | Is a supplier on the e-invoice network | **Allowed with checks, terms unverified** (public REST API; spec says automated querying is intended) | **Terms unverified**: the docs page returned 403 to me. No rate limits found. SML migration deadline 31 Aug 2026 was reported; the Directory is incomplete because SMP providers' updates are not mandatory. [S] |
| Name-to-IBAN networks (SurePay, iPiD) | Account-holder match | Not Strale's to resell (needs licensed access) | **Rejected.** |
| Customer mailbox, ERP, supplier portals | Spot bank-detail changes | **Never** (logins) | **Rejected.** |

No site named above is read per call by scraping. I found no site in this lane
that forbids and enforces against automated access, so I have **no new
blocklist candidate**.

## 3. Opportunities for Strale

Build size: S = under a day on existing tools; M = a few days, one new
data source or a stored list; L = new data service under DEC-20260428-B.
Prices marked "above band" need a founder decision.

| # | Tool or monitor | Who calls it | The job | Data source + lane | Size | Price that fits | Demand evidence | Who already offers it | Strale overlap |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Supplier status re-check monitor** (weekly) | An AP or onboarding agent holding a supplier list | Re-run tax ID, company status, insolvency and sanctions; report only what changed | VIES (preferred), registries (preferred / allowed with checks), Dilisense (allowed with checks) | M | €0.30 to €0.75 per supplier per run; spending cap per monitor (DEC-20261220-B) | Fraud and onboarding pain is documented [S]; **no public repeat-call evidence** | Trustpair, Eftsure (enterprise, bank-focused); D&B/Creditsafe monitoring (credit-focused) | High: wraps `invoice-counterparty-check` (if live), `vat-validate`, `sanctions-check`, `*-company-data` |
| 2 | **Supplier onboarding pack with evidence** | A procurement or onboarding agent | One call, one evidence record per check, for a new supplier | Same as above plus IBAN structure (preferred) | S | Exists as `vendor-onboard` €1.50 and `kyb-essentials-{cc}` €1.50 | Onboarding agents are the most mature use case (vendor-reported) [V] | Coupa, Ivalua, Zycus (in-suite); KYB vendors | Very high: already in catalogue. **KYB sold as compliance hits DEC-20260812-A.** |
| 3 | **Invoice-to-supplier check** | An AP agent before paying | Does the invoice's VAT ID and company exist, is the IBAN valid, is the sender domain sane | VIES, IBAN data, domain tools (preferred / allowed) | S | `invoice-verify-{cc}` €2.50; `invoice-process` €0.50 | AP fraud stats [S][V]; Ramp uses 60-plus signals [V] | Ramp, AppZen (in-platform); Trustpair | Very high: exists |
| 4 | **Peppol participant lookup** | An e-invoicing agent | Can this supplier receive e-invoices; what is their endpoint | Peppol Directory REST API (allowed with checks; **terms unverified**) | S | €0.02 to €0.05 | Mandates raise e-invoice volume [S]; no direct evidence of agent demand | Peppol access points, e-invoicing platforms (usually bundled) | None today |
| 5 | **Supplier risk-change digest** | An AP team's agent | Weekly one-line summary of suppliers that changed status | Output of #1 | S on top of #1 | Included in #1 | Same as #1 | Eftsure, Trustpair alerts | Builds on #1 |
| 6 | **Bank-detail change monitor** | AP agent | Alert when a supplier's bank account changes | Customer ERP or email (**never**) or bank VoP (not resellable) | L | n/a | Strong fraud demand [S] | Eftsure, Trustpair, SurePay | **Rejected** |
| 7 | **Name-to-IBAN match** | AP agent | Does account holder name match supplier | Licensed bank data (not available) | L | n/a | VoP now offered by euro-area banks [S] | SurePay, iPiD, banks | **Rejected** |
| 8 | **Supplier due-diligence file for large buyers** (CSDDD-type) | Compliance agent at a large buyer | Ownership, sanctions, adverse media per supplier | Dilisense, registries | L | €5 or more (**above current band, founder decision**) | CSDDD dates unverified | KYB and ESG data vendors | Partial: `kyb-complete-{cc}`; **needs DEC-20260812-A discovery**; if self-built UBO/adverse data, **DEC-20260428-B bar** |

## 4. Top 3 picks and a cheap test for each

None of these tests spends money, signs up anywhere or contacts anyone.

**Pick 1: Supplier status re-check monitor (#1).**
Why: reuses existing tools, fits the decided direction, solves the "is it still
fine" question that onboarding agents skip.
Test: the master session (it has production access; this lane does not) counts,
from Strale's own call logs over the last 90 days, how many callers hit `vat-validate`, `invoice-verify-*`, `vendor-onboard` or `kyb-*` **twice or
more for the same tax ID or IBAN**. Read-only query on aggregate counts; do not
use named customer data for outreach (DEC-20260815-A). If repeat callers
number zero, park the idea. Free sources only: no weekly paid re-runs.

**Pick 2: Make `vendor-onboard` and `invoice-verify-{cc}` easier to find for
procurement agents (#2, #3).**
Why: the tools exist and the announcements show agents paying without a vetting
step. This is a naming and discovery job, not a build.
Test: look at `strale_search` and `POST /v1/suggest` golden queries such as
"verify supplier before payment", "onboard vendor", "check invoice fraud" and
confirm these bundles rank in the top three. Search quality is already gated by
`apps/api/src/lib/search/search-quality.test.ts`; add the three queries there.
Compliance framing remains gated by DEC-20260812-A.

**Pick 3: Peppol participant lookup (#4).**
Why: new, small, official source, matches the e-invoicing mandates.
Test: Petter or a session with a browser reads the Peppol Directory's own terms
page (it returned 403 to my fetch) and records whether automated per-call use
is allowed. If terms forbid it, drop the idea. Only then write a manifest.
This test is read-only.

## 5. Rejected ideas and why

- **Bank-detail change monitor (#6).** The fact is in the customer's ERP or
  email. Reading it needs logins (never lane) and Strale would hold payment
  data. Banks and Trustpair-type vendors already cover the control.
- **Name-to-IBAN match (#7).** Needs licensed bank-data access. Strale is not a
  payment provider, and euro-area banks now offer it.
- **Selling to Visa, Mastercard, Ramp or Coupa directly.** These have in-house
  checks or partners; outreach is out of scope in this lane. Smaller builders
  are the plausible buyer.
- **Pricing like an enterprise vendor.** Annual contracts need sales, support and
  security reviews; not a solo-founder motion.
- **Scraping supplier-portal or commercial-aggregator data to fill gaps.**
  Falls in DEC-20261023-A's never lane.

## 6. Open questions

1. Do any agent builders actually call verification APIs repeatedly? No public
   number found. Strale's own logs are the only cheap source.
2. Is `invoice-counterparty-check` live? Manifest exists; not in the live list
   on 21 Dec.
3. Peppol Directory terms and rate limits: unknown (403).
4. VIES numeric limits: unknown. A weekly monitor at scale needs a polite
   batching rule.
5. Official-source dates for Poland, Germany and France e-invoicing and for
   CSDDD: unverified; the secondary sources disagree.
6. Does the UK failure-to-prevent-fraud offence apply to supplier checks in the
   way I recall? From memory only.
7. Will Visa or Mastercard add their own supplier checks to agent B2B flows?
   Not found in any release I read.
8. Real Trustpair price: unconfirmed; no page I or the reviewer could open shows a figure.
9. A stored supplier list for monitors touches DEC-20260815-A. Needs a
   retention rule (redaction at 90 days applies to content) before build.
