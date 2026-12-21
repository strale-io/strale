---
doc_type: research
type: market
topic: agentic-commerce-merchant
question: What must an online shop do to be found, understood and bought from by AI shopping agents, who sells help with that today, and which of those jobs could Strale sell per call or as a per-run monitor?
date: "2026-12-21"
status: current
sources:
  - https://www.geekwire.com/2026/judge-blocks-perplexitys-ai-bot-from-shopping-on-amazon-in-early-test-of-agentic-commerce/
  - https://www.mediapost.com/publications/article/419778/perplexity-cant-shake-amazon-wargames-suit.html
  - https://wilgot.ai/
  - https://wilgot.ai/blog-and-media/wilgot-raises-3m-to-make-products-work-for-both-humans-and-ai
  - https://developers.google.com/merchant/ucp/guides/overview/merchant-center
  - https://developers.openai.com/commerce/specs/feed
  - https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/rfcs/rfc.product_feeds.md
  - https://developers.google.com/search/docs/appearance/structured-data/merchant-listing
  - https://developers.google.com/search/docs/appearance/ai-features
  - https://developers.cloudflare.com/ai-crawl-control/features/pay-per-crawl/what-is-pay-per-crawl/
  - https://shopify.dev/docs/apps/build/storefront-mcp
  - https://help.shopify.com/en/manual/intro-to-shopify/pricing-plans/plans-features/shopify-agentic-plan
  - https://www.shopify.com/news/winter-26-edition-agentic-storefronts
  - https://shopify.com/news/agentic-commerce-momentum
  - https://peec.ai/pricing
  - https://otterly.ai/pricing
  - https://www.tryprofound.com/pricing
  - https://www.sitecore.com/platform/ai-search
  - https://www.salsify.com/press-release-salsify-unveils-salsifyiq-first-pxm-intelligence-layer-for-agentic-commerce
  - https://www.akeneo.com/press-release/akeneo-accelerates-commerce-velocity-as-agentic-ai-transforms-digital-engagement/
  - https://ahrefs.com/blog/llmstxt-study/
  - https://www.retailtouchpoints.com/news/adobe-ai-traffic-driving-higher-revenue-per-visit-for-retailers-this-holiday-season/621887/
  - https://openai.com/policies/terms-of-use/
  - https://developers.google.com/merchant/api
  - https://isagentready.com/en/
  - https://www.koongo.com/blog/best-product-feed-software-2026-compared-for-european-e-commerce-merchants/
  - https://www.get-ryze.ai/blog/ai-visibility-tools-pricing-compared-2026
  - https://www.zyte.com/blog/robots-txt-ai-crawlers/
  - https://api.strale.io/v1/capabilities
  - https://api.strale.io/v1/solutions
decisions:
  - DEC-20261220-B
  - DEC-20261023-A
  - DEC-20261023-B
---

# What a shop must do to be bought from by AI agents, and what Strale could sell

Lane L3 (merchant) of the agentic commerce research program. Read-only desk
research, 2026-12-21. Every fact below carries its source and is as of that
date unless stated. "Vendor claim" means it comes only from the seller's own
marketing. "Secondary" means a blog or news summary that I could not check
against a primary page.

## 1. Answer first

- **A shop has five jobs**: clean product data (feed and page markup that agree
  on price, stock, GTIN, shipping and returns), published policies an agent can
  read, letting the right AI crawlers in, being reachable through a platform
  agent channel (Shopify Catalog, Google, OpenAI feed), and a page that loads
  and renders without a human. Most of that is already checkable from public
  pages.
- **The paid help today is dashboards and managed services**, not per-call
  tools. Wilgot sells a managed service with a pilot and no public price. AI
  visibility trackers cost about $29 to $500 a month (Otterly €29-€489, Peec $95-$495) for self-serve tiers. Profound is enterprise-only since September 2026. Feed tools
  run from about $39 a month to custom quotes.
- **Free agent-readiness scanners already exist** (IsAgentReady and several
  others). A plain "score my site" tool will not be a business. What they do
  not obviously offer is a pay-per-call, machine-readable result an agent or
  agency can call in a loop.
- **Evidence that readiness lifts sales is thin.** Adobe shows AI-referred
  visitors convert better, but that is not proof that readiness work caused
  it. Wilgot's +20% net sales is its own claim. Google says no special markup
  or llms.txt is needed for its AI search. I found no independent study.
- **My recommendation**: do not build an "AI readiness score". Build a small
  set of narrow, factual checks Strale is half-way to already (price and stock
  agree between feed and page; GTIN valid; policies extractable; AI crawler
  rules in robots.txt) and sell them as one bundle plus a capped per-run
  monitor (DEC-20261220-B). Start with a bundle that reuses seven existing
  tools (meta-extract, url-to-text, robots-txt-parse, sitemap-parse, page-speed-test, tech-stack-detect, uptime-check). Demand for the bundle is **unproven**; test it cheaply before any
  large build.
- **A hard line**: checking how a brand shows up in ChatGPT, Gemini or
  Perplexity by driving their consumer apps is out. OpenAI's consumer terms
  forbid programmatic extraction of output. Use the vendors' official APIs
  only, and the terms on storing or reselling those answers are **unknown**
  and must be read first.

## 2. Findings

### 2.1 Wilgot: what it is, what it says, what it charges

- Wilgot is a Stockholm company selling what it calls "Agentic Product
  Optimization" (APO). It sits on top of a brand's PIM or PLM (the system that
  holds product data) and generates product pages, feeds, FAQs and structured
  data in 100+ languages, using search queries, conversion data, reviews,
  support tickets and returns. Nothing goes live without approval. Source:
  https://wilgot.ai/ and the launch post
  https://wilgot.ai/blog-and-media/wilgot-raises-3m-to-make-products-work-for-both-humans-and-ai
  (post dated 19 November 2026). Vendor description.
- Funding: $3M (SEK 30M) seed led by Industrifonden, announced 19 November 2026
  (same launch post; also reported by several news sites, not re-checked).
- Customers named on the site: Daniel Wellington, Myrqvist, Signify, Ideal of
  Sweden, Tershine, Arrive, USWE, J.Lindeberg, Giant Loop, Everest, GANT
  (wilgot.ai, fetched 2026-12-21). Vendor claim that they are customers.
- Results, all vendor claims: Daniel Wellington "20% more net sales on
  optimized products" and Myrqvist "7% of customers now arrive via ChatGPT"
  (launch post). On the live site the case-study numbers showed as "+0%"
  placeholders when I fetched it, so I could not see the real figures or the
  method. The site says the Daniel Wellington result was measured "over 12
  weeks against a control group" (vendor claim, not independently checked).
- Price: **not published**. "Every customer starts with a pilot" and a demo is
  booked. No API or MCP is mentioned on the site. So Wilgot is a managed,
  sales-led service, not something an agent calls.
- Read-across: Wilgot works on content generation inside brands' own PIM.
  Strale does not compete with that. A cheap fact-check layer under it (is the
  generated page's price/stock/policy consistent with the feed?) is a possible
  fit, but whether Wilgot or similar vendors would buy such checks is
  **unknown**, and contacting them is out of scope for this lane.

### 2.2 Who else sells in "AI visibility" (GEO), and what they charge

Prices are from the vendors' own pages where I could fetch them, otherwise
from third-party comparison blogs (marked secondary), which disagree.

| Vendor | What it does | Published price (date) | API / MCP |
|---|---|---|---|
| Peec AI | Tracks brand mentions across AI answers for a set of prompts | Starter $95/mo (50 prompts), Pro $245 (150), Advanced $495 (350); annual billing 15% off; extra model $30-$140/mo. https://peec.ai/pricing, fetched 2026-12-21 | MCP on all plans; REST API on Pro and up |
| Otterly | Same category, cheaper entry | Lite €29/mo (16 prompts), Standard €189 (120), Premium €489 (403). https://otterly.ai/pricing, fetched 2026-12-21 | API and MCP from Standard (2,000 requests/mo each) |
| Profound | Enterprise AI visibility plus agents | Starter and Growth plans retired September 2026; now Enterprise, custom. https://www.tryprofound.com/pricing, last updated 2026-11-16 | API listed on Enterprise; MCP plan coverage unclear |
| Scrunch | Tracking plus an "Agent Experience Platform" that serves agents an optimised version of pages at the edge | Entry about $250-$300/mo (secondary, https://www.get-ryze.ai/blog/ai-visibility-tools-pricing-compared-2026). Reported (secondary news in search results, not verified on a primary page) as acquired by Sitecore, announced 3 June 2026, about $225M. The Sitecore page cited in sources describes Scrunch as part of its AI search offer but does not state the deal | Unknown |
| Bluefish, Athena, others | Not researched in depth | Unknown | Unknown |

What this tells us:

- These are **subscriptions priced by number of tracked prompts**, because the
  real cost is repeatedly asking AI engines. One secondary source gives about 4,500 answers a month for Peec's $95 tier; I
  could not confirm that on Peec's own page, so it is an inference. A shop wanting a simple "is my site ready"
  answer is not their core buyer.
- Both Peec and Otterly expose MCP/API, so an agent can read their dashboards
  today. That means **tracking brand mentions** is already served inside the
  agent ecosystem by incumbents. Strale should not try to rebuild it.
- Consolidation looks under way (Sitecore reportedly bought Scrunch; Profound
  moved enterprise-only), which suggests the category is real but moving upmarket.

### 2.3 Feed and product-data tools

- **Feed tools**: GoDataFeed about $39 / $99 / $199 a month; Channable from
  about €39-€59 depending on source; Feedonomics and Productsup are quote-only
  (a $2,200/mo figure for Feedonomics circulates and is **unverified**). All
  secondary: https://www.koongo.com/blog/best-product-feed-software-2026-compared-for-european-e-commerce-merchants/
  and similar comparison blogs (dated 2026, disagree on Channable).
  Whether they expose APIs agents can call: not checked in detail, **unknown**.
- **PIM vendors**: Akeneo announced a native MCP server in its Winter Release
  (January 2026) and a Stripe partnership on agent discoverability and
  checkout (vendor press release). Salsify announced SalsifyIQ on 5 May 2026
  with MCP access to approved product attributes (vendor press release).
  Both are "agent reads the brand's own product data" and need the brand's
  login, so they are not public-web tools. Neither release gives customer
  results.
- **Shopify**: Agentic Storefronts launched December 2025 with ChatGPT,
  Perplexity and Copilot named; a March 2026 post lists ChatGPT, Copilot,
  Google AI Mode and Gemini. https://www.shopify.com/news/winter-26-edition-agentic-storefronts,
  https://shopify.com/news/agentic-commerce-momentum. Shopify's developer page
  says the catalog and cart tools on the per-store `/api/mcp` endpoint "were
  removed" in favour of UCP (`/api/ucp/mcp`) and Shop MCP (page undated):
  https://shopify.dev/docs/apps/build/storefront-mcp. Shopify's "Agentic plan"
  for merchants not on Shopify has "no monthly subscription fee"; products
  must meet Catalog requirements, which the help page does not list, and
  inclusion does not guarantee placement:
  https://help.shopify.com/en/manual/intro-to-shopify/pricing-plans/plans-features/shopify-agentic-plan.
  Takeaway: for Shopify shops the platform does much of the readiness work
  itself, which shrinks the market for third-party tools there.

### 2.4 What "agent-ready" requires, item by item

**Product feed and page data**

- **Google (Universal Commerce Protocol, UCP)**: products need a Merchant
  Center account in good standing and approved free listings. A per-product
  flag `native_commerce(checkout_eligibility)` must be TRUE; missing means not
  eligible. Return policy (cost, window, link) and at least one customer
  support contact must be defined. Regulatory notices are required for some
  goods. Ineligible: subscriptions, personalised, pre-order, age-restricted,
  digital services and others. Source (primary):
  https://developers.google.com/merchant/ucp/guides/overview/merchant-center.
  The primary page also says to submit current `price` and `sale_price` in the
  primary feed so prices match the website; a mismatch can make products
  ineligible. Secondary guides say checkout is limited to selected merchants
  (early access); the primary page does not mention that, so treat it as
  **unverified**.
- **OpenAI feed spec**: nine required fields (item_id, title, description,
  url, brand, seller_name, image_url, availability, price) plus country
  fields; flags `is_eligible_search` (defaults true) and `is_eligible_checkout`
  (off unless set, needs a separately enabled integration); checkout needs
  public seller privacy policy and terms URLs (a return policy URL is
  optional in the feed); shipping
  price where omitted means "unknown", not free. Standard uploads target the
  US; other markets need OpenAI confirmation. Primary page, undated:
  https://developers.openai.com/commerce/specs/feed. One secondary source says
  OpenAI is moving away from standalone Instant Checkout; I could not confirm
  it, so the status of OpenAI checkout is **unknown**.
- **Open Agentic Commerce Protocol feed RFC**: status "Proposal", unreleased.
  Product and variant IDs required; price, availability, seller optional;
  merchants push to the agent, agents never call merchant endpoints; feed
  prices are informational and checkout is authoritative.
  https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/blob/main/rfcs/rfc.product_feeds.md.
  (Standards detail belongs to lane L1; noted here only for what a tool can
  check.)
- **Page markup (schema.org, Google merchant listing docs)**: Product needs
  name, image and offers; Offer needs price and currency; recommended are
  GTIN, brand, SKU, availability, condition, and, on the offer, shipping
  details and a `hasMerchantReturnPolicy` with country and return category
  (plus return window when finite). Google offers a Rich Results Test and
  Search Console reports. Primary:
  https://developers.google.com/search/docs/appearance/structured-data/merchant-listing.
- **Price, stock and GTIN agreement** between feed, page, markup and checkout
  is stressed in Google's UCP guidance (primary: id must match the Checkout
  API id; prices in feed must match, per secondary guides). Mismatch is the
  most mechanically checkable failure.

**Policies**

- Returns, shipping, privacy and terms should be public, linkable and, ideally,
  structured (see markup above). OpenAI requires privacy and terms URLs for
  checkout (return policy URL optional); Google requires a defined return
  policy. Extracting and normalising
  these is a pure public-page job.

**Letting AI in: robots.txt and bot management**

- Cloudflare: AI crawlers blocked by default for new sites since July 2025
  (secondary news; the cited docs page does not say this); "pay per crawl" (HTTP 402 with a price) is still **closed beta** per its docs
  (page modified 2026-07-28), and blocking rules override pay per crawl:
  https://developers.cloudflare.com/ai-crawl-control/features/pay-per-crawl/what-is-pay-per-crawl/.
  July 2026 news (secondary) says defaults change from 15 September 2026, with
  training and agent crawlers blocked by default on pages showing ads and
  multi-purpose crawlers such as Googlebot caught if training is blocked; I did
  not find a post-15-September confirmation, so the live state is **unknown**.
- How many shops block AI bots: search summaries of 2026 analyses (secondary,
  I could not name or re-check the original studies) put blocking of at least
  one AI crawler at about 10% for the top web, 5% for S&P 500 companies and 21%
  of 540 top sites. No retail-specific number found. One analysis reportedly
  found 234 of 592 sites that disallow GPTBot in robots.txt still served it
  (not re-checked; the Zyte robots.txt article in sources is related reading). So many shops have a rule they did not mean, or a rule that does
  nothing. That is a checkable gap, not a measured loss.
- **llms.txt**: Ahrefs' May 2026 study of 137,210 domains found 28% publish
  one (upper bound) and 97% got zero requests; named AI bots were 19.5% of the
  requests to the only 3% of files that got any traffic at all, most from agents and infrastructure, not shopping engines
  (https://ahrefs.com/blog/llmstxt-study/, published 2026-06-15). Google
  states Search does not use llms.txt and needs no new markup or AI text files
  for AI Overviews or AI Mode (primary:
  https://developers.google.com/search/docs/appearance/ai-features, undated).
  Conclusion: a "has llms.txt" check is low value; do not sell it as a lead
  feature.

**Reaching the agent: MCP and checkout endpoints**

- Shop-level MCP/agent endpoints are platform-driven (Shopify UCP/Shop MCP;
  Google UCP; OpenAI feed + checkout integration). Standards and discovery
  paths belong to lane L1. For this lane: whether a shop exposes a
  machine-readable agent profile is probably checkable by a public GET, but I
  have not verified the exact discovery paths, so any such check is **unknown**
  until L1 confirms them.

**Speed and rendering**

- Agents fetch pages in different ways; some do not run JavaScript. Google
  expects crawlable, JS-friendly, fast pages (primary:
  https://developers.google.com/search/docs/appearance/ai-features). Whether
  agents penalise slow pages measurably: **unknown**.

### 2.5 Does readiness change sales? What the evidence says

- **Adobe Analytics** (via Retail TouchPoints, 2026-10-29, September data):
  AI-referred traffic to US retail sites grew 71% year on year; AI visits
  converted 90% better than non-AI and earned 83% more revenue per visit; a
  year earlier AI traffic converted worse. Source:
  https://www.retailtouchpoints.com/news/adobe-ai-traffic-driving-higher-revenue-per-visit-for-retailers-this-holiday-season/621887/.
  Secondary sites quote other lifts for Black Friday and Cyber Monday (68%,
  72%) that I could not tie to an Adobe primary page. What this shows: people
  who arrive from AI are valuable. What it does not show: that fixing your
  markup raises the number who arrive. I do not have the share of total
  traffic that AI makes up from a primary source, so I cannot say how big
  this is.
- **Vendor case studies, all vendor claims**: Wilgot (Daniel Wellington +20%
  net sales on optimised products; Myrqvist 7% of customers via ChatGPT).
  Secondary news also repeats a Sitecore/Akamai comparison for Scrunch's
  agent format; I did not find it on a primary page or any results, so I give
  it no weight.
- **Unverified numbers in circulation**: blogs claim "6.4x more likely to be
  selected" or "3.1x cited more" for complete Product markup. They name no
  method or data. Do not use them.
- **Google's own position** is that no special markup is needed for AI
  Overviews/AI Mode (primary, above), though structured data helps rich
  results and Merchant listings.
- Bottom line: demand is driven by fear of missing a new channel and by
  platform requirements (feeds, flags), not by proof of lift. That makes
  sellers' pilots (Wilgot) and free scanners the current market shape.

### 2.6 Free agent-readiness scanners already exist

- Several free scanners score a URL out of 100 with fixes: IsAgentReady
  (https://isagentready.com/en/), AgentScan, CHEQ, "Are We Agent Ready?",
  Elementor's checker, and others, from a search on 2026-12-21. I did not
  review their checks in depth; their scores differ because each uses its own
  criteria (search-result summary). A paid Strale "score" would face free
  rivals. A tool whose output is **factual findings an agent can act on**
  (this price differs, this GTIN is invalid) and which is billed per call is
  different from a score.

### 2.7 Per-call audit versus recurring monitor

- A one-off audit answers "what is broken today". Shops change prices, stock,
  themes and CDN rules weekly, and feeds are re-uploaded daily (OpenAI spec
  says price and availability must be updated in the feed when they change;
  it does not schedule them). So the durable value is **drift detection**:
  something that was consistent last week no longer is.
- That fits DEC-20261220-B: a monitor billed per run from the wallet or x402
  with a per-monitor spend cap. A daily run of a bundle costing around €0.15
  would be about €4.50 a month per shop, which compares with roughly €29-€90 a month
  for the cheapest prompt-tracking subscriptions (Otterly €29, Peec $95), but does a different job.
  The price is a hypothesis, not a measured willingness to pay.

### 2.8 Checking how a brand appears in AI answers: permitted routes

- **Consumer apps (ChatGPT app, Gemini app, Perplexity web)**: do not drive
  them with automation. OpenAI's individual-services Terms of Use, effective
  1 January 2026, prohibit "Automatically or programmatically extract data or
  Output": https://openai.com/policies/terms-of-use/. Google's rules treat
  automated scraping of Search results as a violation (secondary summary).
  Lane: **never** (getting round terms and blocks).
- **Official APIs** (OpenAI Responses API with web search, Gemini API with
  search grounding, Perplexity Sonar API): these are the permitted routes in
  principle. They are not the same as what a person sees in the consumer app
  (secondary analysis), they cost money per query, and terms on storing,
  displaying and reselling results differ (Gemini grounding has display and
  storage conditions; Bing grounding bars redistributing output; secondary).
  I did not verify Perplexity's terms. Lane: **allowed with checks** only if
  the vendor's terms permit reselling the output; today **unknown**.
- Incumbents (Peec, Otterly) already expose MCP, so Strale adds little by
  tracking mentions. Not recommended as a first build.

## 3. Mapping to Strale's existing tools (live catalogue, 2026-12-21)

From https://api.strale.io/v1/capabilities (297 capabilities; price in euro
cents shown as euros):

| Job | Existing tool | Price |
|---|---|---|
| Page title, Open Graph, JSON-LD, canonical | `meta-extract` | €0.03 |
| Read page text without JavaScript | `url-to-text` | €0.02 |
| Page as Markdown | `url-to-markdown` | €0.05 |
| Speed and Core Web Vitals | `page-speed-test` | €0.05 |
| Stack and CMS (spot Shopify, WooCommerce etc.) | `tech-stack-detect` | €0.03 |
| AI-crawler rules in robots.txt | `robots-txt-parse` | €0.02 |
| Sitemap size and freshness | `sitemap-parse` | €0.05 |
| SEO checks incl. canonical and robots | `seo-audit` | €0.30 |
| Return policy extraction | `return-policy-extract` | €0.20 |
| Privacy policy extraction | `privacy-policy-analyze` | €0.30 |
| Structured pull from a rendered page | `structured-scrape`, `web-extract` | €0.20, €0.15 |
| Product reviews from a public page | `product-reviews-extract` | €0.25 |
| Barcode lookup | `barcode-lookup` | €0.05 |
| Uptime and TLS | `uptime-check`, `ssl-check`, `url-health-check` | €0.02-€0.03 |
| Accessibility | `accessibility-audit` | €0.30 |
| Brand mentions on Google | `brand-mention-search` | €0.30 |
| Duty and VAT rates | `customs-duty-lookup`, `vat-rate-lookup` | €0.20, €0.03 |
| Existing solutions | `website-health`, `page-seo-check`, `website-security-audit` | €0.40, €0.30, €0.20 (checked by reviewer against the live API, 2026-12-21) |

Gaps: no tool validates a GTIN check digit, no tool compares Offer markup with
the visible price or a public feed, no tool reports shipping-details markup,
no feed-file validator, and no AI-crawler-access check beyond robots.txt text.
I did not read the capability code, so what each existing tool returns in
detail is based on the catalogue descriptions only.

## 4. Opportunities for Strale

Lanes under DEC-20261023-A. "Single fetch" means a customer-directed fetch of
public pages that stops at blocks, honours robots.txt and uses an honest user
agent. Build size S (days), M (1-2 weeks), L (longer). Prices are
hypotheses.

**Pricing note (master clarification, 2026-12-21).** The €0.02-€1.00 band is
not a filter here. Prices below are what I think the market tolerates, and
none was shrunk to fit. Comparables: prompt-tracking subscriptions cost about
$29-$495 a month (section 2.2); free scanners cost nothing (section 2.6). A
full-store audit across many product pages, or a monthly monitor billed as a
bundle (say 30 daily runs at €0.15, about €4.50, up to €15-€30 for a large
shop with many product URLs), is **above the current per-call band (founder
decision)** if sold as one price. My suggestion: keep per-call prices as listed
and sell larger audits as many per-URL calls, so no single call passes €1.00.
That keeps the band; it is a packaging choice, not a verdict that the band is
right.

**Gates that apply to these ideas** (master addendum):

| Idea | Compliance-specific, behind customer-discovery gate (DEC-20260812-A, DEC-20261023-B)? | Data service Strale builds itself, needs DEC-20260428-B bar? |
|---|---|---|
| product-markup-check, price-consistency-check, shop-policy-extract, ai-crawler-access-check, bundle, monitor | No. These are web-quality tools, not compliance | No. They read the caller's own public pages and compute; no dataset is held |
| feed-validate | No | No (computes on a caller's file; no dataset) |
| shop-policy-extract | Borderline: it reads return and privacy pages but gives no legal verdict. Keep it factual ("found, links, matches markup"); a legal-sufficiency verdict would be compliance-specific and gated | No |
| ai-answer-brand-check | No | No, provided results are returned per call and not stored as a dataset; a stored brand-visibility dataset would need review |
| Checkout test, Merchant API diagnostics | No | No; both deferred |

Customer-data boundary (DEC-20260815-A): none of these may use Strale's own
call logs to pick or contact shops. Telemetry may give anonymous product
insight only.

**Platform disputes (master addendum).** Retail has live platform-versus-agent
fights. Amazon sued Perplexity in November 2025 over its Comet shopping agent;
a district court granted a preliminary injunction in March 2026, the Ninth
Circuit later reversed it, and a later district ruling narrowed but did not end
the case (secondary news, not checked against court records:
https://www.geekwire.com/2026/judge-blocks-perplexitys-ai-bot-from-shopping-on-amazon-in-early-test-of-agentic-commerce/,
https://www.mediapost.com/publications/article/419778/perplexity-cant-shake-amazon-wargames-suit.html).
Consequence: every idea above reads **the shop's own public site on the
caller's request**, never a marketplace such as Amazon. Any idea that needs
agent access to a marketplace or a platform that forbids and enforces against
automated access is rejected (section 5). Amazon is not in
`apps/api/src/lib/tos-blocklist.ts`; I flag it as a **blocklist candidate**
for the master to decide. I did not check other retail platforms' enforcement.

| Tool or monitor | Who calls it | The job | Data source + lane | Build | Price that fits | Demand evidence | Who already offers it | Strale overlap |
|---|---|---|---|---|---|---|---|---|
| `product-markup-check` (Product/Offer JSON-LD validity against Google's merchant-listing rules, incl. GTIN check digit, shipping and return markup) | Shop's agent, agency, platform app | Return the exact missing or invalid fields on a product URL | The shop's own public page; computed GTIN check. **Allowed with checks** (single fetch) | S | €0.05-€0.10 | Google's docs list required fields; no sales evidence found | Google Rich Results Test (free); free agent scanners | `meta-extract` already returns JSON-LD; this adds validation |
| `price-consistency-check` (visible price and stock vs JSON-LD vs a public feed URL supplied by the caller) | Same, plus feed tools | Flag mismatches that make products ineligible or untrustworthy | Shop page and a feed file URL given by the caller. **Allowed with checks** | M | €0.10-€0.20 | Google and OpenAI specs stress price/availability agreement; no loss data | Feed tools partly (diagnostics inside paid subscriptions); no per-call API found | `meta-extract`, `url-to-text`, `structured-scrape` as parts |
| `feed-validate` (OpenAI feed and Google feed file structure, required fields, eligibility flags, policy URLs) | Feed agencies, shop agents | Validate a feed file against the published specs, with row-level errors | File or URL supplied by the caller; specs are public. **Computed on a caller-supplied file, no fetch (preferred); a caller-supplied feed URL is allowed with checks** | M | €0.05-€0.25 by size | Specs exist and are strict (OpenAI: 9 required fields; Google: flags); feed-tool vendors sell this inside subscriptions | Feedonomics, Channable, Productsup, GoDataFeed (inside plans); Google Merchant Center diagnostics (own account only) | None |
| `shop-policy-extract` (returns, shipping, privacy, terms: found, linked, machine-readable; compare with markup) | Agent, agency | Does a policy page exist, say what, and agree with markup? | Single fetch of public pages. **Allowed with checks** | S | €0.15-€0.30 | Google requires a return policy and a support contact; OpenAI requires privacy and terms URLs for checkout (returns URL optional) | None per call found | `return-policy-extract` (€0.20), `privacy-policy-analyze` (€0.30) cover part |
| `ai-crawler-access-check` (robots.txt rules per AI bot incl. Cloudflare content-signal lines, and whether a plain honest fetch is challenged) | Shop agent, agency | Which AI crawlers are told yes/no; flag likely-unintended blanket blocks | robots.txt and an honest-UA fetch. **Allowed with checks**. Never test by pretending to be GPTBot | S | €0.03-€0.05 | Block-rate studies exist (about 10% of top sites, no retail figure) | Free scanners include crawler checks | `robots-txt-parse` covers the rules; add bot-by-bot verdict and edge-challenge header detection |
| `agent-readiness-bundle` (all of the above plus speed, stack, uptime into one findings list, no score or score as a footnote) | Agent or agency running an audit on a URL | One call, one findings list of fixes | As above. **Allowed with checks** | M | €0.50-€1.00 (inside the €0.02-€1.00 band) | Free scanners show interest, not payment; demand **unproven** | Free scanners (isagentready.com and others); agencies by hand | Seven existing tools; `website-health` solution is a partial analogue |
| **`shop-readiness-monitor`** (daily or weekly run of the bundle on one shop, alert on change, per-run billing with a cap) | Shop's own agent, agency for several shops | Drift detection (price/stock mismatch, markup broken after a theme change, new blanket bot block) | As above. **Allowed with checks** | M | €0.05-€0.20 a run, cap per monitor | Feeds are updated daily and specs say to keep prices current; nothing on willingness to pay | Prompt-tracking subscriptions (about $29-$500/mo) do a different job; no per-run drift monitor found | Depends on the monitor platform being built (DEC-20261220-B). Every run must honour robots.txt |
| `ai-answer-brand-check` via official APIs (is my product named in answers to a fixed prompt set) | Brand's agent, agency | Brand visibility by prompt | OpenAI, Gemini or Perplexity official API; terms on resale **unknown**. **Allowed with checks only if terms permit; otherwise not built** | M | €0.20-€1.00 (their API cost inside it) | Peec, Otterly and Profound prove spend exists | Peec, Otterly, Profound, Scrunch, others with MCP | `brand-mention-search` is Google-search based, not AI answers |
| Read-only "agent platform presence" check (is the shop in Shopify Catalog, does it publish a UCP/agent profile) | Agency, platform | Report presence of agent endpoints | Public GETs. **Allowed with checks**, paths **unverified** until L1 | S after L1 | €0.05 | None yet | Shopify and platform admin screens (own shops only) | `tech-stack-detect` partial |
| "Can an agent complete checkout here" test | Shop owner, agency | Run a dry cart on the owner's own shop and stop before payment | Customer-directed use of their own shop. **Never** if it needs an account, login or fake identity, or if robots.txt disallows the cart path. Allowed with checks only as a public guest cart on the owner's explicit request, stopping before payment | L | €0.50-€1.00 | None found | Platform agent-checkout testing tools: not researched | `screenshot-url`, `web-extract` partial; high build and risk, defer |
| Merchant Center / feed diagnostics via the shop's own Merchant API login | Shop owner | Read product statuses and issues | Official API, but it needs the owner's login (OAuth), a credentialed-access decision outside the allowed-with-checks lane; not built without a separate founder decision | L | n/a | Google's Merchant API page does not describe status or issues reads (not confirmed) | Google Merchant Center itself, feed tools | None. Deferred, credentials handling is a separate decision |

**Ranked, my view:** (1) `feed-validate` and `price-consistency-check`: sharp,
factual, nobody sells them per call, specs are public. (2) `product-markup-check`
and `shop-policy-extract` as cheap S builds that fill gaps in Strale's own
chain. (3) The bundle and monitor on top, only after (1) and (2) exist and one
customer-less demand test has run (see section 6). (4) AI-answer checks only
if the API terms allow reselling.

## 5. Rejected ideas

| Idea | Why rejected | Lane |
|---|---|---|
| Automating ChatGPT, Gemini or Perplexity apps to read how a brand is named | OpenAI's consumer terms ban programmatic extraction of output; others similar | never (DEC-20261023-A: logins or fake accounts; resale against vendor terms) |
| Testing a shop's bot rules by sending requests pretending to be GPTBot or another AI crawler | Impersonation and testing blocks; it also evades the very control the shop set | never |
| Scraping Google results for rank or "AI Overview" capture | Google treats automated Search scraping as a violation (secondary); also on Strale's own never list for Google | never |
| Any agent-style access (browse, add to cart, read prices) on Amazon or another marketplace that forbids and enforces against agent access | Amazon is litigating against agent access (see section 4); never-lane item on platforms that forbid and actively enforce; Amazon is a blocklist candidate, not yet on the list | never |
| Scraping commercial aggregators (allabolag, northdata) even per call, or review platforms and competitor shop catalogues for price benchmarks | Commercial aggregators are never, even per call, under DEC-20261023-A; review platforms and competitor catalogues are bulk crawling and ToS-gated | never |
| A generic "AI readiness score" as the headline product | Free scanners already give this; score has no evidence of causing sales | not a lane issue; commercial |
| Pay-per-crawl brokering for shops | Cloudflare's programme is closed beta and Cloudflare is merchant of record; no room for a third party | not built |
| Using Strale's own call logs to find shops that need help and contacting them | Breaks DEC-20260815-A (no outreach from transaction evidence) | never |
| Content generation for product pages (Wilgot's job) | Competes head-on with a funded, sales-led vendor; not a per-call tool | not recommended |
| A "has llms.txt" check as a lead feature | Google says Search does not use it; Ahrefs found 97% unread | commercial |

## 6. Open questions and the cheapest way to settle them

1. **Would anyone pay per call for factual shop checks?** Cheapest test: ship
   `product-markup-check` (S, reuses `meta-extract`) free-tier or at €0.05 and
   watch organic calls on x402/MCP for a few weeks. No outreach, no spend.
2. **Do Wilgot-type vendors, feed agencies or platforms need a verification
   layer?** Unknown. Cheapest: read their public API and integration docs for
   a gap before anyone contacts them (contact is Petter's call).
3. **Are OpenAI, Google and Perplexity API outputs resellable per call?**
   Read their business and API terms (all public). Settles whether the AI
   answer check is buildable.
4. **What are the real discovery paths for agent profiles (UCP, Shop MCP)?**
   Lane L1 should confirm; then the presence check is a single GET.
5. **Did Cloudflare's 15 September 2026 default change go live?** Read
   Cloudflare's changelog; the answer changes how common unintended AI blocks
   are.
6. **What share of retail traffic comes from AI, and does readiness move it?**
   Adobe's primary data for the share; any independent experiment on markup
   and AI traffic. I found neither.
7. **Is OpenAI still pushing Instant Checkout?** One secondary source says it
   is being phased out. Check OpenAI's own commerce docs and release notes;
   it decides whether `feed-validate` should target the checkout flags or only
   search.
8. **Shopify Catalog requirements** are not listed on Shopify's help page;
   find the developer page before building any Shopify-specific check.
