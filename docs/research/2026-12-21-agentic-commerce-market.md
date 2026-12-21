---
doc_type: research
type: market
topic: agentic-commerce-market
question: How big and how real is agentic retail commerce in December 2026, who are the players and who already sells tools into it, and where is there room for a small per-call tool library like Strale?
date: 2026-12-21
status: current
sources:
  - https://www.salesforce.com/news/press-releases/2026/12/03/cyber-week-results-2026/
  - https://www.digitalcommerce360.com/2026/11/25/adobe-online-holiday-spending-data/amp/
  - https://www.digitalcommerce360.com/2025/12/09/morgan-stanley-ai-agentic-shoppers-385-billion-online-sales/
  - https://www.emarketer.com/content/cyber-week-tests-retailers-appetite-ai-agents
  - https://www.emarketer.com/content/state-of-ai-shopping-assistants
  - https://www.borskollen.se/podcasts/marknaden/ai-agenter-som-shoppar-vad-star-pa-spel-med-erik-wikander-pa-fran-wilgot-ai
  - https://wilgot.ai/blog-and-media/wilgot-raises-3m-to-make-products-work-for-both-humans-and-ai
  - https://www.ehandel.se/e-handelsprofilerna-gar-in-i-svenska-ai-bolaget-fyller-kassan-med-30-miljoner
  - https://www.startup.eu/investments/wilgot-3-m-seed-11-2026
  - https://www.mkse.com/daniel-wellington-saljer-20-procent-mer-efter-anvant-wilgot-ai-i-12-veckor/2026/11/19
  - https://www.breakit.se/artikel/45061/myrqvist-vill-na-ut-bredare-med-chatgpt-visst-tar-marginalen-en-liten-small
  - https://www.agenticcommercecommons.org/acc-save-the-date.pdf
  - https://www.swedma.se/content/uploads/2026/10/E-BAROMETERN-2026.pdf
  - https://www.svenskhandel.se/globalassets/guide-ai-agenter.pdf
  - https://www.realtid.se/it-tech/ai-kapar-shoppingkon-nu-vill-svenskarna-slippa-kopa-sjalva/
  - https://www.realtid.se/it-tech/ai-agenter-som-shoppar-blir-vanligare-men-amazon-blockerar-dem/
  - https://www.mynewsdesk.com/se/tradera/subjects/foeretagande
  - https://api.tradera.com/llms-full.txt
  - https://thefintechtimes.com/klarna-launches-agentic-product-protocol-to-make-100m-products-readable-by-ai/
  - https://aimagazine.com/news/klarna-plugs-practical-agentic-commerce-into-chatgpt
  - https://ucp.dev/
  - https://www.shopify.com/news/spring-26-edition-dev
  - https://glama.ai/mcp/categories/ecommerce-and-retail
  - https://registry.modelcontextprotocol.io/v0/servers?search=shopping&limit=30
  - https://channel3.ai
  - https://docs.rye.com/api-v2/api-comparison
  - https://dev.to/ritza/best-serp-api-comparison-2025-serpapi-vs-exa-vs-tavily-vs-scrapingdog-vs-scrapingbee-2jci
  - https://api.strale.io/v1/capabilities
  - https://api.strale.io/v1/solutions
  - docs/strategy/2026-10-23-data-access-risk-rule-proposal.md
  - docs/strategy/2026-12-20-next-revenue-layers.md
decisions:
  - DEC-20261023-A
  - DEC-20261023-B
  - DEC-20261220-B
---

# Agentic retail commerce: how real is it, and where could Strale fit?

Lane L6 (market) of the agentic-commerce research program. Read-only desk research, 2026-12-21. Nothing was signed up for, bought or contacted. Each claim carries its source and the date it was true. Where the evidence ran out, the text says "unknown".

## 1. Answer first

1. **Agents influence a lot of shopping; they complete very little of it.** Salesforce says $77.5B of Cyber Week 2026 sales were "driven by AI and agents", but its release never says how many purchases an agent finished. In Sweden, the PostNord report (June 2026 survey) says agents "cannot yet complete online purchases for consumers".
2. **The big numbers are forecasts, and sellers of agent products paid for or wrote most of them.** US 2030 forecasts range from $190B to $1T, and the global ones go higher, depending on what is counted. Treat them as marketing.
3. **The checkout war is not going to a small player.** OpenAI shut its ChatGPT Instant Checkout in March 2026. Google's agent checkout is live in the US and Canada but not in any EU country. Shopify, Stripe, Adyen and Klarna own the payment side. Strale should stay out of it.
4. **Sweden has real activity, but on the merchant side.** Wilgot raised about SEK 30M, Tradera opened an agent API, and Svensk Handel published a guide telling merchants to make their product data machine-readable. The podcast's "Myrqvist gets 7% of customers via ChatGPT" is **unverified**. It traces back to Wilgot (a vendor) and to an AI-written episode summary.
5. **Demand for generic shopping tools is thin and crowded.** Registries list dozens of shopping servers, most for one retailer or region, with tiny usage. Channel3, Shopify Catalog, Rye, Klarna and SERP vendors already cover product search.
6. **Best fit for Strale: verification and readiness tools, not product search.** In order: (a) an agent-readiness audit and weekly monitor for merchants, (b) a shop-trust check for buyer agents, (c) landed cost (duty, VAT, shipping), (d) GTIN and product-recall checks. All of them reuse tools Strale already sells. None needs a new vendor.
7. **Cheapest first test:** bundle (a) and (b) from existing capabilities (size S each), list them, and watch calls for 4–6 weeks. No new data source and no spend.

## 2. How big and how real is it?

### 2.1 What the adoption data says

| Claim | Number | Who said it, when | Who paid or benefits | Actual or forecast | Caveat |
|---|---|---|---|---|---|
| Cyber Week 2026 global online sales | $352.4B | Salesforce press release, 2026-12-03 | Salesforce sells agent products | Actual, extrapolated from its own data plus "market assumptions" | Not independently audited |
| Of which "driven by AI and agents" | $77.5B (nearly 1 in 4) | Same | Same | Actual, "influenced" is not defined | Not the same as bought by an agent |
| Shoppers who started in an AI tool | 1 in 5 | Same | Same | Actual (survey/data mix) | |
| Shoppers who tried a personal agent | 31% | Same | Same | Survey | |
| AI-powered shoppers' spend at checkout | +27% | Same | Same | Actual | Selection effect likely: people who use AI may already shop more |
| Brands with agents grew faster | +69% | Same | Same | Actual | Vendor claim, no method published in the release |
| AI-referred visits to US retail sites | +127% year on year, season to date | Adobe, via DigitalCommerce360, 2026-11-25 | Adobe sells analytics | Actual (traffic, not sales) | Adobe itself says absolute AI traffic is still modest. Last year's growth was +693%, so growth is slowing |
| Adobe Cyber 5 projections | +110% (Cyber 5), +159% (Thanksgiving), +95% (Black Friday), +88% (Cyber Monday) | Same | Same | Projection | One secondary site reports actuals of +163% and +91%; I could not confirm them |
| Authorised an agent to buy | 8% | Salesforce, as quoted in secondary coverage | Salesforce | Survey | Primary not fetched |
| Prefer personal AI agents | 5.7% | eMarketer survey, secondary | eMarketer sells research | Survey | Primary paywalled |
| Trust AI platforms for end-to-end shopping | 7% (vs 25% for retailers) | Bain, secondary | Bain sells consulting | Survey | Primary not fetched |

**Read this as:** AI tools have become a real *starting point* for shopping (roughly one shopper in five, per Salesforce), and AI referral traffic is growing fast from a small base. The share of purchases an agent *completes* is unknown. An "Adyen: under 0.5% of transactions placed by an agent" figure appeared in one summary and I could not find its source, so it is **unverified** and not relied on.

### 2.2 The forecasts, and why they differ by about 35 times

All figures are forecasts for 2030, found in secondary coverage. I did not retrieve the primary reports (the Morgan Stanley page returned an error when I tried).

| Forecaster | Forecast | Notes |
|---|---|---|
| Morgan Stanley, Dec 2025 (via DigitalCommerce360) | $190–385B US agentic spend, 10–20% of US e-commerce | Bank research. Same note: about 23% of Americans bought via AI in the past month; retailer assistants have 4–11% monthly use |
| Bain | $300–500B US, 15–25% | Consulting firm that sells retail strategy work |
| McKinsey, Oct 2025 | Up to $1T US B2C, $3–5T global | Consulting firm |
| Juniper | $1.5T global | Research vendor |
| eMarketer | Nearly 80M US generative-AI shoppers in 2026 | Its own numbers for AI platforms' share of 2026 US retail e-commerce conflict: about 1.5% ($20.57B) in one place, 0.1% of checkouts in another |

The spread comes from definitions: "influenced" versus "agent-completed" versus "AI-assisted". None of these forecasters has a stake in being wrong on the low side, and several sell the work an agent economy would create. Morgan Stanley also notes retailers would need roughly 50% extra transactions to break even on a 5% agent fee, which is a reason retailers may resist.

### 2.3 What the platforms actually did (live, pilot or only announced)

| Platform | Status on 2026-12-21 | Source and date |
|---|---|---|
| ChatGPT Instant Checkout (OpenAI + Stripe, ACP) | **Retired** around 2026-03-24 after launching 2025-09-29. Roughly 12–30 merchants went live, with a 4% fee on Shopify sales. Checkout now happens on the merchant's site or in-app, and merchants still supply product data via ACP | Secondary coverage. One source claims Shopify re-enabled agentic checkout on 2026-11-23; **unconfirmed** |
| Google UCP (with Shopify) | Announced 2026-01-11 with Shopify, Etsy, Wayfair, Target and Walmart. Spec v2026-08-25, vendor-neutral technical committee | ucp.dev |
| Google Universal Cart | Live in the US since 2026-10-15 | Secondary |
| Google agent checkout, other countries | Rolling out in Canada from 2026-11-04. Australia and the UK announced. **Not live in any EU country, and no EU dates announced.** Zalando and Carrefour say they are working with Google | Secondary |
| Shopify Agentic Storefronts | On by default for eligible US merchants since 2026-03-24. Spring '26 edition (2026-06-17) made UCP and the Catalog API self-serve. Sources conflict on API-key requirements and on the legacy MCP cutoff (15 Jun vs 31 Aug) | shopify.com/news/spring-26-edition-dev and secondary |
| Amazon | Sued Perplexity over its Comet agent in Nov 2025. A district court granted an injunction and an appeals court reversed it. Some claims were later dismissed and computer-access claims continue. Reported to have blocked Meta's "Muse" agent in Sept 2026 (secondary) | Secondary. Marketplaces broadly block independent agents |
| Klarna | Agentic Product Protocol launched 2025-12-15 (hosted API over Google Merchant, Shopify and Facebook feeds, claims 100M+ products in 12 markets). Shopping Search app in ChatGPT on 2026-05-20, built on a Product Search MCP server (100M+ products, 13 markets). The purchase happens outside ChatGPT | Klarna's own claims, via fintechtimes and aimagazine |

**Read this as:** the loop is being closed by the platforms that already own the shopper (OpenAI, Google, Shopify, Amazon) and the payment layer (Stripe, Adyen, Klarna). In Europe the closing is further away than in the US.

### 2.4 Standards (five, none settled)

ACP (OpenAI and Stripe), AP2 (Google, v0.2.0), UCP (Google and Shopify), Klarna's APP, and the Agentic Commerce Commons at MIT (founding convening announced for 2026-12-04, a not-for-profit and open-source standard, per its save-the-date PDF). MCP, A2A and x402 sit beneath them as general plumbing. I did not obtain GitHub star or commit counts for the protocol repositories, so I cannot rank them by developer activity. Expect churn: build nothing that depends on one standard winning.

## 3. The podcast, Wilgot and Myrqvist

**The episode.** *Marknaden*, "AI-agenter som shoppar: Vad står på spel? Med Erik Wikander på Wilgot AI", 2026-12-16, 1 h 15 min. Source: the Börskollen episode page. Its summary says it is "Sammanfattat med AI. Kan innehålla fel och är inte investeringsråd." That makes every number in the page an AI-written summary of speech, not a quote.

**The Myrqvist claim: UNVERIFIED.**
- Börskollen's AI summary, chapter 4 (about 54:28): "Skomärket Myrqvist, som är kund till Wilgot, får enligt Wikander 7 procent av sina kunder via ChatGPT."
- Wilgot's own blog says "7% of its customers now arrive via ChatGPT".
- ehandel.se says "Enligt Wilgot … uppges få in 7 procent av sina **nya** kunder via ChatGPT". Customers and *new* customers are different bases.
- No Myrqvist statement, no press interview with Myrqvist and no data export turned up. Breakit has an earlier Myrqvist interview about ChatGPT traffic (article 45061) but it was paywalled, and what I could read gave no 7% figure.
- So the figure starts with Wilgot, a vendor selling to exactly this audience, and the base (all customers or new customers) is inconsistent across sources. I would not repeat it as fact.

**What Wilgot raised, and from whom** (Wilgot blog, ehandel.se, startup.eu, 2026-11-19 and 20):
- $3M (about SEK 30M) seed, led by **Industrifonden**, with Luminar Ventures, Foundry Ventures, Ventures Together and Inovexus.
- Angels: Johan Bäckarlin and Johan Hjelte (Voyado founders), Niclas Mollin (inriver, Occtoo). Earlier backers include Fredrik Posse, Alfred Ruth, Carl Bjerkne and Sebastian Bond.
- Board additions: Andreas Söneby (Industrifonden) and Anders Nygren (Foundry Ventures). One outlet wrongly calls it a Series A.
- Product: "Agentic Product Optimization" (APO), a layer between a merchant's PIM and its channels that generates product pages, feeds, FAQs and structured data in 100+ languages. Every customer starts with a pilot. Pricing is not public (unknown).
- Named customers: Daniel Wellington (reported +20% net sales on optimised products over 12 weeks, from mkse.com, 2026-11-19 — **vendor-reported**, the article is paywalled), J.Lindeberg, Myrqvist and Signify.

**The "MIT standard".** The episode page does not name it. Wilgot's LinkedIn says it joined the Agentic Commerce Commons at MIT as a Founding Architect. The ACC save-the-date describes a 2026-12-04 convening to create an open-source standard where buyer and seller agents find each other, with services for identity, provenance, payments and insurance. It does not say Wikander co-founded it and does not mention a product registry. What the standard will contain: unknown.

**What this tells Strale.** The money in Sweden so far goes to the *merchant* side: making product data readable by agents. That is a proof that someone pays for "make my shop legible to agents". It says nothing yet about someone paying per call for tools.

## 4. The Nordic scene

- **E-barometern Q2 2026 (PostNord, HUI, Svensk Digital Handel; surveys in June 2026, 3,002 and 2,004 respondents).** AI services such as ChatGPT are used by roughly 4–7% of Swedish e-shoppers at each step of the shopping journey (the chart shows 6%, 7%, 4% and 5% across steps; I could not confirm which number is which step). The report: "AI-agenter kan ännu inte slutföra onlineköp åt konsumenterna, men var femte konsument är positiv till att låta dem göra det". It also records that **Tradera opened its platform to AI agents in Q2 2026**.
- **Tradera.** REST API, 100 calls per 24 h by default for third-party listings, an `llms-full.txt` for agents, and Claude Code skills on GitHub (`traderaai/marketplace`). No official MCP server found. A community "Begagnad MCP" covers Blocket and Tradera. Whether Tradera's terms allow a third party to resell its data per call: unknown.
- **Svensk Handel, "guide-ai-agenter" (date not shown on the PDF; based on talks at Paytech Hub with Axel Johnson, Mastercard and Dormy).** Tells merchants to make product data machine-readable (price, stock, attributes, delivery, returns, warranty, reviews, member prices), expose open APIs, follow MCP, A2A and ACP, and build trust (reviews, fulfilment, returns, chargebacks). Its annual "Läget i handeln 2026" has an AI-agent chapter; I found no Swedish usage numbers in it.
- **Consumer surveys (secondary):** about one in five Swedes aged 30–49 would hand Black Week or Christmas shopping to an agent (Realtid, Nordic survey). KPMG Retailpuls 2026, Norway: 1 in 5 open to agents, 55% want AI for price comparison. Deloitte's "State of agentic commerce in Europe" says more than half of European consumers already use AI for shopping (secondary, not read). "Open to it" is not "has done it".
- **Klarna:** its agent moves (above) are global. I found no Swedish consumer usage data.
- **Retailers:** I found **no Nordic retailer launching ChatGPT checkout or Google agent checkout.** Absence in my search is not proof of absence, but nothing surfaced.
- **Size of the base:** Swedish e-commerce reached a record SEK 153B in 2025 (PostNord). PostNord and Svensk Handel growth figures for Q3 2026 conflict.

## 5. Demand signals for tools

### 5.1 MCP registries (checked 2026-12-21)

- **Official MCP registry** (search "shopping", first 30 hits): mostly single-store or single-region assistants (a padel shop, a Miami AV store, Indian independent businesses, Italian cashback links). Some broader ones: Channel3's shopping search (100M+ products), Commerce AI's "governed catalogue", Google-Shopping SERP wrappers, an Amazon and Walmart data server (logimu). Several are duplicated entries. There is no commerce category confirmed in the registry.
- **Glama, E-commerce and Retail category:** 30 servers and 20 connectors. Examples: price lookups for Pokémon cards, Walmart search with price-drop alerts, Geizhals (German price comparison), Amazon.in cheapest-item finder, Shippo (rates, labels, tracking, address validation), and a "live prices by EAN/GTIN" connector. Usage numbers on the page are unlabelled, so I cannot read them as calls.
- **Counts across registries are not comparable** (one 2026-11-20 comparison: Glama 124,343 servers, mcp.so 20,828).
- **npm downloads, last 30 days to 2026-12-20:** `shopify-mcp` 14,090; `mcp-shop-server` 66. Not a measure of agent purchases, but 14k for the leading community Shopify server shows store-admin tools are the part developers actually install.
- **Every Shopify store exposes `/api/mcp`** (secondary), and there are about 14 Shopify servers listed (1 official).
- **Composio and Pipedream:** Composio's Shopify toolkit lists 361 tools (vendor page); Pipedream hosts a Shopify (OAuth) MCP in a Commerce category. Both are store-admin actions (orders, products, inventory). Neither offers price comparison or merchant-trust data. That is a gap, but also a sign that nobody has found paying demand for it there.

### 5.2 x402 Bazaar

Listing counts vary by snapshot (24,816, 34,062 and 93,601), and one host holds about 49% of the latest listings. Median price is $0.01 per call. A February 2026 audit found 58% of services charge a different price from their listing. Commerce is a tiny category (about 16 resources); the highlight is Bitrefill's gift-card storefront. The best organic service had about 261 payers a month. These come from blog posts and crawler reports (dev.to, cp0x.com, forgemesh.io, scoutscore.ai, turnkey.com), not from Coinbase. **Weak evidence.** Read it as: agent payments exist, are cheap, and commerce has no visible winner.

### 5.3 GitHub

ACP is maintained by OpenAI and Stripe, AP2 sits at v0.2.0 (not on PyPI), UCP at v2026-08-25 under a committee, and many "awesome-agentic-commerce" lists exist. I did not collect star or commit counts, so I make no claim about activity.

## 6. Who already sells into this, and at what price

| Offer | What it does | Price I found | Source | Note |
|---|---|---|---|---|
| **Channel3** | Product search and catalogue API, claims 150M+ products and 15,000+ retailers | 1,000 free credits a month, then $0.007 per credit; most calls 1 credit; product details, reviews and price tracking free | channel3.ai | Vendor-reported size. One listing says 100 free calls a day (conflict) |
| **Rye** | Checkout API (agent buys on a merchant site); Rye is merchant of record today with a change planned | Universal Checkout API $149 a month, first month free, no order fees; Sync API charges a GMV-based fee | docs.rye.com | A RootData profile says $0.02–0.03 per request; **unverified** |
| **Shopify Catalog** | Product search across Shopify merchants, self-serve since June 2026 | Listed as free in a Channel3 blog comparison (a biased source); official pricing not confirmed | Channel3 blog 2026-05-26 | Check Shopify's own terms before relying on this |
| **Klarna Product Search MCP / APP** | Hosted product search over merchant feeds | Not found | Klarna, via press | Free to agents as far as I can tell; unknown |
| **SerpApi** | Google results API | From $75 a month for 5,000 searches (about $15 per 1,000) | Third-party comparison (dev.to) | Vendor page not checked |
| **Serper.dev** | Google results API | About $1 per 1,000, down to $0.30 at volume, 2,500 free queries | Third-party comparison | Same |
| **Tavily / Exa / Firecrawl search** | AI search APIs | Tavily about $5–8 per 1,000; Exa about $5–7; Firecrawl about $1.66 per 1,000 | Third-party comparison | Same |
| **Rainforest (Amazon data)** | Amazon product data | From $83 a month for 10,000 credits | Channel3 blog, biased | Amazon terms apply; see section 8 |
| **Amazon PA-API, Google Merchant API** | Official product and feed APIs | Not found | — | Terms and eligibility **unknown**; both are for sellers and affiliates, so resale by a third party is unlikely to be allowed (unverified) |

**Benchmark for Strale.** Search and product data sells at $0.001–0.015 per call, and the market leaders give most of it away. Strale's €0.02–€1.00 band only fits tools where the answer takes real work or comes from an official source (registry, tariff, validation). That points away from product search and toward verification.

**Who pays.** From the evidence: (1) **merchants** pay vendors like Wilgot (pilot-first, price unknown); (2) **platforms** pay nothing and take fees (OpenAI's 4% on Shopify sales, Rye's flat fee); (3) **agent builders** pay per call for data when it's cheap and unavoidable (SERP, scraping, Channel3). The *buyer agent's user* is not paying anyone yet. I found no evidence that agents pay for shop-trust or readiness data today.

## 7. Risks

- **Platforms closing the loop.** OpenAI built a checkout and shut it within six months; Google and Shopify are building in. Any tool that depends on a gap in their stack can be absorbed.
- **Standards churn.** Five proposals in 12 months. Do not bind a tool to one.
- **Low volumes.** Agent-completed purchases are unknown and probably small; retailer assistants have 4–11% monthly use (Morgan Stanley); Swedish agent-completed purchases are described as not yet possible.
- **Marketplaces block agents** (Amazon), so "an agent that checks Amazon for you" is both legally and technically fragile.
- **Vendor-written data.** Most of what is public here is written by parties selling agent products. One or two real customer conversations would be worth more than ten more reports.

## 8. Opportunities for Strale

Ranked by evidence of demand. "Lane" is DEC-20261023-A: *preferred* (official API, licensed data, statutory registry), *allowed with checks* (customer-directed single public fetch that honours robots.txt and stops at blocks; per-call reads of public non-personal sources whose terms permit it; vendor data whose terms permit resale), or *never*. Build size S/M/L is my estimate. Price is in the €0.02–€1.00 band and is a suggestion for Petter or the master to test, not a decision.

| # | Tool or monitor | Who calls it | The job | Data source + lane | Build | Price that fits | Demand evidence | Who already offers it | Strale overlap |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Agent-readiness audit + weekly monitor** for a merchant site: AI-bot rules in robots.txt, `llms.txt`, schema.org Product markup, sitemap, feed endpoints (UCP/ACP/Merchant), speed, meta | Merchant or agency (through its own agent or automation); optionally a buyer agent checking a shop before it buys | "Can an agent read my shop?" and "tell me when it breaks" | The merchant's own public pages, fetched one URL at a time, honest user agent, stops at blocks. **Allowed with checks** | S–M (assemble, plus a new markup/feed check) | Audit €0.10–0.30; monitor €0.05 per run, billed per run under a spend cap | **Strongest.** Wilgot's seed, Svensk Handel's guide, Tradera's agent API all say merchants are spending on exactly this. Not evidence of *per-call tool* demand | Wilgot (generates the content, pilot-based, price unknown); other GEO/AEO tools exist but I did not survey them (unknown) | High: `robots-txt-parse` 2c, `sitemap-parse` 5c, `meta-extract` 3c, `page-speed-test` 5c, `seo-audit` 30c, `tech-stack-detect` 3c. Fits the monitors plan (DEC-20261220-B) |
| 2 | **Shop-trust check** for buyer agents: is this online shop a real, registered, VAT-valid business with a sane domain and no sanctions flag | A buyer agent about to pay an unknown shop; marketplaces and payment tools | "Should I trust this seller?" One call, one verdict, evidence listed | Company registry and VAT (VIES), domain age, SSL, DNS, WHOIS (public). **Preferred** for registry/VAT, **allowed with checks** for the web signals | S (bundle; the missing piece is a check that reads the company name and VAT number from the shop's imprint) | €0.15–0.50 for the bundle | **Moderate-to-weak.** Svensk Handel's guide lists trust (returns, chargebacks, reviews) as a merchant need, and Bain finds only 7% trust AI platforms end to end. No sign yet that agents *request* such a check | KYB checks and website-trust tools exist outside the agent context; I did not survey them | Very high: `domain-trust`, `vat-validate`, ~25 company-data tools, `sanctions-check`, `domain-age-check`, `ssl-check`, `whois-lookup`. This is Strale's flagship used in a new place (DEC-20261023-B) |
| 3 | **Landed-cost check**: duty, VAT and shipping for a cross-border item | A buyer or merchant agent pricing a cross-border cart | "What will this really cost delivered to Sweden?" | Official tariff and VAT tables. **Preferred** | S (extend) | €0.10–0.30 | **Weak-to-moderate.** Cross-border is a stated agent use case but I found no usage numbers | Duty and tax vendors exist; not surveyed (unknown) | High: `customs-duty-lookup` 20c, `vat-rate-lookup` 3c, `incoterms-explain` 3c, `shipping-cost-estimate` 15c |
| 4 | **GTIN/EAN validation and product-safety/recall check** | Any agent comparing products; merchants | "Is this a valid product code, and has it been recalled?" | GTIN checksum and GS1 prefix (local); EU Safety Gate and national recall lists (public). Re-use terms for Safety Gate: **unknown, check before building**. **Preferred** if terms allow | S for GTIN, M for EU recalls | €0.02–0.05 (GTIN), €0.05–0.10 (recall) | **Weak.** A live-prices-by-EAN connector exists on Glama, so EAN is a real key. No demand numbers | GS1 tools exist; recall alerts exist; not surveyed | Medium: `barcode-lookup` 5c, `us-product-recall-search` 5c. `gtin-validate` is absent |
| 5 | **Returns, delivery and terms extractor**: reads a shop's returns/terms page and returns the key facts | Buyer agent; comparison tools | "What's the return window and who pays?" | A single public page the user points at. **Allowed with checks**; output is AI-generated and must be labelled so | M | €0.10–0.25 | **Weak.** Svensk Handel names returns and warranty as data agents need. No usage data | Wilgot generates this on the merchant side (differently) | Partial: `url-to-markdown` 5c, `url-to-text` 2c, `meta-extract` |
| 6 | **Price check for one URL** (user-supplied product page; reads schema.org price and stock) and a price-change monitor | Individual agents | "What does it cost now?" and "tell me if it drops" | A single customer-directed fetch; stops at blocks. **Allowed with checks**; marketplaces with agent blocks must be excluded | S–M | €0.03–0.05 per check | **Weak.** Many tiny single-retailer price servers exist (Waltrack, Geizhals, Amazon.in) with unlabelled usage; shows interest, not paying demand | Channel3 gives price tracking free; Klarna and Shopify Catalog cover search | Partial: `meta-extract`, `url-to-text`. Crowded, so rank last |

**Why this ranking.** Evidence of someone paying exists only on the merchant side (item 1). Items 2–4 reuse Strale's strongest assets (official registries, tariff and VAT data) and cost almost nothing to try, but nobody has shown they are asked for. Items 5–6 are crowded or low-value.

**Cheapest settlement of the ranking:** build items 1 and 2 as bundles over existing tools (size S each), list them with agent-friendly descriptions, and look at call counts after 4–6 weeks. If neither gets paid calls, drop the commerce angle and keep the tools as ordinary web and company-data tools.

## 9. Where Strale should not play

- **Checkout, payments, wallets.** Stripe, Adyen, Klarna, Shopify and Google own it. OpenAI shut its own within six months. Rye shows the fee model and the merchant-of-record burden.
- **Product search and price comparison as a catalogue.** Channel3 (free tier, $0.007 per credit), Shopify Catalog, Klarna's index and Google Shopping wrappers already cover it, mostly free. Strale would have no price advantage and no data advantage.
- **Competing with Wilgot on product-page and feed generation.** It is a pilot-sold, per-merchant service with SEK 30M behind it, and it does not fit a per-call library. Strale's role is the neutral *check*.
- **A competing product-feed or discovery standard.** Five already exist.

## 10. Rejected ideas and why

| Idea | Why rejected | Rule |
|---|---|---|
| Scrape Amazon or other marketplaces, or build price data from them | Amazon is suing and blocking agents. Getting around blocks is never allowed | DEC-20261023-A never-lane: getting around blocks; resale against vendor terms |
| Work around marketplace agent blocks so a buyer agent can still browse | Same | Never-lane |
| Use an aggregator (allabolag, northdata or similar, even per call) as the source for shop or company checks | Commercial aggregators are never-lane | Never-lane |
| Review harvesting, or building reviewer or buyer profiles for resale | Harvests people's data for resale; AML/KYB screening is the only exception | Never-lane |
| Shopping automation that logs into customer accounts or uses fake accounts | Logins and fake accounts are never allowed | Never-lane |
| Resell SERP or Google Shopping data (SerpApi, Serper and similar) as a shopping tool | Allowed only if the vendor's terms permit resale; not yet checked, and Strale already has an open research item on this (`serp-vendor-replacement`) | Allowed with checks only after terms are read; **not built until then** |
| Resell Amazon PA-API or Google Merchant data | Terms unknown and probably for sellers and affiliates only | Do not build until terms are read |
| Reach out to merchants or buyers based on who called Strale tools | The customer-data boundary forbids outreach derived from transaction evidence | DEC-20260815-A |
| Build a competing checkout or an agent wallet | Out of scope (section 9) | Strategy |
| Cold-contact Wilgot, Myrqvist or Industrifonden to verify the 7% claim | This lane is read-only with no contact; contacting someone is Petter's call | Lane rule |

## 11. Open questions and cheap ways to settle them

| Question | Cheapest way to settle | Cost |
|---|---|---|
| Is Myrqvist's 7% true, and of all customers or new ones? | Ask Wilgot or Myrqvist directly (Petter's decision: it is contact), or listen to the episode at about 54:28 yourself. A reader can also look at whether Myrqvist's own shop analytics are public | Free |
| Do buyer agents ask for shop-trust or readiness checks? | Ship items 1–2 as S-size bundles over existing tools and measure paid calls over 4–6 weeks | Near zero |
| Do Serper and SerpApi allow resale, and does Shopify Catalog allow commercial use? | Read their published terms pages (a session can do this; no sign-up) | Free |
| Does Tradera's API terms allow per-call resale of its data to agents? | Read `api.tradera.com` terms and its llms file | Free |
| Can EU Safety Gate data be reused in a paid API? | Read the EU data re-use notice | Free |
| How many agent-completed purchases are there in Sweden? | Unknown; wait for the next E-barometern (Q3/Q4 2026) and Svensk Handel's annual report | Free |
| What does Wilgot charge, and who buys it? | Not public. Public clues only: pilot-first, enterprise-style. Skip until a decision needs it | — |
| Do the GitHub activity numbers for ACP, AP2 and UCP show which standard is winning? | Pull stars, commits and release dates for the three repositories (not collected here) | Free |
| What would a merchant pay for an agent-readiness audit? | One conversation with a merchant Petter already knows. Not outreach from transaction data | Petter's call |

## 12. What I could not verify

- The Myrqvist 7% figure (section 3).
- Morgan Stanley, Bain, McKinsey, Juniper, Deloitte and KPMG primaries: only secondary coverage was read, and the Morgan Stanley page returned an error when I retried it.
- The "Adyen under 0.5%" figure: no source found, so not relied on.
- Whether Shopify re-enabled agentic checkout on 2026-11-23, and whether Adobe's Cyber Monday actuals were +91%.
- Amazon PA-API and Google Merchant API terms and prices; Shopify Catalog official pricing; Rye's per-request price; the vendor pages of the SERP APIs (prices come from third-party comparisons).
- GitHub star counts for ACP, AP2 and UCP; Wilgot's pricing; the date on Svensk Handel's guide.
- The Breakit and mkse.com articles were paywalled, so the Daniel Wellington +20% and the Myrqvist interview were not read in full.
- Which E-barometern chart value belongs to which journey step (the range of 4–7% is the safe reading).
