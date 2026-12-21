---
doc_type: research
type: product
topic: agentic-commerce-synthesis
question: Across the six agentic-commerce lane reports, which shopping-related tools should Strale build first, how do they score on one scorecard, and how do the lanes' contradictions resolve against primary sources?
date: 2026-12-21
status: current
sources:
  - docs/research/2026-12-21-agentic-commerce-standards.md
  - docs/research/2026-12-21-agentic-commerce-rules.md
  - docs/research/2026-12-21-agentic-commerce-merchant.md
  - docs/research/2026-12-21-agentic-commerce-buyer-agent.md
  - docs/research/2026-12-21-agentic-commerce-trust.md
  - docs/research/2026-12-21-agentic-commerce-market.md
  - https://api.strale.io/v1/capabilities
  - https://api.strale.io/v1/solutions
  - https://taxation-customs.ec.europa.eu/customs/eu-customs-reform_en
  - https://openai.com/index/powering-product-discovery-in-chatgpt/
  - https://openai.com/chatgpt/search-product-discovery/
  - https://developers.openai.com/commerce/specs/file-upload/products
  - https://www.pearlcohen.com/ninth-circuit-vacates-injunction-against-perplexitys-ai-shopping-agent/
  - https://blog.ericgoldman.org/archives/2026/08/ninth-circuit-lifts-restrictions-on-agentic-ai-accessing-amazon.htm
  - https://www.americanbar.org/groups/litigation/resources/newsletters/privacy-data-security/ninth-circuit-holds-human-user-not-developer-ai-agent-responsible-websites-accessed/
  - https://www.troutmanprivacy.com/2026/08/ninth-circuit-holds-human-user-not-developer-of-ai-agent-responsible-for-websites-accessed/
  - https://www.mediapost.com/publications/article/419778/perplexity-cant-shake-amazon-wargames-suit.html
  - https://www.bloomberg.com/news/articles/2026-03-10/amazon-wins-court-order-blocking-perplexity-s-ai-shopping-bots
  - https://www.bloomberg.com/news/articles/2026-03-17/judges-let-perplexity-ai-shopping-bots-stay-on-amazon-for-now
  - https://www.financialcontent.com/article/bizwire-2026-12-9-new-agentic-commerce-commons-to-establish-open-standards-for-agent-based-shopping
  - https://www.agenticcommercecommons.org/acc-save-the-date.pdf
---

# Agentic commerce: synthesis of the six lanes

Track T2 of `docs/programs/agentic-commerce/`. This file pulls the six lane
reports (standards, rules, merchant, buyer agent, trust, market) into one
scorecard and one retail shortlist. The final cross-sector shortlist, with
the sector candidates on the same scorecard, is in
`2026-12-21-agent-verticals-synthesis.md`. Research is evidence, not a
decision: nothing here changes a program status or makes a decision record.

## The short version

- **Agent shopping is real but tiny.** On Black Friday 2026 agents placed
  orders at 55% of the retailers sampled but made under 1% of orders
  (CoinDesk, 30 Nov 2026, via the trust lane). OpenAI dropped its own
  checkout in ChatGPT in March 2026 (see contradictions below). Nobody yet
  pays per call for most of the tools the lanes found.
- **Strale's edge is the company behind the shop, not the shop's page.**
  Free scanners already grade "is my site ready for AI agents" (merchant
  lane). No one the lanes found answers "which legal company runs this shop,
  and is it real?" from official registries. That is the flagship data
  (DEC-20261023-B) used for a new job.
- **Two retail ideas make the final shortlist:** the shop and seller
  identity check, and a product feed and markup check for merchants. A
  landed-cost estimate for the new EU €3 duty is next in line: the duty step
  needs a source whose terms are unread, and TARIC is closed to automated
  reading. Everything else waits for demand or sits behind a founder gate.

## How the scorecard works

Seven columns, each scored 0 to 3, total out of 21. The same scale is used in
the verticals file, so the two lists can be merged.

| Column | 3 | 2 | 1 | 0 |
|---|---|---|---|---|
| **Demand evidence** | Paying buyers or priced per-call sellers seen | A rule in force or a priced comparable creates the need | Incidents or commentary only, no buyer seen | Nothing found |
| **Fit with DEC-20261023-B** | Official-source company data (the flagship) | A library tool next to tools buyers already use | A generic library tool | Off-strategy |
| **Data lane (DEC-20261023-A)** | Preferred: official API, registry, computed on customer input | Allowed with checks (customer-directed single fetch, vendor terms) | A needed source's terms are unread | Never lane |
| **Build size** | S, or no build | M | L | — |
| **Price fit** | Inside €0.02–€1.00 | Range straddles €1.00 | Above band | — |
| **Recurring** | A monitor is the natural form | Often re-run | Sometimes re-run | One-off |
| **Defensibility** | No one found doing it with official data | Incumbents only at subscription or enterprise prices | Several per-call competitors | Free tools do it |

Scores are judgement on the lane evidence, not measurements. A one-point
difference is not meaningful; a three-point one is.

## Retail scorecard

Every retail candidate from the six lanes. Lane = which lane report proposed
it. Overlapping ideas are merged and say so.

| # | Candidate | Lanes | Demand | Fit | Lane | Size | Price | Recurring | Defens. | **Total** |
|---|---|---|---|---|---|---|---|---|---|---|
| R1 | **Shop and seller identity check** (shop URL or domain → legal entity → registry, VAT, domain age; sanctions part gated) | buyer, trust, market, rules (traceability bundle) | 1 | 3 | 2 | 2 | 3 | 2 | 3 | **16** |
| R3 | **Product feed and markup check** (ACP/UCP feed fields, product markup, return and shipping markup) | standards, merchant | 1 | 2 | 3 | 2 | 3 | 2 | 1 | **14** |
| R2 | **Landed-cost estimate with a tariff-change re-check** (6-digit HS code in; duty, €3 EU duty, €2 handling fee, VAT out; re-run when rates change) | rules, buyer, market, trade | 2 | 2 | 1 | 2 | 3 | 2 | 1 | **13** |
| R4 | x402 wallet check (age and history; sanctions part gated) | trust | 1 | 2 | 2 | 3 | 3 | 1 | 1 | **13** |
| R5 | GTIN check-digit validation | standards, buyer, market | 1 | 2 | 3 | 3 | 3 | 0 | 0 | **12** |
| R6 | Product recall check beyond the US (EU Safety Gate, UK, openFDA) | buyer, market | 1 | 2 | 1 | 2 | 3 | 1 | 2 | **12** |
| R7 | Price consistency check (feed price vs page price) | merchant, market | 1 | 1 | 2 | 2 | 3 | 2 | 1 | **12** |
| R8 | AI crawler access and agent-readiness check, single page | merchant, market, standards | 1 | 2 | 2 | 2 | 3 | 2 | 0 | **12** |
| R9 | Agent operator check (who runs this agent: Web Bot Auth key, KYA) | trust | 0 | 2 | 2 | 3 | 2 | 1 | 2 | **12** |
| R10 | UCP profile and Web Bot Auth key-file checker | standards | 0 | 1 | 3 | 3 | 3 | 1 | 1 | **12** |
| R11 | Returns policy vs legal minimum | buyer, market | 1 | 1 | 2 | 3 | 3 | 0 | 1 | **11** |
| R12 | Agent-readiness full-site audit plus weekly monitor | market, standards | 1 | 2 | 2 | 2 | 1 | 3 | 0 | **11** |
| R13 | Shop compliance monitor (about €19 per shop a month) | rules | 1 | 1 | 2 | 2 | 1 | 3 | 1 | **11** |
| R14 | EPREL energy-label lookup | buyer | 0 | 1 | 3 | 2 | 3 | 0 | 1 | **10** |

Notes on the scores:

- **R1** merges four lanes' ideas. The buyer lane's "pre-purchase merchant
  check", the trust lane's "merchant trust bundle", the market lane's
  "shop-trust check" and the rules lane's "seller traceability KYB bundle"
  all need the same missing step: read the shop's imprint or VAT number and
  match it to a registry. Strale already has the rest (`domain-age-check`,
  `whois-lookup`, `domain-contact-extract`, `vat-validate`, the
  `*-company-data` tools, `sanctions-check`, `domain-trust`). The imprint
  read is a customer-directed single fetch (allowed with checks); the
  registries and VIES are preferred. Selling the sanctions part, or framing
  any of it as compliance, is behind the DEC-20260812-A discovery gate.
- **R2** scores 2 on demand because Council Regulation (EU) 2026/382 put a
  €3 duty on low-value parcels from 1 July 2026 (charged per tariff
  classification in the parcel, not per physical item; rules lane) and the
  €2 handling fee applies from 1 November 2026 (see contradiction 1), and because
  sellers already price this per call (Zonos about $2 per order plus 10%;
  tariffsapi about $0.02, rules lane). That same competition is why
  defensibility is 1. **Strale's `hs-code-lookup` is an AI suggestion, not a
  ruling**, and is labelled so. The estimate must take a 6-digit code from
  the caller or say plainly that the code was suggested. CBP ruling H350722
  (trade lane) holds that 6-digit classification is not customs business,
  which keeps a 6-digit estimate on the safe side in the US. It scores 1 on
  lane: the duty step reads Access2Markets, whose terms are unchecked (trade
  lane), and TARIC cannot be read automatically, because
  `ec.europa.eu/robots.txt` disallows `/taxation_customs/dds2/`. Recurring is
  2 because the trade lane pairs it with a re-check when tariffs change.
- **R3** joins the standards lane's top pick (feed validator) with the
  merchant lane's markup check. Demand is weak: ChatGPT's native checkout
  had about a dozen merchants live before it was retired (secondary
  sources). The feed spec survives, so the check stays useful for discovery.
- **R8 and R12:** the merchant lane says plainly not to build an "AI
  readiness score": free scanners exist and funded companies (Wilgot, $3M
  seed on 19 Nov 2026; Peec; Otterly; Profound) sell it. Hence 0 on
  defensibility.
- **R4, R9** have their best part behind a gate (a wallet sanctions list
  Strale builds itself needs the DEC-20260428-B engineering bar, and selling
  sanctions or identity screening is behind the DEC-20260812-A
  customer-discovery gate). Any public claim about them also goes through
  the claims register. They are listed for Petter, not ranked for building.
  The trust lane's estimate that 25–30% of x402 traffic is gamed comes from
  a search summary, not a primary source.

## Retail shortlist

Two items carry over into the final shortlist in the verticals file. The
cheap tests spend nothing, contact no one and stay inside DEC-20261023-A.

1. **Shop and seller identity check (R1, 16).** Given a shop URL or domain,
   return the legal company behind it, its registry status, VAT validity and
   domain age, with a plain pass, review or stop. Price €0.15–€0.50.
   *Cheap test (Claude session):* take ten EU shops Moonlighter itself buys
   from, so Strale is the customer directing the fetch. By hand, read each
   imprint once, look the company up in its free official registry and in
   VIES, and record how many resolve to one legal entity. Pass: at least
   seven of ten resolve with no guessing.
2. **Product feed and markup check (R3, 14).** Given a product feed file or a
   product page the merchant owns, list what the ACP feed spec, UCP and
   Google's return and shipping markup require and what is missing. Price
   €0.05–€0.25.
   *Cheap test (Claude session):* run the published OpenAI feed spec's
   required fields against the sample feeds in the public ACP and UCP
   repositories by hand. Pass: the rules fit in one page of checks and the
   samples produce real findings. If the samples are clean, the tool has
   little to say and drops back.

**Next in line: landed-cost estimate with a tariff-change re-check (R2,
13).** Given a 6-digit HS code, value, origin and destination, return duty,
the €3 EU low-value duty where it applies, the €2 handling fee and VAT, and
re-run when rates change. Price €0.10–€0.30. It ties at 13 with two sector
items in the verticals file and is not listed there. *Cheap test (Claude
session):* write ten realistic agent questions ("what will this €40 jacket
from China cost delivered to Sweden?") and work each out on paper from the
published regulation texts and Strale's existing tool descriptions, without
reading TARIC; read the Access2Markets terms. Pass: every answer is
reachable in one call from sources whose terms allow it, and the fee basis
is stated in the regulation text.

Also not shortlisted: GTIN validation (cheap, computed, but no
demand and free elsewhere) and the recall check (blocked until the EU Safety
Gate reuse licence is read).

## Contradictions between the lanes, resolved

### 1. The EU €2 handling fee — resolved (primary source)

The rules lane said the amount was not yet set. That is out of date. The
Commission's customs reform page carries a news item dated 7 October 2026:
"From 1 November 2026, the EU will apply the €2 Union handling fee." It names
Delegated Regulation (EU) 2026/2152 as the act, under the new Union Customs
Code, Regulation (EU) 2026/2108; the same page lists 2026/2152 under its
Union handling fee heading and says "The Commission will determine its
amount in a delegated act". A date of 21 September 2026 for the delegated act, from
secondary sources, is **unconfirmed**. The lanes disagreed because the rules lane predates the news item, the
trade lane left the fee out, and the buyer lane called it per item. **Not
confirmed:** whether the fee is charged per item or per consignment; the
EUR-Lex text did not load. A landed-cost tool must state that basis from the
regulation text before launch.

### 2. ChatGPT Instant Checkout — resolved (primary source)

OpenAI's own pages say it is "moving away from a standalone Instant
Checkout": purchases complete on the merchant's site or app, and OpenAI
focuses on product discovery. The ChatGPT release notes (cited by the
standards lane; not re-read here) carry the shopping change on 24 March
2026; press reports date the shift between 6 and 24
March. The product feed spec is still published and in use. So: the native
checkout is retired, the feeds live on. "About a dozen merchants were live"
comes from secondary sources (Modern Retail, Forrester, Digital Commerce
360). A claim seen in one lane that Shopify switched it back on on 23
November 2026 is **unconfirmed**.

### 3. Amazon v. Perplexity — partly resolved (law-firm analyses; the opinion itself was not read)

- March 2026: the district court (Judge Chesney) granted Amazon a
  preliminary injunction against Perplexity's Comet shopping agent
  (Bloomberg, 10 March 2026).
- March 2026: the Ninth Circuit stayed it, so Comet could stay on Amazon
  for now (Bloomberg, 17 March 2026).
- 4 August 2026: the Ninth Circuit vacated it. On the computer-fraud
  claim, it is the human user, not the AI developer, who accesses the site;
  Comet is "a tool, not a person". The court said it was not creating a new
  legal regime and left contract and terms-of-service claims open (Pearl
  Cohen, Eric Goldman, ABA, Troutman).
- Rehearing en banc was denied (MediaPost); the date one lane gives, 10
  September 2026, is **unconfirmed**. So is the lane's report that
  Perplexity moved to dismiss the amended complaint in mid-October.
- A later district-court ruling narrowed the claims to Perplexity's iOS app
  (MediaPost). Its date is **unconfirmed**; one lane says 30 November.

What it means for Strale: Amazon is still suing over agent access and its
terms still forbid it. Under DEC-20261023-A ("litigating platforms" are in
the never lane) amazon.com stays a **blocklist candidate**, and only Petter
adds to the blocklist.

### 4. The Agentic Commerce Commons — resolved (two different events)

The lanes disagreed on dates and on which part of MIT. They describe two
events. The first convening was held at MIT on Friday 4 December 2026,
organised by Negin Golrezaei and Vivek Farias (MIT Sloan), Ben Vigoda (a
research affiliate of the MIT Design Intelligence Lab and chief executive of
Product Genius) and Yiling Chen (Harvard), with Tom Gruber as a co-founder. The press release
announcing the Commons is dated 9 December 2026. It is a not-for-profit and
has published no standard yet. "MIT Media Lab" in one lane is wrong: the
organisers are from MIT Sloan and the Design Intelligence Lab, and the venue
was given only as MIT. "First standards in mid-January 2027" is what the
press release states; it is a plan, not a published standard.

## Checked against the live catalogue (21 December 2026)

- Already present, so not proposed: `barcode-lookup`, `us-product-recall-search`
  (US CPSC only), `return-policy-extract`, `customs-duty-lookup`,
  `hs-code-lookup` (AI suggestion), `vat-rate-lookup`, `shipping-cost-estimate`,
  `domain-trust`, `website-health`, `page-seo-check`, `robots-txt-parse`,
  `meta-extract`, `wallet-age-check`, `paid-api-preflight`, and
  `eori-validate` (EU EORI numbers; a UK EORI check would be new).
- Absent: GTIN validation, a landed-cost tool, a feed validator, a
  website-to-legal-entity step, any wallet sanctions tool.
- `shipping-track` describes itself honestly now ("work out the carrier from
  a tracking number and return its tracking link"), but its data source field
  still says it fetches carrier tracking. Session #123 is fixing that; no
  further action here.
