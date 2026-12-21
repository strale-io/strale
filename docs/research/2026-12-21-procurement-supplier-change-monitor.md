---
doc_type: research
type: market
topic: procurement-supplier-change-monitor
question: Is there real, reachable demand for a Strale supplier-change monitor in procurement and accounts payable, given agent B2B purchasing, e-invoicing mandates and the tools Strale already sells?
date: 2026-12-21
status: current
sources:
  - https://www.aap.com.au/aapreleases/cision20260724ae10996/
  - https://thepaypers.com/payments/news/lianlian-digitech-and-visa-complete-agent-initiated-b2b-payment
  - https://itbrief.com.au/story/visa-lianlian-launch-ai-led-business-payments-in-asia
  - https://www.grantthornton.nl/en/insights-en/tax/btw/recent-e-invoicing-developments-in-europe/
  - https://eftsure.com/statistics/business-email-compromise-statistics/
  - https://www.electronicpaymentsinternational.com/comment/how-ap-leaders-can-stop-phony-account-change-requests/
  - https://www.bitdefender.com/en-us/blog/hotforsecurity/supplier-bank-details-changed-scam
  - https://www.ecb.europa.eu/paym/retail/instant_payments/html/instant_payments_regulation.en.html
  - https://kpmg.com/de/en/home/insights/2025/10/verification-of-payee.html
  - https://www.sap.com/estonia/products/financial-management/partners/trustpair-trustpair-payment-fraud-prevention.html
  - https://trustpair.com/pricing/
decisions:
  - DEC-20261023-A
  - DEC-20261023-B
  - DEC-20261220-B
---

# Procurement lane: is a supplier-change monitor real demand?

Written 2026-12-21. Read-only: no sign-ups, emails or paid tools. Evidence tags:
**[P]** primary page read, **[S]** search summary or secondary source only,
**[V]** vendor's own marketing. Figures from fraud-prevention vendors are
directional, not audited.

## 1. Answer first

**Do not build a "bank-detail change monitor". Build, at most, a "supplier status
re-check" as a paid recurring monitor on tools Strale already sells, and test
it cheaply before any build.** Three reasons:

1. **Strale cannot see the thing the fraud is about.** A changed bank account
   lives in the customer's ERP or in a supplier's email. Strale only sees what
   a caller sends it. A monitor can re-check public facts about a supplier
   (VAT status, registry status, insolvency, sanctions, whether a submitted
   IBAN is valid and in the supplier's country). It cannot detect that "the
   account changed".
2. **Banks now cover the sharpest moment.** Since 9 October 2025 euro-area banks
   must offer Verification of Payee: a name-to-IBAN match before a SEPA
   payment **[S: ECB and KPMG search summaries; the ECB page itself not read]**. Strale is not a bank and cannot sell that
   check itself (the existing diligence file says the same:
   `docs/diligence/payee-assurance-v1-section-1-iban-name-match.md`). Euro-area
   SEPA payers are partly protected without us. The gap that remains is
   non-euro and non-SEPA payments (non-euro EEA banks have until 9 July 2027
   **[S]**), and the status of the supplier itself.
3. **The agent-purchasing signal is real but thin.** One disclosed pair of live
   agent B2B purchases (Visa and Lianlian, Asia-Pacific, 2026) says nothing
   about supplier vetting. No evidence yet that agents buy in Europe, or that
   anyone pays per call to vet suppliers for them.

## 2. Evidence

### 2.1 Agent B2B purchasing (the screen's first signal)

- 24 July 2026, Singapore: Visa and Lianlian DigiTech announced LoopXPay's
  first live agentic B2B transaction in Greater China. The agent found a
  supplier for a product sample, compared options, ordered and paid, inside
  preset spending and approval limits. Amount and supplier not disclosed
  **[P: press release; V]**.
- A later purchase by "LianLian XWorker" used an agent-specific tokenised
  credential via Visa Intelligent Commerce Connect for an office-supplies
  order in Asia-Pacific **[S: The Paypers, IT Brief; V]**.
- Visa's Agentic Directory identifies verified **agents** to merchants. The
  release says nothing about how **suppliers** are verified or onboarded
  **[P]**. That is the open slot, and also an unproven one: a payment network
  or platform may fill it itself.
- Both are pilots by the networks' own partners, announced by them. Treat as
  proof the rail exists, not as proof of volume or of demand for our tools.

### 2.2 E-invoicing mandates (the second signal)

Dates from one law-firm article dated 18 Aug 2026 **[S, not checked against
official sources]**: Belgium domestic B2B mandatory since 1 Jan 2026 (near
real-time reporting planned from 1 Jan 2028, still a draft); Poland KSeF phased
from Feb 2026; Germany receiving mandatory since Jan 2025, issuing from 2027 and
wider from 2028 (the article is inconsistent); France from Sept 2026; EU-wide
cross-border from 1 July 2030.

What it means for suppliers and AP:

- Structured invoices carry a supplier tax ID and identifiers in machine form.
  That makes "check the supplier named on every incoming invoice" easy to
  automate, which helps `invoice-counterparty-check` (€0.75) more than a
  monitor. It also lowers the need for invoice **extraction** over time.
- A mandate does not by itself verify who is paid or where. Bank details are
  still free text in the invoice. I found no source saying the mandates add a
  bank-account check. That is a gap in what I read, not a finding.
- Mandates are sold by e-invoicing vendors (Tradeshift, Fonoa, Tipalti and
  others turned up in search) as a compliance wave. Supplier risk is a side
  feature there.

### 2.3 Supplier bank-change fraud (the pain is real)

- FBI-reported business email compromise losses in 2025: US$3.05 billion
  **[S: Eftsure summary of FBI figures; V]**.
- An AFP survey: 71% of organisations hit by payment fraud, and more than a
  third of those attacks were fake bank-account-change requests **[S: Electronic
  Payments International]**.
- Standard advice is process: call the supplier on a number already on file,
  use a portal not email, dual approval **[S: Bitdefender, U.S. Bank]**.
  Note the common control is a human phone call, which is what an agent buyer
  cannot do. That is the best argument for a tool, and it is an argument, not
  evidence of demand.

### 2.4 Who sells this today, and at what price

- Trustpair (France): continuous check of a vendor master file for suspicious
  bank-detail changes, sold into SAP and Kyriba. One SAP listing: 2,500 "third
  party controls" a year for €39,000 plus €3,500 setup, two-year minimum, about
  €15.60 a control **[S, V]**. Its own pricing page says "tailored packages for
  enterprise" **[S]**. Other SAP listings say price on request, so the figure is
  one data point, not a price list.
- Eftsure and others sell similar checks to finance teams **[S]**. I found no
  per-supplier public price for Kyckr or Sanctions.io.
- Read: buyers exist and pay enterprise prices through ERP integrations. A
  €0.02 to €1.00 per-call, no-contract tool is a different product for a
  different buyer (agent builders, small AP teams, no ERP). Whether that buyer
  exists in numbers is untested.

## 3. Fit with what Strale already sells

| Need | Existing tool | Gap |
|---|---|---|
| Is the supplier's tax ID valid and the company alive, not sanctioned | `invoice-counterparty-check` (€0.75: VIES, registry status, insolvency, sanctions; name comparison) [P: manifest] | One-shot. No schedule, no "what changed since last time". |
| VAT number valid | `vat-validate`, `tax-id-validate` | Same. |
| IBAN well-formed, which bank, country | `iban-validate`, `iban-to-bank`, `bank-bic-lookup` | Cannot say the account belongs to the supplier (needs VoP, a bank service). |
| Does the invoice match | `invoice-extract`, `invoice-validate` | None for this question. |
| Onboarding file for a new supplier | KYB solutions (`kyb-essentials-{cc}`, `kyb-complete-{cc}`) | Country coverage varies. |

A "supplier status re-check" is the same calls on a schedule plus a stored
previous result and a diff. The state and scheduler are the build; the data
calls exist. The stored previous result also stores a customer's supplier list,
so it touches the customer-data boundary in DEC-20260815-A and needs a retention
rule before it is built.

Honest limit: Strale would report "status changed" (VAT now invalid, company
entered insolvency, sanctions hit, registered name changed). It would not report
"bank account changed". Selling it as bank-change fraud protection would be an
over-claim (claims register, `docs/company/claims.yaml`).

## 4. Data-access lanes (DEC-20261023-A)

| Idea | Source | Lane |
|---|---|---|
| Re-check VAT status | VIES (EU Commission) | preferred (official) |
| Re-check registry status and insolvency | Statutory registries already used by `company-status-check`, `no-bankruptcy-check` | preferred / allowed with checks, as those tools already are |
| Sanctions re-screen | Dilisense via `sanctions-check` | allowed with checks (licensed vendor) |
| IBAN structure and bank | Public IBAN and BIC reference data in `iban-validate` | preferred |
| Name-to-IBAN match | SurePay, iPiD and similar RVMs | not available to Strale without a vendor whose terms permit resale; stays closed per the diligence file |
| Detecting changed bank details in a supplier's emails or portal | Customer mailboxes, supplier portals | never (login access) and out of scope |

## 5. Verdict on "is it real demand"

- **Pain: yes.** Bank-change fraud is widely reported and expensive.
- **Demand for what Strale can actually supply: unproven.** Nothing found shows
  anyone paying per call for supplier re-checks, or any agent doing it.
- **Timing: early.** Agent B2B purchasing is two APAC pilots. The e-invoicing
  waves are real but pull buyers toward e-invoicing vendors.
- **Risk of the wrong build:** a stateful monitor with a stored supplier list,
  a scheduler and alerting is the biggest piece of work in this lane, for an
  unmeasured buyer.

## 6. Cheap tests (inside existing authority; nothing public, no spend beyond the envelope)

1. **Look for monitoring behaviour already in our traffic.** Count repeat calls
   by the same caller on the same tax ID or IBAN across `vat-validate`,
   `tax-id-validate`, `invoice-counterparty-check`, `iban-validate` over the last
   90 days. Real demand for re-checks would already show as repeats. Anonymous
   aggregate only (DEC-20260815-A). **Not run in this session**: no production
   access here. Kill rule: if fewer than a handful of callers repeat, drop.
2. **Prove the diff is useful without building state.** Run
   `invoice-counterparty-check` on 20 public suppliers once a week for 4 weeks
   and see whether anything changes. Cost about €0.75 per run per supplier:
   about €15 a week, about €60 in total, inside the €50 weekly envelope. If
   nothing ever changes, a
   monitor sells reassurance, not information.
3. **Fold into the monitor framework, do not make a separate product.** If
   DEC-20261220-B's paid recurring monitors get built, add "supplier status" as
   one monitor type (VAT, status, insolvency, sanctions) priced per run, with
   the stored-list question answered first.

## 7. For Petter (decision needed from nobody yet)

Recommendation: **keep this as an idea, not a build.** Add the test results
first. Only if test 1 shows repeat callers, or a concrete buyer asks, make
"supplier status re-check" a monitor type under DEC-20261220-B. Do not use
"bank-change fraud" wording in any public text.

Open questions I could not answer: official-source dates for Poland's KSeF
scope and Germany's phases; whether Visa or Mastercard plan their own supplier
checks; Trustpair's real per-supplier price; whether any e-invoicing mandate
adds a bank-account check.
