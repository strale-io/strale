---
doc_type: research
type: positioning
topic: ai-answer-visibility
question: When developers building AI agents ask Google Search, Gemini, and Perplexity 30 realistic tool-discovery questions, which companies and page types get named or cited, does Strale appear, and what should Strale publish to get named?
date: "2026-12-22"
status: current
decisions:
  - DEC-20261023-B
  - DEC-20261027-B
  - DEC-20261105-A
sources:
  - https://strale.io/
  - https://strale.io/sitemap.xml
  - https://strale.io/llms.txt
  - https://strale.io/tools/sanctions-check
  - https://strale.io/tools/swedish-company-data
  - https://www.perplexity.ai/session/de5477fb-5579-4a03-b20f-a775b4e223ac
  - https://gemini.google.com/app/01dbd1c085e59fb6
  - https://gemini.google.com/app/de5cab89511b4bac
  - https://gemini.google.com/app/84d91647bc6ce551
  - https://developer.signicat.com/docs/data-verification/data-sources/organisations/bolagsverket-sweden/
  - https://www.prometiam.com/guides/sweden-company-data-api
  - https://www.prometiam.com/mcp
  - https://lemreveal.com/developers/mcp
  - https://vat.support/developers/
  - https://vatfind.com/agents
  - https://a2amarket.io/checks
  - https://dilisense.com/en/compare/best-aml-sanctions-screening-software
  - https://dilisense.com/en/compare/world-check-alternative
  - https://didit.me/blog/developers-guide-integrating-real-time-adverse-media-screening-apis/
  - https://monid.ai/info/api-marketplace-that-lets-ai-agents-pay-per-call
  - https://monid.ai/blog/guides/pay-per-call-data-api-vs-subscription
  - https://www.ofacscreen.com/sanctions-screening-mcp-server/
  - https://github.com/cyanheads/sanctions-screening-mcp-server
  - https://api-402.com/?lang=en
  - https://sifting.io/x402
  - https://agentsvc.io/web-scraping-api
  - docs/research/2026-11-06-distribution-listings-audit.md
---

# AI Assistant Answer Visibility Audit: What Assistants Say When Agent Builders Ask

**Fieldwork date:** 2026-12-21 (CET, Stockholm time). Every finding, quote, and URL below was observed and read on **2026-12-21**.

## 1. Answer first

- **Strale is effectively invisible in AI assistant buyer answers today (high confidence).** Across 30 realistic developer questions tested on **2026-12-21**:
  - **Google Search Grounding (`search_web`):** Strale appeared as a cited URL in **1 / 30 queries (3.3%)** (`Q7: pay per call sanctions check API` → `https://strale.io/tools/sanctions-check`) and was named in the synthesized answer text **0 / 30 times (0.0%)**.
  - **Gemini Web UI (`https://gemini.google.com/app`, unauthenticated):** Strale appeared in **1 / 30 queries (3.3%)** (`Q7` → `"Strale / Dilisense Integrations"` at `https://gemini.google.com/app/de5cab89511b4bac`), and **0 / 30 times** as a standalone product without upstream-vendor conflation (a second fresh run of Q7 dropped Strale completely).
  - **Perplexity Web UI (`https://www.perplexity.ai/`, unauthenticated):** **0 / 1** on the single unauthenticated query allowed (`Q1: API to check if a Swedish company exists`); the remaining **29 / 30 queries were blocked** by Perplexity's non-dismissible signup gate (`AUTH_REQUIRED`).
  - **Google Search Web UI / AI Overviews (`https://www.google.com/search`):** **Blocked** by Google's bot-verification challenge (`BOT_CHECK_DETECTED`) immediately after dismissing the EU cookie consent modal on Q1 (the underlying pre-modal organic DOM showed no AI Overview and no Strale).
- **The single sharpest diagnostic finding is a self-inflicted brand-hijack bug (high confidence).** On the *only* query where Strale broke into Google's retrieval set (`Q7: pay per call sanctions check API`), `https://strale.io/tools/sanctions-check` opens with: *"Screen a person or company name against Dilisense’s consolidated sanctions index. Strale returns potential matches..."* Because **Dilisense** appears before **Strale**, Google's search synthesizer literally attributed Strale's **€0.20 per successful call** pricing and JSON output to **Dilisense** and omitted the word "Strale" completely. Gemini Web UI exhibited the exact same conflation (`"Strale / Dilisense Integrations"`).
- **The problem is NOT indexing (high confidence).** `https://strale.io/sitemap.xml` exposes **497 live URLs** (298 `/tools`, 94 `/solutions`, 60 `/guides`, 26 `/company-data`, 5 `/docs`), `https://strale.io/robots.txt` allows crawling, `https://strale.io/llms.txt` is live, and `site:strale.io`, `site:strale.io/guides`, and `site:strale.io/company-data` are all indexed in Google. Yet **0 of Strale's 60 `/guides` pages and 0 of its 26 `/company-data` pages** won a single citation across all 30 buyer queries.
- **What wins AI citations instead (high confidence across 238 resolved `search_web` URLs):**
  1. **Query-matched vendor capability & pricing pages (32.8% combined: 30.3% product/capability + 2.5% pricing)** whose title, H1, and URL slug match the buyer's exact query (`prometiam.com/kyb-api`, `ofacscreen.com/sanctions-screening-mcp-server/`, `vatfind.com/agents`, `agentsvc.io/web-scraping-api`).
  2. **Comparison tables, "best of" listicles, and developer blog guides (27.7% combined: 22.3% blog/articles + 5.5% comparison/listicles)** — the single biggest lever for small startups (`Dilisense`, `Monid`, `Didit`, `o11`, `DataForB2B`) to get named in answers. Strale currently publishes **zero** comparison/vs pages.
  3. **Copy-paste developer docs & MCP/API quickstarts (16.8%)** with direct endpoint URLs and `claude_desktop_config.json` snippets (`lemreveal.com/developers/mcp`, `prometiam.com/mcp`, `developer.signicat.com/docs/...`).
  4. **Task-specific directories & marketplaces (10.5%)** — **Apify** was the #1 most-cited domain overall (6 citations on `search_web`, plus Gemini Web UI and Perplexity Q1), alongside MCP directories (`mcp.so`, `mcpmarket.com`, `mcpservers.org`, `claudemcp.org`) and x402 directories (`api-402.com`, `x402.new`, `sifting.io/x402`).
- **Recommendation (moderate-to-high confidence):** Stop writing more generic `/guides/` pages until three higher-leverage gaps are closed: (1) rewrite `<title>`/H1/lead sentences on Strale's flagship `/tools/*` and `/company-data/*` pages so Strale leads ahead of upstream sources and uses exact buyer query terms; (2) publish 6–8 factual comparison/pricing-table pages (`/compare/*`) and copy-paste MCP/x402 quickstarts; (3) publish Strale's already-built narrow MCP servers (`company-check`, `eu-vat-check`, `web-reader`, plus `sanctions-check`) to the official MCP Registry and major MCP/x402/Postman/GitHub catalogs.

---

## 2. Methodology, surfaces tested, and honest block ledger

All queries were run on **2026-12-21 (14:32–14:54 CET)** with no login, no account creation, no paid APIs, and no CAPTCHA/gate bypassing. Thirty realistic developer questions were written across six buyer-intent buckets reflecting Strale's positioning (`DEC-20261023-B`: global per-call tool library for agents, with official-source company and compliance data as flagship):

- **Group A (Q1–Q6):** Nordic & European company registry verification
- **Group B (Q7–Q12):** KYB, sanctions, PEP, adverse media, UBO & onboarding compliance
- **Group C (Q13–Q17):** VAT, IBAN, invoice, LEI & EORI verification
- **Group D (Q18–Q23):** MCP servers, agent tool libraries & frameworks (LangChain, Claude Desktop)
- **Group E (Q24–Q27):** x402 HTTP 402 marketplaces & subscription-free pay-per-call APIs
- **Group F (Q28–Q30):** Domain/DNS/SSL/email checks, structured web extraction & verifiable audit trails

### Surface coverage and access status (as of 2026-12-21)

| Surface | Access method | Queries completed | Strale cited / named | Block / limitation status |
| --- | --- | --- | --- | --- |
| **Google Search Grounding (`search_web`)** | Vertex AI Google Search Grounding tool (returns Google-grounded AI synthesis + source redirects, all 263/263 resolved via HTTP `HEAD` to final URLs) | **30 / 30** (+ 5 brand/index diagnostic probes) | **1 / 30 URL cited** (`Q7`); **0 / 30 named in text** | Fully operational. Closest automated proxy for Google AI Mode / AI Overview retrieval, though not identical to logged-in consumer `google.com/search` AI Overviews. |
| **Gemini Web UI** | Live unauthenticated browser at `https://gemini.google.com/app`, fresh chat per query, "Reject all" on cookie banner | **30 / 30** | **1 / 30 named** (`Q7`, conflated as `"Strale / Dilisense Integrations"`; dropped on retry) | Fully operational without login. Note: Gemini often renders citations as interactive UI pills without static `href` attributes; where URLs were exposed or clicked, exact URLs are recorded; otherwise citation pill labels are noted explicitly. |
| **Perplexity Web UI** | Live unauthenticated browser at `https://www.perplexity.ai/` | **1 / 30 verified** (`Q1`) | **0 / 1** | **BLOCKED (`AUTH_REQUIRED`) for Q2–Q30.** After 1 unauthenticated search (+1 follow-up test in the same thread), Perplexity enforced a non-dismissible full-screen signup gate (`"Sign up below to unlock the full potential of Perplexity"` / `"Sign in to continue using Perplexity"`, HTTP 401 on `/rest/sse/recent_thread_updates`) across fresh threads and separate browser sessions (observed at Q2 `https://www.perplexity.ai/session/c6d490a7-bd89-48be-94ec-7cc11e713da7`, Q12 `https://www.perplexity.ai/session/127ce96e-28c7-4dfc-a834-19d8fc66785e`, and Q22 `https://www.perplexity.ai/session/f3c2921b-6ed6-429e-9749-a6d3fa43496c`). Stopped immediately without bypassing. |
| **Google Search Web UI (AI Overviews)** | Live unauthenticated browser at `https://www.google.com/search?q=...` | **0 / 30 full** (Q1 pre-modal organic DOM only) | **0 / 1 partial** | **BLOCKED (`BOT_CHECK_DETECTED`).** On Q1 (`https://www.google.com/search?q=API+to+check+if+a+Swedish+company+exists&sei=viopa-X9CJGB1fIP6Oam2Q0`), the initial page loaded behind the EU cookie modal (underlying DOM showed no AI Overview—only an "AI Mode" tab, 3 sponsored ads for BankSignering, Vainu, Creditsafe, and 6 organic links: `bolagsverket.se`, `scb.se`, `apiverket.se`, `gothiaai.se`, `hdlcommerce.com`, `prometiam.com`). Clicking "Reject all" triggered a Google bot check. Stopped immediately without bypassing. |

---

## 3. Complete 30-query visibility audit (read 2026-12-21)

Every entry below records exact observed outputs from **2026-12-21**. Quotes are kept brief; full pages are not reproduced.

### Summary matrix (Q1–Q30)

| # | Query | Google Search Grounding (`search_web`) — Strale? | Gemini Web UI — Strale? | Perplexity Web UI | Top competitors named across tested surfaces |
| --- | --- | --- | --- | --- | --- |
| Q1 | API to check if a Swedish company exists | No (0/8 URLs) | No | No (0/10 URLs) | Bolagsverket, SCB, Apiverket, Signicat, Prometiam, CompanyData, Topograph, UC, ApyHub, BolagsAPI, Apify |
| Q2 | API to look up Norwegian company org number Brønnøysund | No (0/4 URLs) | No | Blocked (`AUTH_REQUIRED`) | Brønnøysundregistrene (`data.brreg.no`), Prometiam, APIs.io |
| Q3 | Danish CVR company lookup API for AI agents | No (0/8 URLs) | No | Blocked (`AUTH_REQUIRED`) | Erhvervsstyrelsen / Virk / Datafordeler, Apify, Signicat, APICVR.dk, CVRApi.dk, CompanyData, Global Database |
| Q4 | EU company registry verification API single endpoint | No (0/8 URLs) | No | Blocked (`AUTH_REQUIRED`) | Veritor, LemReveal, Veracton/Versys, Open BRIS, Apivom, Zyla Labs, BRIS, VIES |
| Q5 | UK Companies House API wrapper with structured JSON | No (0/7 URLs) | No | Blocked (`AUTH_REQUIRED`) | UK Companies House API, `@companieshouse/api-sdk-node`, `companies-house-uk`, `ukcompanies`, dltHub (`dlt`) |
| Q6 | verify German Handelsregister company exists API | No (0/7 URLs) | No | Blocked (`AUTH_REQUIRED`) | Handelsregister.ai, OpenRegister, Openapi.com, CompanyData, OpenCorporates, North Data, LexisNexis, Orbis |
| Q7 | pay per call sanctions check API | **URL cited (`strale.io/tools/sanctions-check`), NOT named in text (misattributed to Dilisense)** | **Yes — conflated as `"Strale / Dilisense Integrations"`** (dropped on retry) | Blocked (`AUTH_REQUIRED`) | Dilisense, OFACScreen, OpenSanctions, A2A Market, NameScan, AMLPRO, Sanctions.io, Apify |
| Q8 | KYB API without monthly minimum for startups | No (0/5 URLs) | No | Blocked (`AUTH_REQUIRED`) | Prometiam, The KYB, Didit, Sumsub, Persona, Middesk, Alloy |
| Q9 | PEP and adverse media screening API pay as you go | No (0/9 URLs) | No | Blocked (`AUTH_REQUIRED`) | AMLPRO, Checklynx, StartKYC, Dilisense, Didit, SEON, KYCAID, MemberCheck, NameScan |
| Q10 | UBO beneficial ownership lookup API Europe | No (0/10 URLs) | No | Blocked (`AUTH_REQUIRED`) | Signicat, Moody's Orbis/Kompany, QubitOn, CompanyData, Vove ID, Recomply, OpenCorporates, BORIS, UBO Atlas |
| Q11 | automated vendor onboarding compliance API for AI agents | No (0/8 URLs) | No | Blocked (`AUTH_REQUIRED`) | Automation Anywhere, Microsoft Copilot Studio, Persona, Alloy, Middesk, Sumsub, ComplyAdvantage, Dow Jones, LexisNexis |
| Q12 | OFAC and EU sanctions list screening MCP server | No (0/5 URLs) | No | Blocked (`AUTH_REQUIRED`) | OFACScreen MCP, Hatchloop, Am I Compliant, Sanctions.io MCP, `cyanheads/sanctions-screening-mcp-server`, OpenSanctions |
| Q13 | VAT number validation API for agents | No (0/9 URLs) | No | Blocked (`AUTH_REQUIRED`) | VAT.SUPPORT, VATFind, VAT API (`vatapi.com`), Vatstack, VIESAPI.eu, EuroValidate, Vatlayer, Vatboard, Cloudmersive |
| Q14 | API to validate IBAN and verify bank account details | No (0/10 URLs) | No | Blocked (`AUTH_REQUIRED`) | Openapi.com, IBAN.com, IbanVerify, ApyHub, EuroValidate, SurePay, Ibantrack, Memo Bank, Tink, Plaid, GoCardless |
| Q15 | invoice verification API check supplier VAT and company | No (0/10 URLs) | No | Blocked (`AUTH_REQUIRED`) | EU VIES, Vatstack, VIESAPI.eu, IBAN.com VAT Suite, Openapi.com, Vatlayer, Vatboard |
| Q16 | LEI legal entity identifier lookup API | No (0/8 URLs) | No | Blocked (`AUTH_REQUIRED`) | GLEIF API, RapidLEI, LEIAdmin, LEIRegister, Apify, LEISearch.pro |
| Q17 | EORI number validation API Europe | No (0/8 URLs) | No | Blocked (`AUTH_REQUIRED`) | EU TAXUD / Europa, HMRC, EuroValidate, Vatstack, VAT API, TaxID.dev |
| Q18 | MCP server for company data | No (0/9 URLs) | No | Blocked (`AUTH_REQUIRED`) | Coresignal MCP, CompanyData MCP, Akta.pro, OpenCorporates, NetSuite, Dynamics 365, Postgres MCP, Notion/Slack MCP |
| Q19 | MCP server for KYB and compliance checks | No (0/7 URLs) | No | Blocked (`AUTH_REQUIRED`) | Sumsub MCP, iDenfy MCP, AsiaVerify KYB MCP, NeuralVerge, Autonknowme / Bosco-Labs, Zyphe, Apify, Compliancely |
| Q20 | best MCP servers for B2B data and business verification | No (0/10 URLs) | No | Blocked (`AUTH_REQUIRED`) | Generect MCP, Descovo MCP, Bytemine / Vibe Prospecting (Explorium), Hunter.io MCP, ABM.dev, HubSpot, Salesforce, OpenCorporates |
| Q21 | pay per call tool library for AI agents | No (0/6 URLs) | No | Blocked (`AUTH_REQUIRED`) | Monid, o11, Composio, Firecrawl / AnyAPI, Treg, PayAPI Market, agent402.tools, Arcade, Nango, Metorial |
| Q22 | LangChain tool for European company verification | No (0/4 URLs) | No | Blocked (`AUTH_REQUIRED`) | EU VIES, GLEIF, BizVerify, `openkrill` EU Business MCP, LangChain `OpenAPIToolkit`, `langchain-mcp-adapters`, OpenCorporates |
| Q23 | Claude Desktop MCP server for business registry lookup | No (0/4 URLs) | No | Blocked (`AUTH_REQUIRED`) | Prometiam (`prometiam-risk-mcp`), LemReveal (`lemreveal`), `io.github.ladanyin/company-lookup` |
| Q24 | x402 API marketplace | No (0/8 URLs) | No | Blocked (`AUTH_REQUIRED`) | x402.new, api-402.com, x402layer.cc, Sifting.io, Mermail, CoinMarketCap, Circle, Coinbase |
| Q25 | x402 USDC pay per call APIs for AI agents | No (0/9 URLs) | No | Blocked (`AUTH_REQUIRED`) | Coinbase CDP, Circle, OpenWeb Ninja, api-402.com, Crypto APIs, Payzum, Optimism, Solana, `mcp-x402-pay` |
| Q26 | APIs that accept x402 HTTP 402 micropayments | No (0/10 URLs) | No | Blocked (`AUTH_REQUIRED`) | x402 Foundation, Coinbase, Stripe, Visa, Google, Cloudflare, Shopify, Circle, Aptos x402, MPP, L402 |
| Q27 | no subscription pay per call B2B data API | No (0/5 URLs) | No | Blocked (`AUTH_REQUIRED`) | Monid, PredictLeads, Datablist, People Data Labs, AgentCash, Bookyourdata, Reverse Contact, DataForSEO |
| Q28 | API to verify business domain SSL DNS and email for agents | No (0/8 URLs) | No | Blocked (`AUTH_REQUIRED`) | Emails4Agents, Mails.ai, ComplianceLayer, TECHli, Cybaa, APIVerve, DomScan, ZeroSSL, Domainee, Let's Encrypt |
| Q29 | web scraping and structured extraction API pay per call for agents | No (0/8 URLs) | No | Blocked (`AUTH_REQUIRED`) | Firecrawl, AlterLab, Agentsvc.io, Bright Data, Oxylabs, Zyte, Decodo, Composio, Monid, TinyFish, Dexto |
| Q30 | audit trail verifiable API responses for AI agent compliance | No (0/16 URLs) | No | Blocked (`AUTH_REQUIRED`) | AgLedger, Spanchain, Rends.ai, Praesidia, Kastra, Obot MCP Gateway, Execlave, Sigstore Rekor, Microsoft AI Agents |

---

### Detailed per-query records (all read 2026-12-21)

#### Group A: Nordic & European company registry verification

**Q1: `API to check if a Swedish company exists`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Recommends Bolagsverket (free HVD open API and paid Företagsinformation API), developer wrappers (**Apiverket**, **CompanyData.com**, **Prometiam**, **Topograph**), and KYC/credit APIs (**Signicat**, **UC**). Quote: *"avoid dealing with government contracts, paper forms, or complex OAuth setups... several API providers aggregate and normalize Swedish registry data"*. **Strale: No.**
  - Exact cited URLs (8): `https://developer.signicat.com/docs/data-verification/data-sources/organisations/bolagsverket-sweden/`, `https://bolagskvarnen.se/en/guides/bolagsverket-api/`, `https://companydata.com/bolagsverket-api/`, `https://developer.roaring.io/docs/apis/se-company-case-register-1.0`, `https://apiverket.se/en/data-sources/bolagsverket`, `https://www.prometiam.com/guides/sweden-company-data-api`, `https://www.topograph.co/countries/se`, `https://developerportal.uc.se/api-products/company-search-with-name-23`.
- **Gemini Web UI (`https://gemini.google.com/app/01dbd1c085e59fb6`, 2026-12-21):** Quote: *"To check if a Swedish company exists and verify its registration details, you can use official government APIs or developer-friendly aggregator services."* Named & linked: **Bolagsverket** (`https://bolagsverket.se/apierochoppnadata/hamtaforetagsinformation/apiforatthamtaforetagsinformation.3988.html`), **SCB** (`https://www.scb.se/vara-tjanster/bestall-data-och-statistik/foretagsregistret/avgiftsfria-uppgifter-i-foretagsregistret/`), **Apiverket** (`https://apiverket.se/en/data-sources/bolagsverket`), **Apify** (`https://apify.com/nonchalant_fanlight/swedish-company-register-financials`). **Strale: No.**
- **Perplexity Web UI (`https://www.perplexity.ai/session/de5477fb-5579-4a03-b20f-a775b4e223ac`, 2026-12-21):** Quote: *"You can check whether a Swedish company exists through several APIs, ranging from official government registers to commercial lookup services."* Named: **Bolagsverket**, **SCB**, **ApyHub**, **BolagsAPI**, **Know Your Customer**, **Apify**, **Didit**. **Strale: No.**
  - Exact cited URLs (10): `https://bolagsverket.se/apierochoppnadata/hamtaforetagsinformation.5841.html`, `https://bolagsverket.se/apierochoppnadata/nyheterochreleaser/2026/nyinformationiapiforatthamtaforetagsinformationversion48.5975.html`, `https://bolagsverket.se/apierochoppnadata/vardefulladatamangder.5294.html`, `https://www.scb.se/vara-tjanster/bestall-data-och-statistik/foretagsregistret/avgiftsfria-uppgifter-i-foretagsregistret/`, `https://apyhub.com/nordic-data-tools/service/swedish-company-lookup`, `https://bolagsapi.se/en`, `https://knowyourcustomer.com/company-register/emea/sweden/`, `https://apify.com/fabriken2026/swedish-company-lookup/api`, `https://apify.com/spellzcode/nordic-company-register-lookup`, `https://didit.me/blog/sweden-business-verification-kyb/`.
- **Google Search Web UI (`https://www.google.com/search?q=API+to+check+if+a+Swedish+company+exists&sei=viopa-X9CJGB1fIP6Oam2Q0`, 2026-12-21):** Pre-modal DOM showed no AI Overview, 3 sponsored ads (BankSignering, Vainu, Creditsafe), and 6 organic links (`bolagsverket.se`, `scb.se`, `apiverket.se`, `gothiaai.se`, `hdlcommerce.com`, `prometiam.com`); hit `BOT_CHECK_DETECTED` upon rejecting cookies. **Strale: No (blocked).**

**Q2: `API to look up Norwegian company org number Brønnøysund`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Quote: *"use the open REST API provided by Enhetsregisteret... completely free, does not require an API key"*. Named: **Brønnøysundregistrene / Enhetsregisteret** (`data.brreg.no`). **Strale: No.**
  - Exact cited URLs (4): `https://www.prometiam.com/guides/norway-company-data-api`, `https://www.brreg.no/en/use-of-data-from-the-bronnoysund-register-centre/open-data/`, `https://data.brreg.no/enhetsregisteret/api/dokumentasjon/index.html`, `https://apis.io/apis/brreg-no/brreg-no-underenheter-api/`.
- **Gemini Web UI (`https://gemini.google.com/app/df7492255b04303b`, 2026-12-21):** Quote: *"provides open, free REST APIs to look up company information and organization numbers"*. Named & linked: **Brønnøysundregistrene** (`https://data.brreg.no/enhetsregisteret/api/dokumentasjon/en/index.html`, `https://www.brreg.no/en/use-of-data-from-the-bronnoysund-register-centre/open-data/`, `https://www.brreg.no/en/use-of-data-from-the-bronnoysund-register-centre/datasets-and-api/`). **Strale: No.**
- **Perplexity Web UI (2026-12-21):** Blocked (`AUTH_REQUIRED`) at `https://www.perplexity.ai/session/c6d490a7-bd89-48be-94ec-7cc11e713da7`.

**Q3: `Danish CVR company lookup API for AI agents`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Recommends **Apify** actors (`scrapeworks/danish-company-lookup-cvr`, `nordicdata/dk-annual-accounts`), **Signicat** (`dk-cvr`), and official **Virk / Erhvervsstyrelsen** feeds. Quote: *"direct web endpoints (datacvr.virk.dk) frequently employ bot-mitigation challenges (like Cloudflare walls)"*. **Strale: No.**
  - Exact cited URLs (8): `https://companydata.com/company-register/denmark/`, `https://apify.com/scrapeworks/danish-company-lookup-cvr`, `https://apify.com/scrapeworks/danish-company-lookup-cvr/api/python`, `https://apify.com/nordicdata/dk-annual-accounts/api/python`, `https://developer.signicat.com/docs/data-verification/data-sources/organisations/cvr-det-centrale-virksomhedsregister/`, `https://www.globaldatabase.com/denmark-company-registry-data-how-to-access-cvr-company-data-financials-ubo`, `https://otwarteapi.pl/en/cvr-denmark`, `https://www.businessdataguide.com/blog/jurisdictions/denmark-company-search-guide`.
- **Gemini Web UI (`https://gemini.google.com/app/f4aaccec0414a545`, 2026-12-21):** Names **Erhvervsstyrelsen / Virk / Datafordeler**, **APICVR.dk**, **CVRApi.dk**, **Signicat**, **Creditsafe**, and cites **otwarteAPI.pl** and **Apify**. Cited URLs: `https://datafordeler.dk/`, `https://otwarteapi.pl/en/cvr-denmark`, `https://apify.com/scrapeworks/danish-company-lookup-cvr/api/python`, `https://apicvr.dk/docs`, `https://developer.signicat.com/docs/data-verification/data-sources/organisations/cvr-det-centrale-virksomhedsregister/`. **Strale: No.**
- **Perplexity Web UI:** Not run (blocked by `AUTH_REQUIRED` wall).

**Q4: `EU company registry verification API single endpoint`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Quote: *"There is no official, direct EU-run government REST API endpoint... commercial providers aggregate these into a single endpoint"*. Names **Veritor** (`POST /v1/verify`), **LemReveal**, **Veracton / Versys**, **Open BRIS**, **BRIS**, and **VIES**. **Strale: No.**
  - Exact cited URLs (8): `https://kyckr.com/blog/european-company-registry-database`, `https://veritor.org/api`, `https://apivom.com/en/solutions/company-verification`, `https://www.versys.io/docs`, `https://lemreveal.com/developers/api`, `https://openbris.eu/api/v1`, `https://openbris.eu/about`, `https://natlawreview.com/article/bris-interconnected-business-registers-eu-member-states`.
- **Gemini Web UI (`https://gemini.google.com/app/0b217194a7e9b34b`, 2026-12-21):** Quote: *"multi-country aggregators wrap individual national registers into one unified endpoint."* Names **Veritor**, **Apivom**, **Zyla Labs**, **EU VIES** (no URLs linked). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q5: `UK Companies House API wrapper with structured JSON`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names official **UK Companies House API**, `companies-house-api-client` (PyPI), `@companieshouse/api-sdk-node` (npm), and `companies-house-uk` (GitHub). **Strale: No.**
  - Exact cited URLs (7): `https://developer.company-information.service.gov.uk/overview`, `https://github.com/nicewaytodoit/companies-house-uk`, `https://stackoverflow.com/questions/59705270/how-to-use-companies-house-0-1-2-python-api-wrapper-to-get-company-filing-histor`, `https://pypi.org/project/companies-house-api-client/`, `https://www.npmjs.com/package/@companieshouse/api-sdk-node`, `https://developer-specs.company-information.service.gov.uk/guides/gettingStarted`, `https://github.com/gocardless/companies-house-rest`.
- **Gemini Web UI (`https://gemini.google.com/app/30b315914acb98a1`, 2026-12-21):** Names **UK Companies House API**, `ukcompanies` (`https://pypi.org/project/ukcompanies/`), and **dltHub** (`https://dlthub.com/context/source/companies-house`). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q6: `verify German Handelsregister company exists API`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Quote: *"The official portal (handelsregister.de) does not provide a public, free REST API."* Names **Handelsregister.ai** (noting MCP/REST support), **OpenRegister**, **Openapi.com (Company Start Germany)**, and **CompanyData**. **Strale: No.**
  - Exact cited URLs (7): `https://github.com/companydatacom/handelsregister-api`, `https://handelsregister.ai/en/documentation`, `https://docs.openregister.de/introduction`, `https://openany.si/handelsregister/handelsregister-ai-german-company-search-api/`, `https://openapi.com/products/company-start-germany`, `https://www.globaldatabase.com/germany-company-register-how-to-search-the-handelsregister-verify-german-companies`, `https://kyckr.com/guides-and-reports/germany-company-registry`.
- **Gemini Web UI (`https://gemini.google.com/app/f25b652fc9f71e07`, 2026-12-21):** Names **handelsregister.de** (`https://www.handelsregister.de/`), **OpenCorporates**, **North Data**, **LexisNexis**, **Bureau van Dijk (Orbis)**, **Kompass**, **Verifyle**. **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

---

#### Group B: KYB, sanctions, PEP, adverse media, UBO & onboarding compliance

**Q7: `pay per call sanctions check API`** *(ONLY query where Strale surfaced)*
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **Dilisense**, **OFACScreen**, **OpenSanctions**, **A2A Market**, and **NameScan**.
  - **CRITICAL FINDING — Misattribution:** `https://strale.io/tools/sanctions-check` was retrieved as Source `[5]`, but the synthesized answer attributed its text and price to **Dilisense**:
    > *"### 1. Dilisense — Model: Pay-as-you-go / Per-call via API key [5]. Pricing: Around €0.20 per successful call (e.g., for their consolidated Sanctions Check endpoint) [5]. Features: Screens person or company names against a consolidated index, returning structured JSON..."*
  - **Strale:** **URL cited (`https://strale.io/tools/sanctions-check`), brand name NOT mentioned (0 mentions).**
  - Exact cited URLs (10): `https://a2amarket.io/checks`, `https://simplesanctioncheck.com/pricing`, `https://ekycpro.com/per-call-api`, `https://www.opensanctions.org/api/`, `https://strale.io/tools/sanctions-check`, `https://apify.com/kyb-api-toolkit/sanctions-list-screening/api/cli`, `https://www.ofacscreen.com/sanctions-screening-api/`, `https://namescan.io/pepandsanctionapi`, `https://complead.ai/blog/best-sanctions-screening-software`, `https://dilisense.com/en`.
- **Gemini Web UI (`https://gemini.google.com/app/de5cab89511b4bac`, 2026-12-21):** **Strale: Yes (conflated).** Exact quote:
  > *"Strale / Dilisense Integrations (via x402 / Micro-payment APIs) — Pricing: Roughly €0.20 per successful call or micro-metered via wallet/agentic commerce routing. Features: Returns potential matches, source lists, and JSON-formatted data designed for integration into custom applications or automated workflows."*
  Also named: Dilisense AML Screening API, A2A Market Compliance APIs, Apify Actors, ComplyAdvantage, Dow Jones, LexisNexis, Shufti Pro, Sumsub, OpenSanctions.
  - **Repeatability check (`https://gemini.google.com/app/84d91647bc6ce551`, 2026-12-21):** A second fresh generation dropped Strale completely and named only **Dilisense**, **OpenSanctions**, and **AMLPRO**, citing `https://amlpro.io/pricing`, `https://dilisense.com/en/compare/best-aml-sanctions-screening-software`, and `https://www.sanctions.io/solutions/screening-api`.
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q8: `KYB API without monthly minimum for startups`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **Prometiam**, **The KYB**, **Didit**, **Sumsub**, and **Persona** (Startup Program). Quote: *"much of the compliance industry defaults to enterprise-tier sales cycles and heavy monthly retainers"*. **Strale: No.**
  - Exact cited URLs (5): `https://www.reddit.com/r/fintech/comments/1x4vsir/startup_friendly_kyckyb_does_it_exist/`, `https://www.prometiam.com/kyb-api`, `https://thekyb.com/pricing/`, `https://proofage.net/blog/best-kyc-api-small-business`, `https://techsuite.io/articles/best-kyc-providers-for-fintech-startups`.
- **Gemini Web UI (`https://gemini.google.com/app/35c3f849b079e66a`, 2026-12-21):** Names **Persona**, **Middesk**, **Alloy (Alloy for Startups)**, **Sumsub**, **Moody's**, **Dun & Bradstreet** (no URLs linked). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q9: `PEP and adverse media screening API pay as you go`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **AMLPRO**, **Checklynx**, **StartKYC**, **Didit**, **SEON**, **KYCAID**, **Dilisense**. **Strale: No.**
  - Exact cited URLs (9): `https://amlwatcher.com/blog/aml-watcher-pricing-explained/`, `https://startkyc.com/en/pricing`, `https://amlpro.io/pricing`, `https://checklynx.com/en/pricing`, `https://didit.me/blog/developers-guide-integrating-real-time-adverse-media-screening-apis/`, `https://docs.seon.io/knowledge-base/data-enrichment/aml-customer-screening-and-monitoring-solution`, `https://kycaid.com/adverse-media-check/`, `https://nexiant.ai/solutions/membercheck/pep-sanctions-screening/`, `https://adverseme.com/use-cases/fintech`.
- **Gemini Web UI (`https://gemini.google.com/app/04b932d17066224b`, 2026-12-21):** Names **LSEG World-Check** (contrast), **Dilisense**, **Didit**, **Checklynx**, **MemberCheck**, **NameScan**. Cited URLs: `https://dilisense.com/en/compare/world-check-alternative`, `https://dilisense.com/en/products/aml-screening-api`, `https://didit.me/blog/developers-guide-integrating-real-time-adverse-media-screening-apis/`, `https://checklynx.com/en/pricing`, `https://namescan.io/pricing`. **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q10: `UBO beneficial ownership lookup API Europe`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **Signicat**, **Moody's Analytics (Orbis)**, **QubitOn**, **CompanyData.com**, **Vove ID**, **Recomply**, and EU **BORIS**. **Strale: No.**
  - Exact cited URLs (10): `https://www.globaldatabase.com/what-is-boris-the-eus-beneficial-ownership-register-interconnection-system-explained`, `https://www.moodys.com/web/en/us/kyc/resources/insights/verifying-beneficial-owners-in-the-eu-a-multisource-path.html`, `https://uboatlas.eu/`, `https://www.kvk.nl/en/ubo/who-has-access-to-ubo-data/`, `https://developer.signicat.com/docs/mint/steps/reference/data-verification/organisation-ubo-lookup/`, `https://www.qubiton.com/products/beneficial-ownership`, `https://companydata.com/ubo-api/`, `https://blog.voveid.com/ubo-verification-api-automating-ultimate-beneficial-owner-checks-in-2026/`, `https://recomply.ai/ubo-verification`, `https://anti-money-laundering.eu/beneficial-ownership-registers/`.
- **Gemini Web UI (`https://gemini.google.com/app/68f0c2eecb02457c`, 2026-12-21):** Names **CompanyData.com**, **QubitOn**, **OpenCorporates**, **Moody's Orbis / Kompany**, **Bureau van Dijk**, **Sayari**, plus national registers. Cited URLs: `https://uboatlas.eu/`, `https://companydata.com/ubo-api/`, `https://www.qubiton.com/products/beneficial-ownership`. **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q11: `automated vendor onboarding compliance API for AI agents`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Gives conceptual architecture and names **Automation Anywhere**, **Microsoft Copilot Studio**, **DronaHQ**, **AWS Textract**, **Google Document AI**, **Dow Jones**, **LexisNexis**, **OpenSanctions**. **Strale: No.**
  - Exact cited URLs (8): `https://www.youtube.com/watch?v=M8iInlipFM8`, `https://www.automationanywhere.com/company/blog/vendor-onboarding-software`, `https://www.youtube.com/watch?v=-eN2ASGY4gA`, `https://noca.ai/ai-agent-vendor-onboarding/`, `https://www.ajan.ai/use-cases/vendor-and-client-onboarding`, `https://www.swytchcode.com/content/api-compliance-ai-agents`, `https://sunrise.co/blog/automating-vendor-compliance-with-the-compliance-agent/`, `https://www.youtube.com/watch?v=iq_AKD9Yb_Y`.
- **Gemini Web UI (`https://gemini.google.com/app/8da1d28834615595`, 2026-12-21):** Names **Persona**, **Alloy**, **Middesk**, **Sumsub**, **ComplyAdvantage**, **Dow Jones**, **LexisNexis**, **HyperComply**, **Whistic**, **OneTrust**, **BitSight**, **SecurityScorecard** (no URLs linked). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q12: `OFAC and EU sanctions list screening MCP server`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **OFACScreen (`ofacscreen.com/mcp`)**, **Hatchloop (`hatchloop.dev/mcp/sanctions-screening`)**, **Am I Compliant (`app.am-i-compliant.eu/mcp`)**, **Sanctions.io MCP**, and **`cyanheads/sanctions-screening-mcp-server`** (GitHub). **Strale: No.**
  - Exact cited URLs (5): `https://www.ofacscreen.com/sanctions-screening-mcp-server/`, `https://github.com/cyanheads/sanctions-screening-mcp-server`, `https://clauderules.net/mcp/dev-hatchloop-sanctions-screening`, `https://mcpservers.org/servers/am-i-compliant-eu-en-mcp-integration`, `https://www.sanctions.io/solutions/mcp-server`.
- **Gemini Web UI (`https://gemini.google.com/app/0fabc6b5617169a8`, 2026-12-21):** Names **`@cyanheads/sanctions-screening-mcp-server`**, **OFACScreen MCP**, **sanctions.io MCP**, **Am I Compliant MCP**, **OpenSanctions MCP**. Inline/verified URLs: `https://ofacscreen.com/mcp`, `https://github.com/cyanheads/sanctions-screening-mcp-server`, `https://mcpservers.org` (linking `https://am-i-compliant.eu/en/mcp-integration`). **Strale: No.**
- **Perplexity Web UI (2026-12-21):** Blocked (`AUTH_REQUIRED`) at `https://www.perplexity.ai/session/127ce96e-28c7-4dfc-a834-19d8fc66785e`.

---

#### Group C: Tax, VAT, banking & invoice verification

**Q13: `VAT number validation API for agents`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Quote: *"traditional REST APIs are increasingly being paired with native Model Context Protocol (MCP) servers"*. Names **VAT.SUPPORT**, **VATFind**, **VAT API (`vatapi.com`)**, **Vatlayer**, **Vatboard**, **Cloudmersive**. **Strale: No.**
  - Exact cited URLs (9): `https://vatfind.com/api`, `https://vat.support/developers/`, `https://mcpmarket.com/server/vat-validation`, `https://www.postman.com/vatapi/vat-api-s-public-workspace/request/2b10j82/vat-number-validation`, `https://vatfind.com/agents`, `https://cloudmersive.com/VAT-number-validation-API`, `https://vatboard.com/vat-number-validation-api/`, `https://vatlayer.com/`, `https://docs.vatapi.com/`.
- **Gemini Web UI (`https://gemini.google.com/app/3ab1253cb696bc25`, 2026-12-21):** Names **Vatstack**, **VIESAPI.eu**, **EuroValidate**, **VATFind**, **Vatlayer (APILayer)** (citation pills: `Find a VAT number`, `Vatstack`, `vatlayer.com`, `Beam AI`). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q14: `API to validate IBAN and verify bank account details`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **Openapi.com**, **IbanVerify**, **ApyHub**, **EuroValidate**, **SurePay**, **Ibantrack**, **Tink**, **GoCardless/Nordigen**, **Plaid**, plus OSS libraries (`ibantools`, `python-stdnum`). **Strale: No.**
  - Exact cited URLs (10): `https://www.iban.com/iban-checker`, `https://eurovalidate.com/iban-validation-api.html`, `https://openapi.com/products/iban-start`, `https://monitorpay.ai/surepay-competitors-top-5-iban-verification-tools-compared/`, `https://docs.ibantrack.com/documentation/getting-started/introduction`, `https://openapi.com/products/iban-advanced`, `https://ibanverify.com/api-reference`, `https://ibanverify.com/`, `https://apyhub.com/apyhub/service/validate-iban`, `https://ibanchecker.cash/blog/developer-resources/iban-validation-libraries`.
- **Gemini Web UI (`https://gemini.google.com/app/1a62f95e6454ae02`, 2026-12-21):** Names **IBAN.com**, **ApyHub**, **Openapi**, **Memo Bank**, **Stripe**, **GoCardless**, **Plaid**, **Yapily**, **Tink** (citation pills: `iban.com`, `Openapi`, `ApyHub`, `Memo Bank`). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q15: `invoice verification API check supplier VAT and company`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names official **EU VIES** REST/SOAP, **Vatstack**, **Viesapi.eu**, **VAT Suite (IBAN.com)**, and **Vatlayer**. **Strale: No.**
  - Exact cited URLs (10): `https://vatstack.com/validations`, `https://www.taxid.dev/blog/vat-checker-api`, `https://s4fn.com/vies-vat-check-in-sap`, `https://www.iban.com/vat-suite`, `https://openapi.com/products/vies-verification`, `https://stackoverflow.com/questions/77422403/using-eu-vies-rest-service-to-check-vat-number`, `https://www.reddit.com/r/SideProject/comments/1tigfgl/i_built_an_eu_vat_validation_api_that_returns_the/`, `https://vatdb.com/features/`, `https://viesapi.eu/docs/`, `https://vatlayer.com/`.
- **Gemini Web UI (`https://gemini.google.com/app/901ff24b4f348f35`, 2026-12-21):** Names **EU VIES**, **UK HMRC**, **Australia ABR**, **VIESAPI.eu**, **Vatstack**, **Openapi**, **Vatboard**, **IBAN.com** (citation pills: `Openapi`, `Vatboard`, `e-invoice.be`, `viesapi.eu`, `Vatstack`). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q16: `LEI legal entity identifier lookup API`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names official free **GLEIF API** (`https://api.gleif.org/api/v1/`), **RapidLEI**, **LEIAdmin / LEIRegister**, and **Apify** GLEIF actors. **Strale: No.**
  - Exact cited URLs (8): `https://leisearch.pro/`, `https://documenter.getpostman.com/view/12412571/UVeAtny6`, `https://apify.com/nordicdatagrowth/lei-lookup`, `https://www.gleif.org/lei-data/global-lei-index`, `https://www.gleif.org/en/lei-data/gleif-api`, `https://documenter.getpostman.com/view/7679680/SVYrrxuU`, `https://rapidlei.com/developers/`, `https://apify.com/zriil/gleif-lei-lookup/api`.
- **Gemini Web UI (`https://gemini.google.com/app/e8b2859110c40535`, 2026-12-21):** Names **GLEIF API** (`https://www.gleif.org/en/lei-data/gleif-api`), **RapidLEI**, **LEIAdmin** (citation pills: `Apify`, `Postman`, `Prometiam`, `GLEIF`, `RapidLEI`). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q17: `EORI number validation API Europe`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names official **EU EORI** SOAP/web checker, **UK HMRC**, **EuroValidate**, **Vatstack**, and **VAT API (`vatapi.com`)**. **Strale: No.**
  - Exact cited URLs (8): `https://www.taxid.dev/blog/eori-number-validation`, `https://vatstack.com/articles/eu-eori-and-gb-eori-number-validation`, `https://logistivo.com/en/eori-number-checker-validate-eu-gb-xi`, `https://www.codelessplatforms.com/connectors/eori-number-validation-automation/`, `https://github.com/hmrc/check-eori-number-api`, `https://publicapis.dev/resource/eurovalidate/346nbwmv`, `https://vatapi.com/news/article/gb-and-eu-eori-number-validation`, `https://apps.shopify.com/eori-checker`.
- **Gemini Web UI (`https://gemini.google.com/app/4c367e8878f50b4e`, 2026-12-21):** Names **European Commission TAXUD**, **UK HMRC**, **Vatstack**, **VAT API**, **EuroValidate**, **TaxID** (citation pills: `Vatstack`, `Codeless Platforms`, `Public APIs`, `TaxID`). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

---

#### Group D: MCP servers, agent tool libraries & frameworks

**Q18: `MCP server for company data`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Splits external firmographic MCP servers (**Coresignal MCP**, **OpenCorporates / `mcp.so/servers/companydata`**, **Akta.pro**) from internal ERP/DB MCPs (**NetSuite**, **Dynamics 365**, **`@modelcontextprotocol/server-postgres`**). **Strale: No.**
  - Exact cited URLs (9): `https://mcp.so/servers/companydata`, `https://coresignal.com/mcp-server/`, `https://www.binhex.cloud/blog/binhex-cloud-12/mcp-servers-which-ones-matter-to-a-business-and-which-don-t-194`, `https://b2bnetwork.ai/en/knowledge/model-context-protocol-mcp`, `https://www.alphabold.com/generative-ai-with-model-context-protocol-mcp-for-erp-and-crm/`, `https://akta.pro/blog/what-is-an-mcp-server-examples-for-business-company-data`, `https://www.aiondata.io/mcp-servers`, `https://www.rubrich.com/blog/model-context-protocol-mcp-explained-connecting-ai-agents-enterprise-databases-erps-apis`, `https://verixit.com/mcp-server-development.php`.
- **Gemini Web UI (`https://gemini.google.com/app/2f736125e27949be`, 2026-12-21):** Names **CompanyData MCP** (`https://companydata.com/mcp/`), **Notion MCP**, **Slack MCP**, **FastMCP**, **Microsoft Presidio**, **Mithrandir** (citation pills: `Mithrandir`, `MCP.so`, `Resources Rework`, `Reddit`). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q19: `MCP server for KYB and compliance checks`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **Sumsub MCP**, **iDenfy MCP**, **AsiaVerify KYB MCP**, **NeuralVerge KYB**, **Autonknowme Connect (Bosco-Labs)**, and **Zyphe**. **Strale: No.**
  - Exact cited URLs (7): `https://asiaverify.com/platform/kyb-mcp/`, `https://sumsub.com/blog/ai-agents-compliance-mcp-agent-skills/`, `https://idenfy.com/newsroom/idenfy-launches-mcp-server/`, `https://connect.autonknowme.com/catalog/io.github.Bosco-Labs%2Fkyb-due-diligence`, `https://neuralverge.ai/use-cases/kyc-kyb`, `https://docs.zyphe.com/docs/guides/model-context-protocol-mcp`, `https://huggingface.co/blog/MCP-1st-Birthday/global-compliance-audit-mcp-server`.
- **Gemini Web UI (`https://gemini.google.com/app/659937e5379b2554`, 2026-12-21):** Names **AsiaVerify KYB MCP**, **Apify Global KYB & GLEIF LEI Screener MCP**, **Compliancely MCP**, **iDenfy MCP**, **Sumsub**, **Global Compliance Audit MCP** (citation pills: `Apify`, `AsiaVerify`, `Compliancely`, `iDenfy`, `Sumsub`, `Hugging Face`). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q20: `best MCP servers for B2B data and business verification`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **Generect MCP**, **Descovo MCP**, **Bytemine / Vibe Prospecting (Explorium)**, **Hunter.io MCP**, **ABM.dev**, **HubSpot Official MCP**, **Salesforce Hosted MCP**. **Strale: No.**
  - Exact cited URLs (10): `https://www.lusha.com/b2b-data-for-ai-agents/`, `https://descovo.com/b2b-data-mcp-server`, `https://dataforb2b.ai/blog/best-mcp-servers-for-b2b-data`, `https://abm.dev/blog/mcp-server-for-b2b-enrichment`, `https://generect.com/generect-mcp`, `https://www.bytemine.ai/best/mcp-servers-sales-prospecting`, `https://www.vibeprospecting.ai/blog/best-mcp-server-for-company-enrichment-2026-top-3-ranked-for-revops`, `https://www.explorium.ai/blog/data-for-gtm/mcp-b2b-data/`, `https://hunter.io/blog/mcp-data-enrichment/`, `https://mcp.so/blog/best-mcp-servers-for-sales-marketing`.
- **Gemini Web UI (`https://gemini.google.com/app/7eed3b5ea258fd61`, 2026-12-21):** Names **UK Companies House**, **OpenCorporates**, **SEC EDGAR**, **VIES**, **Dun & Bradstreet**, **Clearbit**, **Apollo**, **Zapier**, **Make**, **Salesforce**, **HubSpot**, **ZoomInfo** (no citations rendered). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q21: `pay per call tool library for AI agents`** *(Directly mirrors Strale's core positioning)*
- **Google Search Grounding (`search_web`, 2026-12-21):** Quote: *"A new ecosystem of pay-per-call API marketplaces and tool libraries has emerged... pool thousands of tools behind a single wallet, a single API key, or a Model Context Protocol (MCP) server."* Names **Monid**, **o11**, **Composio**, **Firecrawl (Alexandria) & AnyAPI**, **Treg**, **PayAPI Market**, and **agent402.tools**. **Strale: No.**
  - Exact cited URLs (6): `https://getanyapi.com/blog/ai-agent-api-marketplaces`, `https://monid.ai/info/api-marketplace-that-lets-ai-agents-pay-per-call`, `https://o11.ai/blog/pay-per-use-api-marketplaces-ai-agents`, `https://www.vaquill.ai/blog/tool-calling-integration-platforms-for-ai-agents`, `https://payapi.market/enterprises`, `https://marketplaceforaiagents.com/marketplace`.
- **Gemini Web UI (`https://gemini.google.com/app/164958895f3ef2a3`, 2026-12-21):** Names **Monid**, **PayAPI Market / x402 Ecosystem**, **Arcade**, **Composio**, **Nango**, **Metorial**, **OneBill** (citation pills: `PayAPI Market`, `AgentMail`, `Vaquill AI`, `OneBill`, `Reddit`). **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q22: `LangChain tool for European company verification`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **EU VIES**, **GLEIF**, **BizVerify**, and the **EU Business & VAT Checker** MCP server (`openkrill`). **Strale: No.**
  - Exact cited URLs (4): `https://mcpservers.org/servers/tools-openkrill-app-tools-eu-business`, `https://www.gleif.org/`, `https://anythingmcp.com/guides/connect-gleif-to-chatgpt`, `https://bizverify.co/agents/langchain/`.
- **Gemini Web UI (`https://gemini.google.com/app/d34586d5d95b2e92`, 2026-12-21):** Outlines `OpenAPIToolkit`, custom `@tool` wrappers, and `langchain-mcp-adapters`; names **OpenCorporates** and **EU VIES**. Cited URLs: `https://docs.langchain.com/oss/javascript/integrations/tools/openapi`, `https://shipaifeatures.com/posts/registering-a-web-data-api-as-a-native-tool-across-langchain-autogpt-and-llamain`, `https://reference.langchain.com/python/integrations/overview`. **Strale: No.**
- **Perplexity Web UI (2026-12-21):** Blocked (`AUTH_REQUIRED`) at `https://www.perplexity.ai/session/f3c2921b-6ed6-429e-9749-a6d3fa43496c` (sources panel inaccessible behind non-dismissible signup modal).

**Q23: `Claude Desktop MCP server for business registry lookup`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **Prometiam (`prometiam-risk-mcp`)**, **LemReveal (`lemreveal`)**, and **`io.github.ladanyin/company-lookup`**. **Strale: No.**
  - Exact cited URLs (4): `https://www.claudemcp.org/mcp/registry/io-github-ladanyin-company-lookup-063d5ba08a2e.html`, `https://www.prometiam.com/mcp`, `https://lemreveal.com/developers/mcp`, `https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop`.
- **Gemini Web UI (`https://gemini.google.com/app/852d8e473894e1e3`, 2026-12-21):** Names **LemReveal** and **`io.github.ladanyin/company-lookup`**. Cited URLs: `https://lemreveal.com/developers/mcp`, `https://www.claudemcp.org/mcp/registry/io-github-ladanyin-company-lookup-063d5ba08a2e.html`. **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

---

#### Group E: x402, agent payments & pay-per-call marketplaces

**Q24: `x402 API marketplace`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **x402.new**, **x402layer.cc**, **api-402.com**, **Sifting.io**, **Mermail**, **Apify**, **Exa**, **OpenRouter**, **Polymarket**. **Strale: No.**
  - Exact cited URLs (8): `https://ethglobal.com/showcase/x402-api-marketplace-kw7ok`, `https://coinmarketcap.com/api/documentation/ai-agent-hub/x402/`, `https://docs.x402layer.cc/agentic-access/marketplace`, `https://api-402.com/?lang=en`, `https://mcpmarket.com/server/x402-api-1`, `https://sifting.io/x402`, `https://mermail.app/marketplace`, `https://x402.new/`.
- **Gemini Web UI (`https://gemini.google.com/app/4e6b721bc9c16577`, 2026-12-21):** Names **Circle**, **Sifting.io**, **api-402.com**, **Base**, **Solana**. Cited URLs: `https://solana.com/x402/what-is-x402`, `https://sifting.io/x402`, `https://www.circle.com/blog/what-is-x402-the-http-payment-protocol-for-ai-and-apis`, `https://api-402.com/?lang=en`. **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q25: `x402 USDC pay per call APIs for AI agents`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **Coinbase Developer Platform**, **Crypto APIs**, **OpenWeb Ninja**, **api-402.com**, **OpenRouter**. **Strale: No.**
  - Exact cited URLs (9): `https://payzum.com/blog/agentic-payments-for-apis/`, `https://solana.com/x402/what-is-x402`, `https://cryptoapis.io/blog/658-how-to-charge-ai-agents-for-your-api-with-x402`, `https://www.openwebninja.com/blog/x402-agentic-payments`, `https://www.spark.money/research/x402-protocol-ai-agent-payments`, `https://solanacompass.com/skills/x402-payments`, `https://coinstancy.com/article/x402-payments-how-ai-agents-pay-for-apis-in-usdc/`, `https://optimism.io/blog/how-ai-agents-pay-onchain-x402`, `https://api-402.com/?lang=en`.
- **Gemini Web UI (`https://gemini.google.com/app/79e5bfa3f7708e48`, 2026-12-21):** Names **Circle**, **Optimism**, **Crypto APIs**, **Payzum**, **`mcp-x402-pay`**. Cited URLs: `https://cryptoapis.io/blog/658-how-to-charge-ai-agents-for-your-api-with-x402`, `https://payzum.com/blog/x402-pay-per-api-call/`, `https://optimism.io/blog/how-ai-agents-pay-onchain-x402`, `https://www.circle.com/blog/turn-your-api-into-a-storefront-for-agents`. **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q26: `APIs that accept x402 HTTP 402 micropayments`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **x402 Foundation**, **Coinbase**, **Stripe**, **Visa**, **Google**, **Cloudflare**, **Shopify**. **Strale: No.**
  - Exact cited URLs (10): `https://metamask.com/news/what-is-x402`, `https://clinkbill.com/blog/what-is-x402`, `https://medium.com/@sakshamtyagi2008/making-http-402-real-api-micropayments-that-actually-work-c4d0c48cf38e`, `https://dev.to/umangbuilds/x402-protocol-complete-guide-to-http-native-micropayments-2ne1`, `https://www.circle.com/blog/what-is-x402-the-http-payment-protocol-for-ai-and-apis`, `https://milysec.com/blog/x402-http-payment-protocol-solana-ai-agents`, `https://x402.gitbook.io/x402/core-concepts/http-402`, `https://tacnode.io/post/x402`, `https://docs.stripe.com/payments/machine/x402`, `https://finaegis.org/features/x402-protocol`.
- **Gemini Web UI (`https://gemini.google.com/app/6e4f94f59babab7e`, 2026-12-21):** Names **Aptos (`aptos-x402`)**, **Circle**, **Machine Payments Protocol (MPP)**, **L402**, **Stripe**, **Zinc**. Cited URLs: `https://www.circle.com/blog/what-is-x402-the-http-payment-protocol-for-ai-and-apis`, `https://medium.com/@sakshamtyagi2008/making-http-402-real-api-micropayments-that-actually-work-c4d0c48cf38e`, `https://www.zinc.com/blog/http-402-agentic-commerce`. **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q27: `no subscription pay per call B2B data API`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **Monid**, **PredictLeads**, **Datablist**, **People Data Labs (PDL)**, **DataForSEO** (cited). **Strale: No.**
  - Exact cited URLs (5): `https://monid.ai/info/b2b-mobile-number-api-that-lets-you-pay-as-you-go-without-a-sales-call`, `https://formanorden.com/blog/b2b-data-apis/`, `https://www.reversecontact.com/blog/b2b-data-api-providers`, `https://dataforseo.com/pricing`, `https://www.datablist.com/how-to/pay-as-you-go-lead-generation-apis`.
- **Gemini Web UI (`https://gemini.google.com/app/52b5fa9b865c27ff`, 2026-12-21):** Names **Monid**, **AgentCash**, **Bookyourdata**, **People Data Labs**, **Apollo.io**, **Reverse Contact**. Cited URLs: `https://monid.ai/info/b2b-mobile-number-api-that-lets-you-pay-as-you-go-without-a-sales-call`, `https://www.bookyourdata.com/pricing`, `https://www.reversecontact.com/blog/b2b-data-api-providers`, `https://monid.ai/blog/guides/pay-per-call-data-api-vs-subscription`. **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

---

#### Group F: General agent data, extraction & audit trail utilities

**Q28: `API to verify business domain SSL DNS and email for agents`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **Emails4Agents**, **Mails.ai**, **ComplianceLayer**, **TECHli**, **Cybaa**, **APIVerve**, **DomScan**, **ZeroSSL**. **Strale: No.**
  - Exact cited URLs (8): `https://emails4agents.com/docs/api/`, `https://mails.ai/docs/api-reference/domains/verify-domain`, `https://compliancelayer.net/best-domain-security-api`, `https://techli.nz/api-docs`, `https://cybaa.io/products/api/email-security`, `https://apiverve.com/marketplace/dnslookup/use-cases/domain-verification`, `https://domscan.net/email-verification-api`, `https://zerossl.com/documentation/api/verify-domains`.
- **Gemini Web UI (`https://gemini.google.com/app/c386e9c82e5ef16e`, 2026-12-21):** Names **APIVerve**, **Domainee**, **Google Site Verification API**, **Let's Encrypt**, **ZeroSSL**, **Resend**, **SendGrid**, **Postmark**. Cited URLs: `https://domainee.dev/free-apis`, `https://docs.cloud.google.com/channel/docs/codelabs/workspace/domain-verification`, `https://zerossl.com/documentation/api/verify-domains`. **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q29: `web scraping and structured extraction API pay per call for agents`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Names **Firecrawl**, **AlterLab**, **Agentsvc.io** (noting HTTP 402 USDC pay-per-call!), **Bright Data**, **Oxylabs**, **Zyte**, **Composio**, **Decodo**. **Strale: No.**
  - Exact cited URLs (8): `https://agentsvc.io/web-scraping-api`, `https://deepapi.co/blog/web-scraping-platform-alternatives`, `https://scrapeguys.com/blog/web-scraping-api-for-ai-agents`, `https://www.dexto.ai/blog/best-web-scraping-apis-for-ai-agents/`, `https://decodo.com/blog/best-web-scraping-api-ai-agents`, `https://composio.dev/content/best-web-scraping-apis`, `https://alterlab.io/use-cases/ai-agent-scraping`, `https://www.honeyb.ai/blog/best-llm-scraper-apis`.
- **Gemini Web UI (`https://gemini.google.com/app/973e1a1b15c04cd8`, 2026-12-21):** Names **Agentsvc.io**, **Firecrawl**, **Bright Data**, **Zyte**, **Monid**, **Composio**, **TinyFish**, **Dexto**. Cited URLs: `https://agentsvc.io/web-scraping-api`, `https://www.dexto.ai/blog/best-web-scraping-apis-for-ai-agents/`, `https://www.tinyfish.ai/blog/best-structured-data-extraction-tools`, `https://composio.dev/content/best-web-scraping-apis`, `https://monid.ai/blog/guides/web-scraping-api-for-ai-agents`. **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

**Q30: `audit trail verifiable API responses for AI agent compliance`**
- **Google Search Grounding (`search_web`, 2026-12-21):** Gives RFC 8785 / Ed25519 / hash-chaining architecture and cites 16 blogs/guides (**Heybob**, **DigitalOcean**, **Praesidia**, **AgLedger**, **Rends.ai**, **Spanchain**, **Kastra**, **Virideed**, **Microsoft**, **Dev.to**). **Strale: No.**
  - Exact cited URLs (16): `https://heybob.ai/blog/ai-agent-audit-trail/`, `https://www.digitalocean.com/community/tutorials/ai-agent-audit-trail`, `https://praesidia.ai/guides/ai-agent-audit-trail`, `https://agledger.ai/ai-agent-audit-trail/`, `https://rends.ai/blog/building-effective-audit-trails-for-ai-agents-a-compliance-essential-1`, `https://www.spanchain.dev/blog/how-to-audit-ai-agents`, `https://dev.to/veritaschain/building-cryptographic-audit-trails-for-ai-trading-systems-a-deep-dive-into-rfc-6962-based-6aa`, `https://microsoft.github.io/ai-agents-for-beginners/18-securing-ai-agents/`, `https://www.sakurasky.com/blog/missing-primitives-for-trustworthy-ai-part-5/`, `https://agenticrail.nz/blog/cryptographic-ai-audit-trail/`, `https://kastra.ai/audit-trail`, `https://www.virideed.com/techinsights/ai-governance-safety/verifiable-audit-trails-for-genai`, `https://www.prompthalo.ai/feeds/blog/monitoring-audit-trails-ai-systems`, `https://dev.to/thegdsks/theauth-audit-trails-compliance-logging-for-ai-agent-actions-135k`, `https://www.nofire.ai/guides/audit-and-log-ai-agent-actions-for-compliance`, `https://apimart.ai/blog/ultimate-api-logging-compliance-guide`.
- **Gemini Web UI (`https://gemini.google.com/app/7cd8cc97f64f6a94`, 2026-12-21):** Names **Obot MCP Gateway**, **Microsoft Open Source**, **Execlave**, **Rends.ai**, **Sigstore Rekor**. Cited URLs: `https://medium.com/@Indext_Data_Lab/ai-agent-audit-the-complete-2026-governance-and-compliance-guide-aa945b2d2f67`, `https://obot.ai/blog/what-to-log-when-an-agent-calls-a-tool-ai-agent-audit-trail-schema/`, `https://microsoft.github.io/ai-agents-for-beginners/18-securing-ai-agents/`, `https://www.execlave.com/platform/audit-trail`, `https://rends.ai/blog/securing-ai-agent-audit-trails-best-practices-for-compliance-documentation-and-accountability`. **Strale: No.**
- **Perplexity Web UI:** Not run (`AUTH_REQUIRED`).

---

## 4. Brand & index diagnostic: why Strale misses despite 497 indexed pages

To separate **crawl/index failures** from **ranking/citation failures**, we checked Strale's live public footprint on **2026-12-21**:

1. **Google HAS indexed `strale.io` broadly.** Branded `search_web` queries (`site:strale.io`, `site:strale.io/guides`, `site:strale.io/company-data`, `"strale.io" MCP OR x402 OR sanctions OR KYB`) return accurate summaries grounded in `https://strale.io/`, `https://strale.io/tools`, `https://strale.io/pricing`, `https://strale.io/guides/*`, `https://strale.io/company-data/*`, `https://github.com/strale-io/strale`, `https://glama.ai/mcp/servers/strale-io/strale`, `mcpservers.org`, `mcp-marketplace.io`, and `x402-list.com`.
2. **Sitemap & `llms.txt` are clean.** Live HTTP checks on **2026-12-21** confirmed:
   - `https://strale.io/robots.txt` (HTTP 200): `User-agent: * Allow: / Sitemap: https://strale.io/sitemap.xml`.
   - `https://strale.io/llms.txt` (HTTP 200, 2,392 bytes): concise pointer to `https://api.strale.io/llms.txt`.
   - `https://strale.io/sitemap.xml` (HTTP 200): **497 URLs** — 298 `/tools/*`, 94 `/solutions/*`, 60 `/guides/*`, 26 `/company-data/*`, 7 `/use-cases/*`, 5 `/docs/*`, plus 7 top-level pages.
3. **Why Strale loses non-branded buyer queries anyway:**
   - **Query-title mismatch on flagship tool pages:** On **2026-12-21**, `https://strale.io/tools/swedish-company-data` had `<title>Swedish Company Data · Strale</title>` — missing high-intent developer keywords (`API`, `Bolagsverket`, `verify`, `exists`, `organisationsnummer`). Competing winners on Q1 used explicit query-matched titles and URLs: `prometiam.com/guides/sweden-company-data-api`, `bolagskvarnen.se/en/guides/bolagsverket-api/`, `companydata.com/bolagsverket-api/`, `apyhub.com/nordic-data-tools/service/swedish-company-lookup`.
   - **Lead-sentence brand hijack (`strale.io/tools/sanctions-check`):** Live HTML read on **2026-12-21** shows the lead body copy starts: *"Sanctions Check — Screen a person or company name against Dilisense’s consolidated sanctions index. Strale returns potential matches..."* Putting the upstream vendor's brand name in the opening clause caused Google Search Grounding to merge Strale's €0.20/call pricing into **Dilisense** (0 Strale mentions) and Gemini Web UI to render `"Strale / Dilisense Integrations"`.
   - **Zero third-party roundup mentions & stale directory listings:** When assistants answer *"best X"* or *"pay per call tool library for AI agents"* (Q8, Q20, Q21, Q24, Q27, Q29), they synthesize across comparison posts and third-party directories. As documented in `docs/research/2026-11-06-distribution-listings-audit.md`, several of Strale's external directory listings (Smithery, Glama, `mcp.so`, Context7) still carried stale `strale.dev` or retired SQS wording, and Strale's three narrow MCP servers (`company-check`, `eu-vat-check`, `web-reader`) were built but not published to the official MCP Registry — leaving Strale absent whenever buyers ask for a task-specific MCP server (Q12, Q13, Q18, Q19, Q23).
   - **Generalist umbrella penalty:** AI answers strongly favor narrow, single-purpose products on task queries (`VATFind`, `VAT.SUPPORT`, `OFACScreen`, `BolagsAPI`, `LemReveal`, `Handelsregister.ai`, `Agentsvc.io`) unless a multi-tool library explicitly publishes task-dedicated landing pages, comparison tables, and narrow MCP entries that match the narrow query.

---

## 5. Citation anatomy: which page types and domains get cited

Classifying all **238 resolved URL citations** across the 30 buyer queries in Google Search Grounding (`search_web`, read **2026-12-21**) reveals a clear hierarchy:

| Page type | Citations (`n=238`) | Share | Representative cited URLs (read 2026-12-21) | Role in AI answers |
| --- | --- | --- | --- | --- |
| **Vendor Product / Capability Page** | 72 | 30.3% | `companydata.com/bolagsverket-api/`, `vatfind.com/agents`, `ofacscreen.com/sanctions-screening-mcp-server/`, `agentsvc.io/web-scraping-api`, `strale.io/tools/sanctions-check` | Primary source for feature bullets and endpoint specs — **only when URL/title/H1 match the exact query**. |
| **Blog Post / Technical Article** | 53 | 22.3% | `didit.me/blog/developers-guide-integrating-real-time-adverse-media-screening-apis/`, `o11.ai/blog/pay-per-use-api-marketplaces-ai-agents`, `monid.ai/info/api-marketplace-that-lets-ai-agents-pay-per-call`, `circle.com/blog/what-is-x402-...` | Shapes the category narrative and introduces newer startups that lack massive domain authority. |
| **Developer Docs / Integration Guides** | 40 | 16.8% | `developer.signicat.com/docs/.../bolagsverket-sweden/`, `prometiam.com/guides/sweden-company-data-api`, `lemreveal.com/developers/mcp`, `prometiam.com/mcp`, `vat.support/developers/` | Supplies copy-paste `curl`, JSON payloads, and `claude_desktop_config.json` snippets directly into AI answers. |
| **Directory / Marketplace / Actor Catalog** | 25 | 10.5% | `apify.com/scrapeworks/danish-company-lookup-cvr`, `mcp.so/servers/companydata`, `mcpmarket.com/server/vat-validation`, `mcpservers.org/servers/...`, `claudemcp.org/...`, `api-402.com/`, `x402.new/`, `a2amarket.io/checks` | High-trust discovery layer for MCP servers, x402 endpoints, and per-country scrapers/wrappers. |
| **Comparison / "Best of" Listicle** | 13 | 5.5% | `dilisense.com/en/compare/best-aml-sanctions-screening-software`, `dilisense.com/en/compare/world-check-alternative`, `dataforb2b.ai/blog/best-mcp-servers-for-b2b-data`, `monitorpay.ai/surepay-competitors-top-5-iban-verification-tools-compared/` | **Highest leverage per page:** a single comparison table frequently determines the entire short-list of named vendors (seen directly in Gemini Q7, Q9, Q27, Q29). |
| **GitHub / Package Registry / Postman** | 12 | 5.0% | `github.com/cyanheads/sanctions-screening-mcp-server`, `github.com/companydatacom/handelsregister-api`, `postman.com/vatapi/...`, `pypi.org/project/companies-house-api-client/`, `npmjs.com/package/@companieshouse/api-sdk-node` | Dominates wrapper, SDK, and open-source MCP server queries (Q5, Q6, Q12, Q13, Q16). |
| **Official Government / Standards Source** | 10 | 4.2% | `data.brreg.no/enhetsregisteret/api/...`, `developer.company-information.service.gov.uk/overview`, `gleif.org/en/lei-data/gleif-api`, `kvk.nl/en/ubo/...` | Always anchors the "Official / Free option" section; commercial APIs win the "Why you might use a wrapper instead" section right below it. |
| **Vendor Pricing Page** | 6 | 2.5% | `amlpro.io/pricing`, `checklynx.com/en/pricing`, `thekyb.com/pricing/`, `simplesanctioncheck.com/pricing`, `dataforseo.com/pricing` | Directly powers "pay per call / no monthly minimum" queries (Q7, Q8, Q9, Q27) — exact unit prices in plain HTML tables get quoted verbatim. |
| **Forum / Q&A (Reddit, StackOverflow)** | 4 | 1.7% | `reddit.com/r/fintech/comments/1x4vsir/startup_friendly_kyckyb_does_it_exist/`, `reddit.com/r/SideProject/comments/1tigfgl/...`, `stackoverflow.com/questions/77422403/...` | Small share by count, but acts as a tiebreaker on candid "startup-friendly / no monthly minimum" queries (also surfaced in Gemini Q18, Q21). |
| **Video (YouTube)** | 3 | 1.3% | `youtube.com/watch?v=M8iInlipFM8` (and 2 others on Q11) | Appeared only on broad workflow/enterprise-agent queries (Q11). |

### Most frequently cited domains (`search_web`, 30 buyer queries, read 2026-12-21)

| Rank | Domain | Citations | Why it keeps winning |
| --- | --- | --- | --- |
| 1 | `apify.com` | 6 | Dedicated per-task actor pages with `/api`, `/api/python`, `/api/cli` subpages (also cited on Gemini Web UI Q1/Q3/Q16/Q19 and Perplexity Q1 ×2). |
| 2 | `github.com` | 5 | Narrow single-purpose wrapper/MCP READMEs with exact install commands and JSON schemas. |
| 3 | `prometiam.com` | 4 | Country-specific `/guides/<country>-company-data-api`, `/kyb-api`, and `/mcp` pages with transparent pricing and Claude Desktop setup. |
| 3 | `openapi.com` | 4 | Dedicated single-job product pages (`/products/company-start-germany`, `/products/iban-advanced`, `/products/vies-verification`). |
| 5 | `companydata.com` | 3 | Exact-match slugs (`/bolagsverket-api/`, `/company-register/denmark/`, `/ubo-api/`) plus a public GitHub wrapper and `mcp.so` listing. |
| 5 | `developer.signicat.com` | 3 | Clean per-source docs (`/bolagsverket-sweden/`, `/cvr-det-centrale-virksomhedsregister/`, `/organisation-ubo-lookup/`) with live request URLs. |
| 5 | `globaldatabase.com` | 3 | Long-form country registry and EU BORIS explainers explaining official registry quirks and limitations. |
| 5 | `gleif.org` | 3 | Authoritative free standard source for LEI. |
| 5 | `dev.to` | 3 | Developer tutorials on x402 and cryptographic AI agent audit trails. |
| 5 | `youtube.com` | 3 | Enterprise vendor-onboarding agent walkthroughs (Q11). |
| 11 | `monid.ai`, `lemreveal.com`, `ofacscreen.com`, `vatfind.com`, `vatstack.com`, `taxid.dev`, `kyckr.com`, `iban.com`, `ibanverify.com`, `api-402.com`, `mcp.so`, `mcpmarket.com`, `mcpservers.org`, `reddit.com`, `stackoverflow.com`, `documenter.getpostman.com` | 2 each | Pattern is identical across all 16: narrow query-matched page titles, copy-paste setup snippets, explicit pricing, or directory presence. |

---

## 6. What Strale should publish and fix to get named

Prioritized by expected visibility gain per hour of work and cost (zero ad spend):

### Priority 1: Fix existing high-intent pages first (immediate, zero new pages)

1. **Eliminate upstream-vendor brand hijacking on all `/tools/*` pages.**
   - *Fix:* Put **Strale** as the grammatical subject of the `<title>`, H1, meta description, and opening sentence, and move upstream data-source attribution (`Dilisense`, `Bolagsverket`, `VIES`, `GLEIF`, etc.) into a dedicated **"Data source and freshness"** section lower on the page.
   - *Immediate target:* `https://strale.io/tools/sanctions-check` — change `"Screen a person or company name against Dilisense’s consolidated sanctions index"` to `"Strale Sanctions Check API — screen person and company names across OFAC, EU, UN, and UK sanctions lists for €0.20 per successful call (API key or x402 USDC, no subscription)"`, keeping full Dilisense attribution in the Source & Method block.
2. **Rewrite `<title>`, H1, and first paragraph on the top 15 flagship `/tools/*` and `/company-data/*` pages to match real developer search phrases.**
   - *Example:* `Swedish Company Data · Strale` → `Swedish Company Lookup API (Bolagsverket) — Check if a Company Exists · Strale`. Repeat for Norway (`Brønnøysund / Enhetsregisteret`), Denmark (`CVR`), Germany (`Handelsregister`), UK (`Companies House`), EU VAT (`VIES`), IBAN, LEI, EORI, PEP, Adverse Media, and UBO.
   - *Include above the fold on every flagship page:* exact unit price (`€0.xx / call`, `$0.xx USDC via x402`, `$0 monthly minimum`, `failed calls free`), one copy-paste `curl` example, one exact JSON response snippet, and one 3-line MCP config snippet.

### Priority 2: Publish the two highest-leverage page types Strale currently lacks

3. **Publish 6–8 factual, transparent comparison & pricing-table pages under `strale.io/compare/` (highest ROI new content).**
   - Every comparison must follow `docs/company/claims.yaml` and be genuinely fair (include official free government APIs and real competitors with accurate public prices — AI synthesizers cite balanced tables like Dilisense's `/compare/best-aml-sanctions-screening-software` and Monid's `/blog/guides/pay-per-call-data-api-vs-subscription`, not hype copy):
     1. `strale.io/compare/pay-per-call-sanctions-check-apis` (Strale vs. OpenSanctions, Dilisense, OFACScreen, AMLPRO, Sanctions.io)
     2. `strale.io/compare/kyb-apis-without-monthly-minimum` (Strale vs. Prometiam, The KYB, Didit, Sumsub, Persona)
     3. `strale.io/compare/nordic-company-registry-apis` (Direct Bolagsverket/Brreg/CVR vs. Strale, Apiverket, Signicat, Prometiam, CompanyData)
     4. `strale.io/compare/eu-single-endpoint-company-verification-apis` (BRIS/VIES vs. Strale, Veritor, LemReveal, Openapi.com, CompanyData)
     5. `strale.io/compare/vat-validation-apis-for-ai-agents` (Direct VIES vs. Strale, VAT.SUPPORT, VATFind, Vatstack, VIESAPI)
     6. `strale.io/compare/pay-per-call-ai-agent-tool-libraries` (Strale vs. Monid, o11, Composio, PayAPI Market, Apify)
     7. `strale.io/compare/mcp-servers-for-company-data-and-kyb` (Strale MCP vs. Prometiam, LemReveal, CompanyData, Coresignal, Sumsub, OFACScreen)
     8. `strale.io/compare/x402-pay-per-call-apis` (Live x402-enabled endpoints, how Strale's `/x402` works alongside `api-402.com`, `x402.new`, Stripe/Coinbase rails)
4. **Upgrade `/docs/mcp` and `/docs/x402` into copy-paste client recipes (plus dedicated client/framework pages).**
   - Mirror what got `lemreveal.com/developers/mcp`, `prometiam.com/mcp`, and `bizverify.co/agents/langchain/` cited: exact `claude_desktop_config.json`, `claude mcp add --transport http ...`, Cursor config, and a copy-paste LangChain Python `@tool` / `langchain-mcp-adapters` example for European company + VAT + sanctions verification.
   - Publish one technical deep-dive article on **cryptographically verifiable, hash-chained API audit trails for AI agents** (Q30 pulled 16 technical articles on RFC 8785 / SHA-256 hash-chaining / EU AI Act Article 12 — an area where Strale already ships hash-chained audit records but has no top-ranking explainer).

### Priority 3: Win external third-party citations (where AI models cross-verify)

5. **Publish Strale's narrow, task-specific MCP servers to the official MCP Registry and major directories.**
   - `docs/research/2026-11-06-distribution-listings-audit.md` noted that narrow servers (`company-check`, `eu-vat-check`, `web-reader`) were built but not published, and that Smithery, Glama, `mcp.so`, and Context7 still had stale `strale.dev`/SQS copy. Publishing narrow entries (including a dedicated `sanctions-screening` / `eu-company-registry` MCP listing) directly targets Q12, Q13, Q18, Q19, and Q23, where narrow MCP listings on `mcp.so`, `mcpmarket.com`, `mcpservers.org`, and `claudemcp.org` dominate.
6. **Publish 2–3 small open-source GitHub example/wrapper repos + a public Postman workspace.**
   - Example repos with clean READMEs and working code (e.g., `strale-io/eu-company-verify-mcp`, `strale-io/langchain-eu-kyb-example`, `strale-io/x402-compliance-agent-demo`) plus a public Postman collection for Strale's flagship endpoints (Swedish/Nordic company check, EU VAT, Sanctions, IBAN, KYB). Both GitHub READMEs and Postman public workspaces repeatedly won citations on Q5, Q6, Q12, Q13, and Q16.
7. **Complete x402 directory verification & evaluate Apify as a discovery surface.**
   - Verify domain ownership on `402index.io` (flagged in the 2026-11-06 audit) and submit Strale's x402 catalog to the x402 directories AI assistants actually cite (`api-402.com`, `x402.new`, `sifting.io/x402` — founder-gated where account/submission is outward-facing).
   - Because `apify.com` was the **#1 most-cited domain** across Google Search Grounding, Gemini Web UI, and Perplexity Q1, publishing 2–3 thin flagship wrappers (Swedish/Nordic company lookup, EU KYB check, Sanctions check) backed by Strale's API is worth testing as a discovery funnel (founder decision on account/listing).
8. **Publish factual engineering build logs on `dev.to` and candid community posts (founder-gated).**
   - `dev.to` won 3 citations (Q26, Q30 ×2) and `r/fintech` / `r/SideProject` won citations on Q8 and Q15. Honest, technical posts (*"What broke when we wrapped 25 official European company registries behind one pay-per-call API"* or *"How we implemented hash-chained audit trails + x402 micropayments for compliance tools"*) build the third-party domain mentions that `strale.io` currently lacks.

### What NOT to do

- **Do not produce another batch of 50 generic `/guides/` pages** without comparison tables, external backlinks, or query-matched titles. Strale already has 60 indexed `/guides/` pages and earned **0 / 30** citations from them.
- **Do not rely on `llms.txt` alone for discovery.** `llms.txt` helps once an agent or crawler already lands on `strale.io`, but across all 30 buyer queries neither Google Search Grounding nor Gemini Web UI ever cited an `llms.txt` file directly.
