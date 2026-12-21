---
doc_type: research
type: market
topic: agent-builder-tool-demand
question: What external tools and data lookups are AI agent builders publicly asking for across major agent frameworks, MCP, Hacker News, and x402/Coinbase developer channels, how does Strale's manifest catalogue compare, and which five missing official-API or licensed-data tools are most worth building at €0.02–€1.00 per call?
date: "2026-12-21"
status: current
sources:
  - https://github.com/vercel/ai/issues/6666
  - https://github.com/vercel/ai/issues/9254
  - https://github.com/pydantic/pydantic-ai/issues/912
  - https://github.com/crewAIInc/crewAI/issues/7787
  - https://github.com/modelcontextprotocol/servers/issues/522
  - https://news.ycombinator.com/item?id=44024840
  - https://github.com/coinbase/agentkit/issues/1576
  - https://github.com/coinbase/agentkit/issues/1662
  - https://github.com/x402-foundation/x402/issues/2833
  - https://github.com/x402-foundation/x402/issues/1777
  - https://github.com/x402-foundation/x402/issues/4320
  - https://github.com/langchain-ai/langchain/issues/36306
  - https://github.com/langchain-ai/langchain/issues/34130
  - https://github.com/vercel/ai/issues/16100
  - https://github.com/openai/openai-agents-python/issues/360
  - https://github.com/microsoft/autogen/discussions/7420
  - https://news.ycombinator.com/item?id=47513339
  - https://github.com/vercel/ai/issues/9494
  - https://github.com/vercel/ai/issues/16505
  - https://github.com/vercel/ai/issues/23486
  - https://github.com/modelcontextprotocol/servers/issues/4299
  - https://github.com/langchain-ai/langchain/issues/27349
  - https://github.com/google/adk-python/discussions/8617
  - https://github.com/vercel/ai/issues/5486
  - https://github.com/vercel/ai/issues/13069
  - https://github.com/google/adk-python/issues/363
  - https://github.com/modelcontextprotocol/servers/issues/4500
  - https://news.ycombinator.com/item?id=47985766
  - https://github.com/pydantic/pydantic-ai/issues/110
  - https://github.com/modelcontextprotocol/servers/issues/4122
  - https://github.com/crewAIInc/crewAI-tools/issues/109
  - https://github.com/mastra-ai/mastra/issues/21811
  - https://github.com/google/adk-python/discussions/4579
  - https://github.com/x402-foundation/x402/issues/2285
  - https://github.com/x402-foundation/x402/issues/4538
  - https://github.com/langchain-ai/langchain/issues/35357
  - https://github.com/modelcontextprotocol/registry/issues/1905
  - https://github.com/mastra-ai/mastra/issues/27038
  - https://github.com/modelcontextprotocol/servers/issues/3768
  - https://news.ycombinator.com/item?id=47773762
  - https://github.com/langchain-ai/langchain/issues/27383
  - https://github.com/modelcontextprotocol/servers/issues/3769
  - https://github.com/modelcontextprotocol/servers/issues/3821
  - https://github.com/coinbase/agentkit/issues/1499
  - https://github.com/mastra-ai/mastra/issues/14328
  - https://github.com/pydantic/pydantic-ai/issues/9163
  - https://github.com/modelcontextprotocol/registry/discussions/1503
  - https://news.ycombinator.com/item?id=47350879
  - https://github.com/modelcontextprotocol/registry/discussions/1502
  - https://news.ycombinator.com/item?id=48558729
  - https://news.ycombinator.com/item?id=50197567
  - https://github.com/coinbase/agentkit/issues/1603
  - https://github.com/x402-foundation/x402/issues/2533
  - https://news.ycombinator.com/item?id=47223400
  - https://news.ycombinator.com/item?id=50362616
  - https://news.ycombinator.com/item?id=47785761
  - https://github.com/coinbase/agentkit/issues/1731
  - https://github.com/x402-foundation/x402/issues/3835
  - https://github.com/modelcontextprotocol/servers/issues/3728
  - https://github.com/google/adk-python/discussions/7043
  - https://news.ycombinator.com/item?id=49317344
  - https://github.com/vercel/ai/issues/4497
  - https://github.com/langchain-ai/langchainjs/issues/7095
  - https://github.com/langchain-ai/langchain/issues/6546
  - https://news.ycombinator.com/item?id=46888114
  - https://sanctionslist.ofac.treas.gov/
  - https://www.first.org/epss/api
  - apps/api/src/capabilities/auto-register.ts
  - manifests/CLASSIFICATION.md
  - manifests/paid-api-preflight.yaml
  - manifests/document-ocr.yaml
  - manifests/places-search.yaml
  - manifests/company-fundamentals.yaml
  - manifests/cve-details.yaml
  - manifests/dependency-audit.yaml
  - docs/research/2026-10-26-serp-vendor-replacement.md
  - docs/research/2026-10-29-transcription-and-bulk-ocr-vendors.md
  - docs/strategy/2026-10-23-data-access-risk-rule-proposal.md
---

# What tools AI agent builders are asking for (demand scan vs. Strale catalogue)

Prepared 21 December 2026 (00:10–01:00 CET, Stockholm time) against a fresh clone of `strale-io/strale` (`main`). This is market research — evidence, not a product decision. It changes no code, manifest or decision record.

## Executive summary

- **Corpus scanned:** 4,272 unique public items collected across 20 GitHub repositories (all nine requested agent frameworks, MCP, x402 Foundation and Coinbase developer repos) and Hacker News; **3,337 items** remained after excluding bug-labelled/bug-titled GitHub issues and off-topic Hacker News posts lacking AI-agent/LLM/MCP/x402 context.
- **What builders ask for most:** Web search/scraping/grounding (161 hits), pre-payment safety and x402 payee/trust checks (156), sandboxed code execution (88), audio/video speech-to-text transcription (69), document/PDF/Office parsing and conversion (57), workspace/SaaS OAuth connectors (56), business registries and KYB/sanctions/compliance checks (56), and financial market/SEC filing data (41).
- **Where Strale stands today:** Across **359 manifests** in `manifests/*.yaml`, **327 are active** and **32 are deactivated** in [auto-register.ts](../../apps/api/src/capabilities/auto-register.ts) (mostly vendor-terms and scraping-blocklist deactivations). Strale already covers weather/geocoding/places, academic/citation lookups, and most EU company/VAT/sanctions/DNS checks, while leaving sharp missing gaps in audio transcription, pre-payment wallet/payee screening, Office document parsing, live SaaS/cloud dependency status checks, and single-call cited web research.
- **Top five missing tools most worth building (€0.02–€1.00/call, official APIs or licensed/open-licensed data):**
  1. `audio-transcribe` (€0.15/call) — async speech-to-text with timestamps and optional speaker diarization.
  2. `x402-payee-screen` (€0.05/call) — pre-payment crypto `payTo` screening against official US Treasury OFAC SDN digital-currency addresses plus DNS `_x402-payto` domain binding and wallet-age checks.
  3. `office-document-parse` (€0.05/call) — deterministic `.docx`, `.xlsx` and `.pptx` extraction to clean Markdown and structured JSON tables.
  4. `service-status-check` (€0.02/call) — live outage/incident lookup across major cloud, AI and developer APIs from their official public status JSON feeds.
  5. `cited-web-research` (€0.25–€0.40/call) — single-call grounded web research separating visited sources from inline claim citations (using a resale-permitted search source per [2026-10-26-serp-vendor-replacement.md](2026-10-26-serp-vendor-replacement.md)).

## Method and evidence limits (read first)

All data came from public, read-only endpoints queried on 21 December 2026 (CET): GitHub REST Search, GitHub Issues API, GitHub GraphQL Discussions API, and Hacker News Algolia Search API. No account sign-in was performed, no private channels were accessed, and no posts or comments were created.

**Platform and access limits:**

1. **MCP servers discussions:** `modelcontextprotocol/servers` has GitHub Discussions disabled (`has_discussions: false`; GraphQL returned 0 discussions). To cover MCP discussions honestly, this scan pulled 154 non-bug issues from `modelcontextprotocol/servers`, the 100 most recently updated discussions from `modelcontextprotocol/modelcontextprotocol` (out of 813 total), and all 99 discussions plus 113 non-bug issues from `modelcontextprotocol/registry`.
2. **x402 and Coinbase developer forums:** `coinbase/x402` has GitHub Issues disabled (`has_issues: false`; active issue tracking moved to `x402-foundation/x402`). Coinbase Developer Platform's main developer forum is a login-gated Discord server (`discord.com/invite/cdp`), which was excluded under the no-login constraint (several builders note the same friction in public GitHub issues, e.g., `x402-foundation/x402#3835`). Public x402/Coinbase evidence therefore comes from `x402-foundation/x402` (191 items), `coinbase/agentkit` (124), `coinbase/cdp-sdk` (65), `coinbase/onchainkit` (1 discussion), and Hacker News x402 threads.
3. **Sample counts vs. full census (moderate confidence on exact counts; high confidence on relative ranking and quotes):** GitHub Search returns ranked slices per query rather than full repository history, and queries were designed to capture both broad tool requests and vertical data domains (finance, compliance, documents, audio, geo, monitoring, verification, academic). Counts below represent **strictly screened, deduplicated items inside our 3,337-item corpus**, not the total number of posts ever written. An item that genuinely spans two themes (for instance, an x402 pre-payment hook checking OFAC sanctions) is counted in both themes. Every quoted example was verified directly against the raw API response for exact URL, creation date, author and wording.

### Corpus breakdown by source (screened, non-bug / agent-context items)

| Source group | Repositories / channels included | Screened items |
|---|---|---:|
| Agent frameworks (Python & JS) | `google/adk-python` (310), `microsoft/autogen` (231), `vercel/ai` (198), `langchain-ai/langchain` (194), `pydantic/pydantic-ai` (157), `openai/openai-agents-python` (125), `crewAIInc/crewAI-tools` (91), `mastra-ai/mastra` (87), `openai/openai-agents-js` (81), `langchain-ai/langgraph` (66), `crewAIInc/crewAI` (53), `langchain-ai/langchainjs` (46), `google/adk-js` (43) | 1,682 |
| MCP ecosystem | `modelcontextprotocol/registry` (212), `modelcontextprotocol/servers` (154), `modelcontextprotocol/modelcontextprotocol` (100) | 466 |
| x402 & Coinbase developer channels | `x402-foundation/x402` (191), `coinbase/agentkit` (124), `coinbase/cdp-sdk` (65), `coinbase/onchainkit` (1) | 381 |
| Hacker News | Stories, Ask HN, Show HN and comments (July 2024 – December 2026) filtered for AI-agent/LLM/MCP/x402 context | 808 |
| **Total screened corpus** | **20 GitHub repos + Hacker News** | **3,337** |

## Summary table: demand themes vs. Strale catalogue (`manifests/*.yaml`)

Strale's catalogue at `manifests/*.yaml` holds **359 manifests**: **327 active** and **32 deactivated** in [auto-register.ts](../../apps/api/src/capabilities/auto-register.ts). Deactivated manifests are noted explicitly below so unavailable tools are never counted as covered.

| # | Demand theme | Screened mentions (GH / HN) | Strale status | Active Strale coverage & key gaps |
|---|---|---:|---|---|
| 1 | Web search, structured scraping & headless browser automation | **161** (80 / 81) | **Partly covered** | Active: `google-search`, `google-news-search`, `serp-analyze`, `url-to-markdown`, `url-to-text`, `structured-scrape`, `web-extract`, `screenshot-url`. Missing: single-call cited/grounded web research; stateful browser control. |
| 2 | Pre-payment safety, recipient/token risk checks, delivery receipts & x402 trust | **156** (138 / 18) | **Partly covered** | Active: `paid-api-preflight`, `wallet-age-check`, `wallet-balance-lookup`, `contract-verify-check`, `vasp-verify`. Deactivated: `wallet-risk-score`, `token-security-check`, `approval-security-check`, `phishing-site-check` (GoPlus ToS). Missing: on-chain `payTo` OFAC sanctions & `_x402-payto` domain-binding screen. |
| 3 | Sandboxed code execution & ephemeral compute runtimes | **88** (53 / 35) | **Missing** | No code-execution or sandbox capability in `manifests/*.yaml`. Compute-isolation infrastructure; outside official-API/licensed-data core. |
| 4 | Audio & video transcription (STT), speaker diarization & YouTube extraction | **69** (27 / 42) | **Missing** | Only `youtube-summarize` (scraped YouTube captions) exists. No general audio/video speech-to-text or speaker diarization capability. |
| 5 | Document extraction, OCR, PDF manipulation & Office/spreadsheet conversion | **57** (18 / 39) | **Partly covered** | Active: `document-ocr` (50-page Tesseract), `pdf-extract`, `image-to-text`, `invoice-extract`, `html-to-pdf`, `csv-to-json`. Missing: `.docx`, `.xlsx`, `.pptx` parsing/conversion and deterministic PDF-to-Markdown/table extraction. |
| 6 | Workspace, CRM & database connectors (Gmail, Calendar, Slack, Notion, Jira, SQL) | **56** (33 / 23) | **Missing** | None in `manifests/*.yaml`. Requires per-user OAuth / private credentials; structurally outside Strale's keyless public/licensed-data model. |
| 7 | Business registries, KYB/KYC, sanctions/AML, regulatory compliance & legal records | **56** (38 / 18) | **Partly covered** | Active: 25+ national registries, `sanctions-check`, `pep-check`, `adverse-media-check`, `vat-validate`, `lei-lookup`, `eori-validate`, `eu-regulation-search`, `eu-ai-act-classify`, `uk-cop-check`. Deactivated: `patent-search`, `eu-trademark-search`, `us-court-search`, `eu-court-case-search`, `gdpr-fine-lookup`, `lithuanian-company-data`. |
| 8 | Financial market data, SEC/corporate filings, stock/crypto quotes & prediction markets | **41** (27 / 14) | **Partly covered** | Active: `sec-edgar-filings`, `sec-filing-events`, `company-fundamentals` (annual 10-K only), `us-sec-filings-extended`, `stock-quote`, `ticker-lookup`, `exchange-rate`, `forex-history`, `eurostat-data`. Deactivated: `crypto-price`, `ecb-interest-rates`. Missing: normalized quarterly (10-Q/Q4) financial statements & ratios, prediction-market feeds. |
| 9 | Scheduled agent triggers, web/API monitoring, change detection & uptime checks | **25** (19 / 6) | **Partly covered** | Active: stateless `uptime-check`, `api-health-check`, `url-health-check`, `page-exists`, `ssl-certificate-chain`, `redirect-trace`. Missing: official cloud/SaaS dependency outage/status aggregation; stateful cron/webhook inboxes. |
| 10 | Vulnerability/CVE intelligence, DNS/domain/email pre-flight checks & security scanning | **19** (10 / 9) | **Covered** | Active: `cve-details` (NVD + CISA KEV), `cve-lookup` (OSV), `dependency-audit`, `package-security-audit`, `dns-lookup`, `email-auth-check`, `email-validate`, `whois-lookup`, `robots-txt-parse`, `pii-redact`, `secret-scan`. Deactivated: `ip-geolocation`, `ip-risk-score`, `host-exposure-lookup`. Minor gap: FIRST.org EPSS exploit-probability scoring. |
| 11 | Weather forecasts, geospatial/geocoding, local places & public civic data | **19** (6 / 13) | **Covered** | Active: `weather-lookup` (Open-Meteo), `address-geocode`, `address-validate`, `places-search` (Overture Maps), `postal-code-lookup`, `timezone-lookup`, `public-holiday-lookup`, `usgs-earthquake-search`. Deactivated: `flight-status`. |
| 12 | Live availability/pricing, job boards, property/rental data & trade classification | **10** (7 / 3) | **Partly covered** | Active: `hs-code-lookup`, `customs-duty-lookup`, `shipping-track`, `shipping-cost-estimate`, `barcode-lookup`, `job-board-search` (Sweden only), `nl-housing-*`. Deactivated: `product-search`, `price-compare`, `salary-benchmark`, `trustpilot-score`. |
| 13 | Academic papers, citation verification & scholarly literature lookup | **7** (5 / 2) | **Covered** | Active: `academic-paper-search`, `arxiv-search`, `pubmed-search`, `doi-resolve`, `paper-details`, `citation-graph`, `clinical-trials-search`, `fda-safety-search`. |

---

## Detailed theme analysis and verified builder examples

### 1. Web search, structured scraping & headless browser automation — 161 mentions (80 GH, 81 HN) · **Partly covered**

Web retrieval remains the most common external capability builders ask for across frameworks, MCP and Hacker News. Two clear shifts show up in 2025–2026 threads: first, builders want **explicit source vs. inline citation separation** so agents can ground answers and prove which URLs backed each claim; second, builders run into **API key friction and search-provider terms restrictions** (such as Brave's free-plan terms in `modelcontextprotocol/servers#522`).

**Examples:**
- **Vercel AI SDK — 2025-10-07** ([vercel/ai#9254](https://github.com/vercel/ai/issues/9254), `nimeshnayaju`): *"OpenAI and Anthropic both differentiate sources and citations when performing web search/file search. For example, during web search, sources are the complete set of URLs the web search visited. Citations are the select URLs the model uses to support statements in its answer, often shown inline."*
- **CrewAI — 2026-09-27** ([crewAIInc/crewAI#7787](https://github.com/crewAIInc/crewAI/issues/7787), `WangPan59`): *"Add a search tool to `crewai-tools`, `AnySearchTool`, alongside the existing provider tools (`BraveSearchTool`, `EXASearchTool`, `LinkupSearchTool`, `TavilySearchTool`, `SerperDevTool`). AnySearch is a single API that serves both general web search and vertical, structured search."*
- **MCP Servers — 2025-01-15** ([modelcontextprotocol/servers#522](https://github.com/modelcontextprotocol/servers/issues/522), `Ovid`, 35 comments): *"When I installed the Brave Search MCP Server, I had to provide an API key. I signed up for the free plan and when I applied for an API key, I had to agree to the following: 'These Terms of Use prohibit...'"* (questioning commercial/agent redistribution under Brave's free API terms).
- **Pydantic AI — 2025-02-12** ([pydantic/pydantic-ai#912](https://github.com/pydantic/pydantic-ai/issues/912), `samuelcolvin`): *"Browser control tool — Similar to OpenAI's operator (but open source and usable locally) and browser use but without all the baggage of Langchain. I'm pretty sure the right way to do this is with playwright."*

**Catalogue comparison:** Strale covers basic web search (`google-search`, `google-news-search`, `serp-analyze`) and single-page extraction (`url-to-markdown`, `url-to-text`, `structured-scrape`, `web-extract`, `screenshot-url`), though Serper resale terms remain an open vendor-replacement track ([2026-10-26-serp-vendor-replacement.md](2026-10-26-serp-vendor-replacement.md)). Strale has no single-call cited web-research tool and no interactive multi-step browser session tool.

---

### 2. Pre-payment safety, recipient/token risk checks, delivery receipts & x402 trust — 156 mentions (138 GH, 18 HN) · **Partly covered**

This is the fastest-growing theme in 2026 across Coinbase AgentKit and `x402-foundation/x402`, and it directly matches Strale's x402 buyer base. Builders giving agents real USDC wallets repeatedly ask for **pre-payment checks right before signing**: screening the `payTo` wallet address against OFAC sanctions lists, verifying that the seller's domain actually owns the `payTo` address, detecting honeypot/malicious contracts, and verifying delivery receipts after payment.

**Examples:**
- **Coinbase AgentKit — 2026-10-19** ([coinbase/agentkit#1576](https://github.com/coinbase/agentkit/issues/1576), `snefhew`, 36 comments): *"Some agents need one more check right before a payment is signed, for example: screening the `payTo` address against a sanctions list (OFAC) before sending USDC, an org's own spend policy (per-seller budgets, a second approval above an amount), logging every payment decision for audit."*
- **Coinbase AgentKit — 2026-11-18** ([coinbase/agentkit#1662](https://github.com/coinbase/agentkit/issues/1662), `benmcalillycreative`, 14 comments): *"It watches every listing in Coinbase's Bazaar, Circle's Agent Marketplace and the MPP directory several times a day, without paying, and flags endpoints that switch wallets, ask far more than their listed price, or ask to be paid at an address the seller hasn't published."*
- **x402 Foundation — 2026-11-18** ([x402-foundation/x402#4320](https://github.com/x402-foundation/x402/issues/4320), `benmcalillycreative`, 16 comments): *"Nothing in x402 ties `payTo` to whoever runs the endpoint. A compromised server, proxy or listing can redirect payments, and clients can't tell. A seller publishes `_x402-payto.<domain> TXT ...` (or `/.well-known/x402-payto.json`), where `s` is the payout wallet's EIP-191 signature over a short message naming the domain."*
- **x402 Foundation — 2026-07-11** ([x402-foundation/x402#2833](https://github.com/x402-foundation/x402/issues/2833), `StelarDigital`, 195 comments): *"x402 — and the settlement chain under it — proves that money moved: this tx sent this amount from payer to payee. It proves nothing about whether the seller delivered what was [paid for]."*

**Catalogue comparison:** Strale recently shipped [paid-api-preflight.yaml](../../manifests/paid-api-preflight.yaml) (€0.02, active), which checks endpoint reachability, HTTPS and the HTTP 402 handshake. However, Strale's `sanctions-check` screens person/company *names* (via Dilisense), not crypto `payTo` addresses; Strale has no DNS `_x402-payto` / `.well-known` payee-binding verifier; and four Web3 security tools (`wallet-risk-score`, `token-security-check`, `approval-security-check`, `phishing-site-check`) are deactivated due to GoPlus's non-commercial API licence.

---

### 3. Sandboxed code execution & ephemeral compute runtimes — 88 mentions (53 GH, 35 HN) · **Missing**

Across LangChain, Vercel AI SDK, OpenAI Agents SDK, AutoGen, Pydantic AI and Hacker News, builders want agents to write and execute Python/JS/shell snippets in isolated sandboxes (Firecracker, WASM, E2B, Modal, Daytona) to crunch large datasets, generate charts, or chain MCP calls programmatically without blowing up the LLM context window.

**Examples:**
- **LangChain — 2025-11-28** ([langchain-ai/langchain#34130](https://github.com/langchain-ai/langchain/issues/34130), `SirCypkowskyy`, 31 reactions): *"[Feature Request] Native Support for MCP Code Execution (Programmatic Tool Calling) & Lazy Result Loading."*
- **Vercel AI SDK — 2026-06-13** ([vercel/ai#16100](https://github.com/vercel/ai/issues/16100), `kylemclaren`): *"To avoid tying harness users to a single cloud and to grow the ecosystem, we'd like to add more first-party cloud sandbox providers. This issue proposes three to start — Sprites, E2B, Modal."*
- **AutoGen Discussions — 2026-03-18** ([microsoft/autogen#7420](https://github.com/microsoft/autogen/discussions/7420), `mavdol`): *"Currently, when AI generate code, executing it directly could be risky for the host system. We don't have many simple local solutions to safely run this code. AutoGen provides DockerCommandLineCodeExecutor, but it might introduce complexity in production, especially when you're already running your entire app or agent inside a container."*
- **Hacker News — 2026-03-25** ([HN 47513339](https://news.ycombinator.com/item?id=47513339), `steadyelk`): *"A single wearables stream can have 20k data points for 1 hr of activity... the typical MCP design either has the MCP author manually defining the aggregation methods or the LLM has to hold in its context the large data representation."*

**Catalogue comparison:** Missing. Not recommended for Strale's top five: multi-tenant untrusted code execution is compute infrastructure with high security and abuse-prevention overhead rather than an official-API or licensed-data tool, and specialized sandbox platforms (E2B, Modal, Sprites, Daytona) already compete directly on it.

---

### 4. Audio & video transcription (STT), speaker diarization & YouTube extraction — 69 mentions (27 GH, 42 HN) · **Missing**

Speech-to-text is the largest genuinely missing utility capability in Strale's catalogue. Builders ask for a unified transcription interface with consistent language tags, word- and segment-level timestamps, speaker diarization, and video/audio ingestion across Vercel AI SDK, MCP servers, Google ADK and Hacker News.

**Examples:**
- **Vercel AI SDK — 2026-10-17** ([vercel/ai#23486](https://github.com/vercel/ai/issues/23486), `heiwen`): *"A transcript player needs segment timings to display captions and word timings to highlight the word being spoken... To get those timings, callers first have to translate the request for each provider. Whisper-1 uses `openai.timestampGranularities`, Gemini 3.5 Transcribe uses `googleVertex.wordTimestamp`, and MAI-Transcribe-2 uses `azure.tim...`"*
- **Vercel AI SDK — 2026-06-30** ([vercel/ai#16505](https://github.com/vercel/ai/issues/16505), `MrHertal`): *"I'd like to propose adding a first-party `@ai-sdk/amazon-transcribe` provider... Amazon Bedrock is currently absent from the AI SDK's list of transcription models."*
- **MCP Servers — 2026-06-12** ([modelcontextprotocol/servers#4299](https://github.com/modelcontextprotocol/servers/issues/4299), `LauraGPT`): *"Feature Proposal: Add FunASR Speech-to-Text MCP Server — MCP tool: `transcribe_audio`."*
- **Google ADK Discussions — 2026-12-11** ([google/adk-python#8617](https://github.com/google/adk-python/discussions/8617), `jakemarsh`): *"Send the jobs your app or agent repeats to a model built for it, instead of a large one. Moderation, prompt-injection detection... speech to text, speaker diarization, OCR."*

**Catalogue comparison:** Missing. Strale only has `youtube-summarize` (€0.20, which scrapes YouTube auto-captions and summarizes). There is no general audio/video transcription capability in `manifests/*.yaml`, even though async job execution and vendor/self-hosted benchmarks already exist ([2026-10-29-transcription-and-bulk-ocr-vendors.md](2026-10-29-transcription-and-bulk-ocr-vendors.md)).

---

### 5. Document extraction, OCR, PDF manipulation & Office/spreadsheet conversion — 57 mentions (18 GH, 39 HN) · **Partly covered**

Agents constantly ingest real-world business files — `.docx` contracts, `.xlsx` spreadsheets, `.pptx` decks, multi-column scanned PDFs and fillable PDF forms — and hit hard rejections from LLM file-attachment APIs or broken table extraction.

**Examples:**
- **Vercel AI SDK — 2025-04-01** ([vercel/ai#5486](https://github.com/vercel/ai/issues/5486), `matthew-gill`, 10 reactions): *"If I try to upload a `.docx` file, I get the error `Non-PDF files in user messages`... would it be possible to extend the library to support this?"*
- **Vercel AI SDK — 2026-03-04** ([vercel/ai#13069](https://github.com/vercel/ai/issues/13069), `jasonblanchard`): *"This adapter will accept `part.mediaType` `image/`, `audio/`, and `application/pdf`... Other types (i.e. spreadsheets...) [are not supported]."*
- **Google ADK — 2025-04-23** ([google/adk-python#363](https://github.com/google/adk-python/issues/363), `trung02`, 17 comments): *"Many users rely on PDF documents—such as reports, research papers, or legal files—as their primary input. Without this support, they must manually extract text from PDFs before using the system, which is inconvenient and inefficient."*
- **Hacker News — 2026-05-02** ([HN 47985766](https://news.ycombinator.com/item?id=47985766), `nilirl`): *"One thing I've struggled with before is building a collection of data models based off of a collection of PDF forms... Since I had 100s of PDFs, I wanted an OCR+LLM pipeline to build a data model for each PDF. Unfortunately, OCR + LLM works ~90% of the time but sometimes fields are missed or mislabeled."*

**Catalogue comparison:** Partly covered. Strale ships [document-ocr.yaml](../../manifests/document-ocr.yaml) (€0.10, up to 50 pages Tesseract OCR), `pdf-extract` (€0.30, LLM extraction), `image-to-text` (€0.05), `invoice-extract` (€0.50), `html-to-pdf` (€0.10) and `csv-to-json` (€0.02). However, Strale has **zero capabilities** for `.docx`, `.xlsx` or `.pptx` parsing/conversion and no deterministic table-preserving PDF-to-Markdown tool.

---

### 6. Workspace, CRM & database connectors (Gmail, Calendar, Slack, Notion, Jira, Linear, SQL) — 56 mentions (33 GH, 23 HN) · **Missing**

Builders spend significant effort wiring agents to private company and personal SaaS tools (Gmail attachments, Slack message search, Notion read/write, Jira/Linear intake, Postgres/BigQuery OAuth).

**Examples:**
- **Pydantic AI — 2024-12-02** ([pydantic/pydantic-ai#110](https://github.com/pydantic/pydantic-ai/issues/110), `samuelcolvin`, 67 reactions): *"Building tools to give agents access to resources is going to be quite resource intensive and repetitive — say you want to build an agent to interact with slack, 90% of your time will be spent figuring out the slack API and dealing with auth and retries."*
- **MCP Servers — 2026-05-07** ([modelcontextprotocol/servers#4122](https://github.com/modelcontextprotocol/servers/issues/4122), `bam2026`, 10 reactions): *"The Gmail MCP connector exposes `search_threads`, `get_thread`, `create_draft`... but no way to download message attachments. For any thread containing a multi-MB PDF, the response exceeds the LLM's 25,000-token read limit."*
- **CrewAI Tools — 2024-10-07** ([crewAIInc/crewAI-tools#109](https://github.com/crewAIInc/crewAI-tools/issues/109), `ShadiCopty`): *"I'm looking for a tool that can search a notion page, pull in content for an agent. Also looking for a tool that can post to a notion page new content."*
- **Mastra — 2026-08-18** ([mastra-ai/mastra#21811](https://github.com/mastra-ai/mastra/issues/21811), `mastra-platform[bot]`): *"Support Jira Cloud as a Factory intake source, alongside an existing tracker — reported as a repeated ask."*

**Catalogue comparison:** Missing, and intentionally out of scope. Every connector here depends on per-user OAuth tokens or private database credentials rather than shared official/licensed data, and belongs to first-party vendor MCP servers or OAuth connector platforms.

---

### 7. Business registries, KYB/KYC, sanctions/AML, regulatory compliance & legal records — 56 mentions (38 GH, 18 HN) · **Partly covered**

Strong, concrete commercial demand — especially in x402 Bazaar, MCP Registry, Mastra and LangChain — for real-time company registry verification (SIRENE/INSEE, GLEIF/LEI, EU VAT/VIES), sanctions screening, EU AI Act / GDPR compliance checks, and tamper-evident audit records. This validates Strale's flagship positioning.

**Examples:**
- **x402 Foundation — 2026-05-12** ([x402-foundation/x402#2285](https://github.com/x402-foundation/x402/issues/2285), `feedoracle`, 23 comments): *"I'd like to propose adding a 'Compliance' category to the Bazaar discovery taxonomy."*
- **x402 Foundation — 2026-11-30** ([x402-foundation/x402#4538](https://github.com/x402-foundation/x402/issues/4538), `Selliksss`, 13 comments): *"Your idea list has an entry I have been building toward from the other side, the Rapid KYC/AML Checker. Sanctions lists are one source for screening a counterparty before an agent pays it."*
- **MCP Registry — 2026-11-23** ([modelcontextprotocol/registry#1905](https://github.com/modelcontextprotocol/registry/issues/1905), `ISPro02`): *"`mcp-entreprises-fr` — Category: Data / Business Verification (KYB), Payment Protocol: x402 (0.15 USDC on Base Mainnet) — allowing AI agents to verify French companies in real time using official French government [data]."*
- **Mastra — 2026-10-14** ([mastra-ai/mastra#27038](https://github.com/mastra-ai/mastra/issues/27038), `SanctionsKit`): *"I noticed the KYC template already has a clean boundary for optional screening providers, including OpenSanctions. Teams using SanctionsKit would currently need to build their own adapter."*
- **LangChain — 2026-02-20** ([langchain-ai/langchain#35357](https://github.com/langchain-ai/langchain/issues/35357), `desiorac`, 27 comments): *"Article 12 [of the EU AI Act] requires that high-risk AI systems support automatic logging of events throughout their lifecycle, with logs that enable traceability of the system's operation."*

**Catalogue comparison:** Strale's strongest vertical (25+ active European and global company registries, `sanctions-check`, `pep-check`, `adverse-media-check`, `vat-validate`, `lei-lookup`, `eori-validate`, `eu-regulation-search`, `eu-ai-act-classify`, `uk-cop-check`). Marked **Partly covered** because legal/IP and non-EU compliance capabilities have notable gaps: `patent-search`, `eu-trademark-search`, `us-court-search`, `eu-court-case-search`, `gdpr-fine-lookup` and `lithuanian-company-data` are currently deactivated, and `us-company-data-cobalt` (€2.00) sits above the €1.00 band.

---

### 8. Financial market data, SEC/corporate filings, stock/crypto quotes & prediction markets — 41 mentions (27 GH, 14 HN) · **Partly covered**

Builders repeatedly report two pain points: raw government filing feeds (SEC EDGAR XBRL, Japanese EDINET) are technically free but notoriously messy to normalize into quarterly/annual series, and agents doing trading or research want unified stock, crypto and prediction-market endpoints without juggling half a dozen vendor API keys.

**Examples:**
- **Hacker News — 2026-04-15** ([HN 47773762](https://news.ycombinator.com/item?id=47773762), `areimann`): *"I kept starting side projects that needed financial data and kept burning 80% of my time just wrestling with EDGAR instead of building. XBRL is technically public and free, but 'free' is doing a lot of work there — tagging is inconsistent across filers, fiscal years drift, Q4 isn't even a standalone period."*
- **MCP Servers — 2026-03-31** ([modelcontextprotocol/servers#3769](https://github.com/modelcontextprotocol/servers/issues/3769), `lamcearber-spec`): *"Add `company-mcp` — Company lookup, LEI search, SEC filings, and financials for AI agents."*
- **MCP Servers — 2026-04-04** ([modelcontextprotocol/servers#3821](https://github.com/modelcontextprotocol/servers/issues/3821), `kabu-mcp` / `kame6493-del`): *"Japanese & Global Stock Market MCP Server — `get_quote` (JPX, NYSE, NASDAQ, crypto), `get_chart` (historical OHLCV candlestick data), `technical_analysis`."*
- **LangChain — 2024-10-16** ([langchain-ai/langchain#27383](https://github.com/langchain-ai/langchain/issues/27383), `efriis` / `kritgrover`): *"Add Polygon Finance Tool"* (market data and financial fundamentals for agents).

**Catalogue comparison:** Partly covered. Strale has `sec-edgar-filings`, `sec-filing-events`, [company-fundamentals.yaml](../../manifests/company-fundamentals.yaml) (annual US 10-K metrics only), `us-sec-filings-extended`, `stock-quote`, `ticker-lookup`, `exchange-rate`, `forex-history` and `eurostat-data`. Two manifests (`crypto-price` and `ecb-interest-rates`) are deactivated, and normalized quarterly (10-Q + derived Q4) financial statements and ratios are missing. Note on US macro data: the St. Louis Fed's FRED API terms prohibit wholesale redistribution and AI/LLM use, so FRED is **not** a clean resale source.

---

### 9. Scheduled agent triggers, web/API monitoring, change detection & uptime checks — 25 mentions (19 GH, 6 HN) · **Partly covered**

Two distinct patterns appear here: (a) **stateless pre-flight outage checks** — letting an agent check whether AWS, Cloudflare, GitHub, OpenAI or Stripe is currently having an incident before wasting tokens debugging application code; and (b) **stateful cron/webhook scheduling** for agents that exit between runs.

**Examples:**
- **MCP Registry Discussions — 2026-08-05** ([modelcontextprotocol/registry#1503](https://github.com/modelcontextprotocol/registry/discussions/1503), `koko3tallah`): *"The problem it targets is a small but expensive incident-response failure mode: an agent starts changing application code while AWS, Cloudflare, GitHub, OpenAI, or another dependency is already reporting an incident."*
- **Hacker News — 2026-03-12** ([HN 47350879](https://news.ycombinator.com/item?id=47350879), `thaoulani`): *"Most teams have very good observability for infrastructure: servers / containers / databases / queues. But much less visibility into the external systems their software depends on [Stripe / OpenAI / Anthropic / Twilio / Supabase / Resend]. The issue becomes even more visible with AI agents."*
- **Mastra — 2026-03-16** ([mastra-ai/mastra#14328](https://github.com/mastra-ai/mastra/issues/14328), `nikhea`): *"Every team that needs a recurring agent (a daily briefing, a monitoring loop, a nightly sync) has to reach for Inngest, `node-cron`, or a platform cron hitting an HTTP endpoint."*
- **Pydantic AI — 2026-03-26** ([pydantic/pydantic-ai#9163](https://github.com/pydantic/pydantic-ai/issues/9163), `adtyavrdhn`): *"Scheduled Agent Execution (cron / time-based triggers) — Enable agents to run autonomously on a schedule — daily reports, nightly CI summaries, periodic monitoring, recurring research."*

**Catalogue comparison:** Partly covered. Strale covers single-URL stateless checks (`uptime-check`, `api-health-check`, `url-health-check`, `page-exists`, `ssl-certificate-chain`, `redirect-trace`, `port-check`), but has **no cloud/SaaS dependency status-feed lookup** and no stateful cron/webhook inbox.

---

### 10. Vulnerability/CVE intelligence, DNS/domain/email pre-flight checks & security scanning — 19 mentions (10 GH, 9 HN) · **Covered**

Coding agents hallucinate CVE numbers or recommend stale package versions; meanwhile, autonomous browsing/payment agents need quick pre-flight checks on `robots.txt`, DNS, email authentication and PII before calling external endpoints.

**Examples:**
- **Hacker News — 2026-06-16** ([HN 48558729](https://news.ycombinator.com/item?id=48558729), `ngburke`): *"I built this because I kept asking Claude to check my dependencies for known vulns and it would either make up CVEs or tell me to go run something myself... point it at a `package-lock.json` / `requirements.txt` / `go.sum` and it returns the known CVEs, each scored by EPSS."*
- **Hacker News — 2026-10-22** ([HN 50197567](https://news.ycombinator.com/item?id=50197567), `shcallaway`): *"cve.now is a free feed of the security vulnerabilities for agents. It merges the CVE list, CISA KEV, EPSS and OSV into one entry per CVE, explains each one in plain English, and filters down to the ones that need action."*
- **Coinbase AgentKit — 2026-10-27** ([coinbase/agentkit#1603](https://github.com/coinbase/agentkit/issues/1603), `forbot26`): *"Proposal: a small `lordevo` action provider with pre-flight checks an agent runs before it fetches, clicks, emails or pays: `can_fetch` (robots.txt / AI-crawler permission), `link_check` (alive + final URL), DNS, email."*
- **x402 Foundation — 2026-05-31** ([x402-foundation/x402#2533](https://github.com/x402-foundation/x402/issues/2533), `vstantch`, 31 comments): *"When an LLM agent generates [x402 payment metadata], it can include emails, phone numbers, SSNs, names, and other PII the user never intended to share."*

**Catalogue comparison:** Covered. Strale already has [cve-details.yaml](../../manifests/cve-details.yaml) (NIST NVD + CISA KEV), `cve-lookup` (OSV), [dependency-audit.yaml](../../manifests/dependency-audit.yaml), `package-security-audit`, `dns-lookup`, `email-auth-check`, `email-validate`, `whois-lookup`, `robots-txt-parse`, `domain-reputation`, `secret-scan` and `pii-redact`. Minor upgrade opportunity: adding **FIRST.org EPSS** exploit-probability scores (free official API, commercial use permitted) to `cve-details` and `dependency-audit`. Three IP/host capabilities (`ip-geolocation`, `ip-risk-score`, `host-exposure-lookup`) remain deactivated over non-commercial upstream tiers.

---

### 11. Weather forecasts, geospatial/geocoding, local places & public civic data — 19 mentions (6 GH, 13 HN) · **Covered**

Weather and local civic/geospatial lookups are the canonical "zero-signup utility" examples builders cite when explaining why agents need keyless per-call APIs rather than separate API keys for every data feed.

**Examples:**
- **Hacker News — 2026-03-02** ([HN 47223400](https://news.ycombinator.com/item?id=47223400), `ssistilli`): *"Every time my agent needed a new capability (weather data, enrichment, web scraping, whatever), I had to go sign up for a service, grab an API key, store it, figure out billing, and wire it all together. Multiply that by 10 services and it's a mess."*
- **Hacker News — 2026-11-04** ([HN 50362616](https://news.ycombinator.com/item?id=50362616), `Thunder_rumbles`): *"We built an MCP server that connects AI assistants like Claude, ChatGPT and Cursor to our weather API... 'plan my weekend in London around the weather' or 'check how our sales or production went according to the weather.'"*
- **Hacker News — 2026-04-15** ([HN 47785761](https://news.ycombinator.com/item?id=47785761), `giacomomaria81`): *"French government APIs are free but painful — each has different auth, formats, pagination, and quirks. I normalized 14 of them into a single MCP server... weather, air quality, water quality, address geocoding, school holidays... property prices, natural risks."*
- **Coinbase AgentKit — 2026-12-16** ([coinbase/agentkit#1731](https://github.com/coinbase/agentkit/issues/1731), `MPT-EaaS`): *"PaperTrail HQ x402 Prediction Market & Weather Feeds — Numerical ensemble (ECMWF, GFS) weather bracket edge ($0.010 USDC)."*

**Catalogue comparison:** Covered. Strale ships `weather-lookup` (Open-Meteo), `address-geocode`, `address-validate`, [places-search.yaml](../../manifests/places-search.yaml) (Overture Maps open data), `postal-code-lookup`, `timezone-lookup`, `public-holiday-lookup` and `usgs-earthquake-search`. (`flight-status` is deactivated over AviationStack's non-commercial free tier.)

---

### 12. Live availability/pricing, job boards, property/rental data & trade classification — 10 mentions (7 GH, 3 HN) · **Partly covered**

A smaller but concrete slice of vertical commerce and logistics requests: checking whether a product listing or job posting is still live, supermarket/price data, short-term rental operations, and HS customs classification.

**Examples:**
- **x402 Foundation — 2026-10-16** ([x402-foundation/x402#3835](https://github.com/x402-foundation/x402/issues/3835), `moyecj-snap`): *"I run Livecheck, an x402 service listed on Agentic.Market. It tells agents whether a product is still available or sold out (Shopify, eBay), or whether a job posting is still open (Greenhouse, Lever, Ashby, Workday), at $0.01 per check."*
- **Google ADK Discussions — 2026-09-07** ([google/adk-python#7043](https://github.com/google/adk-python/discussions/7043), `markns`): *"Our workflow is an HS-code classifier that walks a product down three levels (section → ...)."*
- **MCP Servers — 2026-03-26** ([modelcontextprotocol/servers#3728](https://github.com/modelcontextprotocol/servers/issues/3728), `DLJRealty`): *"Add Guesty MCP Server — Property Management... reservations, guest messaging, pricing, financials, and property listings."*
- **Hacker News — 2026-08-16** ([HN 49317344](https://news.ycombinator.com/item?id=49317344), `geesus`): *"Show HN: Spread – Real-Time New Zealand Supermarket Data via API and MCP."*

**Catalogue comparison:** Partly covered. Strale covers trade/shipping (`hs-code-lookup`, `customs-duty-lookup`, `shipping-track`, `shipping-cost-estimate`, `barcode-lookup`), Swedish public jobs (`job-board-search`), and Dutch housing stats (`nl-housing-*`). E-commerce/review scrapers (`product-search`, `price-compare`, `trustpilot-score`, `salary-benchmark`) are deactivated under `DEC-20261023-A`.

---

### 13. Academic papers, citation verification & scholarly literature lookup — 7 mentions (5 GH, 2 HN) · **Covered**

Builders in research and multi-agent pipelines need grounded scholarly retrieval and citation/DOI verification because agents otherwise fabricate plausible-looking URLs, DOIs and paper references.

**Examples:**
- **Vercel AI SDK — 2025-01-23** ([vercel/ai#4497](https://github.com/vercel/ai/issues/4497), `kdawgwilk`, 48 reactions): *"Implement support for Anthropic's Citation API... enable developers to retrieve and display citations accompanying AI-generated content, enhancing transparency and credibility."*
- **Hacker News — 2026-02-04** ([HN 46888114](https://news.ycombinator.com/item?id=46888114), `MrSteaddy`): *"Worse: agents fabricate citations that look real. They invent URLs, DOIs, and paper references... One agent's hallucination becomes the next agent's trusted input."*
- **LangChain JS — 2024-10-28** ([langchain-ai/langchainjs#7095](https://github.com/langchain-ai/langchainjs/issues/7095), `bracesproul` / `boni-teppanyaki`): *"Add an ArxivRetriever component to LangChainJS."*
- **LangChain — 2023-06-21** ([langchain-ai/langchain#6546](https://github.com/langchain-ai/langchain/issues/6546), `bybrooks`): *"In order to read all the text of an arxiv article, we want to specify the number of characters that can be read by the ArxivLoader."*

**Catalogue comparison:** Covered. Strale already offers `academic-paper-search`, `arxiv-search`, `pubmed-search`, `doi-resolve`, `paper-details`, `citation-graph`, `clinical-trials-search` and `fda-safety-search` on clean official/open scholarly APIs.

---

## Five missing tools most worth building (€0.02–€1.00/call, official APIs or licensed data)

Selection criteria: (1) recurring builder demand in the 2025–2026 corpus above, (2) genuinely missing from Strale's 327 active manifests, (3) clean fit with Strale's data-access rule ([DEC-20261023-A](../strategy/2026-10-23-data-access-risk-rule-proposal.md)) and marketplace eligibility rules ([manifests/CLASSIFICATION.md](../../manifests/CLASSIFICATION.md) — no scraping of blocked platforms, no non-commercial free tiers, no high fixed monthly minimum), and (4) viable unit economics inside **€0.02–€1.00 per call**.

| Priority | Proposed capability | Demand signal | Suggested price | Official API / licensed-data build path | Cost & terms confidence |
|---|---|---|---:|---|---|
| **1** | **`audio-transcribe`** (Audio & video speech-to-text with timestamps and optional speaker diarization) | Theme 4 (69 mentions across Vercel AI SDK, MCP, ADK, HN); largest missing general-purpose agent utility | **€0.15 / call** (up to 15 min audio; async job) | Self-hosted open-weights `whisper-large-v3-turbo` on CPU (zero vendor account, same async pattern as `document-ocr`), OR commercial API explicitly permitting integration in customer-facing products: **Mistral Voxtral** or **OpenAI `gpt-4o-mini-transcribe`**, already audited in [2026-10-29-transcription-and-bulk-ocr-vendors.md](2026-10-29-transcription-and-bulk-ocr-vendors.md). | **High** (vendor clauses & CPU cost already verified in repo research) |
| **2** | **`x402-payee-screen`** (Pre-payment crypto `payTo` OFAC sanctions, DNS domain-binding & wallet-age check) | Theme 2 (156 mentions; #1 emerging ask in Coinbase AgentKit & x402 Foundation) + Theme 7 (56 mentions) | **€0.05 / call** (sync, sub-second) | Official US Treasury **OFAC SDN digital-currency address list** (`sdn_advanced.xml` / CSV from `sanctionslist.ofac.treas.gov`, US federal public domain), live **DNS TXT (`_x402-payto`) / `/.well-known/x402-payto.json`** signature check, plus public EVM/Solana RPC wallet-age and Sourcify contract-verification lookup. Direct companion to `paid-api-preflight`. | **High** (OFAC SDN is public domain; DNS/RPC are protocol-level; zero fixed cost) |
| **3** | **`office-document-parse`** (DOCX, XLSX & PPTX to clean Markdown and structured JSON tables) | Theme 5 (57 mentions across Vercel AI SDK, ADK, LangChain, MCP, HN) | **€0.05 / call** (up to 10 MB / 50 sheets or pages) | Deterministic server-side parsing on customer-supplied files using permissively licensed open-source engines (MIT/Apache-2.0: `mammoth` / `python-docx`, `exceljs` / `openpyxl`, `python-pptx`, plus layout-aware table extraction). Zero upstream API fees and zero third-party data licensing exposure. | **High** (customer-supplied content; zero marginal vendor cost) |
| **4** | **`service-status-check`** (Live cloud, AI & developer-API outage and incident lookup) | Theme 9 (25 mentions; MCP Registry OutageDeck, HN external-API monitoring for coding/ops agents) | **€0.02 / call** (sync, 30–60s cache) | Official first-party public status feeds published by the providers themselves: Atlassian Statuspage `/api/v2/summary.json` endpoints (GitHub, OpenAI, Anthropic, Cloudflare, Stripe, Vercel, Supabase, Twilio, Datadog, etc.) plus official AWS, Google Cloud and Azure public status JSON feeds. Zero API key or subscription cost. | **Moderate–High** (first-party public operational feeds; verify no individual feed carries a restrictive ToS before adding it to the registry) |
| **5** | **`cited-web-research`** (Single-call grounded web research returning structured answer, `sources_visited` and per-claim `citations_used`) | Theme 1 (161 mentions — #1 overall theme) + Theme 13 (citation verification) | **€0.25–€0.40 / call** (async or 5–15s sync) | Compose a resale-permitted search API — **Mojeek** (own index, PAYG £2–£3/1k, explicit usage grant) today, or **Scrapingdog / DataForSEO** once Strale's SERP vendor decision resolves per [2026-10-26-serp-vendor-replacement.md](2026-10-26-serp-vendor-replacement.md) — with Strale's honest-UA `url-to-markdown` fetch and Claude citation synthesis enforcing verbatim per-claim source binding. | **Moderate** (unit cost ~€0.03–€0.08/call; search-vendor choice depends on resolving DQ-39) |

### Cheap upgrades to existing tools (worth noting separately)

Two strong signals in the corpus are better served by upgrading existing active manifests than shipping separate new tools:
- **Add FIRST.org EPSS exploit-probability scores to `cve-details` and `dependency-audit`:** `cve-details` already includes NVD and CISA KEV (`known_exploited`), so adding FIRST.org's free, commercial-use-allowed EPSS API directly answers the coding-agent triage demand seen in HN (`#48558729`, `#50197567`) at zero fixed cost.
- **Extend `company-fundamentals` with quarterly (10-Q + derived Q4) SEC EDGAR XBRL series:** `company-fundamentals` already uses the public-domain SEC EDGAR XBRL API for annual 10-K figures; adding quarterly normalization directly addresses the EDGAR pain point raised in `HN 47773762` without any new vendor contract.

### High-volume themes Strale should deliberately skip

- **Workspace & SaaS OAuth connectors (Theme 6, 56 mentions):** Gmail, Slack, Notion, Jira and private SQL databases require per-user OAuth flows and tenant secrets; they do not fit a keyless pay-per-call tool API.
- **Multi-tenant code-execution sandboxes (Theme 3, 88 mentions):** High security/isolation operational burden for a solo founder, and well served by dedicated compute sandboxes (E2B, Modal, Daytona, Sprites).
- **CourtListener live API (Theme 7):** While court-docket search (`us-court-search`) is deactivated in Strale, Free Law Project's terms require a separate negotiated commercial agreement for revenue-generating products; bulk-snapshot ingestion or a commercial licence would be required before reactivating it.
- **US FRED macroeconomic API (Theme 8):** St. Louis Fed terms prohibit wholesale redistribution and AI/LLM use, and mix third-party copyrighted series into the feed; stick to direct public-domain agency APIs (Census, BLS, BEA, Eurostat, World Bank) instead.
