---
doc_type: research
type: product
topic: agentic-commerce-standards
question: What do the emerging agent-shopping standards require of merchants and agents, and which of those requirements could a Strale tool check, supply or translate?
date: 2026-12-21
status: current
sources:
  - https://github.com/agentic-commerce-protocol/agentic-commerce-protocol
  - https://developers.openai.com/commerce/specs/feed
  - https://developers.openai.com/commerce/guides/key-concepts
  - https://developers.openai.com/commerce
  - https://stripe.com/en-us/newsroom/news/stripe-openai-instant-checkout
  - https://developers.google.com/merchant/ucp
  - https://developers.googleblog.com/under-the-hood-universal-commerce-protocol-ucp/
  - https://support.google.com/merchants/answer/16992327?hl=en
  - https://support.google.com/merchants/answer/16837055?hl=en
  - https://github.com/Universal-Commerce-Protocol/ucp
  - https://ucp.dev/
  - https://ucp.dev/latest/specification/overview/
  - https://ap2-protocol.org/
  - https://developer.visa.com/capabilities/trusted-agent-protocol/overview
  - https://github.com/visa/trusted-agent-protocol
  - https://investor.visa.com/news/news-details/2025/Visa-Introduces-Trusted-Agent-Protocol-An-Ecosystem-Led-Framework-for-AI-Commerce/default.aspx
  - https://www.mastercard.com/gb/en/news-and-trends/press/2025/september/mastercard-unveils-new-tools-and-collaborations-to-power-smarter.html
  - https://www.mastercard.com/us/en/news-and-trends/stories/2025/agentic-commerce-framework.html
  - https://developers.cloudflare.com/bots/reference/bot-verification/web-bot-auth
  - https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/
  - https://developer.paypal.com/agentic-commerce-services/about.md
  - https://docs.klarna.com/klarna-search/klarna-agentic-product-protocol/
  - https://www.klarna.com/international/press/introducing-klarnas-agentic-product-protocol/
  - https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications
  - https://shopify.dev/docs/ucp
  - https://developers.google.com/search/docs/appearance/structured-data/return-policy
  - https://developers.google.com/search/blog/2025/11/more-ways-to-share-shipping
  - https://support.google.com/merchants/answer/6386198?hl=en-IE
  - https://ref.gs1.org/standards/genspecs/gscn/2026/GSCN-26-081-ExtPackApp.pdf
  - https://ahrefs.com/blog/llmstxt-study/
  - https://wilgot.ai/blog-and-media/wilgot-raises-3m-to-make-products-work-for-both-humans-and-ai
  - https://www.financialcontent.com/article/bizwire-2026-12-9-new-agentic-commerce-commons-to-establish-open-standards-for-agent-based-shopping
  - https://agenticcommercecommons.org/
  - https://coresight.com/events/agentic-commerce-commons-mit-2026/
  - https://siliconangle.com/2026/01/06/amazons-ai-agents-spark-backlash-retailers-listing-products-without-knowledge/
  - https://api.strale.io/v1/capabilities
decisions:
  - DEC-20261023-A
  - DEC-20261220-B
---

# Agentic commerce standards: what they require and what Strale could check

Research lane L1 of the agentic retail commerce program. Written 2026-12-21.
Read-only: nothing was signed up for, emailed or paid for. Evidence tags used
below: **[P]** the primary page or repository was read; **[S]** a search
summary or secondary source only, not confirmed at the source; **[V]** the
claim comes from the vendor's own marketing.

## 1. Answer first

1. There is no single "agent shopping standard". There are four layers: product
   data (feeds, schema.org, GTIN), checkout (OpenAI/Stripe's ACP and Google's
   UCP), payment authorisation (AP2, Visa, Mastercard, x402) and agent
   identity (Web Bot Auth). Two checkout protocols compete, and merchants may
   need both.
2. The layers a tool can test from the outside are product feeds, UCP's public
   profile file, the Web Bot Auth key file and the structured data on a shop's
   own pages. The payment-network programmes (Visa, Mastercard, AP2) cannot
   be seen from outside.
3. The strongest first build is a **product feed validator**. The ChatGPT feed
   spec is exact and public (field list, price format, GTIN check digit,
   length limits), and I found no public validator from OpenAI [P]. It is a
   small, deterministic tool.
4. Next are a **UCP profile checker** and a **Web Bot Auth key-file checker**.
   Both read one public file, and Strale can run them per call or as a
   recurring monitor (DEC-20261220-B).
5. Much of this is young and moving. ACP is "beta" with five dated versions in
   seven months [P]. UCP is open for waitlisted merchants only [P]. Whether
   ChatGPT Instant Checkout is still running is unverified: secondary sources
   say it was scaled back in March 2026, and the ones I read conflict [S].
6. Demand is the weak point. I found vendors selling product-data
   optimisation (Wilgot, Klarna's feed intake) but no price list or buyer
   evidence for a stand-alone feed validator. Treat the opportunities as
   cheap bets, not proven demand.
7. The MIT standard Erik Wikander is tied to is not a published standard yet.
   It is the Agentic Commerce Commons, an announced nonprofit; its first
   set of standards is planned for mid-January 2027 (section 3.12).

## 2. The standards at a glance

| Standard | Owner | Status (as of 2026-12-21) | What it is for | Checkable from outside? |
|---|---|---|---|---|
| ACP (Agentic Commerce Protocol) | OpenAI + Stripe | Beta; latest stable spec 2026-04-17 [P] | Checkout, delegated payment, product feed | Feed: yes if public. Endpoints: need credentials |
| UCP (Universal Commerce Protocol) | Google, with Shopify, Etsy, Wayfair, Target, Walmart | Open source; Google checkout by waitlist, US first [P] | Catalog, cart, checkout, identity linking, orders | Yes: public profile at `/.well-known/ucp` |
| AP2 (Agent Payments Protocol) | Google; standardisation in FIDO Alliance groups | v0.2 [P] | Signed "mandates" proving what a user authorised | Barely |
| Visa Trusted Agent Protocol | Visa | Announced Oct 2025; public sample code [P] | Merchant recognises a trusted agent | Agent-side keys only |
| Mastercard Agent Pay | Mastercard | Announced Sep 2025 [P]; rollout detail not found | Agent-scoped tokens, agent registration | No |
| Web Bot Auth | IETF working group; Cloudflare | Internet-Draft, not an RFC [S for the draft date] | Bots sign requests so sites know who they are | Yes: key file and signatures |
| Klarna Agentic Product Protocol | Klarna | Production in US and EU, approved partners [P] | Product and offer data exchange | No public spec found |
| x402 | x402 Foundation (Linux Foundation) | Operational 2026-07-14 [S] | HTTP 402 pay-per-call, USDC | Yes: the 402 response is public |
| Shopify Catalog, Shop MCP | Shopify | Live for Shopify merchants [S] | Product discovery and cart through MCP | Partly |
| PayPal Agentic Commerce Services | PayPal | Launch date 2025-10-28 [S]; access by request [P] | Store Sync, Agent Ready | No |
| schema.org Product/Offer/MerchantReturnPolicy | schema.org; Google documents use | Live | Structured data on shop pages | Yes |
| GS1 Digital Link, GTIN | GS1 | Ratified; Release 26.0 Jan 2026 [S] | Product identity | GTIN check: yes (pure maths) |
| llms.txt | Community | Unstandardised | Hints for language models | Yes, but little evidence it matters |
| Agentic Commerce Commons | Nonprofit, MIT event host | Announced 2026-12-09; no standard yet [S] | Open listing layer for buyer and seller agents | n/a |

## 3. Findings, standard by standard

### 3.1 ACP: OpenAI and Stripe

- **Owner and governance.** OpenAI and Stripe are founding maintainers. The
  licence is Apache 2.0, decisions are by consensus, changes go through
  numbered enhancement proposals, and a neutral foundation is described as a
  future step. The repository calls the spec "beta" [P:
  github.com/agentic-commerce-protocol/agentic-commerce-protocol].
- **Dated versions** [P, same page]: 2025-09-29 first release; 2025-12-12
  fulfilment; 2026-01-16 capability negotiation; 2026-01-30 extensions,
  discounts, payment handlers; 2026-04-17 cart, feed, orders, authentication
  and MCP (latest stable).
- **Launch.** Stripe and OpenAI announced ACP and Instant Checkout in
  September 2025; Etsy was the first merchant group [P: Stripe newsroom; the
  Etsy and Walmart details are [S]].
- **Status caveat.** OpenAI's developer page for Instant Checkout described it
  as available to approved partners. Several secondary articles say OpenAI
  moved away from standalone Instant Checkout around 2026-03-24, that only
  roughly a dozen to 30 merchants were live, and that discovery now runs on
  feeds with checkout on the merchant's own site; they also disagree about
  Shopify [S]. OpenAI's current commerce index lists product feeds, website
  access, payments, a plugin option and "claim your business" [P:
  developers.openai.com/commerce]. That fits the secondary story but does not
  prove it. **Unknown: whether Instant Checkout is live today.**
- **Merchant must publish.** A product feed with these required fields:
  `item_id`, `title`, `description`, `url`, `brand`, `seller_name`,
  `image_url`, `availability`, `price`, plus `target_countries` and
  `store_country` [P: developers.openai.com/commerce/specs/feed]. For
  checkout it also needs `seller_privacy_policy`, `seller_tos`, the
  eligibility flags (`is_eligible_search`, `is_eligible_checkout`, with
  `enable_checkout` as a legacy alias) and a separately enabled integration.
- **Feed rules worth testing** [P, same page]:
  - UTF-8, absolute URLs (HTTPS preferred), publicly reachable product and
    image URLs.
  - Price written as `79.99 USD`, decimal point, no thousands separator.
  - Title about 150 characters, description about 5,000.
  - `availability` one of `in_stock`, `out_of_stock`, `pre_order`,
    `backorder`, `unknown`. A missing or unrecognised value rejects the row.
  - `sale_price` must be above zero, below `price`, same currency, or it is
    ignored.
  - GTIN is exactly 8, 12, 13 or 14 digits with a valid check digit. ISBN-13
    is accepted, ISBN-10 is not. Never invent one. A GTIN identifies the
    trade item, not the variant group.
  - The page says format guidance is not a guarantee that every bad value is
    rejected on upload, and it names no validator.
- **Agent must present.** A one-time delegated payment token, capped by amount
  and expiry. Stripe's Shared Payment Token is the first implementation [P:
  key-concepts and Stripe newsroom]. ChatGPT Wallet payments on a merchant's
  own checkout arrive with an optional `User-Signals` header (ip-country,
  locale, time zone, user-agent) that the merchant should authenticate before
  relying on [P: developers.openai.com/commerce/guides/key-concepts].
- **Checkable from outside.** The feed, if the merchant hands over a URL. The
  checkout endpoints need credentials and test orders, so not per call.

### 3.2 UCP: Google, Shopify and others

- **Name confirmed.** "Universal Commerce Protocol" exists. Google's developer
  blog describes it as open source, developed with partners, with Shopify,
  Etsy, Wayfair, Target and Walmart named as co-developers and 20+ endorsers
  including Visa, Mastercard, Stripe, Adyen and American Express [P:
  developers.googleblog.com/under-the-hood-universal-commerce-protocol-ucp/,
  published 2026-01-11]. ucp.dev lists co-developers across shopping, lodging
  and food, including Amazon, Marriott, Hilton, DoorDash [P: ucp.dev].
- **Governance.** Apache 2.0; the specification and a separate conformance
  test repository live under the Universal-Commerce-Protocol GitHub
  organisation [P: GitHub README]. I found no foundation or technical
  committee. Google calls it neutral and community-driven [P: Google blog].
- **Capabilities.** Catalog search and lookup, cart, checkout, identity
  linking (OAuth 2.0), order management; discount and fulfilment as
  extensions; lodging booking and food checkout are drafts. Transports are
  REST and MCP, with A2A and AP2 compatibility [P: ucp.dev and Google blog].
- **Merchant must publish.** A JSON profile at `/.well-known/ucp` listing
  supported capabilities, endpoints and payment configuration [P: Google
  blog]. To get Google's native checkout in AI Mode and Gemini the merchant
  completes the developer guide, files the interest form (a waitlist),
  then gets a Merchant Center onboarding flow and a sandbox [P:
  support.google.com/merchants/answer/16992327]. Merchant Center alerts on
  feed, returns and account setup. The merchant stays merchant of record
  [P: developers.google.com/merchant/ucp].
- **Where it is live.** US first; Canada and Australia expected next [P: same
  help page]. A `native_commerce` attribute appeared only in a search summary; the UCP page does not mention it, so it is unverified [S].
- **Agent must present.** UCP-conformant calls and tokenised payment through
  declared payment handlers; AP2 mandates are an option [P: Google blog].
- **Checkable from outside.** Yes, strongest of all: the profile is a public
  file. The spec overview [P: ucp.dev/latest/specification/overview/, read
  2026-12-21] says what a checker can verify:
  - Top-level `ucp` member with `version`, `services` and `payment_handlers`
    (both registries must exist, even empty); `capabilities` optional.
  - Versions are `YYYY-MM-DD` (examples use `2026-08-25`); older versions via
    `supported_versions`.
  - Each service declares `version`, `spec`, `transport` (`rest`, `mcp`,
    `a2a` or `embedded`) and usually `endpoint` and `schema`. Capabilities
    need `version`, `spec`, `schema`.
  - `keys` is a top-level JWK Set (EC P-256/P-384 or Ed25519); removing a key
    revokes it. The example reuses an Ed25519 key for Web Bot Auth.
  - Hosting: HTTPS, no 3xx redirects, `Cache-Control: public` with `max-age`
    of at least 60 seconds, ETag or Last-Modified if possible.
  All of these are checkable from one public fetch, so the UCP checker is
  feasible and the size is S-M. Only the first half of the page was read
  (about 100,000 of 211,710 characters), and I did not find a conformance-suite
  description; the status label (draft or stable) is not shown [S].

### 3.3 AP2: Google's payments protocol

- Open, Apache 2.0, Google copyright; standardisation continues in the FIDO
  Alliance's agentic authentication and payments working groups [P:
  ap2-protocol.org]. Page shows v0.2. Extends A2A and UCP.
- Mechanism: signed, tamper-evident "mandates". A checkout mandate goes to the
  merchant, a payment mandate to the credential provider, networks and
  processor. Each has an open stage (the user's limits) and a closed stage
  (the final authorisation), chained as an audit trail. Card "pull" payments
  first; wallets, bank transfers and digital currencies are roadmap [P].
- The page states no merchant obligations [P]. Little can be checked from
  outside.

### 3.4 Visa: Trusted Agent Protocol and Intelligent Commerce

- Announced October 2025 as an "ecosystem-led" framework so merchants can
  recognise trusted agents; Visa says it complements ACP and is working with
  Coinbase [P: Visa investor release].
- The developer page says a trusted agent includes a message signature
  (RFC 9421) that the merchant rebuilds and verifies with the agent's public
  key. It states no status, licence or dates [P: developer.visa.com].
- The public repository is labelled sample code: agent registry, CDN proxy,
  sample merchant back end and front end, sample agent. 6 commits, no
  releases, licence not named on the page [P: github.com/visa/trusted-agent-protocol].
- **Unknown:** general availability, merchant counts, whether the registry is
  a public service.

### 3.5 Mastercard: Agent Pay

- September 2025: said all US cardholders would be enabled by the 2025
  holiday season, global rollout after [P: Mastercard press release]. Agentic
  tokens extend network tokenisation, scoped to one agent; an issuer can
  revoke an agent [S]. An Agent Pay Acceptance Framework (October 2025)
  registers and verifies agents; merchants can check agents at the CDN layer
  with Web Bot Auth, with Cloudflare as partner [S via Mastercard story
  page]. A 2026 white paper adds "Verifiable Intent" and five trust
  capabilities: identity, intent, controls, trusted execution, intelligence
  [S].
- **Unknown:** merchant onboarding steps and live volumes. I did not reach
  Mastercard's developer documentation.

### 3.6 Web Bot Auth and Cloudflare signed agents

- **Standard.** An IETF Web Bot Auth working-group Internet-Draft,
  `draft-ietf-webbotauth-httpsig-protocol` (revision -01 listed as October
  2026), built on RFC 9421 HTTP Message Signatures; authors are from
  Cloudflare and Google [S for the dates and authors; the draft body was not
  read]. It is not an RFC.
- **What an operator must do** [P: developers.cloudflare.com/bots/reference/bot-verification/web-bot-auth]:
  - Create an Ed25519 key pair and publish the public key as a JSON Web Key Set
    at `/.well-known/http-message-signatures-directory`, over HTTPS, with no
    login, challenge or firewall block.
  - Serve it as `application/http-message-signatures-directory+json`, signed
    with `Signature` and `Signature-Input` (tag
    `http-message-signatures-directory`, `keyid` equal to the key's
    thumbprint, `created`, `expires`, `"@authority";req`).
  - Sign every request with `Signature-Agent` (an https URL to the key file),
    `Signature-Input` (tag `web-bot-auth`) and `Signature`.
  - Submit through Cloudflare's bot registry form. Cloudflare does not support
    some signature components and does not check nonces, so it advises a
    short expiry. Its test site, crawltest.com, returns 200 for verified,
    401 for unknown key or failed check, 400 for malformed.
- **Limit.** A valid signature proves who the bot is, not that it is allowed
  to do what it does [S: draft text].
- **Checkable from outside:** yes. The key file, its headers and a sample
  signature can all be tested. Visa's developer page names RFC 9421; its press release says only "HTTP Message Signature standard" aligned with Web Bot Auth, and Mastercard points merchants to Web Bot Auth [S]. The overlap is likely but loosely supported.

### 3.7 Shopify, PayPal, Amazon, Klarna

- **Shopify.** Docs describe a Global Catalog and a per-store Storefront
  Catalog (MCP), Shop MCP, cart and checkout MCP, UCP as a co-developed
  standard, and WebMCP for browser agents [S via search results; shopify.dev/docs/ucp
  exists]. The brief's "Checkout Kit" did not show up as an agent product; I
  could not confirm the name and drop it.
- **PayPal.** Agentic Commerce Services (the 2025-10-28 launch date is [S]; the docs page gives none): Store Sync (product listings to AI
  channels through partners Wix, Commerce, Shopware) and Agent Ready
  (payments). Access by request form; live or pilot status is not stated [P:
  developer.paypal.com/agentic-commerce-services/about.md]. A search result
  says PayPal planned to connect merchants to ChatGPT via ACP in 2026 [S].
- **Amazon.** "Buy for Me" launched 2025-04-03 for a US subset and grew from
  65,000 to 500,000+ products; some sellers said they were listed without
  opting in, Amazon says brands can opt out [S: SiliconANGLE and other trade
  press, 2026-01-06]. Amazon blocks outside shopping agents (ChatGPT, Claude,
  Perplexity, Meta's Muse) [S, trade press]. A report that Amazon lost a
  preliminary injunction against Perplexity on 2026-08-04 comes from one
  source [S]; verify before using. No public Amazon standard to conform to.
- **Klarna.** Agentic Product Protocol, announced December 2025: an API that
  takes existing feeds (Google Merchant, Meta, Shopify, Amazon, generic
  CSV/JSON) [S for the format list]. Klarna's docs show product search v2
  and offers v1, production in the US and EU, access limited to approved
  partners, no open repository, licence or governance stated [P:
  docs.klarna.com]. The scale claims (100m+ products) are vendor numbers [V].

### 3.8 x402, MCP commerce servers and A2A

- **x402.** Coinbase's HTTP 402 pay-per-call protocol. The Linux Foundation
  announced the x402 Foundation on 2026-04-02 and declared it operational on
  2026-07-14, with about 40 members including Cloudflare, Stripe, Visa,
  Mastercard, AWS, Google [S: Linux Foundation and trade press]. A trade
  report says on-chain activity peaked in November 2025 and quieted in 2026
  [S, single report]. I found no retail-specific rollout. AP2 ships sample
  flows using x402 [P]. This is Strale's own payment rail, so a conformance
  check on a seller's 402 response is the one payment-layer test that is
  public.
- **MCP and A2A.** They are transports, not commerce standards: UCP has an MCP
  binding and A2A support [P], ACP's 2026-04-17 version added MCP [P], Shopify
  runs MCP servers [S]. I found no neutral "commerce over MCP" standard.

### 3.9 Product data: schema.org, GTIN, GS1, llms.txt

- **schema.org return and shipping policy.** Google documents
  `MerchantReturnPolicy` at store level under `Organization` or per product
  under `Offer`; since November 2025 Search Console can hold shipping and
  return policies without a Merchant Center account, and those settings
  override on-page markup [P: Google Search Central]. Merchant Center asks
  for a GTIN or SKU so landing-page products match the feed [P].
- **GS1.** GS1 Digital Link is ratified; GS1's Release 26.0 (January 2026)
  requires the uncompressed form in QR and Data Matrix codes [S: GS1
  document seen only as a search hit]. A W3C and GS1 workshop on commerce for
  humans and AI agents was held in Zurich in September 2026 with Google as
  co-host; P&G's position paper argues for GTIN and the GS1 Web Vocabulary
  as retailer-neutral standards [S]. I found no GS1 rule specific to AI agents.
- **llms.txt.** Ahrefs found 97% of llms.txt files in a 137,210-domain sample
  got no requests in May 2026; readers were mainly coding agents, and Google
  says Search does not use it [S: Ahrefs blog and write-ups]. It is not
  required by any standard above. A checker would be cheap but I would not
  lead with it.

### 3.10 Where they overlap or compete

- **Checkout:** ACP versus UCP. PayPal bridges to ACP; Visa and Mastercard
  endorse UCP and say they complement ACP. A merchant may have to support both.
- **Product data:** the ACP feed, Google's Merchant Center feed, Klarna's
  protocol, schema.org markup and the GS1 vocabulary all want the same core:
  GTIN, price, availability, brand, URL, image, policies. This is why
  translation and "one clean source" are the natural tools.
- **Identity:** Web Bot Auth, Visa TAP and Mastercard Agent Pay share the
  RFC 9421 base.
- **Payment authorisation:** AP2 mandates, network tokens, ACP delegated
  tokens and x402 are four different answers to "did the human allow this
  spend".

### 3.11 What Strale already has

From the live catalogue (GET https://api.strale.io/v1/capabilities, 297
entries, read 2026-12-21): `meta-extract` (€0.03; Open Graph, Twitter Card,
JSON-LD, canonical), `return-policy-extract` (€0.20), `privacy-policy-analyze`
(€0.30), `robots-txt-parse` (€0.02), `sitemap-parse`, `url-health-check`
(€0.03), `page-exists`, `tech-stack-detect` (€0.03), `json-schema-validate`
(€0.02), `barcode-lookup` (€0.05; UPC/EAN to product facts, not a
check-digit or spec validator), `structured-scrape` (€0.20),
`product-reviews-extract`, `hs-code-lookup`, `customs-duty-lookup`,
`vat-validate`, `sanctions-check`, `company-enrich`. I did not find a GTIN
check-digit validator or any feed, UCP or Web Bot Auth tool by slug.
`json-schema-validate` could carry part of a feed or UCP check once the
schema is known.

### 3.12 The "open standard from MIT" Erik Wikander helped start

- Erik Wikander is co-founder and CEO of Wilgot, a Stockholm company that
  sells "Agentic Product Optimisation": generating and updating product
  pages, feeds and structured data. It announced a seed round of about $3
  million (SEK 30 million) [V, P: wilgot.ai release; the release does not
  mention MIT or any standard].
- The MIT connection is the **Agentic Commerce Commons (ACC)**. A search
  summary of Wikander's LinkedIn profile says he joined the ACC at MIT as a
  "Founding Architect" [S: I could not open LinkedIn, and I do not know the
  date].
- What the ACC is [P: Business Wire release as republished on
  financialcontent.com, 2026-12-09; agenticcommercecommons.org]: an independent
  not-for-profit that proposes separate buyer and seller agents finding each
  other through an open, MLS-style public listing, described as an
  "open-source network". Co-founders named are Tom Gruber and Ben Vigoda,
  with Brian Behlendorf and Vineet Khosla as advisors. The first event, a
  working session, was on 2026-12-04; the Coresight event page places it at the MIT
  Media Lab, the release cites MIT Sloan (attendance reported as 150 to 157
  [S], unconfirmed).
- **Status: announced, not live.** No standard is published or named. The
  release says the "first set of standards" is planned for mid-January 2027 with a call for
  community input. Its governance structure is not described, and MIT's
  formal role is not stated beyond hosting the event.
- **Conclusion:** it is a standards effort, not a standard. Nothing to build
  to yet. Re-check after the January publication; a feed or listing format there
  could overlap Wilgot's field.

## 4. Opportunities for Strale

Lanes are from DEC-20261023-A. "Computed" means no outside data source is
needed. Prices are my suggestions, not fitted to the €0.02 to €1.00 band (master
clarification, 2026-12-21: the band is not a filter for this research). I did
not find published prices for comparable feed-validation or agent-readiness
tools, so no price below is backed by a cited comparable; each is my estimate
from the work done per call and Strale's current prices. Where I think the
market would pay more than €1.00, the row says "above current band (founder
decision)". "Demand
evidence" is honest: where I found none, it says so. "Who already offers it"
reflects my searches only and is not exhaustive.

| Tool or monitor | Who calls it | The job | Data source and lane | Build | Price that fits | Demand evidence | Who already offers it | Strale overlap |
|---|---|---|---|---|---|---|---|---|
| **Product feed validator (ACP/ChatGPT spec)** | Merchant platforms, feed agencies, merchant-side agents | Check a feed (URL or pasted rows) against the spec: required fields, price format, availability value, GTIN check digit, lengths, `sale_price` rule, eligibility flags; return row-level errors | Customer-supplied feed, plus a bounded public fetch of the feed URL; **allowed with checks** (customer-directed single fetch). Rules are pure computation | S-M | €0.05 to €0.20 per feed (rows capped) | Spec is exact and public; OpenAI names no validator [P]. Feed products are being funded (Wilgot [V]). No buyer evidence for a stand-alone validator | Google Merchant Center diagnostics for Google's feed; Klarna's intake for its own; no ACP validator found | None; `json-schema-validate` could help |
| **GTIN validator** | Any shop tool, feed validators | Length and check digit, ISBN-13 acceptance, "this looks invented" flag | Computed; **preferred** (no external data) | S | €0.02 | GTIN rules are in the OpenAI and Google specs [P] | Many free online calculators; not an agent tool | None (`barcode-lookup` looks up products, not validity) |
| **UCP profile checker** | Merchants, platform agencies, agent builders deciding which shops they can call | Fetch `/.well-known/ucp`, check it parses, version, declared capabilities, endpoint reachability, payment handlers listed | Public file at the merchant's domain; **allowed with checks** (single fetch, honest user agent, stop at blocks) | S-M (required fields and hosting rules now known, section 3.2) | €0.05 to €0.15 | UCP has 20+ endorsers [P] but merchant onboarding is a waitlist; demand unproven | Google's sandbox for onboarded merchants [P]; no public checker found | `url-health-check`, `json-schema-validate` partial |
| **Web Bot Auth key-file and signature checker** | Agent operators (am I set up right), merchants (does this request verify) | Check the key file location, content type, headers, Ed25519 key, thumbprint, expiry; verify a sample signed request | Public key file; **allowed with checks**. Signature check is computed | M | €0.05 to €0.15 | Cloudflare documents it and offers a test site [P]; Mastercard points merchants to it [S] | Cloudflare's crawltest.com [P] | None |
| **Agent-readiness report for a store** | Merchants, agencies, platforms | One score from the layers: feed presence, structured data, return and shipping markup, UCP profile, bot rules (robots.txt) and whether named agents are allowed | Public pages and files of the store; **allowed with checks** | M (bundle of the tools above) | Per report €1 to €5, **above current band (founder decision)**: it bundles 4 to 6 checks that cost €0.02 to €0.20 each, and a report an agency can hand to a client is worth more than the sum of calls; my estimate, no comparable found | Several vendors sell optimisation to merchants (Wilgot [V]); willingness to pay for a one-off report unknown | Wilgot and similar agencies; not as a per-call tool as far as I found | `meta-extract`, `robots-txt-parse`, `tech-stack-detect`, `return-policy-extract` already cover parts |
| **Return and shipping policy markup check** | Merchants, feed tools | Is `MerchantReturnPolicy` and shipping markup present, valid, consistent with the visible policy text; flag mismatch | Public page; **allowed with checks** | S-M | €0.05 to €0.20 | Google documents the markup and that Search Console can override it [P] | Google Rich Results Test and Search Console (free) [P, general knowledge] | `meta-extract`, `return-policy-extract` |
| **Feed format translator (Google Merchant or Shopify feed to ACP feed) with gap report** | Feed agencies, platforms | Map fields, convert price and availability formats, list what the target needs but the source lacks | Customer-supplied feed; **allowed with checks** | M | €0.10 to €0.50 for a small feed; €1 to €3 for a large feed, **above current band (founder decision)**, because gap reports on thousands of rows replace manual agency work; my estimate | Klarna accepts several feed formats, which shows the mapping job is real [S] | Klarna's intake for its own protocol; feed management tools in general | None |
| **Monitor: feed freshness and drift** | Merchants, agencies | Re-fetch feed on a schedule, alert on stale file, price or availability mismatch against the page, new invalid rows | Merchant's own feed and pages; **allowed with checks** | M | €0.05 to €0.20 per run, or about €5 to €15 a month per store as a subscription, **above current band (founder decision)**, my estimate | The ACP spec says to update prices and availability when they change [P] | Feed-management SaaS (not checked in detail) | `url-health-check`, `meta-extract` |
| **Monitor: agent-facing files still conform** | Merchants, agencies | Weekly check that `/.well-known/ucp`, the Web Bot Auth key file (expiry, content type) and robots rules still pass; alert on regressions | Public files; **allowed with checks** | M | €0.05 to €0.15 per run | Keys have expiry fields and firewalls can block the files [P]; no direct demand evidence | None found | `robots-txt-parse`, `url-health-check` |
| **x402 payment-requirements checker** | Sellers adding x402, agent builders | Read (never pay) a 402 response and check it is well-formed, price and asset declared, discovery file present | The seller's public endpoint; **allowed with checks** | S-M | €0.03 to €0.10 | x402 Foundation has about 40 members [S]; retail use unproven | Not found | Strale already speaks x402 |

### 4.1 Gates and lane checks (master addendum, 2026-12-21)

- **Compliance gate (DEC-20260812-A, affirmed by DEC-20261023-B):** none of
  the ten tools above is compliance-specific. They check technical
  conformance of a merchant's own files, so the customer-discovery gate does
  not apply. If any is later sold as "regulatory" or "legal" assurance (for
  example a return-policy check framed as consumer-law compliance), it moves
  behind that gate.
- **DEC-20260428-B engineering bar:** applies to Strale-built data services
  (sanctions, UBO, adverse media and the like). None of these ideas is one:
  they are validators and monitors that compute on customer-supplied or the
  customer's own public files, with no Strale-held dataset. The bar is not
  triggered. A translator or readiness score must still say what it did not
  check.
- **Platform dispute check:** each idea reads only the customer's own
  domain, a spec, or the customer's supplied feed; none depends on a
  marketplace or platform. Amazon is the live retail case (blocks outside
  agents; reported Perplexity dispute, single source [S]); every idea that
  needed Amazon is in section 5. The tos-blocklist hosts (LinkedIn, Facebook,
  Instagram, X, Glassdoor, Trustpilot, Google Search, Google Patents, Reddit)
  are not used by any idea. **Blocklist candidate to flag:** amazon.com,
  because it forbids and blocks automated agent access; I did not check
  whether it enforces by litigation beyond the one reported case.
- **Fetch stance for every "allowed with checks" row:** the customer's own domain only, no crawling, honour robots.txt, stop at blocks; a single customer-named
  URL, honest user agent, honour robots.txt, stop at any block or login, no
  retry through another route.
- **Customer-data boundary (DEC-20260815-A):** demand evidence above comes
  from public pages and vendor announcements only. Nothing here uses Strale
  call data for prospects.
- Lane wording follows the proposal's "Never" list (docs/strategy/2026-10-23-data-access-risk-rule-proposal.md).

## 5. Rejected ideas

| Idea | Lane | Why rejected |
|---|---|---|
| Scrape Amazon or other marketplaces to price-check or list "Buy for Me" products | Never | Amazon bans outside agents in its terms and blocks them [S]; this is getting around blocks and likely against terms |
| Resell product data from commercial aggregators (barcode, price or catalogue databases) per call | Never | DEC-20261023-A: commercial aggregators are out even per call |
| Check a merchant's payment-network enrolment (Visa, Mastercard, AP2) from outside | Not feasible | The checks sit inside payment flows and need credentials; nothing public to read |
| Create test accounts or place test orders on merchant checkouts to test ACP or UCP endpoints | Never | Fake accounts and logins are out; also real orders cost real money |
| Monitor which merchants appear in ChatGPT or Gemini shopping answers by scraping the AI products | Never | Scraping logged-in or blocked AI surfaces; terms unknown. Park until an official API exists |
| Build to the Agentic Commerce Commons "standard" | Premature | Nothing is published; first set of standards planned mid-January 2027 |
| llms.txt checker as a lead product | Weak | 97% of files received no requests [S]; Google says Search ignores it. Cheap to add later as part of a bundle, not a reason to buy |
| Outreach to merchants found through Strale's own call traffic | Never | DEC-20260815-A: no outreach from transaction evidence |

## 6. Open questions and the cheapest way to settle them

1. **Is ChatGPT Instant Checkout live today?** Read OpenAI's "Accept payments"
   and "Submit product feeds" guides and any dated OpenAI post. Free, an hour.
2. **UCP checker detail.** Profile fields are now known (section 3.2). Still
   to read: the second half of the spec page, the conformance repository, and
   the Merchant Center UCP guide.
3. **Does a validator exist for the ACP feed?** Search GitHub for community
   validators before building. Free.
4. **Does anyone pay for any of this?** Ask the L3 (merchant) and L6 (market)
   lanes; check what feed-management and agent-readiness tools charge. No
   evidence in this lane.
5. **Is the Web Bot Auth draft stable enough to build a verifier against?**
   Read the IETF draft body and track revisions; Cloudflare's rules are the
   safe baseline.
6. **What are Visa TAP and Mastercard Agent Pay merchant requirements in
   practice?** Needs their developer documentation; ask L5 (trust).
7. **Wikander and the ACC:** confirm his role from a source that names it,
   and re-read the ACC output in mid-January 2027.

## 7. What was not verified

- Primary pages read: OpenAI feed spec and commerce index, the ACP and UCP
  GitHub pages, Google's UCP blog and Merchant Center help, ucp.dev, the AP2
  site, Visa's developer page and repository, Cloudflare's Web Bot Auth page,
  Klarna's docs, PayPal's docs, the ACC press release and site, and the
  Strale live catalogue.
- Not read at the source: the second half of the UCP spec page, the IETF
  draft, the Visa TAP spec, Mastercard developer docs, Shopify docs, GS1 and
  schema.org originals, Amazon's terms.
- Instant Checkout's 2026 status, the Amazon litigation, GS1 Release 26.0,
  the x402 member list and on-chain trend, and Wikander's ACC title rest on
  search summaries or secondary reporting.
- The search tool is US-only and its summaries were not cross-checked for
  dates.
