# Public Listings Audit — 2026-12-21

**Audit date:** 2026-12-21 (Stockholm time, CET)  
**Scope:** Read-only discovery and verification of every public listing of Strale across package registries, MCP directories, x402 directories, automation/integration platforms, review sites, awesome lists, developer blogs, and `strale-io` GitHub surfaces. No accounts were signed into, no listings were edited, and no bot challenges were bypassed.

---

## Executive Summary

We verified **60+ public surfaces** (49 live listings, 7 shut down / absent / never-published surfaces, and 6 bot-blocked or unverified directories).

**The biggest real-world problems right now (ordered by likely audience impact):**

1. **Composio (`composio.dev/toolkits/strale`) misdescribes what Strale does.** Its headline copy tells Claude/ChatGPT/Cursor builders to use Strale to *"initiate EUR wallet payouts"* and *"automate payments"*. Strale does not send payouts — its prepaid EUR wallet only pays for API calls.
2. **Activepieces (`activepieces.com/pieces/strale` & `@activepieces/piece-strale`, 7,679 npm downloads/30d, 26k GitHub stars) has a broken live action and stale copy.** Its *Trust Profile* action calls `GET /v1/internal/trust/capabilities/{slug}`, which returns **HTTP 401 (`Admin authentication required`)** in production. Its listing also advertises *"Trust layer for AI agents"*, *"271 quality-scored API capabilities"*, *"27 countries"*, `strale.dev/signup`, and *"2.00 EUR trial credits"*. (Downstream `DopplerTask` copied this verbatim.)
3. **Smithery (`smithery.ai`) listings are gone (404).** Smithery shut down its MCP proxy, API (`registry.smithery.ai`), accounts, CLI, and SDKs on 2026-10-31 and became a curated directory powered by Arcade.dev. Both historical Strale listings (`strale-io/strale` and `strale/agent-tools`) now return **404**, and searching `smithery.ai/servers?q=strale` returns zero results.
4. **Vercel Connect (`vercel.com/connect/strale`) and LangChain Docs (`docs.langchain.com`) and A2A Partners (`a2aproject/A2A`) still link to `strale.dev`.** All three are high-visibility official surfaces; Vercel Connect's "Read the Strale developer docs" button even links to `https://strale.dev/signup`.
5. **Context7 (`context7.com`) serves a stale unverified `strale.dev` crawl ahead of the verified repo index.** `/websites/strale_dev` (last updated April 2026, *"250+ capabilities and 85+ solutions"*) outranks `/strale-io/strale` in Context7 search; meanwhile `/strale-io/strale` itself still has the stale *"250+ verified capabilities with continuous quality scoring"* description and indexes `archive/sessions/`.
6. **Glama server page, mcp.so, x402scan, and x402-list still advertise the deleted SQS quality score, old counts, and `strale.dev`.** `mcp.so` also links to dead `https://strale.dev/quality` (redirects to `strale.io/quality`, **404**).
7. **Strale's own GitHub org profile (`github.com/strale-io`) and companion repos (`strale-examples`, `agent-skills`, `n8n-nodes-strale`, `strale-x402-starter`) are severely out of date.** `github.com/strale-io` still leads with *"Trust and quality infrastructure for AI agents... 200+ capabilities... strale.dev"*, and `agent-skills` recommends a non-existent NuGet package (`dotnet add package Strale.SemanticKernel`, **404** on NuGet) and dead links (`/quality`, `/methodology`).
8. **Core npm (`strale-mcp`, `straleio`, `straleio-langchain`, `n8n-nodes-strale`, `strale-cli`, `strale-ai-sdk`), PyPI (`straleio`, `langchain-strale`, `composio-strale`), Official MCP Registry (`isLatest` entries), and Glama Connectors are largely clean**, with only small discrepancies noted below (`strale-capabilities` catalog drift by 5 slugs, minor solution price drift in `strale-mcp` README, *"web scraping"* in `crewai-strale` README, and immutable historical versions / yanked pages still carrying old text).

---

## Live Ground-Truth Facts (Reference Baseline)

Fetched directly from production on **2026-12-21** (`GET https://api.strale.io/v1/platform/facts` at `2026-12-21T12:48:15Z` / 13:48 CET; `GET /v1/capabilities`; `GET /v1/solutions`; `GET /x402/catalog`):

| Fact | Live value (2026-12-21) | Notes |
|---|---|---|
| Primary website | `https://strale.io` | `https://strale.dev` returns **301** to `strale.io` preserving path/query. `https://api.strale.dev` does not resolve (fails). |
| API & Remote MCP | `https://api.strale.io`, `https://api.strale.io/mcp` | Also 3 narrow MCP endpoints: `/mcp/company-check`, `/mcp/eu-vat-check`, `/mcp/web-reader`. |
| Active visible capabilities | **297** (296 at 00:08 CET; 297 at 13:48 CET) | `active_total`: 319, `catalogued`: 343. Live count fluctuates with health checks — hardcoded counts always drift. |
| Active solutions | **94** | `GET /v1/solutions`. |
| Capability price range (EUR) | **€0.02–€1.00** (`2`–`100` cents) | `price_floor_cents: 2`. |
| Solution price range (EUR) | **€0.08–€3.00** (`8`–`300` cents) | `kyb-essentials-*`: €1.47–€1.50; `kyb-complete-*`: €2.50–€2.70; `invoice-verify-*`: €2.50–€2.77. |
| x402 catalog (`GET /x402/catalog`) | **361 total** (**273** capabilities + **88** solutions) | Base mainnet (`eip155:8453`), USDC, Coinbase facilitator. Capabilities **$0.0216–$1.08**, solutions **$0.0864–$3.24**. Not every tool is x402-eligible. Legacy `/x402/<slug>` (v1) still returns 402 alongside `/x402/v2/<slug>`. |
| Free tier (no API key, no signup) | **11 tools**, **300 calls/month per IP** | `bitcoin-address-validate`, `dns-lookup`, `dogecoin-address-validate`, `email-validate`, `eth-address-validate`, `iban-validate`, `json-repair`, `solana-address-validate`, `tron-address-validate`, `url-to-markdown`, `xrp-address-validate`. |
| Company-data countries active | **25** (`AT, AU, BE, BR, CA, CH, CZ, DE, EE, ES, FI, FR, GB, GR, HR, IE, JP, LV, NO, PL, SE, SG, SI, SK, US`) | `company_data_ever` is 31 (DK, NL, IN, IT, LT, PT are not currently active). "27 countries" is outdated. |
| SQS / quality scores | **Deleted (May 2026)** | `GET /v1/quality/:slug` → **404**. `GET /v1/internal/trust/capabilities/:slug` → **401 Admin authentication required**. |
| Retired web paths | `https://strale.io/quality` → **404**; `https://strale.io/methodology` → **404** | `/trust/methodology` redirects to `/security` (200); `/capabilities` redirects to `/tools` (200). |
| Compliance vendors | Sanctions / PEP / Adverse Media primary: **Dilisense** | Not OpenSanctions. Processing region: `us-east4-eqdc4a` (US). |
| Package status | Active npm: `strale-mcp`, `straleio`, `straleio-langchain`, `n8n-nodes-strale`, `strale-capabilities`, `strale-cli`, `strale-ai-sdk`. Active PyPI: `straleio`, `langchain-strale`. Frozen PyPI: `crewai-strale`, `composio-strale`. Deprecated npm: `strale-semantic-kernel`. Yanked PyPI: `google-adk-strale`, `openai-agents-strale`, `pydantic-ai-strale`. | `@strale/sdk` (npm) and `Strale.SemanticKernel` (NuGet) **do not exist (404)**. |
| Claim rules (`docs/company/claims.yaml`) | No hardcoded tool/country counts, no SQS / "quality-scored" / "trust layer", no blanket "€2.00 trial credits", no "web scraping", no "EU AI Act" compliance claim. | Per-call reading of public pages, not scraping. |

---

## Ranking Methodology

Listings are ranked from **highest likely human + agent visibility** to lowest, using observable signals rather than guesses:
- **Platform reach / traffic tier** (e.g., Official MCP Registry, Vercel Connect, LangChain Docs, npm, PyPI, Activepieces, Pipedream, Composio, Glama, Context7, A2A)
- **Measured usage where public** (npm/PyPI 30-day downloads, GitHub repository stars, x402 observed 30-day transactions)
- **Search visibility** (surfaces appearing on page 1 of web searches for Strale / MCP / x402)

Confidence in exact audience ordering between adjacent rows within the same tier is **moderate** (platforms do not publish per-page impressions); confidence in the **tier groupings** is **high**.

---

## Tier 1 — Highest Likely Visibility (Major Registries, Official Platform Docs & High-Traffic Hubs)

### 1. Official MCP Registry (`io.github.strale-io/*`)
- **URLs:**
  - `https://registry.modelcontextprotocol.io/v0.1/servers?search=strale`
  - Active latest entries: `io.github.strale-io/strale` (v0.2.13, published 2026-12-19), `io.github.strale-io/company-check` (v1.0.0, 2026-12-07), `io.github.strale-io/eu-vat-check` (v1.0.0, 2026-12-07), `io.github.strale-io/web-reader` (v1.0.0, 2026-12-07)
- **Why ranked here:** Canonical upstream registry mirrored by PulseMCP, Glama Connectors, MCP clients, and scrapers (including G2).
- **What it says:**
  - `strale` v0.2.13 (`isLatest: true`): *"Hundreds of pay-per-call tools for agents: company records, screening, validation, web reading."* `websiteUrl: https://strale.io?src=mcp-registry`, remote `https://api.strale.io/mcp?src=mcp-registry`, npm `strale-mcp@0.2.13`, optional `STRALE_API_KEY`.
  - Three narrow servers (`company-check`, `eu-vat-check`, `web-reader`) v1.0.0 (`isLatest: true`): clean descriptions, `websiteUrl: https://strale.io?src=mcp-registry`, Streamable HTTP remotes.
- **Wrong / out of date:**
  - **Latest versions are clean.**
  - **Historical immutable versions remain active in search (`0.1.1` through `0.2.4`):** carry `strale.dev`, `"Trust and quality infrastructure"`, `"225+"`, `"233+"`, `"250+"`, `"270+"`, `"290+ quality-scored API capabilities across 27 countries"`, `"5 capabilities work without a key"`, and `isRequired: true` on `STRALE_API_KEY`. Notably, v0.2.4's title (`"Strale - 290+ API capabilities for AI agents"`) was scraped verbatim into G2's product name. (Registry versions are immutable, so only downstream caches can be refreshed.)

### 2. Vercel Connect
- **URL:** `https://vercel.com/connect/strale` (and index at `https://vercel.com/connect`)
- **Why ranked here:** Official Vercel developer connector directory; massive frontend/AI-SDK developer audience.
- **What it says:**
  - Index card: *"Run API capabilities, reusable workflows, and trust checks."* Category: Developer (`API Key`).
  - Detail page: *"Use Strale in apps and agents — Run API capabilities, reusable workflows, and trust checks."* Button *"Read the Strale developer docs ↗"* links to `https://strale.dev/signup`.
- **Wrong / out of date:**
  - **Old domain + wrong target path:** *"Read the Strale developer docs"* links to `https://strale.dev/signup` (old `strale.dev` domain, and points to signup rather than `https://strale.io/docs`).
  - **Mildly dated framing:** mentions *"trust checks"* (echoing retired trust-layer wording, though less severe than SQS).

### 3. Activepieces (`activepieces.com/pieces/strale` & npm `@activepieces/piece-strale`)
- **URLs:**
  - `https://www.activepieces.com/pieces/strale`
  - `https://www.npmjs.com/package/@activepieces/piece-strale` (v0.2.5, **7,679 downloads/30d**)
  - Source: `https://github.com/activepieces/activepieces/tree/main/packages/pieces/community/strale` (26,225 stars)
- **Why ranked here:** Highest measured npm download count of any Strale-related package (7,679/month) plus a 26k-star workflow platform directory page.
- **What it says:**
  - *"Trust layer for AI agents. 271 quality-scored API capabilities: company verification across 27 countries, sanctions screening, IBAN/VAT validation, web intelligence, and more. Every result includes a quality score and audit trail."*
  - Auth prompt: *"Get one free at https://strale.dev/signup — includes 2.00 EUR trial credits. Some actions (Search, Trust Profile) work without a key."*
  - Exposes 5 actions including **Trust Profile** (*"SQS quality score (0-100), Quality grade (A-F), Reliability grade (A-F)..."*).
- **Wrong / out of date:**
  - **Broken live action (critical):** `trust_profile` calls `GET https://api.strale.io/v1/internal/trust/capabilities/{slug}` and `/solutions/{slug}` — verified live on 2026-12-21 to return **HTTP 401 (`Admin authentication required`)**. (Open upstream fix PRs `#17060` and `#18512` remain unmerged.)
  - **Old domain:** `https://strale.dev/signup`.
  - **Wrong counts:** `271` capabilities (live: **297**), `27 countries` (live: **25**).
  - **Retired product claims:** *"Trust layer"*, *"quality-scored"*, *"SQS quality score (0-100)"*, *"2.00 EUR trial credits"*.

### 4. Composio (`composio.dev/toolkits/strale`)
- **URL:** `https://composio.dev/toolkits/strale` (also `https://mcp.composio.dev/strale` redirects here)
- **Why ranked here:** Major agent-tooling & hosted-MCP platform ranking near the top of Google searches for `"strale" MCP`.
- **What it says:**
  - *"Securely connect your AI agents and chatbots (Claude, ChatGPT, Cursor, etc) with Strale MCP or direct API to **initiate EUR wallet payouts**, run trust checks, deploy reusable solutions, and query wallet and transaction status through natural language."*
  - *"Strale is a developer platform offering API capabilities, reusable solutions, trust checks, and EUR wallet-backed execution. Use it to **automate payments**, compliance checks, and trusted execution flows."*
  - Lists individual `STRALE_*` actions (e.g. `STRALE_ADVERSE_MEDIA_CHECK`, `STRALE_AML_RISK_SCORE`, `STRALE_AUSTRIAN_COMPANY_DATA`, etc.).
- **Wrong / out of date:**
  - **Factually false product description (severe):** Strale does **not** *"initiate EUR wallet payouts"* or *"automate payments"*. Its prepaid EUR wallet only pays for Strale API calls.
  - **Dated framing:** *"run trust checks"*, *"trusted execution flows"*. (No `strale.dev` or `/v1/quality` strings detected in HTML.)

### 5. Pipedream (`pipedream.com/apps/strale` & npm `@pipedream/strale`)
- **URLs:**
  - `https://pipedream.com/apps/strale`
  - `https://www.npmjs.com/package/@pipedream/strale` (v0.1.1, 79 downloads/30d)
  - Source: `https://github.com/PipedreamHQ/pipedream/tree/master/components/strale` (11,814 stars)
- **Why ranked here:** Major developer automation & MCP gateway platform (11.8k GitHub stars); exposes Strale actions as remote MCP tools on Pipedream Connect.
- **What it says:**
  - Web subtitle: *"Trust and Quality Infrastructure for AI Agents"* (3 actions: Execute Capability, Search Capabilities, Search and Execute).
  - Component descriptions: *"Strale is the data layer for AI agents — 290+ quality-tested data capabilities..."*; `execute-capability` promises *"quality score and audit trail"*; `search-capabilities` promises *"290+ data capabilities... with prices and quality scores"*.
  - Docs/catalog links point to `https://strale.dev/docs` and `https://strale.dev`.
- **Wrong / out of date:**
  - **Old domain:** `strale.dev` and `strale.dev/docs` across app and all 3 actions.
  - **Retired claims:** *"Trust and Quality Infrastructure"*, *"quality score"*, *"quality scores"*, *"quality-tested"*.
  - **Stale count:** `290+` (live: **297**, and static counts are discouraged).
  - (Open upstream fix PR `#22383` remains unmerged.)

### 6. LangChain Official Documentation
- **URLs:**
  - `https://docs.langchain.com/oss/python/integrations/providers/all_providers`
  - Source: `https://github.com/langchain-ai/docs/blob/main/src/oss/python/integrations/providers/all_providers.mdx` (L5885) and `scripts/data/integration_external_docs.yaml` (L1706)
- **Why ranked here:** Official LangChain docs site — very high developer traffic.
- **What it says:** Provider card `<Card title="Strale" href="https://strale.dev/docs">` and external-docs entry for `StraleToolkit` (`pypi: langchain-strale`, `docs_url: https://strale.dev/docs`).
- **Wrong / out of date:**
  - **Old domain:** links to `https://strale.dev/docs` instead of `https://strale.io/docs` (301 redirects for now).

### 7. A2A Protocol Partners List (`a2aproject/A2A`)
- **URL:** `https://github.com/a2aproject/A2A/blob/main/docs/partners.md` (L162; 27,030 GitHub stars; also mirrored in `olorehq/olore`)
- **Why ranked here:** Official Google/Linux Foundation Agent2Agent protocol repository (27k stars).
- **What it says:** `- [Strale](https://strale.dev)`
- **Wrong / out of date:**
  - **Old domain:** links to `https://strale.dev` instead of `https://strale.io`.

### 8. npm — `strale-mcp` (and Strale's other official npm packages)
- **URL:** `https://www.npmjs.com/package/strale-mcp` (v0.2.13, updated 2026-12-19, **918 downloads/30d**)
- **Why ranked here:** Primary MCP install package; top npm traffic for Strale-owned packages.
- **What it says:** Clean description (*"MCP server for Strale: one connection to hundreds of pay-per-call tools..."*), homepage `https://strale.io?src=npm-readme...`, no `strale.dev`, no SQS, no hardcoded total count.
- **Wrong / out of date:**
  - **Minor solution price drift in README examples:** README states `KYB Complete` is **€2.50** (live range across 18 countries is **€2.50–€2.70**), `Invoice Verify` is **€2.50** (live range is **€2.50–€2.77**), and `kyb-essentials-se` is €1.50 (matches live SE; across all 18 countries the range is €1.47–€1.50). Otherwise clean. (The `€2.00` mention is for `STRALE_MAX_PRICE_CENTS` default `200`, not trial credit.)
- **Other Strale npm packages (checked live 2026-12-21):**
  - **`@strale/sdk`** (`https://www.npmjs.com/package/@strale/sdk`): **HTTP 404 — does not exist.** The actual TypeScript SDK package name is `straleio`.
  - **`straleio-langchain`** (`https://www.npmjs.com/package/straleio-langchain`, v0.1.2, **778 downloads/30d**): **Clean.** Homepage `strale.io`, README present, no `strale.dev` or stale claims.
  - **`strale-ai-sdk`** (`https://www.npmjs.com/package/strale-ai-sdk`, v0.1.0, **180 downloads/30d**): **Clean.** Homepage points to GitHub subfolder; uses `strale.io/signup`; `€2.00` is the `maxPriceCents` default.
  - **`n8n-nodes-strale`** (`https://www.npmjs.com/package/n8n-nodes-strale`, v1.0.0, **169 downloads/30d**): **Clean.** Old broken versions `0.1.0`–`0.1.4` are now deprecated (5 deprecated, 1 active). Homepage points to GitHub subfolder (optional: point to `strale.io`).
  - **`straleio`** (`https://www.npmjs.com/package/straleio`, v0.1.4, **138 downloads/30d**): **Clean** on domain, counts, and SQS. Description still uses older line *"let AI agents buy capabilities at runtime"* (not factually wrong, just older positioning).
  - **`strale-semantic-kernel`** (`https://www.npmjs.com/package/strale-semantic-kernel`, v0.1.4, **121 downloads/30d**): **Properly deprecated** (all 5 versions carry the npm deprecation banner pointing to `api.strale.io/mcp` and `npx strale-mcp`). Behind the banner, npm still renders the 0.1.4 metadata/README (`homepage: https://strale.dev`, *"250+ capabilities across 27 countries"*, *"€2.00 in trial credits"*, *"5 capabilities work without an API key"*, *"web scraping"*, *"quality scores"*). Still receiving 121 downloads/30d (likely automated mirrors/bots or stale installs).
  - **`strale-capabilities`** (`https://www.npmjs.com/package/strale-capabilities`, v0.1.2, **116 downloads/30d**): Description and README are clean (`strale.io`), **but the bundled `capabilities.json` has drifted from live production**: bundles **298** slugs vs **297** active visible today — includes 3 slugs not currently active/visible (`gdpr-fine-lookup`, `container-track`, `eu-trademark-search`) and omits 2 currently active slugs (`officer-pep-screen`, `nordic-statistics`).
  - **`strale-cli`** (`https://www.npmjs.com/package/strale-cli`, v0.1.0, **107 downloads/30d**): **Clean.**

### 9. Glama — Server Page & 4 Connector Pages
- **URLs:**
  - Server page: `https://glama.ai/mcp/servers/strale-io/strale` (also `/@strale-io/strale`)
  - Connectors: `https://glama.ai/mcp/connectors/io.github.strale-io/strale`, `/company-check`, `/eu-vat-check`, `/web-reader`
- **Why ranked here:** One of the two largest live MCP directories (backed by `punkpeye/awesome-mcp-servers`, 99k stars); linked directly via badge at the top of `strale-io/strale`'s README.
- **What it says:**
  - **4 Connector pages:** All 4 are live, ownership verified, 100% 24h uptime, TDQS A (3.6–4.0/5.0), and display the clean descriptions synced from the Official MCP Registry. **No factual errors found** on Strale's connector metadata.
  - **Server page (`glama.ai/mcp/servers/strale-io/strale`):** Meta description is updated (`"Hundreds of pay-per-call tools..."`), **but the body still carries stale text:**
    - `STRALE_API_KEY` env var description: *"Your Strale API key. Get a key at **strale.dev**. **Five capabilities** (email-validate, dns-lookup, json-repair, url-to-markdown, iban-validate) are available without an API key."*
    - Summary / description snippet: *"offering **over 200 verified tools**"* and *"Semantic Kernel plugin for **.NET agents** to access a marketplace of **200+ verified and quality-scored capabilities**."*
- **Wrong / out of date (on server page):**
  - **Old domain:** `strale.dev`.
  - **Wrong free-tier count:** says `5` free capabilities (live: **11**).
  - **Wrong capability count:** `200+` / `over 200` (live: **297**).
  - **Wrong & deprecated package claim:** advertises a Semantic Kernel plugin *"for .NET agents"* — `strale-semantic-kernel` was an unofficial JavaScript port (never .NET) and is **deprecated**.
  - **Retired framing:** *"verified and quality-scored capabilities"*.

### 10. Context7 (`context7.com`) — TWO Indexed Entries
- **URLs:**
  - `https://context7.com/strale-io/strale` (verified, updated 2026-12-19, 4,141,341 tokens, 24,269 snippets, search score `1005.9`)
  - `https://context7.com/websites/strale_dev` (unverified, updated 2026-04-08, 501 tokens, 10 snippets, search score **`1013.4`**)
- **Why ranked here:** Widely used live documentation MCP injected directly into Claude Code, Cursor, and Windsurf prompts.
- **What they say:**
  - **`/websites/strale_dev` (ranks #1 in Context7 search for `strale`!):** *"Strale is an API platform that provides access to 250+ capabilities and 85+ solutions for agents..."*, source URL `https://strale.dev/docs`.
  - **`/strale-io/strale` (ranks #2):** Description reads *"Strale is a capability marketplace for AI agents providing 250+ verified capabilities with continuous quality scoring, compliance checks, and multi-step workflows..."*. Indexes `archive/sessions/...` (4.14M tokens of historical/archived repo docs alongside live docs).
- **Wrong / out of date:**
  - **Duplicate stale `strale.dev` entry outranking the official repo** (`/websites/strale_dev` has score 1013.4 vs 1005.9, shows `250+` capabilities and `85+` solutions vs live **297** and **94**, last crawled April 2026).
  - **Official repo entry (`/strale-io/strale`) still has stale description** (*"250+ verified capabilities with continuous quality scoring"*) and still indexes `archive/` files (polluting LLM context with retired SQS / `strale.dev` material).

### 11. PyPI — Official & Yanked Python Packages
- **URLs & 30-day downloads (pypistats.org, 2026-12-21):**
  - `https://pypi.org/project/openai-agents-strale/` (v0.1.1, **233 downloads/30d**, **ALL FILES YANKED**)
  - `https://pypi.org/project/langchain-strale/` (v0.2.0, **191 downloads/30d**, active)
  - `https://pypi.org/project/crewai-strale/` (v0.1.5, **118 downloads/30d**, frozen / maintenance only)
  - `https://pypi.org/project/composio-strale/` (v0.1.6, **79 downloads/30d**, frozen / maintenance only)
  - `https://pypi.org/project/straleio/` (v0.1.5, **76 downloads/30d**, active)
  - `https://pypi.org/project/google-adk-strale/` (v0.1.1, **44 downloads/30d**, **ALL FILES YANKED**)
  - `https://pypi.org/project/pydantic-ai-strale/` (v0.1.1, **32 downloads/30d**, **ALL FILES YANKED**)
- **What they say & wrong / out of date:**
  - **`straleio` 0.1.5:** Clean (`strale.io`, no stale counts or SQS). Summary still uses older tagline *"let AI agents buy capabilities at runtime"*.
  - **`langchain-strale` 0.2.0:** Clean (`strale.io`, no stale counts or SQS; `€2.00` is the `max_price_cents` default).
  - **`composio-strale` 0.1.6:** Clean (`strale.io`, shows *"Maintenance only (frozen 2026-10-29)"* banner).
  - **`crewai-strale` 0.1.5:** Uses `strale.io` and shows the *"Maintenance only (frozen 2026-10-29)"* banner, **but** its README still says **"web scraping"** (retired/forbidden phrasing under DEC-20261023-A) and contains a small copy-edit artifact (*"available capabilities work without an API key or signup"* — missing leading word/capitalization where the number `5` was stripped).
  - **Three yanked packages (`openai-agents-strale`, `google-adk-strale`, `pydantic-ai-strale`):** Properly yanked with deprecation reason, **but** their public PyPI project pages remain live and indexed with `strale.dev`, *"250+ business capabilities"*, *"27 countries"*, *"Strale Quality Score (SQS)"*, and `openai-agents-strale` still gets more monthly downloads (233) than any active Strale PyPI package (likely CI/mirror/scanner traffic or cached guides).

---

## Tier 2 — High Developer & Agent Discovery Visibility

### 12. mcp.so
- **URL:** `https://mcp.so/servers/strale` (also `/server/strale/strale-io` redirects here)
- **Why ranked here:** Prominent MCP directory appearing on page 1 of Google searches for `"strale" MCP`.
- **What it says:**
  - Title: *"Strale — Trust And Quality Infrastructure For Ai Agents MCP Server"*
  - About: *"Trust and quality infrastructure for AI agents. 233+ quality-scored capabilities for company data, compliance checks, financial validation, web scraping, and more. Every capability has a transparent SQS quality score. Audit trails on every call. EU AI Act support."*
  - Transports: `stdio` only.
  - Tool snapshot (`strale_getting_started`): *"Returns 5 free capability slugs... instructions for accessing the full registry of 271 paid capabilities."*
  - README snapshot & FAQ: *"225+ verified capabilities"*, *"€2 free credits at strale.dev"*, links to `strale.dev`, `strale.dev/docs`, `strale.dev/pricing`, and **`strale.dev/quality`**.
- **Wrong / out of date:**
  - **Dead link:** `https://strale.dev/quality` redirects to `https://strale.io/quality` → **HTTP 404**.
  - **Old domain:** `strale.dev` throughout README, FAQ, and links.
  - **Wrong counts:** mixes `225+`, `233+`, `271 paid`, and `5 free` (live: **297** active visible, **11** free).
  - **Retired claims:** *"Trust and quality infrastructure"*, *"SQS quality score"*, *"min_sqs"*, *"web scraping"*, *"EU AI Act support"*, *"€2 free credits"*.
  - **Missing transport:** lists only `stdio`, omitting the primary hosted Streamable HTTP endpoint (`https://api.strale.io/mcp`).

### 13. x402scan (`x402scan.com`)
- **URLs:**
  - `https://www.x402scan.com/server/api.strale.io`
  - `https://www.x402scan.com/recipient/0x66D7C2F952362BFB24FD7F02a9beC9c754ea83bC`
  - Also featured directly in `https://www.x402scan.com/` homepage server data (`tx_count: 11,364`, updated `2026-12-21T10:46Z`).
- **Why ranked here:** Primary explorer for the x402 ecosystem; Strale appears directly in the homepage dataset with 11k+ settlements.
- **What it says:**
  - Title: `Strale API` (`https://api.strale.io`, favicon `https://strale.io/favicon.svg`)
  - Description (cached since `2026-08-13`): *"The trust layer for AI agents — 250+ independently tested data capabilities across 27 countries. Execute capabilities via REST, MCP, A2A, or x402 micropayments. Every call returns an audit record with cryptographic chain hashing."*
- **Wrong / out of date:**
  - **Wrong counts:** `250+` capabilities (live: **297** total / **361** x402 resources), `27 countries` (live: **25**).
  - **Retired framing:** *"The trust layer for AI agents"*, *"independently tested"*.

### 14. Nango (`nango.dev`)
- **URL:** `https://nango.dev/docs/api-integrations/strale` (Source: `NangoHQ/nango`, 13,515 GitHub stars)
- **Why ranked here:** Major unified API / auth platform (13.5k stars) with a dedicated Strale docs page.
- **What it says:** *"Integrate your application with the Strale API"* — guides setup with a Strale API key, wallet balance example, mentions MCP endpoint `/mcp`, links to `https://strale.io/docs/api` (200 OK).
- **Wrong / out of date:** **Clean.** Uses `strale.io`, no SQS or stale counts detected.

### 15. Corsair (`docs.corsair.dev/plugins/strale` & npm `@corsair-dev/strale`)
- **URLs:**
  - `https://docs.corsair.dev/plugins/strale/overview`
  - `https://www.npmjs.com/package/@corsair-dev/strale` (v0.1.0, published 2026-12-12, **734 downloads/30d**)
  - Source: `https://github.com/corsairdev/corsair/tree/main/packages/strale` (15,565 GitHub stars)
- **Why ranked here:** Fast-growing open-source integration library (15.5k stars, 734 monthly npm downloads).
- **What it says:** *"Run Strale finance checks and inspect the catalog, wallet, and transaction history."* Domain: `strale.io`. Generated from Strale's OpenAPI spec; requires API key and explicit max spend in euro cents.
- **Wrong / out of date:** **Clean** on domain, counts, and SQS. Narrowly describes Strale under *"Finance and accounting"* (*"finance checks"*), which omits non-finance tools but is not factually wrong.

### 16. G2 AI Marketplace
- **URL:** `https://www.g2.com/products/strale-290-api-capabilities-for-ai-agents/software`
- **Why ranked here:** High-authority B2B software discovery site with strong Google SEO.
- **What it says:** Confirmed via Google search index to exist at the slug `strale-290-api-capabilities-for-ai-agents` with product name **"Strale - 290+ API capabilities for AI agents"** (matching Official MCP Registry v0.2.4's title).
- **Wrong / out of date:**
  - **Stale product name & count baked into URL/title:** `"290+ API capabilities"` (live: **297**, and hardcoded counts shouldn't be in the product title).
  - **Verification caveat:** Direct HTTP fetch returned **HTTP 403** (JS/anti-bot gate). Full body copy and homepage link on G2 were **not directly verified** and need a human browser check.

### 17. x402-list.com
- **URL:** `https://x402-list.com/services/strale` (API: `https://x402-list.com/api/v1/services?q=strale`)
- **Why ranked here:** Active x402 directory measuring real on-chain traction (records 9,559 Strale txs / $386 USDC in trailing 30d; 34,149 all-time).
- **What it says:**
  - *"Business data and compliance APIs for AI agents. 250+ independently quality-tested capabilities: company registry lookups across 20+ countries, KYB and sanctions/PEP screening, VAT/IBAN/LEI validation, document extraction."*
  - `website_url`: `https://strale.dev/?src=x402-list`, `endpoint_count: 10`, `min_price_usd: 0.0216`, `price_max_usd: 0.216`, `verified: false`, compliance grade A (13/14 — fails `x402_version_current` because its captured envelope is from 2026-08-13).
- **Wrong / out of date:**
  - **Old domain:** `https://strale.dev/?src=x402-list`.
  - **Wrong counts & price ceiling:** says `250+` capabilities, `20+ countries`, and only indexes **10 endpoints** capped at **$0.216** (live x402 catalog has **361 endpoints** up to **$3.24 USDC**).
  - **Retired framing:** *"independently quality-tested"*.
  - **Unverified / stale envelope:** `verified: false` and fails `x402_version_current`.

### 18. 402 Index (`402index.io`)
- **URL:** `https://402index.io/api/v1/services?q=strale`
- **Why ranked here:** Active x402 service index continuously probing Strale endpoints (last probe 2026-12-21, 199/200 healthy, `domain_verified: 1` — fixed since Nov 2026).
- **What it says:** Lists **438** total Strale service entries (first 200 inspected: 126 legacy v1 `/x402/<slug>`, 63 `/x402/v2/<slug>`, 11 `/x402/solutions/<slug>`).
- **Wrong / out of date:**
  - **Duplicate legacy v1 + v2 endpoints inflating total:** 438 entries vs **361** in live `/x402/catalog`.
  - **Inconsistent provider casing:** split across `strale` (146) and `Strale` (54) in the first 200 entries, fragmenting provider views.

### 19. x402.new
- **URL:** `https://x402.new/api/services?q=strale` (individual service pages indexed on Google, e.g. `Strale · Email Validate`, `Strale · Google Search`, `Strale · Image TO Text`)
- **Why ranked here:** Large x402 directory (14,201 listed services, 338k calls/30d) with strong Google indexing of individual Strale endpoints.
- **What it says:** Lists **156** Strale service entries (first 24 sampled: 20 point to legacy v1 `/x402/<slug>`, 4 to `/x402/v2/<slug>`). Prices sampled match live (`email-validate` $0.0324, `google-search` $0.108, `image-to-text` $0.054).
- **Wrong / out of date:**
  - **Incomplete catalog & legacy URLs:** only **156** of **361** live x402 endpoints indexed, predominantly pointing to legacy v1 `/x402/<slug>` routes (which still answer 402 today, but are older than `/x402/v2/`). No provider rollup page (`/providers/strale` → 404).

### 20. Coinbase x402 Bazaar
- **URL:** `https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources` (publicly readable, 200 OK)
- **Why ranked here:** Upstream settlement-derived index mirrored by many x402 directories (`402index.io`, `x402scan`, `agentic.market`).
- **What it says / status:** Dynamically indexes whichever x402 endpoints settled a USDC payment via the Coinbase facilitator in the trailing 30 days (not manually editable; repository records 95 Strale endpoints listed as of 2026-08-15). We did not paginate all 14k+ entries during this audit, so exact 2026-12-21 Bazaar count is **not re-counted**; downstream `agentic.market` and `402index.io` confirm active Bazaar ingestion from `api.strale.io`.

### 21. GitHub — `strale-io` Organization Profile & Main Repo (`strale-io/strale`)
- **URLs:**
  - Org profile: `https://github.com/strale-io` (source: `https://github.com/strale-io/.github/blob/main/profile/README.md`)
  - Main repo: `https://github.com/strale-io/strale` (5 stars)
- **Why ranked here:** Primary GitHub landing page linked from every npm, PyPI, MCP registry, Glama, and Context7 listing.
- **What they say:**
  - **`strale-io/strale` README & repo metadata:** **Clean.** Description *"New tools for your agent. No new accounts..."*, homepage `https://strale.io`, points dynamically to `/v1/platform/facts`, marks `crewai-strale` / `composio-strale` as maintenance-only and notes `strale-semantic-kernel` is deprecated. (`scan.strale.io` link verified live 200 OK.)
  - **`github.com/strale-io` org profile (`strale-io/.github/profile/README.md`):** **Severely stale!** Reads: *"Trust and quality infrastructure for AI agents. Agents call `strale.do()` and get structured JSON with quality scores and audit trails. 200+ capabilities... every one continuously tested and scored."* Links to **`https://strale.dev`**.
- **Wrong / out of date (org profile):**
  - **Old domain:** `https://strale.dev`.
  - **Wrong count:** `200+` capabilities (live: **297**).
  - **Retired claims:** *"Trust and quality infrastructure"*, *"quality scores"*, *"every one continuously tested and scored"* (violates `claims.yaml` `every-tool-continuously-tested` & `retired-distribution-framing`).

### 22. agent-tools.cloud
- **URL:** `https://agent-tools.cloud/api/v1/search?q=strale`
- **Why ranked here:** Active agent-discovery directory + MCP server crawling Strale (records 7,294–7,782 30d txs and 361 resources).
- **What it says:** Returns **8 separate Strale entries** (4 general `Strale` entries + `Strale Company Check`, `Strale EU VAT Check`, and 2 duplicate `Strale Web Page Reader` entries). Descriptions are updated (`"New tools for your agent..."` / narrow MCP descriptions).
- **Wrong / out of date:**
  - **8-way duplication + mismatched primary URLs:** e.g., `Strale EU VAT Check` has primary URL `https://api.strale.io/x402/v2/timezone-meeting-find`, and the two `Strale Web Page Reader` entries point to `/x402/v2/serp-analyze` and `/x402/v2/invoice-validate` (one has `description: undefined`).
  - **Wrong price ceiling:** most entries report `price_max: 0.324` (actual x402 max is **$1.08** for capabilities / **$3.24** for solutions).

---

## Tier 3 — Medium Visibility (Awesome Lists, Directories, Partner Integrations & dev.to)

### 23. TensorBlock Awesome MCP Servers & Web Profile
- **URLs:**
  - `https://github.com/TensorBlock/awesome-mcp-servers/blob/main/docs/data-analysis--business-intelligence.md` (L277; **1,494 stars**)
  - `https://www.tensorblock.co/mcp/servers/strale-dev-8de17913`
- **What it says:** *"250+ quality-scored capabilities for AI agents: company data across 27 countries, compliance checks (KYB, AML, sanctions, GDPR)... Every capability independently tested with Strale Quality Score (SQS). Free tier available."* Profile has `repo: null`, `endpoint: null`, `transport: ["unknown"]`, `installReady: false`, ID slug `strale-dev-8de17913`.
- **Wrong / out of date:** Old domain `strale.dev` (even baked into the profile slug), wrong counts (`250+`, `27 countries`), retired SQS / *"quality-scored"* / *"independently tested"*, missing repo & MCP endpoint so marked unverified/not install-ready.

### 24. `rohitg00/awesome-devops-mcp-servers`
- **URL:** `https://github.com/rohitg00/awesome-devops-mcp-servers/blob/main/README.md` (L252; **1,034 stars**)
- **What it says:** `- [Strale](https://strale.dev) - 250+ quality-scored capabilities for AI agents: company data across 27 countries... Every capability independently tested with Strale Quality Score (SQS). Free tier available.`
- **Wrong / out of date:** Old domain `strale.dev`, wrong counts (`250+`, `27 countries`), retired SQS / *"quality-scored"* / *"independently tested"*.

### 25. llms.txt Hub (`llmstxthub.com` & `thedaviddias/llms-txt-hub`)
- **URLs:**
  - `https://llmstxthub.com/websites/strale-llms-txt`
  - Source: `https://github.com/thedaviddias/llms-txt-hub/blob/main/packages/content/data/websites/strale-llms-txt.mdx` (**939 stars**)
- **What it says:** *"Your agent calls strale.do() and gets company data, compliance checks, financial validation — structured JSON with audit trails. 233+ capabilities, one API key."* `website: https://strale.dev`, `llmsUrl: https://strale.dev/llms.txt`.
- **Wrong / out of date:** Old domain `strale.dev` (both website and `llms.txt` URL), wrong count `233+` (live: **297**).

### 26. `xpaysh/awesome-x402`
- **URL:** `https://github.com/xpaysh/awesome-x402/blob/main/README.md` (L717 & L1144; **317 stars**)
- **What it says:** Listed **twice**:
  - L717: `Strale MCP Server` (`https://api.strale.io/mcp`) — *"250+ business data and compliance tools... Each capability independently tested with quality scores."*
  - L1144: `Strale` (`https://strale.dev`) — *"Trust layer for AI agents with 250+ independently tested... Quality-scored (SQS) with dual-profile reliability tracking. $0.02–$1.00 USDC."* Links to `https://strale.dev/trust/methodology`.
- **Wrong / out of date:** Old domain `strale.dev`, wrong counts (`250+`), retired SQS / *"Trust layer"* / *"dual-profile reliability tracking"*, slightly inaccurate x402 price range (`$0.02–$1.00` vs live **$0.0216–$1.08** capabilities / up to **$3.24** solutions). (Open PR `#1192` to clean up remains unmerged.)

### 27. `Merit-Systems/awesome-agentic-commerce`
- **URL:** `https://github.com/Merit-Systems/awesome-agentic-commerce/blob/master/README.md` (L39 & L87; **156 stars**)
- **What it says:** Listed **twice**:
  - L39: `[Strale](https://strale.dev)` — *"250+ quality-scored capabilities... across 27 countries with x402 payment support."*
  - L87: `[strale-mcp (NPM)](https://www.npmjs.com/package/strale-mcp)` — clean one-liner.
- **Wrong / out of date (L39):** Old domain `strale.dev`, wrong counts (`250+`, `27 countries`), retired *"quality-scored"*.

### 28. `ever-works/awesome-mcp-servers`, `awesome-saas`, & `awesome-agentic-payments`
- **URLs:**
  - `https://github.com/ever-works/awesome-mcp-servers/blob/master/details/strale.md` (**143 stars**)
  - `https://agentic-payments.ever.works/item/strale-mcp-server/` (source: `ever-works/awesome-saas` & `ever-works/awesome-agentic-payments`)
- **What they say:**
  - `awesome-mcp-servers`: Uses `https://strale.io` and `https://api.strale.io/mcp`, **but** says `27 countries` (live: **25**) and *"Five capabilities are free without authentication"* (live: **11**).
  - `awesome-agentic-payments` / `awesome-saas`: Mirrors `xpaysh/awesome-x402` — `strale.dev`, *"Trust layer"*, `250+`, *"Quality-scored (SQS) with dual-profile reliability tracking"*, `$0.02–$1.00 USDC`.

### 29. dev.to (`dev.to/petter-strale` — Profile & 16 Published Articles)
- **URL:** `https://dev.to/petter-strale` (16 articles published 2026-03-01 to 2026-04-16; low engagement: 0–1 reactions and 0–2 comments per post, but indexed on Google)
- **What it says:**
  - **User profile:** `website_url` is updated to **`https://strale.io`** (clean).
  - **3 articles** already carry an `"Update, December 2026: Strale no longer publishes a quality score..."` disclaimer (`How We Score 297 Agent Data Capabilities`, `Give Your LangChain or CrewAI Agent 250+ Data Capabilities`, `Why AI Agents Need a Trust Layer`), **though** two of those three still contain `strale.dev` links, `/v1/quality`, old counts, and `€2` trial mentions in their body.
  - **The other 13 articles** have **no disclaimer** and carry:
    - **`strale.dev`** in all 15 March/early-April articles (15 of 16 total!).
    - **SQS / quality score** in 11 articles without disclaimer (e.g. *"Your x402 Agent Just Paid a Sanctioned Wallet"*, *"Add Counterparty Verification..."*, *"Your DeFi Due Diligence..."*, *"How to Verify Paid APIs..."*, *"Your AI Agent Doesn't Care Which AI Act Passes"*).
    - **Old counts** (`225+`, `250+`, `270+`, `297`, `27 countries`) in 9 articles without disclaimer.
    - **`€2` trial credit** claims in 7 articles without disclaimer.
    - **Retired *"trust layer"*** framing in 2 articles without disclaimer (`Why Your AI Agent Keeps Failing in Production`, `We Built an x402 Gateway`).

### 30. Windmill (`windmill-labs/windmill`)
- **URL:** `https://github.com/windmill-labs/windmill/blob/main/frontend/src/lib/components/icons/BRAND_COLORS.md` (and `StraleIcon.svelte`; **19,185 stars**)
- **What it says:** Ships a Strale brand icon (`StraleIcon.svelte`) referencing `strale.dev` as source domain in icon metadata.
- **Wrong / out of date:** Minor — references `strale.dev` in brand-icon metadata. (No full Windmill Hub listing was verified; icon presence only.)

### 31. DopplerTask (`dopplertask/dopplertask`)
- **URL:** `https://github.com/dopplertask/dopplertask/blob/main/backend/src/main/resources/connectors/strale.json` (**440 stars**)
- **What it says:** Mirrors `@activepieces/piece-strale`: *"Get one free at https://strale.dev/signup — includes 2.00 EUR trial credits. Some actions (Search, Trust Profile) work without a key"* and hardcodes `https://api.strale.io/v1/internal/trust/capabilities/{{slug}}`.
- **Wrong / out of date:** Same broken **401** `/v1/internal/trust/` endpoint, `strale.dev/signup`, and `2.00 EUR trial credits` inherited from Activepieces.

---

## Tier 4 — Lower Visibility (Secondary `strale-io` Repos, Niche Directories & Small Aggregators)

### 32. `strale-io/strale-examples` (GitHub)
- **URL:** `https://github.com/strale-io/strale-examples` (0 stars; linked from `strale-io/strale` README and old package READMEs)
- **What it says:** Repo homepage `https://strale.dev`. README: *"trust and quality infrastructure for AI agents"*, *"250+ capabilities"*, *"€2 in free trial credits"*, links to `strale.dev/docs`, `strale.dev/pricing`, `strale.dev/signup`, and **`https://strale.dev/methodology`**.
- **Wrong / out of date:** **Dead link** (`strale.dev/methodology` → `strale.io/methodology` **404**), `strale.dev` throughout, wrong count (`250+`), retired *"trust and quality infrastructure"*, *"€2 in free trial credits"*, lists `crewai-strale` without maintenance-only note.

### 33. `strale-io/agent-skills` (GitHub)
- **URL:** `https://github.com/strale-io/agent-skills` (0 stars; linked prominently from `strale-io/strale` README)
- **What it says:** *"Skills and rules that teach AI coding agents how to use Strale — the trust layer for AI agents."* Promises *"How to interpret quality scores (SQS)"*, *"Browse 225+ capabilities"*, *"Free €2 credits"*, `clawhub install strale`, and `dotnet add package Strale.SemanticKernel`.
- **Wrong / out of date:**
  - **Non-existent package recommended:** `dotnet add package Strale.SemanticKernel` — verified **404 on NuGet** (never published).
  - **Dead ClawHub listing:** `clawhub.ai/skills/strale` → **404**.
  - **Dead/retired links:** quality methodology link (`/quality` / `/methodology` → **404**).
  - **Wrong counts & retired framing:** `225+`, *"trust layer"*, *"SQS"*, *"€2 credits"*.

### 34. `strale-io/n8n-nodes-strale` (Legacy Standalone GitHub Repo)
- **URL:** `https://github.com/strale-io/n8n-nodes-strale` (0 stars, **not archived**)
- **What it says:** Description: *"n8n community node for Strale — 250+ verified data capabilities with quality scores and audit trails."* README: `strale.dev`, `271 verified data capabilities`, **Trust Profile** action (*"SQS score (0-100)"*), *"€2.00 in trial credits"*, dead link **`https://strale.dev/quality`**.
- **Wrong / out of date:** Superseded by `packages/n8n-nodes-strale` v1.0.0 in the monorepo, yet remains unarchived and indexed with dead `/quality` link (**404**), retired SQS, `strale.dev`, wrong counts (`250+`/`271`), and `€2.00` trial credit claim.

### 35. `strale-io/strale-x402-starter` (GitHub)
- **URL:** `https://github.com/strale-io/strale-x402-starter` (0 stars)
- **What it says:** Minimal x402 example calling legacy `/x402/iban-validate`. Lists *"The free-tier capabilities (iban-validate, email-validate, dns-lookup, json-repair, url-to-markdown)"* and links to `https://strale.dev/docs` and `https://strale.dev/capabilities`.
- **Wrong / out of date:** Old domain `strale.dev`, stale free-tier list (lists only 5 vs live **11**), uses legacy v1 `/x402/` path instead of `/x402/v2/`.

### 36. Agentic Market (`api.agentic.market` & `microchipgnu/frames-monorepo`)
- **URL:** `https://api.agentic.market/v1/services/api-strale-io` (also mirrored in `microchipgnu/frames-monorepo`)
- **What it says:** `name: "api.strale.io"`, `description: ""`, `providerUrl: ""`, `category: ""`, `enriched: false`, **258** endpoints (163 v1 `/x402/`, 95 v2 `/x402/v2/`).
- **Wrong / out of date:** Blank name/description/provider URL/category; incomplete endpoint count (258 vs live **361**) heavily weighted to legacy v1 routes.

### 37. MindCloud Universal API Reference (`mindcloud-inc/universal-api-reference`)
- **URL:** `https://github.com/mindcloud-inc/universal-api-reference/tree/main/apis/s/strale` (47 stars)
- **What it says:** Documents 16 Strale REST operations with links to `https://strale.dev/docs`, including **`Get Capability Quality` (`GET /v1/quality/:slug`)**.
- **Wrong / out of date:** Old domain `strale.dev` and documents the **deleted `GET /v1/quality/:slug` endpoint (404)**.

### 38. Small Awesome Lists & Community Wrappers
- **`habitoai/awesome-mcp-servers`** (`https://github.com/habitoai/awesome-mcp-servers/blob/main/README.md`, L772, 25 stars): links `https://strale.dev`, says `27 countries` (live: **25**).
- **`bgizdov/awesome-mcp-servers`** (`https://github.com/bgizdov/awesome-mcp-servers/blob/main/categories/data-analytics.md`, L196, 15 stars; powers `apimcp.dev`): links `https://strale.dev`, says `250+ quality-scored capabilities`, `27 countries`, `SQS`.
- **`UsefulSoftwareCo/executor-apps`** (`https://github.com/UsefulSoftwareCo/executor-apps/blob/main/packages/strale/README.md`, 15 stars): links `https://strale.dev`, says *"independently tested"* and *"new accounts get EUR 2.00 free credit"*.
- **`crazy54/awesome-agentic-atlas`** (`https://github.com/crazy54/awesome-agentic-atlas/blob/latest_branch/mega-list/lists/agentic-commerce-x402.md`, 12 stars): mirrors `Merit-Systems` verbatim (`strale.dev`, `250+ quality-scored`, `27 countries`).
- **`zriyansh/awesome-llms-txt`** (`https://github.com/zriyansh/awesome-llms-txt/tree/main/sites/strale.dev`, 0 stars): May 2026 snapshot of `strale.dev/llms.txt` showing *"The trust layer of the agent economy. Independently quality-scored API capabilities"* and a Grade C (57/100) scorecard.
- **Third-party npm connector forks** (minimal metadata/READMEs, likely Activepieces/workflow clones): `@scopieflows/app-strale` (138 dl/30d), `@agnocon/piece-strale` (47 dl/30d), `@taskmagic/apps-strale` (37 dl/30d).

---

## Checked & Absent / Shut Down / Pending (Not Live Today)

| Surface | URL checked | Status on 2026-12-21 | Notes |
|---|---|---|---|
| **Smithery** | `https://www.smithery.ai/servers/strale-io/strale`, `.../strale/agent-tools`, `.../servers?q=strale`, `https://registry.smithery.ai/...` | **Shut down / 404** | Smithery shut down its MCP proxy, API, accounts, CLI & SDKs on 2026-10-31 and became a curated Arcade.dev-backed directory. Both prior Strale listings return 404; search returns 0 results. |
| **npm `@strale/sdk`** | `https://www.npmjs.com/package/@strale/sdk` | **404 (never published)** | Official TypeScript SDK is `straleio`, not `@strale/sdk`. |
| **Apify Store** | `https://api.apify.com/v2/store?search=strale` | **Not listed (0 matches)** | No Strale Actor on Apify Store. |
| **Docker MCP Catalog** | `https://hub.docker.com/mcp/server/strale` | **Not listed (404)** | `docker/mcp-registry` was archived read-only on 2026-12-16; PR `#2202` was never merged. |
| **Zapier App Directory** | `https://zapier.com/apps/strale/integrations` | **Not listed (404)** | `packages/zapier-strale` is built in-repo, not yet published to Zapier. |
| **`punkpeye/awesome-mcp-servers` & `awesome-remote-mcp-servers`** | `main` branch READMEs (99.4k & 6.3k stars) | **Not listed yet** | Open PRs `#3696` and `#9214` remain unmerged on 2026-12-21. |
| **`x402.org/ecosystem`** | `https://www.x402.org/ecosystem` | **404** | Page returns 404; no live Strale listing found on x402.org. |
| **YellowMCP** | `https://yellowmcp.com/servers/strale` | **Unreachable (fetch failed)** | Previously listed in Sep 2026; host failed to respond on 2026-12-21. |

---

## Bot-Blocked or Unverified Directly (Flagged Honestly)

Per audit rules, we did not log in or bypass Cloudflare / JS anti-bot walls. These surfaces may hold live (and likely stale) Strale listings that require a quick human browser check:

| Surface | URL | Reason not verified directly | What is known from public search / prior repo evidence |
|---|---|---|---|
| **PulseMCP** | `https://www.pulsemcp.com/servers/strale-io-strale` | Cloudflare 403 on web; v0beta API sunset (410); v0.1 API requires `X-API-Key` (401); Google `site:pulsemcp.com "strale"` returned 0 hits. | Previously listed in Aug 2026; PulseMCP mirrors Official MCP Registry, so if still live it likely tracks `0.2.13` or an older snapshot. |
| **G2** | `https://www.g2.com/products/strale-290-api-capabilities-for-ai-agents/software` | HTTP 403 (JS/anti-bot gate). | Search index confirms the listing exists with stale title *"Strale - 290+ API capabilities for AI agents"* (see #16 above). Body copy unverified. |
| **mcpservers.org** | `https://mcpservers.org/servers/strale-io/strale` | Cloudflare 403 ("Just a moment..."). | Appears frequently in Google search results for `strale-mcp` and `strale.dev`; search snippets suggest it mentions *"trust layer"*, `strale.do()`, and `strale.dev`. |
| **mcpmarket.com** | `https://mcpmarket.com/server/strale` | HTTP 429 (Vercel Security Checkpoint). | Prior Aug 2026 search snippets showed stale *"225+"* and *"Trust Layer"* title. |
| **LobeHub** | `https://lobehub.com/mcp/strale-io-strale` (404) | Slug unknown / 404 on guessed URLs. | Prior Aug 2026 repo notes recorded a LobeHub Skills listing showing stale `"233+"`; current slug not confirmed. |
| **MCPBeat / Glimind / Waggle / Szerverbank / AISec / x402 Observatory** | `mcpbeat.com` (403), `glimind.com`, `waggle.zone` | Either Cloudflare-blocked or no public Strale URL / search API discovered. | Repo crawler logs (`docs/company/DIRECTORY-MAP.md`) showed active crawling in Aug 2026, suggesting probable indexing without confirmed public URLs. |
