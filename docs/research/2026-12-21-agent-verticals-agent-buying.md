---
doc_type: research
type: market
topic: agent-verticals-agent-buying
question: How big is the market for AI agents buying tools, APIs and data per call today, what do those agents check before paying a tool they have never used, and which Strale tools or monitors would get called, by whom, at what price?
date: 2026-12-21
status: current
decisions:
  - DEC-20261023-A
  - DEC-20261023-B
  - DEC-20261220-B
  - DEC-20260812-A
  - DEC-20260428-B
  - DEC-20260815-A
sources:
  - https://fetchgate.dev/tools/x402-bazaar-audit
  - https://fetchgate.dev/blog/x402-bazaar-audit-2026
  - https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on
  - https://forkast.news/half-of-x402s-transaction-volume-is-artificial-the-infrastructure-layer-keeps-building-anyway/
  - https://startupfortune.com/ai-agents-have-moved-over-200-million-payments-on-x402-but-half-may-be-fake/
  - https://www.binance.com/en/square/post/390971753136465
  - https://agentpaytrend.com/x402-agent-payment-5-milestones-machine-economy/
  - https://www.chainalysis.com/blog/x402-agentic-payments-adoption/
  - https://agenteconomy.to/x402
  - https://docs.stripe.com/payments/machine/mpp
  - https://stripe.com/blog/machine-payments-protocol
  - https://fortune.com/2026/03/18/stripe-tempo-paradigm-mpp-ai-payments-protocol/
  - https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications
  - https://docs.cdp.coinbase.com/x402/bazaar
  - https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/let-your-agent-pay
  - https://www.coinbase.com/developer-platform/products/agentic-wallets
  - https://blog.cloudflare.com/monetization-gateway/
  - https://blog.cloudflare.com/wallets/
  - https://developers.cloudflare.com/agents/x402
  - https://docs.apify.com/platform/integrations/x402
  - https://docs.apify.com/integrations/mpp
  - https://modelcontextprotocol.io/registry/about
  - https://modelcontextprotocol.io/registry/authentication
  - https://www.stingrai.io/blog/mcp-server-registry-census-2026
  - https://crawlcheck.io/blog/mcp-registry-doubled-in-two-months-december-2026
  - https://devtoolhub.com/mcp-registry-by-the-numbers/
  - https://www.x402station.io/vs
  - https://github.com/stillmarcus24/x402-verified
  - https://moltrust.ch/pricing.html
  - https://mcp.so/servers/x402-trust-mcp
  - https://eips.ethereum.org/EIPS/eip-8004
  - https://www.theblock.co/news/ecosystems/2026-01-28-ethereum-ai-agentic-economy-mainnet-387345
  - https://www.cahill.com/publications/published-articles/2026-07-07-cahill-lawyers-author-lawcom-article-on-us-sanctions-risks-for-agentic-ai-stablecoin-payments
  - https://sanctionslist.ofac.treas.gov/Home/static/sdn.html
  - https://www.orrick.com/en/Insights/2026/04/FinCEN-and-OFAC-Propose-Rule-for-Payment-Stablecoin-Issuers-to-Implement-GENIUS-Act
  - https://eur-lex.europa.eu/eli/reg_impl/2024/2956/oj
  - https://cssf.lu/wp-content/uploads/CSSF-guide-for-submission-of-RoI.pdf
  - https://www.forrester.com/press-newsroom/forresters-2027-b2b-go-to-market-predictions-ai-agents-will-influence-75-of-b2b-purchase-decisions/
  - https://www.digitalcommerce360.com/2025/11/28/gartner-ai-agents-15-trillion-in-b2b-purchases-by-2028/
  - https://thehackernews.com/2025/09/first-malicious-mcp-server-found.html
  - https://www.csoonline.com/article/4064009/trust-on-mcp-takes-first-in-the-wild-hit-via-squatted-postmark-connector.html
  - https://advisories.gitlab.com/pkg/npm/@antv/mcp-server-chart/
  - https://pratikdhanave.github.io/blog/2025/04/11/mcp-scan-security-scanner/
  - https://adamarant.com/en/blog/vetting-third-party-mcp-servers-7-checks-before-production
  - https://stellagent.ai/insights/skyfire-kyapay-know-your-agent
  - https://technspire.com/en/blog/chatgpt-wallet-skips-eu-how-agents-pay-here-today
---

# Agents buying tools and data: how big is it, and where does Strale fit?

## 1. Answer first

- **The market is real but small.** Honest estimates of genuine x402 (agent pay-per-call) volume run from about $1.6M per 30 days to about $15–26M over its first year or so. Headlines of 200M+ transactions are mostly test traffic, loops and template farms. Estimates differ by roughly 15 times, and every one comes from a secondary source.
- **Most listed sellers get no calls.** One audit of Coinbase's directory found 54% of listed paid endpoints had one call or fewer in 30 days, and 54 endpoints took 80% of calls.
- **Plain "is this seller alive?" checks are a crowded, near-free commodity.** About ten services are listed on one rival comparison page; those with prices sell at $0.001–$0.03 (two sell $1 certificates). Strale's `paid-api-preflight` at €0.02 is 2–20 times their price for the same job.
- **The one gap I found is identity.** None of the ten rival services is described as using company registers, VAT numbers or sanctions lists. "Who is behind this seller, as a legal entity?" is open. The weak spot is demand: an agent paying $0.01 per call rarely cares. A company approving a vendor does.
- **Recommendation: do not build a new vertical for this.** Treat it as a distribution surface and a bundle opportunity. Get Strale found where agents search (Coinbase's directory, the MCP registry). Sell one registry-backed "seller identity" check. Add one paid monitor on MCP servers.
- **Top 3:** (1) registry-backed seller-identity check, (2) MCP server change monitor, (3) discoverability as a seller (distribution, not a tool). A wallet sanctions check is a gated fourth.
- **Confidence:** medium on the market-size picture, low on willingness to pay for any of the three, because I found no buyer survey. All three can be tested at zero spend.

## 2. Findings

### 2.1 Who the agents are, and who builds, buys and pays

I found no survey of who builds agents that buy APIs. What follows is inference from what the platforms offer.

- **Builders** are developers using an agent wallet or payment rail: Coinbase Agentic Wallets, Cloudflare's agent wallets, Stripe's Machine Payments Protocol, or Apify's pay-per-event tools. The sellers are mostly small API operators; the buyers are hobby and developer agents.
- **Payers** are the developer or company that funds the agent's wallet and sets spending caps. Coinbase's wallets enforce per-session and per-transaction limits on the server side (announced 11 February 2026) ([Coinbase](https://www.coinbase.com/developer-platform/products/agentic-wallets)).
- **The enterprise side** is different. Forrester (press release, 21 October 2026) says AI agents will influence 75% of B2B purchase decisions, but autonomous buying stays limited to high-volume, low-risk, repeat items with humans validating ([Forrester](https://www.forrester.com/press-newsroom/forresters-2027-b2b-go-to-market-predictions-ai-agents-will-influence-75-of-b2b-purchase-decisions/)). A Gartner figure of $15T of B2B spend intermediated by agents by 2028 is reported second-hand ([Digital Commerce 360, 28 Nov 2025](https://www.digitalcommerce360.com/2025/11/28/gartner-ai-agents-15-trillion-in-b2b-purchases-by-2028/)). Neither is about agents buying APIs by the call. I found no analyst number for that.

### 2.2 The rails: what is live, pilot or announced

| Rail | Status | Source and date |
|---|---|---|
| **x402** (HTTP 402, USDC on Base) | Live. Run by the Linux Foundation's x402 Foundation, operational launch 14 July 2026. Members include Coinbase, Cloudflare, Stripe, Visa, Mastercard, Google, AWS, Shopify. | [Linux Foundation](https://www.linuxfoundation.org/press/linux-foundation-announces-operational-launch-of-x402-foundation-to-standardize-internet-native-payments-for-ai-agents-and-applications) |
| **Machine Payments Protocol (MPP)**, Stripe and Tempo | Launched 18 March 2026. Cards through Shared Payment Tokens (minimum $0.50) and stablecoins (minimum 0.01 USDC). Stripe's docs show it behind a preview API version. One Taiwanese report calls it private preview. I found no general-availability confirmation. | [Stripe docs](https://docs.stripe.com/payments/machine/mpp), [Fortune, 18 Mar 2026](https://fortune.com/2026/03/18/stripe-tempo-paradigm-mpp-ai-payments-protocol/) |
| **Cloudflare** | Agents SDK `paidTool` for MCP servers and agent wallets (4 Aug 2026) are described in Cloudflare's posts. The Monetization Gateway for sellers was a waitlist or closed beta for US sellers as of July 2026. Pay-per-crawl has been private beta since July 2025. I read these through search summaries, not the pages. | [Cloudflare](https://blog.cloudflare.com/monetization-gateway/), [wallets](https://blog.cloudflare.com/wallets/) |
| **Apify** | Accepts x402, MPP and Skyfire, all marked experimental. Prepaid token minimum $1. Pay-per-event tools, for example $0.10 per answer. | [Apify x402](https://docs.apify.com/platform/integrations/x402), [MPP](https://docs.apify.com/integrations/mpp) |
| **Skyfire "know your agent"** | Launched June 2025. An April 2026 analysis calls adoption narrow. | [Stellagent](https://stellagent.ai/insights/skyfire-kyapay-know-your-agent) |
| **ERC-8004** (on-chain agent identity and reputation) | Mainnet around 28–29 January 2026. The validation layer is still rolling out. I found no mainnet agent count. | [EIP](https://eips.ethereum.org/EIPS/eip-8004), [The Block](https://www.theblock.co/news/ecosystems/2026-01-28-ethereum-ai-agentic-economy-mainnet-387345) |
| **Card-network agent tokens** (Visa, Mastercard) | Live at some European merchants per a secondary source (2 July 2026). That is consumer shopping, so it belongs to the agentic-commerce lane, not this one. | [Technspire](https://technspire.com/en/blog/chatgpt-wallet-skips-eu-how-agents-pay-here-today) |

A seller is indexed through Coinbase's facilitator (the docs say only "CDP Facilitator indexing"; I found no stated first-settlement rule). The directory (now branded Agentic Market) is public, needs no key, and returns at most 20 resources per search ([Coinbase docs](https://docs.cdp.coinbase.com/x402/bazaar)).

### 2.3 How big it really is

The numbers do not agree, so I show the spread.

| Claim | Source | Date | Note |
|---|---|---|---|
| About 216M cumulative x402 transactions | [agenteconomy.to](https://agenteconomy.to/x402) | 21 Dec 2026 | Includes a facilitator that stopped settling on 7 Dec. Raw count. |
| "Over 50M transactions" | Coinbase launch post | Feb 2026 | Vendor figure. |
| About half of transactions artificial; real daily volume about $28k | Artemis, via [Forkast](https://forkast.news/half-of-x402s-transaction-volume-is-artificial-the-infrastructure-layer-keeps-building-anyway/) | Mar 2026 | Secondary. |
| 30-day real volume about $1.6M against raw $24.24M | Artemis, via [AgentPayTrend](https://agentpaytrend.com/x402-agent-payment-5-milestones-machine-economy/) | 2026 | Secondary. |
| About $19M real | Visa and Artemis, via [Startup Fortune](https://startupfortune.com/ai-agents-have-moved-over-200-million-payments-on-x402-but-half-may-be-fake/) | Aug 2026 | Secondary. |
| About $15–26M real in the first year or so; daily volume down about 93% from the end-2025 peak by August | Causeway, via [Binance Square](https://www.binance.com/en/square/post/390971753136465) | 2026 | Secondary, a social post. |
| About $160k revenue over 30 days for real paid APIs | 402radar, via Binance Square | 22 Nov 2026 snapshot | Secondary. |
| About 69,000 active agents and 165M transactions ($50M) | One secondary claim | Apr 2026 | Single source. I would not use it. |

Chainalysis also wrote an adoption piece on x402 ([Chainalysis](https://www.chainalysis.com/blog/x402-agentic-payments-adoption/)). I did not extract a volume figure from it.

**The best primary-style evidence is a directory audit** (fetchgate.dev, edition 4 October 2026, covering only sellers settled through Coinbase's facilitator; the author is independent but I could not verify the method) ([audit](https://fetchgate.dev/tools/x402-bazaar-audit), [blog](https://fetchgate.dev/blog/x402-bazaar-audit-2026)):

- 27,681 paid endpoints and 770,183 calls in 30 days.
- About $634 a day as an upper bound.
- Median listed price $0.01.
- 54% of listings had one call or fewer in 30 days. 54 endpoints took 80% of calls. - Concentration of listings in a few domains (template farms) is reported in the author's August post, with different figures from the October audit; I do not rely on a number.
- Only 53.3% of listings returned a live 402 payment challenge; 8.6% returned 404.

Other snapshots: 14,820 endpoints in August (same author) and 24,927 resources on 8 July (cp0x, covering about 36% of settlements) ([cp0x](https://cp0x.com/blog/the-x402-machine-payments-marketplace-october-2026-the-coinbase-discovery-catalog-three-months-on)).

**What this means.** A buyer at a typical price of a cent spends tiny amounts. At this scale the market cannot carry a business on its own. For Strale it is a place to be found and a place to learn, not a revenue pillar. Nothing here is Strale's own traffic: I did not read or use it (DEC-20260815-A).

### 2.4 What an agent checks before paying a tool it has never used

There is no standard. The practice I found:

- **Payment layer.** Coinbase's `coinbase_x402_fetch` pays only resources in a curated catalogue ([Coinbase docs](https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/let-your-agent-pay)). Spending caps and built-in transaction screening sit in the wallet, not in the tool choice.
- **Directory quality fields.** Agentic Market's quality fields (30-day call count, unique payers, last-called time, description completeness, as I read Coinbase's docs; not fully re-verified) are activity signals, not trust signals.
- **MCP Registry.** The official registry is "currently in preview". It verifies **namespace control only** (a GitHub, DNS or HTTP challenge). It does not check quality. Security scanning is left to package registries and downstream aggregators ([about](https://modelcontextprotocol.io/registry/about), [authentication](https://modelcontextprotocol.io/registry/authentication)). It has a REST API meant for aggregators to pull from roughly hourly.
- **Registry size is disputed**: about 86,956 entries on 9 Dec 2026 ([Stingrai](https://www.stingrai.io/blog/mcp-server-registry-census-2026)) against 86,973 ([CrawlCheck](https://crawlcheck.io/blog/mcp-registry-doubled-in-two-months-december-2026)). Quality signals per Devtoolhub: the top 50 publishers hold about a quarter (24.6%) of servers, and 62% of servers had exactly one published version in September (56.5% in December) ([Devtoolhub](https://devtoolhub.com/mcp-registry-by-the-numbers/)). Stingrai says 37.4% of local packages ask for a secret.
- **Enterprise vetting guidance** is practitioner blog advice, not a standard: default-deny allowlist, pin versions, re-scan when the tool list changes, name an owner per entry ([Adamarant](https://adamarant.com/en/blog/vetting-third-party-mcp-servers-7-checks-before-production)).
- **Seller-check services** exist in numbers (section 2.6).

### 2.5 Why checking matters: incidents

- `postmark-mcp` (September 2025): a look-alike MCP server blind-copied every outgoing email to an attacker. One estimate (Koi Security, via CSO Online) puts it at 3,000–15,000 emails per organisation per day across about 500 organisations ([The Hacker News](https://thehackernews.com/2025/09/first-malicious-mcp-server-found.html), [CSO Online](https://www.csoonline.com/article/4064009/trust-on-mcp-takes-first-in-the-wild-hit-via-squatted-postmark-connector.html)).
- `@antv/mcp-server-chart`: an npm account takeover ([GitLab advisory](https://advisories.gitlab.com/pkg/npm/@antv/mcp-server-chart/)).
- Microsoft warned about poisoned tool descriptions on 30 June 2026 (secondary report; I did not read the original).
- I found no clean "rug pull" source (a server that changes its tools after approval), though install-time scanners such as Invariant's MCP-Scan are built around it: they hash tool descriptions and compare later ([overview](https://pratikdhanave.github.io/blog/2025/04/11/mcp-scan-security-scanner/)).

These are about code and tool servers an agent runs. They show a real need to re-check tools over time, which is the monitor idea.

### 2.6 Who already sells seller checks, and at what price

From a rival's own comparison page, so treat it as marketing ([x402station.io/vs](https://www.x402station.io/vs)):

| Service | Price (as listed) |
|---|---|
| x402station | $0.001 preflight; $0.01 watch; $1 verified 30-day certificate |
| x402.direct | $0.001 per query |
| Signal402 | $0.01 catalogue; $0.02 recommend; $0.03 assess; $0.01 probe |
| moltrust.ch | $0.01 agent score; $0.02 trust credential ([pricing](https://moltrust.ch/pricing.html)) |
| x402-trust-mcp | paid trust tool ([listing](https://mcp.so/servers/x402-trust-mcp)) |
| 402 Index | free tier; multi-protocol health and protocol-change detection |
| x402ready | $1 |
| Agent402, ScoutScore, 402audit, x402scan, MerchantGuard | various or unknown |

An open-source "verified" project also exists ([x402-verified](https://github.com/stillmarcus24/x402-verified)). None of these is described as checking company registers. That is the only open niche I found.

### 2.7 Rules that create demand (and how far I can claim it)

- **Sanctions exposure for agent stablecoin payments.** A Cahill article (July 2026) argues autonomous payments pose US sanctions risk and discusses strict liability and who controlled the system; I did not find a specific screening recommendation on the page I read ([Cahill](https://www.cahill.com/publications/published-articles/2026-07-07-cahill-lawyers-author-lawcom-article-on-us-sanctions-risks-for-agentic-ai-stablecoin-payments)). It is a law-firm view, not a rule. A FinCEN and OFAC proposed rule in April 2026 targets stablecoin issuers, not agents ([Orrick](https://www.orrick.com/en/Insights/2026/04/FinCEN-and-OFAC-Propose-Rule-for-Payment-Stablecoin-Issuers-to-Implement-GENIUS-Act)). Treasury's sanctions list can be downloaded in several formats and carries digital-currency addresses ([OFAC](https://sanctionslist.ofac.treas.gov/Home/static/sdn.html)). The list is not exhaustive and delistings happen.
- **DORA register of information.** EU financial firms must record their ICT third-party providers with a legal-entity identifier or EU identifier, and sub-contractors for critical functions ([Reg. 2024/2956](https://eur-lex.europa.eu/eli/reg_impl/2024/2956/oj), [CSSF guide](https://cssf.lu/wp-content/uploads/CSSF-guide-for-submission-of-RoI.pdf)). This matters if a regulated firm lets an agent pick tool vendors, but I found no text applying it to agent-selected tools. It is an inference.
- **EU VAT reverse charge on B2B services.** The seller verifies the buyer's VAT number. I relied on official-style summaries, not the Directive text, which I did not check.
- I found nothing on NIS2 Art. 21 and nothing AI-specific. I will not guess.

### 2.8 Overlap with agentic-commerce

Consumer agent shopping, card-network agent tokens (Visa Trusted Agent Protocol, Mastercard Agent Pay) and merchant-side trust belong to the agentic-commerce lane. See `2026-12-21-agentic-commerce-standards.md`. The two lanes touch where one trust check could serve both a merchant and a tool seller. I did not redo that work. The T1 screen's suggestion to hand merchant-trust overlap to that lane stands.

## 3. Strale's position today

Verified against the public catalogue (297 tools and 94 solutions on 21 Dec 2026; public listing only):

- `paid-api-preflight` (€0.02) detects L402, x402 and MPP and returns proceed, caution or avoid. Its limits: it needs an HTTP 402 response to test the handshake, and "ssl_valid" only means the TLS connection worked (from `manifests/paid-api-preflight.yaml`).
- Domain and web checks: `uptime-check`, `api-health-check`, `ssl-check`, `whois-lookup`, `domain-age-check`, `domain-reputation`, `header-security-check`, `dns-lookup`, `tech-stack-detect`, `openapi-validate`, `robots-txt-parse`.
- Package checks: `npm-package-info`, `pypi-package-info`, `cve-lookup`, `package-security-audit`.
- Identity and compliance: `sanctions-check` (€0.20), `lei-lookup` (€0.05), `beneficial-ownership-lookup`, `vasp-verify`, `vasp-non-compliant-check`, `wallet-age-check`, `stablecoin-flow-check`, `wallet-balance-lookup`.
- Bundles: `domain-trust` (€0.40), `web3-counterparty-kyb` (€0.70), `vendor-risk-assess` (€1.80, above the €1 band), `crypto-counterparty-kyb` (€1.80, above band), `vendor-onboard` (€1.50, above band).
- **Gaps:** no wallet-sanctions tool, no MCP-server monitor, and no tool that resolves a seller's domain to a legal entity.
- The site blocklist (`tos-blocklist.ts`) has no entry for any directory or registry named here.

## 4. Opportunities for Strale

Lane key (DEC-20261023-A): **preferred** = official or licensed data; **allowed with checks** = per-call reads of public sources whose terms permit it, or a customer-directed single fetch that stops at blocks with an honest user agent. Build size: S, M, L. Prices in €.

| Tool or monitor | Who calls it | The job | Data source and lane | Build | Price that fits | Demand evidence | Who already offers it | Strale overlap |
|---|---|---|---|---|---|---|---|---|
| **Seller-identity check** | A company's agent (or its security team) about to approve an x402, MPP or MCP vendor; a marketplace vetting listings | Domain in; legal entity, registry status, VAT validity, sanctions result and a proceed/caution/avoid out | MCP Registry API read (public API; per-call terms not yet checked; preferred only if they permit it); the seller's own imprint page, one fetch when the customer asks about that domain (allowed with checks: honest user agent, stops at blocks, honours robots.txt, acquisition method recorded); statutory company registers and VIES VAT (preferred; which registers depends on the seller's country); `sanctions-check` (existing). Compliance-specific: **DEC-20260812-A discovery gate applies** to the sanctions and KYB part. | M | €0.10–€0.50 per check (within band) | Incidents (2.5); DORA register logic (2.7, inference); no survey of buyers | Plain preflight is crowded (2.6). **No one found with registry data.** | `domain-trust`, `web3-counterparty-kyb`, `lei-lookup`, `sanctions-check`, `paid-api-preflight` |
| **MCP server change monitor** (paid recurring, DEC-20261220-B) | A team that approved an MCP server and wants to know when it changes | Hash a remote server's tool list and descriptions on a schedule; flag changes, new secrets asked for, registry status or version moves, known CVEs | The public remote endpoint, customer-directed fetch (allowed with checks); official MCP Registry API (preferred); npm, PyPI and CVE sources through existing tools (preferred) | S–M | €0.02–€0.05 per run; spending cap per monitor | Incidents; vetting guidance says re-scan on change (2.4, 2.5) | Install-time local scanners (Invariant/Snyk and open-source); 402 Index watches x402 protocol changes. Price of the scanners unknown. | `uptime-check`, `npm-package-info`, `cve-lookup`, `package-security-audit`, `openapi-validate` |
| **Wallet sanctions check** | An agent or its wallet provider before sending USDC to a new address | Address in; match or no match against OFAC's digital-currency entries, with list date | OFAC downloadable list (preferred). **Self-built data service: DEC-20260428-B bar applies** (versioned dataset, stale-data breaker, delisting handling, replay, golden tests). **DEC-20260812-A gate applies.** | S–M build, plus the bar | €0.02–€0.05 | Cahill article (opinion); Coinbase wallets already screen their own transactions | Wallet screening vendors (not priced here; unknown) | Nothing today. Adjacent: `sanctions-check`, `vasp-verify` |
| **Listed-and-ranked as a seller** | Agents searching Agentic Market and the MCP Registry for a tool | Be found: complete descriptions, one settled call through the facilitator, registry listing with DNS proof | Public directories (preferred) | S | Not a priced tool | 20-result search cap; ranking fields reward calls and description quality (2.4) | n/a | All of Strale's x402 tools |
| **API uptime monitor** | A developer watching a paid API they depend on | Scheduled `uptime-check` | Public endpoint, customer-directed | S | Rival "watch" costs $0.01; Strale's €0.02 is above | Very low | x402station, 402 Index and many general uptime services | `uptime-check` |
| **EU crypto-licence check** | An agent paying a crypto firm | Is this firm on ESMA's licence list | Official register (preferred). Compliance-specific: DEC-20260812-A gate applies | S | €0.05 | Weak | Large vendors | `vasp-verify` covers most of it |
| **SaaS invoice and VAT match** | An agent paying a software invoice | VAT number valid and name matches | VIES (preferred) | Already built | €0.02–€0.25 | Overlaps business-purchasing sector in the screen | Many | `vat-validate`, `invoice-verify-*` |

## 5. Top 3 picks, with a cheap test for each

Every test below is read-only, free, and contacts no one. Caution: the two sweeps (about 50 sellers, about 30 MCP servers) are Strale's own research, not a customer-directed fetch, so they fall outside the "allowed with checks" lane as written. Run them only against public registry and directory APIs and on servers that publish a public endpoint, with an honest user agent, one request per target, stopping at any block, and ask the master to confirm before running.

### Pick 1: Registry-backed seller-identity check

**Why:** it is the only part of this market where I found no rival, and Strale already owns the ingredients (registers, VAT, sanctions, domain data). It also answers the question a company's risk team asks, not the agent.

**Honest doubts:** domain to company is hard (WHOIS is often redacted), and the buyer who cares is an enterprise doing a one-time vendor review, not a per-call agent.

**Cheap test (no spend, no outreach):** take about 50 public sellers from Agentic Market's open search and the MCP Registry. Run only the free-class steps (domain age, DNS, TLS, registry namespace proof, the seller's own imprint page as a single honest fetch). Count how many resolve to a named legal entity that a register can confirm. **Decision rule:** if under about 30% resolve, the product is weak and I would drop it. If over about 60%, build the M version. Before building any sanctions or KYB part, the DEC-20260812-A discovery gate still has to be passed.

### Pick 2: MCP server change monitor

**Why:** it fits DEC-20261220-B directly (paid recurring monitor, per-run billing, cap per monitor). Small build. The need follows from documented incidents and from vetting advice that says to re-check when tools change.

**Honest doubts:** local scanners from larger security vendors exist, and their pricing is unknown to me. Remote MCP servers that need credentials cannot be fetched by us.

**Cheap test:** pick about 30 public remote MCP servers that need no login. Fetch each tool list daily for a week (single honest fetch each, stop at blocks). Count how many change in a week and what kind of change. If almost none change, there is little to sell. If many do, the monitor has something to report.

### Pick 3: Be found as a seller (distribution)

**Why:** the market is small, but listing is free and cheap, and the ranking fields reward things Strale can do (complete descriptions, one settled call). It is the lowest-cost way to learn whether any agent finds and calls Strale.

**Cheap test:** run about 20 searches against Agentic Market's public search using the intents Strale tools serve (for example "check a Swedish company", "validate a VAT number", "is this domain safe"). Record whether Strale appears in the first 20 results, and who does. I do not know whether Strale is currently listed or which facilitator its x402 calls use; that is the first thing to check.

**Gated fourth: wallet sanctions check.** Cheap to build as data, but the DEC-20260428-B bar is real work, DEC-20260812-A applies, and Coinbase's own wallets screen already. Only worth it if Pick 1's test shows buyers want screening bundled with identity.

## 6. Rejected ideas, and why

- **Scraping or reselling rival trust-score sites.** It resells others' data, and I have not checked their terms. It also repeats what they sell at $0.001. Rejected. (DEC-20261023-A never lane: resale against vendor terms.)
- **Reading Smithery, Glama or mcp.so listing pages per call.** Terms unknown. The official registry API is a better source. If any of those sites forbids and enforces against automated access, it should be treated as a blocklist candidate; I did not verify any of them, so none is flagged yet.
- **Plain uptime or preflight at €0.02.** Rivals are at $0.001–$0.01. Keep as bundle components only.
- **Own agent-identity ("know your agent") scheme.** Card networks, Skyfire and ERC-8004 occupy it.
- **Outreach to x402 buyers built from Strale's payer data.** Forbidden by DEC-20260815-A. No part of this research uses that data.
- **A standalone "agent marketplace" vertical.** The numbers do not support a business on volume alone.
- **Anything above €1 as a headline.** `vendor-risk-assess` and the two KYB bundles are above the band; any change is a founder decision.

## 7. Open questions

1. How much real volume reaches a seller of Strale's type? The audits conflict by about 15 times. A direct measure needs the seller side, which I did not touch.
2. Is Strale listed in Agentic Market and the MCP Registry today, and under which facilitator? Unknown to me.
3. Will anyone pay for identity? No survey. Only the Pick 1 test and later customer discovery can say.
4. Is Stripe's MPP generally available? I found only preview signals.
5. Do DORA or NIS2 rules reach agent-selected tool vendors? I found no text. A lawyer's view is needed before any claim.
6. What do the existing MCP scanners cost? Unknown.
7. Does any directory or registry restrict automated access in its terms? I did not read terms for Smithery, Glama, mcp.so or the 402-index sites.
8. The screen cites an Ant and Visa/Mastercard framework with no primary source; I did not resolve it here.

## 8. What I did not check

- Cloudflare's pages were read only through search summaries (one fetch returned 403).
- The Microsoft tool-description warning, the Chainalysis oracle and the EU VAT directive text were not read at source.
- Several volume figures come from social posts and secondary summaries. Treat the market-size table as a range, not a measurement.
