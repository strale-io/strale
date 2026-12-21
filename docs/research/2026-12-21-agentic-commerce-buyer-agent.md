---
doc_type: research
type: market
topic: agentic-commerce-buyer-agent
question: When an AI agent shops for someone, what must it check before paying, and which of those checks would it pay a Strale tool for per call?
date: 2026-12-21
status: current
sources:
  - https://apivoid.com/api/site-trustworthiness/
  - https://zonos.com/docs/landed-cost/guarantee/pricing
  - https://www.maxmind.com/en/solutions/minfraud-services/pricing
  - https://betterstack.com/pricing
  - https://api.strale.io/v1/capabilities
  - https://api.strale.io/v1/solutions
  - https://github.com/agentic-commerce-protocol/agentic-commerce-protocol
  - https://developers.google.com/merchant/ucp
  - https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information
  - https://open.fda.gov/terms/
  - https://gs1.org/docs/verified-by-gs1/public-verified-by-gs1-tou.pdf
  - https://gs1.org/verified-by-gs1
  - https://gs1.se/en/guides/apis-to-send-share-and-receive-information/
  - https://www.gs1au.org/npc/pub-terms
  - https://ec.europa.eu/safety-gate-alerts/screen/pages/statistical
  - https://eur-lex.europa.eu/eli/dec_impl/2023/975/oj/eng
  - https://www.gov.uk/guidance/product-recalls-and-alerts
  - https://www.gov.uk/api/content/product-safety-alerts-reports-recalls
  - https://www.customs-check.com/en/low-value-parcels-customs-duty
  - https://www.taxually.com/blog/eu-customs-low-value-parcels-us-tariff-reform-2026
  - https://www.federalregister.gov/documents/2026/06/24/2026-12670/indefinite-suspension-of-the-de-minimis-exemption-for-merchandise-arriving-through-all-modes-other
  - https://www.troutman.com/insights/the-800-free-pass-is-gone-cit-confirms-president-can-eliminate-de-minimis-tariff-exemption/
  - https://www.lw.com/en/insights/eu-empowering-consumers-directive-new-rules-on-green-claims-apply-from-27-september-2026
  - https://energy-efficient-products.ec.europa.eu/suppliers_pl
  - https://webgate.ec.europa.eu/safety/consumers/consumers_safety_gate/obligationsForBusinesses/documents/Q&A.pdf
  - https://www.relevantaudience.com/ecommerce-marketing/google-universal-cart-launch-us-search-gemini/
  - https://www.hypotenuse.ai/blog/chatgpts-instant-checkout-the-next-phase-of-agentic-commerce
  - https://alluresecurity.com/blog/agentic-commerce-fraud-ai-shopping-agents/
  - https://www.cnbc.com/2026/03/10/amazon-wins-court-order-to-block-perplexitys-ai-shopping-agent.html
  - https://wisevoter.com/world/us/2026/12/01/amazon-perplexity-comet-lawsuit-proceeds
  - docs/strategy/2026-10-23-data-access-risk-rule-proposal.md
  - apps/api/src/lib/tos-blocklist.ts
  - https://pseconsulting.com/insights/articles/know-your-agent-but-what-about-know-your-merchant-the-trust-gap-at-the-heart-of-ai-commerce/
  - https://corporate.visa.com/en/sites/visa-perspectives/security-trust/the-threats-landscape-of-agentic-commerce.html
  - https://www.digitalcommerce360.com/2026/04/02/visa-mastercard-in-agentic-commerce/
  - https://www.gainfront.com/blog/best-ai-agents-for-procurement/
  - https://auditfriendly.co/software/zip
decisions:
  - DEC-20261023-A
  - DEC-20261023-B
  - DEC-20261220-B
---

# Buyer agents: what a shopping agent checks before it pays

Lane L4 of the agentic commerce research program
(`docs/programs/agentic-commerce/PROGRAM.md`). Research only: nothing here is
built, bought or sent. Dates are 2026-12-21 unless stated. Most of the news
sources I could reach are blogs and vendor posts, not primary documents; each
finding says which kind it rests on.

## 1. Answer first

- **A shopping agent's biggest gap is "is this shop real?"** The payment industry is building ways to prove the *agent* is legitimate (Visa's Trusted Agent Protocol, Google's AP2). Commentators say almost nothing equivalent exists for proving the *merchant* is legitimate. That is the hole a Strale tool fits.
- **Best first bet: a pre-purchase merchant check.** One call that answers "is this shop a real, registered company, how old is the domain, does it publish real contact details, is the owner sanctioned?" Strale already sells every ingredient; what is missing is the glue: shop URL in, legal entity out (finding the company behind a website).
- **Second bet: a recall check.** The US part already exists (`us-product-recall-search`). The EU Safety Gate and UK alerts are not covered. Both are official, free, and look reusable with attribution, but I could not read the exact licence text, so that has to be settled first.
- **Third: landed cost.** The EU's flat €3 duty on small parcels started 1 July 2026 and the US has no duty-free small-parcel route; both change what a "cheap" item really costs. Strale has duty, VAT, FX and shipping pieces but no single "total price delivered" answer.
- **Product identity (GTIN) is a trap.** GS1's open lookup is free to people, but batch and API access go through national GS1 offices under their own agreements. Reselling that per call looks unlikely to be allowed. Strale's current `barcode-lookup` (Open Food Facts) is the safe route and only covers food well.
- **B2B procurement agents are the strongest fit for the KYB products Strale already has**, but the big suites (Coupa, SAP Ariba, Zip) bundle supplier checks themselves. The openings are smaller buyers and agent builders without such a suite. Evidence of demand is vendor marketing only.
- **Demand evidence is thin everywhere.** ChatGPT's in-chat checkout was pulled in March 2026 (secondary sources). Google's Universal Cart went live in the US on 15 October 2026, and UCP merchant onboarding is staged and by selection. No source I found says shopping agents buy third-party tools per call. Treat all of this as unproven until a cheap test says otherwise.

## 2. Findings

### 2.1 Who builds shopping agents, and do they buy tools?

| Player | State (as of source) | Source | Kind |
|---|---|---|---|
| OpenAI / Stripe, Agentic Commerce Protocol (ACP) | Open standard, Apache 2.0, "beta", latest stable version 2026-04-17, OpenAI and Stripe are the founding maintainers | [ACP repo](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol) | Primary |
| ChatGPT Instant Checkout | Launched Sept 2025, pulled back in March 2026 (reports range from 6 to 24 March); ChatGPT now centres on discovery and sends buyers to the merchant's own checkout. Reports say only about a dozen merchants went live | [Hypotenuse](https://www.hypotenuse.ai/blog/chatgpts-instant-checkout-the-next-phase-of-agentic-commerce) | Secondary blogs; OpenAI's own post not read |
| Google, Universal Commerce Protocol (UCP) | Open source; Google's page asks readers to join waitlists (Lodging and Food verticals, partner access), says merchant onboarding is staged, and lists multi-item carts as upcoming; says nothing about checking merchants | [Google UCP](https://developers.google.com/merchant/ucp) | Primary |
| Google Universal Cart | Reported live in the US in Search and Gemini on 15 October 2026; named launch merchants include Nike, Target, Walmart, Wayfair; some checkout features "soon"; Buy button only on eligible listings | [Relevant Audience](https://www.relevantaudience.com/ecommerce-marketing/google-universal-cart-launch-us-search-gemini/) | Secondary; Google's own post not read |
| Visa Trusted Agent Protocol; Mastercard Agent Pay | Card networks verify the agent; Visa says tokens bind credentials to a specific agent | [Digital Commerce 360, 2 Apr 2026](https://www.digitalcommerce360.com/2026/04/02/visa-mastercard-in-agentic-commerce/) | Trade press |
| Amazon (Buy for Me / Alexa+), Perplexity, Klarna, PayPal | **Unknown.** My searches returned nothing usable on their 2026 state | | |

**Do they buy third-party tools?** I found no evidence either way. The protocols describe how an agent talks to a merchant, not what safety data the agent consults first. OpenAI, Google and the card networks build their own checks in-house or leave them out. My honest read: the likelier buyers are *agent builders* (startups, retailers' own assistants, personal-finance and deal apps) who want a ready-made "should I buy here" call, not the big platforms. That is a hypothesis, not a finding.

### 2.2 Merchant legitimacy: the gap

- Security researchers and fraud vendors report agents being steered to fake shops: NordVPN reportedly found 10,000+ fake fashion shops, some surfacing in AI recommendations; Guardio Labs reportedly got Perplexity's Comet browser to buy from a counterfeit store. These are [vendor-reported](https://alluresecurity.com/blog/agentic-commerce-fraud-ai-shopping-agents/) claims I could not trace to the original reports. One benchmark claiming "84% of fake listings bought" comes from a vendor selling fraud tools; I would not quote the number.
- Commentators say the protocols focus on payment integrity, not merchant legitimacy ([PSE Consulting](https://pseconsulting.com/insights/articles/know-your-agent-but-what-about-know-your-merchant-the-trust-gap-at-the-heart-of-ai-commerce/); Visa's [own threats page](https://corporate.visa.com/en/sites/visa-perspectives/security-trust/the-threats-landscape-of-agentic-commerce.html) discusses agentic threats). The phrase "know your merchant" appears in blogs; I found no standard or regulation defining it.
- Visa's "Agentic Directory" is described as a list of merchants Visa verified as participating; critics say it checks technical readiness rather than legitimacy (same blogs; unverified).

**What a "should my agent buy here" check needs, against what Strale has today** (catalogue read 2026-12-21):

| Check | Strale today | Gap |
|---|---|---|
| Domain age and registrar | `domain-age-check` (3c), `whois-lookup` (5c) | None |
| Site security and reputation signals | `ssl-check`, `domain-reputation` (5c; DNS/HTTPS only, no blocklists), `website-security-audit` (a 20c solution, not a capability) | Not a scam-pattern check by design |
| Published contact details | `domain-contact-extract` (5c, direct fetch of the shop's own page) | Does not compare them with the registry |
| Company registry / VAT / LEI | Registries in 20+ countries, `vat-validate` (VIES), `lei-lookup`, `eori-validate` | None |
| Sanctions | `sanctions-check` (20c, Dilisense) | None |
| **Website → legal entity** (read imprint/VAT number from the shop's footer and match to a registry) | Not present as one step | **Main gap.** EU shops must publish identity details; the check is a fetch plus matching |
| Known scam lists / user reports | None | Mostly held by commercial aggregators (ScamAdviser-type), which are **never lane** (section 4); official warning lists may exist and each needs a terms check (not done) |
| Seller-of-record on marketplaces | None | Unknown whether marketplaces expose seller identity in a form that may be read per call |

Strale's solution catalogue already sells company-level bundles (`vendor-risk-assess` 180c, `vendor-onboard` 150c, `kyb-essentials-*` (18 solutions, 147–150c), `website-health` 40c). A shop-level version would be cheaper (hundreds of times a day per agent is plausible; 150c per check is not).

### 2.3 Product identity (GTIN/EAN)

- GS1 says identity and ownership data in Verified by GS1 is openly accessible; "batch querying and API connections" are for GS1 members through their member organisation ([GS1](https://gs1.org/verified-by-gs1), via search snippet; the Terms of Use PDF itself returned HTTP 403, so I **have not read the redistribution clauses**).
- GS1 Sweden says API access requires being its customer and agreeing to its API terms ([GS1 Sweden](https://gs1.se/en/guides/apis-to-send-share-and-receive-information/)). Terms differ by country.
- GS1 Australia's separate product catalogue says its content may not be used for resale or redistribution ([GS1 AU](https://www.gs1au.org/npc/pub-terms)). That is a different service, but it shows the direction.
- **Conclusion:** per-call resale of GS1 data is probably **not** permitted without a licence from GS1. I could not prove it either way. A GTIN *validator* (check-digit and prefix country) needs no data and is free of the question. Matching the same product across shops needs a product database; Open Food Facts (what `barcode-lookup` uses) covers food and some other goods, not general retail. Other sources (Google Merchant, retailer feeds, "UPC databases") are commercial aggregators → never lane, or unknown terms.
- Under the EU's new rules, a **product identifier becomes mandatory per item on distance sales from 1 November 2026** (stated by [customs-check.com](https://www.customs-check.com/en/low-value-parcels-customs-duty); the reviewer also found Commission material saying the same; I did not read the legal text). Agents will therefore see more identifiers in listings.

### 2.4 Product safety and recalls

| Source | Access | Terms (what I could establish) | Strale today |
|---|---|---|---|
| US CPSC recalls | REST, XML or JSON, no key stated; example `saferproducts.gov/RestWebServices/Recall?ProductName=...` ([CPSC](https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information)) | Page says "publicly available to consumers and businesses as well as software and application developers"; no licence or rate limit stated. A data.gov entry labels it public domain (secondary) | `us-product-recall-search` (5c) already live |
| EU Safety Gate (RAPEX), non-food | Portal search; weekly XML export and a public JSON interface described only by third-party scrapers | Official reuse notice not read (page shell only). Sources conflict: attribution-required reuse, CC BY 4.0, or CC0 for the XML. Images excluded. Alerts name products, not people. The Commission and national authorities are joint controllers of the system's data under [Decision 2023/975](https://eur-lex.europa.eu/eli/dec_impl/2023/975/oj/eng) | **Not covered** |
| UK OPSS product alerts and recalls | gov.uk finder; generic gov.uk content API path exists | No dedicated API or licence confirmed; gov.uk content is usually under the Open Government Licence, **unverified for this dataset** ([gov.uk](https://www.gov.uk/guidance/product-recalls-and-alerts)) | **Not covered** |
| US food recalls (FDA via openFDA) | REST API | **CC0 unless otherwise noted** (third-party and GMDN content excepted), commercial use allowed, attribution asked but not required; rate limits exist, numbers not stated on the terms page ([openFDA terms](https://open.fda.gov/terms/), read directly) | **Not covered** |
| UK food recalls (FSA) | Unknown; I did not get a result | Unknown | `food-safety-rating-uk` is hygiene ratings, not recalls |
| EU food recalls (RASFF) | Not searched | Unknown | Not covered |

**Why an agent would pay:** under the EU's General Product Safety Regulation (applicable since 13 December 2024) marketplaces and sellers carry duties around dangerous products and must name an EU responsible person ([Commission Q&A](https://webgate.ec.europa.eu/safety/consumers/consumers_safety_gate/obligationsForBusinesses/documents/Q&A.pdf); law-firm summaries). A consumer agent that buys a recalled child's seat has no legal duty, but its operator carries the reputational risk. **I found no evidence that anyone pays per call for recall checks today**; free alternatives exist (Apify scrapers wrapping Safety Gate are listed, which also signals the data is easy to get and hard to charge for).

A recall call is cheap to build because the sources are official APIs. Its weakness is matching: recalls name product models and brands, rarely GTINs, so "is this exact item recalled?" is a fuzzy match, not a lookup. An honest tool would return "possible matches, with confidence" and say so.

### 2.5 Landed cost

- **EU:** A flat **€3 customs duty per item** on distance-sold parcels up to €150 has applied since 1 July 2026 until 1 July 2028 under Council Regulation (EU) 2026/382 ([EUR-Lex](https://eur-lex.europa.eu/eli/reg/2026/382/oj/eng), adopted 11 February 2026; not read by me), per [customs-check.com](https://www.customs-check.com/en/low-value-parcels-customs-duty) and [Taxually](https://www.taxually.com/blog/eu-customs-low-value-parcels-us-tariff-reform-2026) (commercial advice sites; I could not load the EUR-Lex text). "Item" means a tariff-code line: five identical T-shirts count once, a T-shirt and a watch count twice (customs-check.com). VAT applies from the first euro.
- **EU €2 handling fee:** a Commission delegated regulation adopted 21 September 2026, supplementing Regulation (EU) 2026/2108 (the new Union Customs Code), sets a €2 per-item fee on distance sales. Trade press (MLex, Business Today; found by the reviewer, not read by me) reports it applying from 1 November 2026; one commercial page says it is not yet in force. The delegated act's own number and Official Journal date are **unconfirmed** (an earlier draft here gave "2026/2152"; that could not be confirmed). **Check EUR-Lex before any tool states the fee.**
- **US:** the $800 duty-free small-parcel exemption is suspended indefinitely by two CBP interim final rules (24 June 2026, [Federal Register](https://www.federalregister.gov/documents/2026/06/24/2026-12670/indefinite-suspension-of-the-de-minimis-exemption-for-merchandise-arriving-through-all-modes-other); page did not load here, so this rests on search summaries). The Court of International Trade upheld the suspension on 13 August 2026 ([Troutman](https://www.troutman.com/insights/the-800-free-pass-is-gone-cit-confirms-president-can-eliminate-de-minimis-tariff-exemption/), law-firm summary). Statutory repeal is reported for 1 July 2027. I found no report on any appeal after August: unknown.
- **Why agents care:** comparing a €12 item from a non-EU shop with a €17 one from an EU shop only works with landed price. This is a real calculation job with clear inputs, so it is the most "tool-shaped" idea here.
- Strale parts: `customs-duty-lookup` (20c, EU TARIC via Access2Markets), `hs-code-lookup` (3c, LLM-guessed; a suggestion, not official), `vat-rate-lookup` (3c, static table), `currency-convert` (2c, ECB), `shipping-cost-estimate` (15c, an *estimate* from zone rates, not a carrier quote), `address-validate` (3c). **None adds the new flat duty or the handling fee**, and the HS-code guess is the weakest link, since duty depends on the code.
- Delivery-promise checks: no official data source found; carriers' tracking pages are the only source and rate limits/terms are unknown. Not proposed.

### 2.6 Policy extraction (returns, warranty, delivery)

- Strale has `return-policy-extract` (20c), which reads a shop's policy page and returns the window and conditions. Its data source is listed as web scraping plus Claude; under DEC-20261023-A that is only acceptable as a customer-directed single fetch that stops at blocks and honours robots.txt. I did not audit that implementation (out of scope).
- **Legal minimums to compare against** (from general EU consumer law; I did not re-verify these in this session): the 14-day withdrawal right for distance sales (Consumer Rights Directive 2011/83/EU) and the two-year legal guarantee for goods (Directive 2019/771). The Empowering Consumers Directive (2024/825) also requires information on guarantee and "repairability", per [Latham](https://www.lw.com/en/insights/eu-empowering-consumers-directive-new-rules-on-green-claims-apply-from-27-september-2026) (law-firm summary; check the EUR-Lex text). Sweden, UK and US differ; the comparison is a rule table plus an LLM reading step, so it should say "policy shorter than legal minimum" only with a quoted passage.
- Opportunity: extend the existing tool with a "meets legal minimum? yes/no/unclear, quoted passage" field and a country switch. That is a small build on what is there.

### 2.7 Green claims and certifications

- The EU ban on vague green claims ("eco-friendly", "climate neutral" via offsets, unverified labels) under Directive (EU) 2024/825 applies from **27 September 2026**, without transition ([Latham](https://www.lw.com/en/insights/eu-empowering-consumers-directive-new-rules-on-green-claims-apply-from-27-september-2026); several law-firm pages agree). The separate Green Claims Directive was never adopted; sources disagree on whether its proposal was formally withdrawn, so say only that it is stalled.
- Official data to check against: EPREL (energy labels), which has a free public side ([EPREL suppliers page](https://energy-efficient-products.ec.europa.eu/suppliers_pl)); whether a documented public API exists and under what terms I **could not confirm**. EU Ecolabel register: not researched.
- **Demand is weak and the job is odd for a buyer agent:** energy class is a real purchase criterion for appliances (a legitimate lookup: model number → energy class, annual kWh); "is this green claim lawful" is a seller-side compliance job and belongs to the merchant lane (L3), not here.

### 2.8 B2B procurement agents and suppliers

- Coupa, SAP Ariba and Zip each say they ship AI agents for supplier checks: Coupa on community transaction data, Zip scoring suppliers against a company's own risk framework, SAP Ariba's agents enriching ownership, financials, OFAC and W-9 ([Gainfront](https://www.gainfront.com/blog/best-ai-agents-for-procurement/), [Auditfriendly on Zip](https://auditfriendly.co/software/zip)). These are vendor-friendly comparison blogs, with inconsistent dates; I did not read any vendor's own product page.
- **What this means for Strale:** those suites already bundle supplier checking, so a Strale call matters where (a) the buyer has no such suite, (b) the supplier is outside the suite's data (non-US, small, Nordic/EU registries), or (c) a custom agent built on MCP wants one tool call. I found no evidence that Coupa, Zip or Ariba buy third-party registry data per call. **Unknown.**
- Strale already has `vendor-onboard` (150c, described as "everything a procurement agent needs to onboard a new vendor") and `vendor-risk-assess` (180c). The cheap test is whether any agent builder calls them.

### 2.9 Platforms that fight agent access (data-access check)

The never lane (DEC-20261023-A, item 4) rules out platforms that forbid automated access and actively enforce it; `apps/api/src/lib/tos-blocklist.ts` lists them (Trustpilot, Google Search, LinkedIn and others; Reddit added). Retail has a live fight:

- **Amazon v. Perplexity.** Amazon sued over Perplexity's Comet shopping agent acting on Amazon accounts. A judge granted Amazon a preliminary injunction in March 2026 ([CNBC](https://www.cnbc.com/2026/03/10/amazon-wins-court-order-to-block-perplexitys-ai-shopping-agent.html)). A secondary summary says an appeals court vacated it in August 2026, holding that a user-directed agent is the user accessing Amazon, and that on 30 November 2026 the trial court dismissed the federal claims over the desktop browser but let the iPhone-app and California claims go on ([Wisevoter](https://wisevoter.com/world/us/2026/12/01/amazon-perplexity-comet-lawsuit-proceeds), which itself says docket details should be checked). I did not read the court orders. Status: **unsettled and still in discovery.**
- **Consequence for Strale:** Amazon is not on the blocklist, but it forbids and is demonstrably enforcing against agent access. Any idea that needs Amazon (or another large marketplace that does the same) pages is **rejected below and Amazon flagged as a blocklist candidate** for the master to decide. Nothing in the proposed tools needs a marketplace page: the merchant check reads the shop's own imprint page; the recall, duty and VAT tools use official sources.
- Other retail platforms (Walmart, eBay, Shopify storefronts, Google Shopping): **unknown**; I did not check their enforcement. Any future idea depending on one must be checked first.

## 3. Opportunities for Strale

Lanes under DEC-20261023-A: **P** preferred (official API, licensed data, statutory registry), **A** allowed with checks, **N** never. Prices in the table are my first guesses from Strale's cost to serve, not market-derived; the pricing note after the table sets them against market comparables, and the €0.02–€1.00 band is not treated as a limit (master clarification, 2026-12-21). "Demand evidence" is what I actually found; "none found" means none.

| Tool or monitor | Who calls it | The job | Data source + lane | Build | Price that fits | Demand evidence | Who already offers it | Strale overlap |
|---|---|---|---|---|---|---|---|---|
| **Pre-purchase merchant check** (shop URL → verdict) | Consumer shopping agents; agent builders | Find the legal entity behind a shop, match it to a registry, check VAT, domain age, contact details, sanctions, return a pass/review/stop with reasons | Shop's own public imprint page (customer-directed single fetch, **A**); registries, VIES, RDAP (**P**); sanctions via Dilisense (**A**, vendor terms) | M | €0.15–0.40 per check | Fake-shop reports (vendor-sourced); "know your merchant" gap named by commentators; no buyer found | Consumer scam checkers and fraud vendors (commercial, many aggregate user reports); Visa Agentic Directory (card-network, different job) | High: `domain-age-check`, `whois-lookup`, `domain-contact-extract`, `vat-validate`, `sanctions-check`, company registries, `kyb-essentials-*`. Missing: website→entity step |
| **Merchant re-check monitor** (weekly per approved shop) | Agent operators with a list of preferred shops | Alert when domain registrant, DNS, SSL, company status or sanctions status changes | Same as above (**P/A**) | S–M after the check exists | €0.05–0.10 per run (DEC-20261220-B) | None found | Not found | Same pieces; fits the planned monitor billing |
| **Recall check** (EU + US + UK + US food) | Shopping agents; deal and comparison apps | Given product name/brand/model (and GTIN if present), return possible recalls with confidence and links | CPSC REST (**P/A**: official API, no licence stated); openFDA (**P**, CC0 with noted exceptions); EU Safety Gate (**P** if reuse licence confirmed); UK gov.uk (**A**, OGL unconfirmed) | M (matching is the hard part) | €0.05–0.10 | Legal duties on sellers/marketplaces (GPSR); no evidence agents pay | Free portals; scrapers on Apify (no paid per-call API found) | US part live: `us-product-recall-search`. EU, UK, food: new |
| **Landed-cost calculator** | Cross-border shopping agents; price comparison | Item price + shipping + duty (incl. €3 flat) + VAT + fee → total in buyer's currency | TARIC data via Access2Markets (**P** if a documented API exists, otherwise **A**; confirm), static VAT tables (**P**), ECB (**P**); user-supplied HS code | M | €0.10–0.30 | New EU/US small-parcel rules; no direct buyer evidence | Tax/customs advice firms and calculators (consumer-facing, not agent APIs as far as I saw; not exhaustively checked) | `customs-duty-lookup`, `vat-rate-lookup`, `currency-convert`, `shipping-cost-estimate`, `hs-code-lookup`. Missing: flat-duty logic, handling fee (status unknown) |
| **Returns and warranty check** (policy vs legal minimum) | Consumer agents, procurement agents | Read policy page, say window, who pays return, warranty, and whether it meets the legal minimum, with quoted passage | Shop's policy page (customer-directed fetch, **A**); legal minimums as rule table | S | €0.20 (today's price) | None found | None found for agents; LLM summarisers | `return-policy-extract` (20c) is live; extension only |
| **GTIN validator** (check digit, prefix country, format) | Any listing-processing agent | Is this barcode well-formed; which GS1 country prefix | Pure computation (**P**; no data licence involved) | S | €0.02 | None found | Many free open-source libraries | Partial: `barcode-lookup` (Open Food Facts) |
| **Energy-label lookup** (model → class, kWh) | Appliance-buying agents | Return the registered energy class for a model | EPREL public side (**A/P** pending terms) | M | €0.05 | None found; API terms unconfirmed | Not found | `nl-energy-label` is Dutch buildings, a different thing |
| **Supplier check for procurement agents** (already built) | Procurement agents without a suite | KYB plus sanctions plus risk narrative | Registries and sanctions (**P**) | Done | 150c (existing) | Vendor marketing only; no per-call buyer found | Coupa, Zip, Ariba (bundled) | `vendor-onboard`, `vendor-risk-assess`, `kyb-*` |

**Ranking (my view):** merchant check first (largest overlap, clearest gap, built from lane-P and A sources), landed cost second (clear calculation, new rules), recall check third (cheap sources, hard matching), returns extension fourth (tiny build). The GTIN validator is a free-tier-grade add-on. The merchant monitor follows the check.

**Gates (master addendum, 2026-12-21).** Which ideas hit which gate:

| Idea | Customer-discovery gate (DEC-20260812-A / DEC-20261023-B) | Engineering bar for self-built data services (DEC-20260428-B) |
|---|---|---|
| Pre-purchase merchant check | **Applies to any compliance framing** (KYB, sanctions as a "compliance check"). Sold as shopping safety it is a retail tool, but its sanctions and registry parts are the compliance catalogue; treat the compliance-framed version as gated | Not applicable: reads official sources live per call, builds no dataset |
| Merchant re-check monitor | Same as above | Not applicable |
| Recall check | Not compliance-specific | Applies **if** Strale ingests and keeps its own Safety Gate or UK index (versioned dataset, stale-data breaker, golden tests); a live per-call read of CPSC/openFDA does not trigger it |
| Landed-cost calculator | Not compliance-specific | Applies to a Strale-maintained duty/fee rule table (versioning, source manifest); not to live TARIC reads |
| Returns/warranty check | Legal-minimum comparison is consumer-law, not a compliance product; a "is this seller compliant" framing would be gated | Not applicable |
| GTIN validator, energy-label lookup | No | No (computation / live read) |
| Supplier check for procurement | **Yes: KYB and vendor-risk are compliance products**; already built, sold under the existing track | Not applicable (existing tools) |

### Pricing note: market comparables (master clarification: the band is not a filter)

Figures from search results, then spot-checked by a reviewer against the Apify, MaxMind, Zonos, APIVoid, UptimeRobot and Better Stack pages on 2026-12-21; the IPQS figure and the free-tier sizes are unchecked. Verify before quoting. No comparable is a shopping-agent product.

| Idea | Comparable prices found | What it implies | Suggested price |
|---|---|---|---|
| Merchant check | [APIVoid Site Trustworthiness API](https://apivoid.com/api/site-trustworthiness/) 10 credits per query (credit price on its pricing page, not read); Apify [Product Scam Risk Checker](https://apify.com/trovevault/product-scam-risk-checker) from $1.70 per 1,000 URLs; general fraud APIs IPQS $0.004–0.010 (from search results; its plans page showed no per-query price, so unverified) and [MaxMind minFraud](https://www.maxmind.com/en/solutions/minfraud-services/pricing) $0.005–0.020 per query | A bare URL risk score sells for fractions of a cent. Only the legal-entity match, registry and VAT evidence is differentiated, so price the verdict for that, not the score | €0.15–0.40 stands; below it you gain nothing, above it the cheap scores undercut you. Unproven that anyone pays it |
| Landed cost | [Zonos](https://zonos.com/docs/landed-cost/guarantee/pricing): $2 per order plus 10% of duties, taxes and fees, with a liability guarantee | Market pays per order, and for a guarantee. A calculator with no guarantee is worth much less | €0.10–0.30 for the calculation. A guaranteed landed-cost product is **above current band (founder decision)** only if Strale takes liability, which I do not recommend |
| Merchant re-check monitor | [UptimeRobot](https://uptimerobot.com/) Solo from about $12 a month billed annually (vendor page), [Better Stack](https://betterstack.com/pricing) Responder license $29 a month billed annually (incident management; extra monitors from about $21–25 a month); free tiers of 10 to 50 monitors | Uptime monitoring is a commodity with free tiers, but it does not check company status or sanctions. A per-shop weekly check is a different job | €0.10 per weekly run per shop (about €0.40 a month) is in band. Charging for a monthly bundle of 50 shops at about €15–25 would be **above current band (founder decision)**; no evidence yet that anyone pays it |
| Recall check, returns check, GTIN, energy label | No paid per-call comparable found | Free portals are the substitute | Keep the table prices |

Not found: any paid per-call comparable for a full pre-purchase shop audit or an outcome-priced bundle. If a bundle (merchant check plus recall plus landed cost) were sold as one outcome, I would test €1–2 against a landing page, **above current band (founder decision)**, because I have no evidence of willingness to pay.

## 4. Rejected ideas

| Idea | Why rejected |
|---|---|
| Scam-shop blocklist built on ScamAdviser or similar | Commercial aggregators, even per call: **never lane**, item 5 (DEC-20261023-A). Also resale against vendor terms |
| Shop trust scores from Trustpilot reviews | Trustpilot is a review platform on the blocklist (never lane, item 4), not an aggregator; vendor-bought Trustpilot data is also excluded |
| Marketplace seller verification, price or stock reading on Amazon or similar large marketplaces | Amazon is suing over agent access to its site (section 2.9) and forbids it; reject, and flag Amazon as a blocklist candidate. Same test applies to any marketplace that forbids and enforces against agents |
| Resell GS1 Verified by GS1 or national GS1 catalogue data per call | Batch/API access is member-only under national agreements; resale not shown to be allowed, and the Australian catalogue bans it. Not buildable without a licence. A licence from GS1 Sweden is a possible later question, a spend and accounts decision for Petter |
| Product-matching across shops by crawling retailer catalogues or marketplaces | Bulk collection and block-evasion risk; aggregator-style; **never lane**. Single customer-directed fetches of one page are fine; a catalogue crawl is not |
| Review-based "is the product good" scoring from marketplaces | Reviews of marketplaces are on platforms whose terms prohibit automated reading and are personal-data-adjacent; Strale's `product-reviews-extract` already exists and needs its own lane check, not extension |
| Find the shop's owner personally (names, home address) | Harvesting people data for resale: **never lane** |
| Delivery-promise verification by tracking competitor shipments | No lawful data source found; carriers' terms unknown |
| Using Strale's own call logs to find which shops agents visit and contacting them | Barred by the customer-data boundary (DEC-20260815-A) |
| Green-claim legality checker aimed at buyers | Seller-side compliance job; belongs to the merchant lane, and legal judgement is not a data lookup |

## 5. Open questions and how to settle them cheaply

1. **Does any shopping agent actually pay for third-party checks?** Cheapest test: read the public tool/plugin lists of two or three open-source shopping agents and agent frameworks for merchant-check tools; check whether Strale's current tools show any retail-looking traffic in anonymous aggregate (no outreach, DEC-20260815-A). Costs a few hours.
2. **What does the Safety Gate reuse notice actually say, and is there an official API?** Read the Commission's legal notice and the data.europa.eu dataset entry (my fetches returned page shells). Free. This decides whether the EU recall check is lane P.
3. **Do GS1 Sweden's API terms allow resale?** I could not read the Terms of Use PDF (HTTP 403). A browser read by Petter or a session with access settles it; no email needed.
4. **What is the €2 EU handling fee's delegated-act number and Official Journal date, and does it apply from 1 November 2026?** Read EUR-Lex. Free. Blocks the landed-cost tool's fee logic.
5. **Does EPREL have a documented public API and what are its terms?** Read the EPREL developer page. Free.
6. **What do Perplexity, Amazon, Klarna and PayPal actually run?** My searches returned nothing usable. One further extended search each, using their own announcement pages.
7. **Is a website-to-company match accurate enough?** Cheap test: take 30 real shop URLs across SE, DE, UK and NL, run the existing tools by hand, and count how many resolve to the right registry entry from the imprint alone. This is the make-or-break accuracy question for the merchant check.
8. **Will a buyer pay €0.15–0.40 per shop check, or more for a bundle?** A price-page or landing test measured in signups is cheaper than building; that belongs to T3.

## 6. Limits of this file

- Most source pages were blogs or search summaries; several primary pages (GS1 terms, EUR-Lex texts, Federal Register, Safety Gate notice) did not load. Claims resting on them are flagged in place.
- Several results carried inconsistent dates. I used them only where two or more independent pages agreed, and said so where they did not.
- I did not test any Strale tool against live shops. Catalogue facts come from `GET /v1/capabilities` and `/v1/solutions` on 2026-12-21.
