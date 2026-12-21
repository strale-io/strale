---
doc_type: research
type: market
topic: website-monitoring-pricing
question: What do developers and AI agents pay per call or per month for website monitoring (uptime, page speed, search ranking position, tech-stack change and SSL expiry), and where should Strale price per-run checks inside its €0.02–€1.00 band?
date: "2026-12-21"
status: current
sources:
  - "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources"
  - "https://api.strale.io/x402/catalog"
  - "https://apimesh.xyz/.well-known/x402"
  - "https://x402.openwebninja.com/"
  - "https://agentic.market/llms.txt"
  - "https://www.x402scan.com/llms.txt"
  - "https://apify.com/pricing"
  - "https://docs.apify.com/actors/running/schedules"
  - "https://docs.apify.com/platform/limits"
  - "https://api.apify.com/v2/store"
  - "https://apify.com/ninhothedev/website-uptime-monitor"
  - "https://apify.com/khadinakbar/website-uptime-monitor"
  - "https://apify.com/siteverdict/siteverdict-change-uptime-monitor"
  - "https://apify.com/josh99smith/pagespeed-insights-audit"
  - "https://apify.com/seemuapps/google-pagespeed-insights"
  - "https://apify.com/neverempty/pagespeed-lighthouse-audit"
  - "https://apify.com/apify/google-search-scraper"
  - "https://apify.com/apimy/google-search-results-scraper"
  - "https://apify.com/magicfingers/techstack-detector"
  - "https://apify.com/automation-lab/tech-stack-detector"
  - "https://apify.com/nexgendata/wappalyzer-replacement"
  - "https://apify.com/santamaria-automations/ssl-certificate-inspector"
  - "https://apify.com/zhorex/domain-authority-checker"
  - "https://apify.com/chrisp1211/certificate-search-scraper-max"
  - "https://rapidapi.com/"
  - "https://zapier.com/pricing"
  - "https://uptimerobot.com/pricing/"
  - "https://hetrixtools.com/pricing/uptime-monitor/"
  - "https://betterstack.com/pricing"
  - "https://www.checklyhq.com/pricing/"
  - "https://ohdear.app/pricing"
  - "https://aws.amazon.com/route53/pricing/"
  - "https://www.datadoghq.com/pricing/?product=synthetic-monitoring"
  - "https://www.pingdom.com/pricing/"
  - "https://developers.google.com/speed/docs/insights/v5/get-started"
  - "https://gtmetrix.com/pricing/"
  - "https://www.debugbear.com/pricing"
  - "https://dataforseo.com/pricing/google-serp/google-organic-serp-api"
  - "https://serper.dev/"
  - "https://serpapi.com/pricing"
  - "https://www.serprobot.com/pricing"
  - "https://nightwatch.io/pricing/"
  - "https://www.accuranker.com/pricing/"
  - "https://www.wappalyzer.com/pricing"
  - "https://builtwith.com/plans"
  - "https://whatcms.org/API"
  - "https://changedetection.io/"
  - "https://visualping.io/pricing"
  - "https://sslmate.com/pricing/certspotter"
  - "https://trackssl.com/pricing/"
  - "https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR"
  - "manifests/uptime-check.yaml"
  - "manifests/page-speed-test.yaml"
  - "manifests/keyword-rank-check.yaml"
  - "manifests/tech-stack-detect.yaml"
  - "manifests/company-tech-stack.yaml"
  - "manifests/ssl-check.yaml"
  - "manifests/ssl-certificate-chain.yaml"
---

# Website Monitoring Pricing Benchmark (Developers & AI Agents)

Market pricing research conducted on 2026-12-21 using public pricing pages and public unauthenticated discovery APIs only (no paid API calls, no sign-ups, no credentials). This file is evidence, not a decision.

## 1. Bottom line & recommended per-run prices (€0.02–€1.00)

Per-run monitoring splits into two economically incompatible markets:

1. **Continuous high-frequency monitoring (every 15 seconds to 5 minutes):** Dedicated SaaS monitors bundle 43,200+ checks per monitor per month for €0–€9/month (effective cost €0.000007–€0.0005 per check). At Strale's €0.02 floor, 1-minute uptime polling of one URL costs **€864/month**. **Strale should not position or price against 1-minute uptime pingers.**
2. **Agentic on-demand verification and low-frequency scheduled monitoring (hourly, daily, weekly, monthly):** Here, developers and AI agents want zero subscriptions, zero API keys, and structured JSON output. Dedicated SaaS plans impose €15–€462/month fixed floors (SSLMate $15/mo, Oh Dear €15/mo, Nightwatch €79/mo, DebugBear ~$125/mo, Wappalyzer Pro $200/mo, AccuRanker €229/mo, BuiltWith $295–$495/mo). Pay-per-run inside €0.02–€1.00 beats SaaS decisively for small-to-medium watchlists and event-driven agent checks — **especially for tech-stack change, page speed, SSL expiry, and daily/weekly SERP tracking**.

### Recommended Strale per-run prices (€0.02–€1.00)

| Monitoring job | Recommended single check | Recommended monitoring / composite run | Current Strale manifest price | Implied monthly cost (1 target, daily / weekly) | Why this price |
|---|---:|---:|---:|---|---|
| **Uptime** | **€0.02** | **€0.05** (multi-region + soft-404 + TLS + delta) | `uptime-check`: €0.02 | Single: €0.60/mo daily, €0.09/mo weekly · Composite: €1.50/mo daily | Floor of Strale's band. Raw x402 peers sit at $0.001–$0.01 (€0.0009–€0.009) and Apify at $0.00055–$0.002; anything above €0.02 for a single HTTP ping loses even ad-hoc agent calls. A €0.05 composite run justifies a premium by preventing false alarms via multi-region re-check and content assertion. |
| **Page speed** | **€0.05** (single device: mobile or desktop) | **€0.08** (mobile + desktop + baseline regression diff) | `page-speed-test`: €0.05 | Single: €1.50/mo daily, €0.22/mo weekly · Dual+diff: €2.40/mo daily | Sits neatly between x402 Lighthouse ($0.015–$0.018) / Apify ($0.004–$0.04) and GTmetrix Micro ($4.99/mo for 50 tests ≈ $0.10/test), while undercutting DebugBear (~$125/mo) by >50× for daily monitoring of 1–10 pages. |
| **Search ranking position** | **€0.05** (1 keyword × 1 domain × 1 market, top 100) | **€0.20** (batch of up to 10 keywords + rank-delta diff) | `keyword-rank-check`: **€0.15** | Single: €1.50/mo daily, €0.22/mo weekly · 10-kw batch: €6.00/mo daily | **Current €0.15 is overpriced for recurring rank monitoring**: 3×–50× above x402 SERPs ($0.003–$0.05), 6× above SerpApi Starter ($0.025), and 10 keywords daily at €0.15 costs €45/mo vs SERPRobot $4.99/mo (75 daily keywords). Upstream Serper cost is ~$0.001/call (~98% gross margin at €0.05). Batching 10 keywords at €0.20 (€0.02/kw effective) makes daily monitoring competitive with Nightwatch (€79/mo) and AccuRanker (€229/mo). |
| **Tech-stack change** | **€0.03** (fast HTML + headers + DNS lookup) | **€0.10** (rendered browser + DNS + stateful change diff) · **€0.25** (with AI narrative summary) | `tech-stack-detect`: €0.03 · `company-tech-stack`: €0.30 · *(no stateful diff yet)* | Stateful diff: €0.43/mo weekly (4.33×), €0.10/mo monthly | **Highest per-run willingness to pay.** Wappalyzer's own PAYG API is $0.079–$0.098/credit (€0.074–€0.092), Apify's leading Wappalyzer replacement (`nexgendata/wappalyzer-replacement`, 1,517 users) charges $0.10 (€0.093), and SaaS watchlists start at $200/mo (Wappalyzer Pro, 100 sites) to $295–$495/mo (BuiltWith). Monitoring 100 sites weekly at €0.10 costs €43/mo — nearly 5× cheaper than Wappalyzer Pro. No x402 Bazaar listing found in our 7,500-item scan offers stateful tech-stack diffing. |
| **SSL expiry** | **€0.02** (leaf cert expiry, issuer, SANs) | **€0.05** (full chain validation, weak ciphers, custom port, expiry-threshold alert) | `ssl-check`: **€0.03** · `ssl-certificate-chain`: €0.05 | Basic: €0.60/mo daily, €0.09/mo weekly · Full chain: €1.50/mo daily, €0.22/mo weekly | SSL expiry only needs daily or weekly checks. At €0.02/run, daily monitoring of 20 domains costs €12/mo — undercutting SSLMate Cert Spotter ($15/mo for 20 endpoints) and TrackSSL (~$17–$19/mo for 20 certs) with zero subscription, while narrowing the gap to x402 peers ($0.005–$0.01). |
| **Composite Site Health Monitor** *(new bundle option)* | **€0.05** (light: uptime + SSL expiry + security headers + fast tech fingerprint) | **€0.25** (weekly full audit: uptime + SSL chain + PageSpeed + tech-stack diff + up to 3 keyword ranks) | *(not yet bundled)* | Light daily: €1.50/mo · Full weekly: €1.08/mo | Mirrors why Oh Dear (€15/mo) and x402 `how.is` ($0.025) bundle checks: agents prefer one atomic call and one receipt over orchestrating 4–5 separate probes. Captures higher per-run revenue well inside €0.02–€1.00 while giving buyers a 25–40% bundle discount. |

## 2. Methodology, exchange rate & confidence scale

- **Collection date:** All prices and limits were collected on **2026-12-21** from public vendor pages, public documentation, and public unauthenticated discovery APIs (`api.cdp.coinbase.com`, `api.apify.com`, `api.strale.io/x402/catalog`). No paid API calls were made and no accounts or credentials were used.
- **Currency conversion:** USD prices are converted to EUR using the latest European Central Bank reference rate from Frankfurter (`https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR`, dated 2026-12-18): **1 USD = €0.9342** (rounded to **€0.934**; 1 EUR = $1.070 USD). Note that Strale's live x402 catalog (`https://api.strale.io/x402/catalog`, checked 2026-12-21) currently converts at €1.00 = $1.08 USD (e.g., €0.02 → $0.0216 USDC).
- **Confidence ratings:**
  - **high** — Quoted directly from the vendor's live pricing page or public catalog API fetched on 2026-12-21.
  - **moderate** — Relayed via web search summaries on 2026-12-21 because the primary pricing page was client-side JS-rendered (`debugbear.com/pricing`, `visualping.io/pricing`, `datadoghq.com/pricing`), behind bot protection (`rapidapi.com`, `make.com`), or returned an upstream error (`trackssl.com/pricing/` returned HTTP 520 on 2026-12-21).
  - **low** — Indirect estimate or publisher-variable tier where live exact limits could not be confirmed without signing in.

## 3. Cross-cutting platform benchmarks

### 3.1 x402 Bazaar (Coinbase CDP discovery catalog)

The x402 Bazaar (`https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources`, queried 2026-12-21) indexed **52,380** total pay-per-request resources settled in USDC (mostly Base `eip155:8453`, some Solana). A scan of the first **7,500** resources plus Strale's live catalog (`https://api.strale.io/x402/catalog`) and OpenWeb Ninja's x402 gateway (`https://x402.openwebninja.com/`) surfaced live pricing across all five monitoring categories:

- **Billing unit:** Strictly **per HTTP request** in USDC (zero monthly minimum, zero account/API key).
- **Check frequency:** **On-demand only** — x402 Bazaar has no native cron scheduler; the calling agent or external runner must trigger each check.
- **Limits:** No monthly subscription caps; individual servers set per-request timeouts (commonly 300–3,600s in the 402 payment envelope) and unpublished rate limits.
- **Reliability caveat (verified 2026-12-21):** Catalog rot is real. `https://apimesh.xyz/.well-known/x402` advertised 21 developer/monitoring endpoints (including `core-web-vitals.apimesh.xyz/check`, `http-status-checker.apimesh.xyz/check`, and `tech-stack.apimesh.xyz/check`), but every probed endpoint returned HTTP `404 {"error":"Unknown API"}` on 2026-12-21.
- **Stateful monitoring gap:** Across the 7,500-resource sample, almost every monitoring endpoint is a **stateless point-in-time probe**. Only `https://402oracle.com/verify/freshness` ($0.02) advertised change detection; **zero** sampled x402 endpoints offered stateful tech-stack change diffing.

| Category | x402 Bazaar endpoint (provider) | Price (USDC / call) | EUR equiv. | Billing unit | Frequency | Limits / notes | Conf. | Source & date |
|---|---|---:|---:|---|---|---|---|---|
| Uptime | `tools.ipintel.ai/http-latency` | $0.001 | €0.0009 | Per call (Base USDC) | On-demand | Single URL from Cloudflare Worker edge; status, latency, redirects | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Uptime | `swarm-agent.net/services/site-check` | $0.002 | €0.0019 | Per call (Base USDC) | On-demand | Single URL; uptime, status, final URL, response time | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Uptime | `relay.imagiolabs.com/health` | $0.002 | €0.0019 | Per call (Base USDC) | On-demand | Single public URL; status, latency, redirect target | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Uptime | `api.mekler.ai/v1/web/urls/check-reachability` | $0.003 | €0.0028 | Per call (Solana USDC) | On-demand | HEAD/bounded GET reachability and redirect chain | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Uptime | `url-uptime-checker.underscoredone.com/check` | $0.010 | €0.0093 | Per call (Base USDC) | On-demand | Single URL reachability and response time | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Uptime + change | `402oracle.com/verify/freshness` | $0.020 | €0.0187 | Per call (Base USDC) | On-demand | Uptime + whether page content changed | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Uptime (Strale) | `api.strale.io/x402/v2/uptime-check` | $0.0216 | €0.0200 | Per call (Base USDC) | On-demand | Single location; HTTP status, latency, redirects, TLS, headers | high | [Strale x402](https://api.strale.io/x402/catalog) (2026-12-21) |
| Page speed | `api.interzoid.com/globallatency` | $0.010 | €0.0093 | Per call (Base USDC) | On-demand | Page load time from chosen global location (not full Lighthouse) | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Page speed | `agent.chiemgaufilms.com/api/v1/lighthouse` | $0.015 | €0.0140 | Per call (Base USDC) | On-demand | 1 public page (mobile or desktop) Google Lighthouse scores | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Page speed | `keywords.duoleads.com/v1/pagespeed` | $0.018 | €0.0168 | Per call (Base USDC) | On-demand | 1 URL real Lighthouse run (FCP, LCP, TBT, CLS) | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Page speed (Strale) | `api.strale.io/x402/v2/page-speed-test` | $0.054 | €0.0500 | Per call (Base USDC) | On-demand | 1 URL mobile or desktop via Google PSI; grade, CWV, opportunities | high | [Strale x402](https://api.strale.io/x402/catalog) (2026-12-21) |
| Search rank / SERP | `x402.openwebninja.com/` (OpenWeb Ninja) | $0.003 | €0.0028 | Per call (Base/Polygon USDC) | On-demand | 40+ public web/SERP endpoints; 300s payment timeout (verified via live 402 header) | high | [OpenWeb Ninja x402](https://x402.openwebninja.com/) (2026-12-21) |
| Search rank / SERP | `api.fastaf.co/x402/v1/serp` | $0.003 | €0.0028 | Per call (Base USDC) | On-demand | Google SERP organic titles, URLs, snippets, positions | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Search rank / SERP | `api.weblens.dev/search` | $0.005 | €0.0047 | Per call (Base USDC) | On-demand | Live Google SERP results as JSON | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Search rank / SERP | `websearch.use.x402atlas.com/search` | $0.010 | €0.0093 | Per call (Base USDC) | On-demand | Ranked SERP-style results | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Search rank / SERP | `keywords.duoleads.com/v1/serp` | $0.018 | €0.0168 | Per call (Base USDC) | On-demand | Organic rank + People Also Ask + related searches | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Search rank / SERP | `api.kadec0.xyz/v1/serp` | $0.050 | €0.0467 | Per call (Base USDC) | On-demand | Google SERP query | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Search rank (Strale) | `api.strale.io/x402/v2/keyword-rank-check` | $0.162 | €0.1500 | Per call (Base USDC) | On-demand | 1 keyword × 1 domain, depth 10–100, competitors above | high | [Strale x402](https://api.strale.io/x402/catalog) (2026-12-21) |
| Tech stack | `site-intel.apikeg.com/v1/detect-company-tech-stack` | $0.001 | €0.0009 | Per call (Base USDC) | On-demand | Stateless single-site lookup | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Tech stack | `shop.lordevo.com/api/quick/tech-stack` | $0.0021 | €0.0020 | Per call (Base USDC) | On-demand | Homepage HTML and headers only | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Tech stack | `api.youraitools.co/stackdetect/v1/detect` | $0.003 | €0.0028 | Per call (Base USDC) | On-demand | Single page load detection | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Tech stack | `api.weblens.dev/tech` | $0.005 | €0.0047 | Per call (Base USDC) | On-demand | Single fetch: frameworks, CMS, ecommerce, CDN, analytics | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Tech stack | `xsi-x402.xsi-ai.workers.dev/v1/actors/tech-stack-detector` | $0.005 | €0.0047 | Per call, up to 3 domains | On-demand | Up to 3 domains per call ($0.0017/domain); CMS, analytics, DNS/email | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Tech stack | `x402.datakoot.com/api/tech_stack` | $0.010 | €0.0093 | Per call (Base USDC) | On-demand | Homepage fingerprint | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Tech stack | `keywords.duoleads.com/v1/tech-stack` | $0.024 | €0.0224 | Per call (Base USDC) | On-demand | CMS, frameworks, JS libs, analytics, CDN, server | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Tech stack | `ai-data-marketplace-...run.app/api/v1/tech_stack_lookup` | $0.050 | €0.0467 | Per call (Base USDC) | On-demand | Heuristic technology signatures from markup | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| Tech stack (Strale) | `api.strale.io/x402/v2/tech-stack-detect` / `company-tech-stack` | $0.0324 / $0.324 | €0.03 / €0.30 | Per call (Base USDC) | On-demand | Fast HTML+DNS (€0.03) vs rendered browser + AI summary (€0.30) | high | [Strale x402](https://api.strale.io/x402/catalog) (2026-12-21) |
| SSL expiry | `api.mekler.ai/v1/web/tls/inspect-certificate` | $0.005 | €0.0047 | Per call (Solana USDC) | On-demand | Port 443 cert expiry, DNS names, fingerprint, CA/hostname validation | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| SSL expiry | `ssl.use.x402atlas.com/check` | $0.010 | €0.0093 | Per call (Base USDC) | On-demand | Expiry, issuer, SANs, chain validity, protocol/cipher, weak-algo warning | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| SSL expiry | `api.orioncmd.com/v1/cert` | $0.010 | €0.0093 | Per call (Base USDC) | On-demand | TLS expiry and stuck-renewal detection | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| SSL + domain bundle | `how.is/v1/domain/profile` | $0.025 | €0.0234 | Per call (Base USDC) | On-demand | Bundled DNS, WHOIS, TLS, DNSSEC, SPF/DKIM/DMARC, security grade | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| SSL (Strale) | `api.strale.io/x402/v2/ssl-check` / `ssl-certificate-chain` | $0.0324 / $0.054 | €0.03 / €0.05 | Per call (Base USDC) | On-demand | Port 443 leaf cert (€0.03) vs full chain + custom port (€0.05) | high | [Strale x402](https://api.strale.io/x402/catalog) (2026-12-21) |

### 3.2 Apify Store

Apify pairs a platform subscription (prepaid usage credits) with individual **Pay-Per-Event (PPE)** Actors that can run on demand, via MCP, or on cron schedules (`https://apify.com/pricing`, `https://docs.apify.com/actors/running/schedules`, `https://docs.apify.com/platform/limits`, all verified 2026-12-21):

- **Platform plans (monthly billing; 10% off annual):**
  - **Free:** $0/mo — $5/mo free usage credit (no pay-as-you-go overage), 5 concurrent runs, 16 GB max combined RAM.
  - **Starter:** $19/mo (€17.75) — includes $19 usage + PAYG + Bronze Store discounts, 32 concurrent runs, 64 GB RAM.
  - **Scale:** $199/mo (€185.91) — includes $199 usage + PAYG + Silver Store discounts, 128 concurrent runs, 256 GB RAM.
  - **Business:** $999/mo (€933.30) — includes $999 usage + PAYG + Gold Store discounts, 256 concurrent runs, 512 GB RAM.
- **Scheduling frequency & limits:** Cron-based schedules (standard 1-minute cron granularity, firing within ~1 second normally). Default platform caps: **100 schedules per user**, **10 Actors and 10 tasks per schedule**, **100 webhooks per user**.

Live Actor prices pulled from `https://api.apify.com/v2/acts/<id>` on 2026-12-21:

| Category | Apify Store Actor | Price (USD, Free → Gold tier) | EUR equiv. (1-URL run, Free) | Billing unit | Frequency | Adoption / limits | Conf. | Source & date |
|---|---|---|---:|---|---|---|---|---|
| Uptime + SSL | `ninhothedev/website-uptime-monitor` | $0.00005 start + $0.0005/result | €0.0005 | Pay-per-event (start + URL) | On-demand or cron | 37 users, 5,476 runs; platform schedule limits | high | [Apify](https://apify.com/ninhothedev/website-uptime-monitor) (2026-12-21) |
| Uptime + SSL | `khadinakbar/website-uptime-monitor` | $0.0013 start + $0.0002–$0.00016/URL | €0.0014 | Pay-per-event | On-demand or cron | 9 users, 700 runs | high | [Apify](https://apify.com/khadinakbar/website-uptime-monitor) (2026-12-21) |
| Uptime + change | `siteverdict/siteverdict-change-uptime-monitor` | $0.002 HTTP / $0.006 browser / $0.01 alert | €0.0019–€0.015 | Pay-per-event | On-demand or cron | 1 user, 106 runs; extra $0.01 charged only on change alert | high | [Apify](https://apify.com/siteverdict/siteverdict-change-uptime-monitor) (2026-12-21) |
| Page speed | `josh99smith/pagespeed-insights-audit` | $0.004/audit | €0.0037 | Pay-per-event (per audit) | On-demand or cron | 444 users, 1,713 runs | high | [Apify](https://apify.com/josh99smith/pagespeed-insights-audit) (2026-12-21) |
| Page speed | `seemuapps/google-pagespeed-insights` | $0.00005 start + $0.008/URL | €0.0075 | Pay-per-event | On-demand or cron | 155 users, 3,059 runs | high | [Apify](https://apify.com/seemuapps/google-pagespeed-insights) (2026-12-21) |
| Page speed (bulk Lighthouse) | `neverempty/pagespeed-lighthouse-audit` | $0.01–$0.0073 start + $0.03–$0.024/audit ($0.015–$0.012 no-change monitor check) | €0.0374 | Pay-per-event | On-demand or cron | 165 users, 621 runs; distinct lower price for no-change monitor run | high | [Apify](https://apify.com/neverempty/pagespeed-lighthouse-audit) (2026-12-21) |
| Search rank / SERP | `apify/google-search-scraper` | $0.00005 start + $0.0045–$0.0018/SERP page (+$0.003 AI overview) | €0.0043 | Pay-per-event (per SERP page) | On-demand or cron | 259,584 users, 148.2M runs; flagship Apify actor | high | [Apify](https://apify.com/apify/google-search-scraper) (2026-12-21) |
| Search rank / SERP | `apimy/google-search-results-scraper` | $0.00005 start + $0.002/SERP page | €0.0019 | Pay-per-event | On-demand or cron | 31 users, 144 runs | high | [Apify](https://apify.com/apimy/google-search-results-scraper) (2026-12-21) |
| Tech stack | `magicfingers/techstack-detector` | $0.00005 start + $0.002–$0.0016/site | €0.0019 | Pay-per-event | On-demand or cron | 387 users, 5,284 runs | high | [Apify](https://apify.com/magicfingers/techstack-detector) (2026-12-21) |
| Tech stack | `automation-lab/tech-stack-detector` | $0.035 start + $0.002–$0.0016/URL | €0.0346 (1 URL) | Pay-per-event (high start fee) | On-demand or cron | 490 users, 44,043 runs; rewards batching | high | [Apify](https://apify.com/automation-lab/tech-stack-detector) (2026-12-21) |
| Tech stack | `nexgendata/wappalyzer-replacement` | $0.10/detection | €0.0934 | Pay-per-event | On-demand or cron | **1,517 users, 14,839 runs** — proves agents/devs pay ~$0.10 for quality tech detection | high | [Apify](https://apify.com/nexgendata/wappalyzer-replacement) (2026-12-21) |
| SSL expiry | `santamaria-automations/ssl-certificate-inspector` | $0.001 start + $0.001–$0.0007/cert | €0.0019 | Pay-per-event | On-demand or cron | 29 users, 546 runs | high | [Apify](https://apify.com/santamaria-automations/ssl-certificate-inspector) (2026-12-21) |
| SSL + SEO/DNS bundle | `zhorex/domain-authority-checker` | $0.00005 start + $0.005/domain | €0.0047 | Pay-per-event | On-demand or cron | 93 users, 4,543 runs | high | [Apify](https://apify.com/zhorex/domain-authority-checker) (2026-12-21) |
| SSL CT logs | `chrisp1211/certificate-search-scraper-max` | $0.001/record | €0.0009/record | Pay-per-event | On-demand or cron | 11 users, 187 runs (crt.sh scraper) | high | [Apify](https://apify.com/chrisp1211/certificate-search-scraper-max) (2026-12-21) |

### 3.3 RapidAPI

RapidAPI (`https://rapidapi.com/`) uses a four-tier monthly subscription model set by each publisher (**Basic/Free**, **Pro**, **Ultra**, **Mega**), with either hard caps or per-request overages plus platform bandwidth rules (often 10 GB/mo included, ~$0.001/MB overage) and per-second/per-hour rate limits. RapidAPI Hub pricing tabs require client-side rendering/protection and could not be fetched directly as raw HTML on 2026-12-21, so the individual publisher numbers below are **moderate confidence** (relayed from search index summaries of `rapidapi.com` pages on 2026-12-21):

| Category | RapidAPI listing (publisher) | Price (USD/mo) | EUR equiv./mo | Billing unit | Frequency | Limits | Conf. | Source & date |
|---|---|---|---:|---|---|---|---|---|
| Uptime | `Where is it Up` (WonderNetwork) | Free $0 · Pro $15 · Ultra $30 · Mega $45 | €0 / €14.01 / €28.03 / €42.04 | Monthly tier (requests/day or mo) | On-demand API call | Free 200 req/mo; Pro 500 req/day (~$0.001/req maxed); Ultra 5,000 req/day; Mega unlimited (subject to terms) | moderate | [RapidAPI](https://rapidapi.com/) (2026-12-21, relayed) |
| Search rank / SERP | `Real-Time Web Search` (OpenWeb Ninja) | Free $0 · Paid tiers ~$25–$150+/mo | €0 / €23.36–€140.13+ | Monthly request quota | On-demand API call | Free 100 req/mo (hard limit); paid quotas scale by volume (same publisher also sells directly on x402 at $0.003/call) | moderate | [RapidAPI](https://rapidapi.com/) (2026-12-21, relayed) |
| Tech stack | Community Wappalyzer/tech-stack APIs (e.g. DetectZeStack / equivalents) | Free $0 · Pro ~$9 · Ultra ~$29 · Mega ~$79 | €0 / €8.41 / €27.09 / €73.80 | Monthly request quota | On-demand API call | Free ~100 req/mo; paid plans scale lookups & rate limits | moderate | [RapidAPI](https://rapidapi.com/) (2026-12-21, relayed) |
| SSL expiry | `SSL Certificate Checker` (The API Arena) / `DNS Lookup, Email Security & SSL Checker` | Free $0 · Paid $3.99–$29.99/mo (Pro $20/mo on API Arena) | €0 / €3.73–€28.02 | Monthly credits / requests | On-demand API call | Free 100–500 req/mo; paid plans scale monthly credits and requests/min | moderate | [RapidAPI](https://rapidapi.com/) (2026-12-21, relayed) |
| Page speed | PageSpeed / Web Diagnostic wrappers | Free $0 · Paid ~$10–$50/mo | €0 / €9.34–€46.71 | Monthly request quota | On-demand API call | Free 50–500 req/mo; exact tier caps vary per publisher | low | [RapidAPI](https://rapidapi.com/) (2026-12-21, relayed) |

**Key takeaway on RapidAPI:** Even when a single RapidAPI call is fraction-of-a-cent at quota saturation, buyers must manage separate API keys, separate publisher subscriptions ($10–$45/mo per category = $50–$150/mo across all five jobs), and unpredictable third-party publisher maintenance.

### 3.4 Zapier

Zapier (`https://zapier.com/pricing`, fetched directly 2026-12-21) is **not a native website monitor** — it is an orchestration and alerting layer (including Zapier MCP for AI agents and Next Gen Zaps) that triggers on schedules or webhooks from external monitors.

| Plan | Price (USD) | EUR equiv. | Billing unit | Polling interval | Limits | Effective cost per task | Conf. | Source & date |
|---|---|---:|---|---|---|---|---|---|
| **Free** | $0/mo | €0.00 | Monthly tasks | **15 min** | 100 tasks/mo; 2-step Zaps only (1 trigger + 1 action); no webhooks or premium apps; Code step 1s/step | €0.00 | high | [Zapier Pricing](https://zapier.com/pricing) (2026-12-21) |
| **Professional** | From $19.99/mo annual ($29.99/mo monthly; 33% annual discount) | €18.67 annual / €28.02 monthly | Monthly tasks (750 to 2M+ tiers) | **2 min** | Starts at 750 tasks/mo; multi-step Zaps, Webhooks, Premium apps, Code 30s/step; pay-per-task overage optional at higher rate or workflows pause at cap | **€0.025–€0.037/task** (at 750 tasks) | high | [Zapier Pricing](https://zapier.com/pricing) (2026-12-21) |
| **Team** | From $69/mo annual ($103.50/mo monthly) | €64.46 annual / €96.69 monthly | Monthly tasks (2,000+ tiers) | **1 min** | Starts at 2,000 tasks/mo; 25 users, shared connections, SAML SSO | **€0.032–€0.048/task** (at 2,000 tasks) | high | [Zapier Pricing](https://zapier.com/pricing) (2026-12-21) |
| **Enterprise** | Custom | Custom | Annual task limits | **1 min** | Unlimited users, observability, Code 2 min/step | Custom | high | [Zapier Pricing](https://zapier.com/pricing) (2026-12-21) |

**Pricing implication:** Just running a 2-step check-and-alert workflow through Zapier Professional costs **€0.025–€0.037 per action task** *before* paying for the underlying monitor. High-frequency polling through Zapier (e.g., 1 check/min = 43,200 tasks/mo) is economically unworkable; teams use Zapier only on state changes (e.g., Down alerts) or low-frequency scheduled runs.

## 4. Category-by-category competitor benchmarks

### 4.1 Uptime monitoring

| Competitor | Price (native) | EUR equiv. | Billing unit | Check frequency | Limits | Conf. | Source & date |
|---|---:|---:|---|---|---|---|---|
| **UptimeRobot** (Free / Solo / Team / Scale) | €0 / €9 / €35 / €65 mo (annual; monthly €0 / €10 / €41 / €77) | €0 / €9 / €35 / €65 mo | Monthly per monitor tier | 5 min (Free), **60s** (Solo), **30s** (Team), **15s** (Scale) | Free: 50 monitors, no SSL/DNS, 5 integrations; Solo: 10 monitors (€0.000021/check); Team: 100 monitors, 3 seats; Scale: 200–500 monitors, 5 seats. Multi-DC false-alert re-check included on all plans. | high | [UptimeRobot Pricing](https://uptimerobot.com/pricing/) (2026-12-21) |
| **HetrixTools** (Free / Pro / Business / Enterprise) | $0 / $9.95 / $19.95 / $49.95 mo (2 mo free yearly) | €0 / €9.30 / €18.64 / €46.66 mo | Monthly per monitor tier | **1 min** on every plan (including Free) | Free: 15 uptime + 15 server monitors, 4/12 locations, 15-day log, login every 90d; Pro: 30 monitors, 6 locations, 25 SMS; Bus: 60 monitors; Ent: 200 monitors, 12 locations. Includes SSL/domain checks & MCP server on every plan. | high | [HetrixTools Pricing](https://hetrixtools.com/pricing/uptime-monitor/) (2026-12-21) |
| **Better Stack** (Free / Responder + Monitor Packs) | $0 Free · $29/mo annual ($34 monthly) per Responder + **$21/mo annual ($25 monthly) per +50 monitors** | €0 · €27.09/mo + €19.62/50 monitors | Per responder seat + 50-monitor pack | Up to 30s (paid) / 3 min (Free) | Free: 10 monitors & heartbeats, 1 status page, email/Slack; Responder adds unlimited phone/SMS & on-call. Playwright browser checks billed separately ($1 per 100 Playwright min, 30s min per run). | high | [Better Stack Pricing](https://betterstack.com/pricing) (2026-12-21) |
| **Checkly** (Hobby / Starter / Team) | $0 / $24 / $64 mo annual (overages: **$8/25 uptime monitors**, **$1.80/10k API runs**, **$4/1k browser runs**) | €0 / €22.42 / €59.79 mo (€0.00017/API run overage) | Monthly bundle + per-run overage | 2 min (Hobby), **1 min** (Starter), **30s** (Team), 1s (Enterprise) | Hobby: 10 uptime monitors, 10k API runs, 1k browser runs, 6 locations; Starter: 50 monitors, 25k API, 3k browser; Team: 75 monitors, 100k API, 12k browser, 21 locations. | high | [Checkly Pricing](https://www.checklyhq.com/pricing/) (2026-12-21) |
| **Oh Dear** (Solo / Solo Plus / Freelance / Studio / Agency) | €15 / €29 / €49 / €99 / €149 mo (2 mo free yearly) | €15 / €29 / €49 / €99 / €149 mo | Monthly per site/server (all check types bundled) | **1 min** uptime (2nd-location re-check) | Solo: 2 sites; Solo Plus: 5; Freelance: 10; Studio: 25; Agency: 50; up to 200 (€399/mo). Bundles uptime, API, SSL (30 min), daily Lighthouse, broken links, cron. No permanent free tier (trial only). | high | [Oh Dear Pricing](https://ohdear.app/pricing) (2026-12-21) |
| **AWS Route 53 Health Checks** | **$0.50/mo** (AWS) / **$0.75/mo** (non-AWS) + **$1.00** (AWS) or **$2.00** (non-AWS) per optional feature | €0.47 / €0.70 base + €0.93 / €1.87 per option | Per health check per month (prorated) | **30s** standard; **10s** fast-interval option | First 50 AWS endpoints free. Optional features billed separately: HTTPS, string matching, fast 10s interval, latency measurement (external HTTPS + latency = $4.75/mo). Soft cap 200 checks without AWS support increase. | high | [AWS Route 53 Pricing](https://aws.amazon.com/route53/pricing/) (2026-12-21) |
| **Datadog Synthetic Monitoring** | **$5 per 10,000 API test runs** annual ($7.20 on-demand) | €0.00047/run (€0.00067 on-demand) | Strictly per test execution × location | Configurable (down to 1 min / 30s) | Every region multiplied into run count (1 check/min × 3 locations ≈ 130k runs/mo = ~$65/mo). | moderate | [Datadog Pricing](https://www.datadoghq.com/pricing/?product=synthetic-monitoring) (2026-12-21, relayed) |
| **Pingdom (SolarWinds)** | Starts ~$10–$16/mo (10 uptime + 1 advanced + 50 SMS) scaling to 30,000 checks | ~€9–€15/mo entry | Monthly bundled monitor pack | 1 min uptime (30 min advanced/page speed) | Tiered packs starting at 10 Uptime + 1 Advanced + 50 SMS; exact currency price widget is JS-loaded on `pingdom.com/pricing/`. | moderate | [Pingdom Pricing](https://www.pingdom.com/pricing/) (2026-12-21, partial JS) |
| **x402 Bazaar peers** | $0.001–$0.02 USDC/call | €0.0009–€0.0187 | Per call | On-demand | Single-region HTTP probe; no scheduler. Strale live at $0.0216 (€0.02). | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| **Apify Store Actors** | $0.00055–$0.006/URL (+ platform plan) | €0.0005–€0.0056 | Pay-per-event | On-demand or cron (≥1 min) | Free plan $5/mo credit, 5 concurrent runs, 100 schedules max. | high | [Apify Store](https://api.apify.com/v2/store) (2026-12-21) |

### 4.2 Page speed monitoring

| Competitor | Price (native) | EUR equiv. | Billing unit | Check frequency | Limits | Conf. | Source & date |
|---|---:|---:|---|---|---|---|---|
| **Google PageSpeed Insights API v5** | **$0** (free) | €0.00 | Free API (Google Cloud key) | On-demand (caller schedules) | Default quota ~25,000 queries/day and ~240 queries/min (dynamic, 429 on burst); no built-in scheduling, history, alerts, or region choice; single unconfigured Google runner. | high (free) / moderate (exact quota) | [Google PSI Docs](https://developers.google.com/speed/docs/insights/v5/get-started) (2026-12-21) |
| **GTmetrix** (Micro / Core / Advanced / Expert) | **$4.99 / $9.99 / $24.99 / $49.99 mo** (billed yearly) | €4.66 / €9.33 / €23.35 / €46.70 mo | Monthly tier (on-demand tests + monitored slots + daily API/MCP credits) | Daily/Weekly (Micro/Core); **Hourly** (Advanced/Expert) | Micro: 50 on-demand/mo (~$0.10/test), 1 slot, 5 locations, 10 trial API/MCP credits; Core: 150 on-demand, 3 slots, 10 daily API credits; Advanced: unlimited on-demand*, 10 slots, 33 locations, 50 daily API credits; Expert: 50 slots, 100 daily API credits, 5 seats. | high | [GTmetrix Pricing](https://gtmetrix.com/pricing/) (2026-12-21) |
| **DebugBear** (Starter / Team / Corporate) | ~$125 / ~$249–$325 / ~$899 mo | ~€117 / ~€233–€304 / ~€840 mo | Monthly synthetic + CrUX + RUM tier | Hourly / Daily synthetic | Pricing page is client-side JS-only (`debugbear.com/pricing`); exact page/test caps vary by tier; 14-day free trial. | moderate | [DebugBear Pricing](https://www.debugbear.com/pricing) (2026-12-21, relayed) |
| **Oh Dear** (Lighthouse check bundled) | From €15/mo (2 sites) to €149/mo (50 sites) | €15–€149 mo | Monthly per site | **Daily** Lighthouse report | Bundled with uptime, SSL, and broken links; 1 Lighthouse run/day per monitored site. | high | [Oh Dear Pricing](https://ohdear.app/pricing) (2026-12-21) |
| **Checkly** (Browser checks) | Included in Starter $24/mo (3k) / Team $64/mo (12k); overage **$4 per 1,000 browser runs** | €0.0037/browser run overage | Monthly bundle + per-run overage | Configurable (≥1 min / hourly / daily) | Full Playwright browser execution across up to 21 global locations (not Lighthouse-specific out of the box). | high | [Checkly Pricing](https://www.checklyhq.com/pricing/) (2026-12-21) |
| **Datadog Synthetic Browser Tests** | **$12 per 1,000 browser runs** annual ($18 on-demand) | €0.0112/run (€0.0168 on-demand) | Strictly per browser test run × location | Configurable | Billed per execution × geographic location. | moderate | [Datadog Pricing](https://www.datadoghq.com/pricing/?product=synthetic-monitoring) (2026-12-21, relayed) |
| **x402 Bazaar peers** | $0.010 (load latency) · **$0.015–$0.018** (Lighthouse) | €0.0093 · €0.0140–€0.0168 | Per call (Base USDC) | On-demand | Single page, mobile or desktop (`agent.chiemgaufilms.com`, `keywords.duoleads.com`). Strale live at $0.054 (€0.05). | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| **Apify Store Actors** | $0.004–$0.040/audit | €0.0037–€0.0374 | Pay-per-event | On-demand or cron | `josh99smith` $0.004; `seemuapps` $0.00805; `neverempty` $0.04 Free / $0.031 Gold ($0.015 no-change check). | high | [Apify Store](https://api.apify.com/v2/store) (2026-12-21) |

### 4.3 Search ranking position monitoring

| Competitor | Price (native) | EUR equiv. | Billing unit | Check frequency | Limits | Conf. | Source & date |
|---|---:|---:|---|---|---|---|---|
| **DataForSEO** (Google Organic SERP API) | **$0.0006** Standard (~5m) · **$0.0012** Priority (~1m) · **$0.0020** Live (~6s) | €0.00056 / €0.00112 / €0.00187 | Per SERP (10 results) | On-demand (caller schedules) | **$50 minimum top-up**, balance never expires. Extra crawl depth adds +1 base price per extra 10 results (top 100 ≈ up to 10× unless using depth discount). | high | [DataForSEO SERP Pricing](https://dataforseo.com/pricing/google-serp/google-organic-serp-api) (2026-12-21) |
| **Serper.dev** | **$50** (50k = **$0.001/q**) · $375 (500k = $0.00075) · $1,250 (2.5M = $0.0005) · $3,750 (12.5M = $0.0003) | €0.00093 down to €0.00028/query | Prepaid credit pack | On-demand (1–2s live) | **$50 minimum pack**; **credits expire after 6 months**; 50–300 queries/sec; excludes VAT/tax. (Strale's current upstream for `keyword-rank-check`.) | high | [Serper.dev](https://serper.dev/) (2026-12-21) |
| **SerpApi** | Free $0 (250) · Starter **$25** (1k = **$0.025/q**) · Dev $75 (5k = $0.015) · Prod $150 (15k = $0.010) · Big Data $275 (30k = $0.0092) | €0.0234 down to €0.0086/search | Monthly subscription | On-demand | Monthly search pool; throughput cap 50 (Free), 200 (Starter), 1,000 (Dev), 3,000 (Prod), 6,000 (Big Data) searches/hr; unused searches do not roll over. *(Note: SerpApi is excluded as an upstream vendor under Strale's DQ-39; cited here solely as a buyer price benchmark.)* | high | [SerpApi Pricing](https://serpapi.com/pricing) (2026-12-21) |
| **SERPRobot** | **$4.99/mo per SERP Bot** | €4.66/mo | Monthly per bot | **Daily** (75 keyword updates / 24h per bot) | 2,250 checks/mo per bot (**€0.0021/check** if fully used). 14-day free trial. Scale linearly by adding bots. | high | [SERPRobot Pricing](https://www.serprobot.com/pricing) (2026-12-21) |
| **Nightwatch** (Starter / Pro / Agency) | **€79 / €159 / €399 mo** (billed yearly; 20% off monthly) | €79 / €159 / €399 mo | Monthly keyword tier (flat team) | **Daily** + real-time on-demand | Starter: 500 keywords + 50 AI prompts, 5 sites, MCP included (15k checks/mo = **€0.0053/check**); Pro: 2,500 kw, API access; Agency: 7,500 kw. | high | [Nightwatch Pricing](https://nightwatch.io/pricing/) (2026-12-21) |
| **AccuRanker** (Pro / Expert) | **€229/mo** (2k kw) · **€809/mo** (10k kw) | €229 / €809 mo | Monthly keyword tier | **Daily** + on-demand | Pro: 2,000–5,000 keywords (**€0.0038/check** at 2k daily); Expert: 10,000–20,000 keywords + unlimited read API. Unlimited domains & seats. | high | [AccuRanker Pricing](https://www.accuranker.com/pricing/) (2026-12-21) |
| **x402 Bazaar peers** | **$0.003–$0.050 USDC/call** | €0.0028–€0.0467 | Per call (Base/Polygon USDC) | On-demand | `openwebninja` & `fastaf` $0.003; `weblens` $0.005; `x402atlas` $0.01; `duoleads` $0.018; `kadec0` $0.05. Strale live at $0.162 (€0.15). | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| **Apify Store Actors** | **$0.00205–$0.00455/SERP** (Free) down to $0.00185 (Gold) | €0.0019–€0.0043 | Pay-per-event | On-demand or cron | `apify/google-search-scraper` (259k users) $0.00455 Free / $0.00185 Gold per SERP page. | high | [Apify Google Search](https://apify.com/apify/google-search-scraper) (2026-12-21) |

### 4.4 Tech-stack change monitoring

| Competitor | Price (native) | EUR equiv. | Billing unit | Check frequency | Limits | Conf. | Source & date |
|---|---:|---:|---|---|---|---|---|
| **Wappalyzer (SaaS plans)** | Free $0 · Plus $15/mo annual ($25 monthly) · **Pro $200/mo** annual ($2,400/yr) · **Business $375/mo** annual ($4,500/yr) | €0 · €14.01 · **€186.85** · **€350.34 mo** | Monthly subscription (annualized) | Continuous Watchlist alerts (exact re-crawl cadence not stated on pricing page) | Pro: **100 websites on Watchlist**, 5,000 bulk lookups/mo, 2 technologies/mo, 1 seat. Business: **1,000 websites on Watchlist**, 20,000 API credits/mo, 5 seats. | high | [Wappalyzer Pricing](https://www.wappalyzer.com/pricing) (2026-12-21) |
| **Wappalyzer (PAYG API credits)** | **500 credits = $49 ($0.098/credit)** · **1,250 credits = $99 ($0.079/credit)** · Business packs $0.03 down to $0.0027/credit | **€0.0916 / €0.0738 per credit** (PAYG) | Prepaid API credit (no subscription needed on Free/Pro) | On-demand (caller schedules) | 1 credit = 1 cached website lookup; pricing page explicitly notes **"Live lookups cost more"** (exact live multiplier not shown on pricing page). | high | [Wappalyzer Pricing](https://www.wappalyzer.com/pricing) (2026-12-21) |
| **BuiltWith** | Free single UI lookup · **Basic $295/mo** · **Pro $495/mo** · **Team $995/mo** (2 mo free yearly) | **€275.60 / €462.44 / €929.56 mo** | Monthly subscription | **Weekly** database updates (541M domains) | Basic: 2 technologies, 2 keywords, 1 login; Pro: unlimited reports, 1 login; Team: unlimited logins, API/MCP/SDK. Very high fixed entry floor. | high | [BuiltWith Plans](https://builtwith.com/plans) (2026-12-21) |
| **WhatCMS.org API** | Free $0 (500) · **$20/mo** (10k = **$0.002/call**) · $40/mo (20k) · $80/mo (50k) · up to $800/mo (1M = $0.0008) | €0 · €18.68/mo (€0.0019/call) | Monthly detection quota | On-demand (caller schedules) | Rate limits: 1 URL/10s (Free), 1/5s ($20), 1/2s ($40), 1/s ($80–$150), 4/s ($300+). Focuses on CMS, hosting, themes — narrower than full marketing/JS stack; no native change diffing. | high | [WhatCMS API](https://whatcms.org/API) (2026-12-21) |
| **Changedetection.io** *(general web change workaround)* | **$0** self-hosted (open source) · **$8.99/mo** hosted (2 mo free yearly) | €0 / €8.40 mo | Monthly hosted instance | **From ~5 min** per runner | Hosted includes up to **5,000 URLs**, 1 real Chrome browser, 170+ alert channels, CSS/XPath/JSON filters. Detects raw HTML/text diffs, not structured technology taxonomies. | high | [Changedetection.io](https://changedetection.io/) (2026-12-21) |
| **Visualping** *(general web change workaround)* | Free $0 (5 pages, 150 checks) · Personal ~$10–$50/mo · Business ~$100+/mo (20k checks) | €0 · ~€9.34–€46.71 · ~€93.42+ mo | Monthly check volume | 60 min (Free); down to **2 min** (paid) | Interactive pricing calculator is JS-rendered on `visualping.io/pricing`; visual/text/AI page change monitoring, not tech-stack fingerprinting. | moderate | [Visualping Pricing](https://visualping.io/pricing) (2026-12-21, relayed) |
| **x402 Bazaar peers** | **$0.001–$0.050 USDC/call** | €0.0009–€0.0467 | Per call (Base USDC) | On-demand (**stateless only**) | `apikeg` $0.001; `weblens` $0.005; `datakoot` $0.01; `duoleads` $0.024; `ai-data-marketplace` $0.05. **No stateful diff/change monitor observed.** Strale live at $0.0324 / $0.324. | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| **Apify Store Actors** | $0.00205 (`magicfingers`) · $0.037 (`automation-lab`) · **$0.10** (`nexgendata`) | €0.0019 · €0.0346 · **€0.0934** | Pay-per-event | On-demand or cron | `nexgendata/wappalyzer-replacement` (1,517 users) proves strong demand at $0.10/lookup. | high | [Apify Wappalyzer Alt](https://apify.com/nexgendata/wappalyzer-replacement) (2026-12-21) |

### 4.5 SSL expiry monitoring

| Competitor | Price (native) | EUR equiv. | Billing unit | Check frequency | Limits | Conf. | Source & date |
|---|---:|---:|---|---|---|---|---|
| **SSLMate Cert Spotter** | **Hobbyist $15/mo** ($150/yr) · **Startup $100/mo** | **€14.01/mo** · €93.42/mo | Monthly per endpoint tier | **Hourly** cert health (Hobbyist) / **15 min** (Startup) + continuous CT log monitoring | Hobbyist: **20 endpoints**, port 443, 1 IPv4 + 1 IPv6, 30-day audit log (~€0.70/endpoint/mo). Startup: **150 endpoints**, unlimited ports/IPs, DNS/registrar integrations. 30-day free trial. | high | [SSLMate Pricing](https://sslmate.com/pricing/certspotter) (2026-12-21) |
| **TrackSSL** | Free $0 (2 certs) · Starter ~$17–$19/mo (20 certs) · Growth ~$35–$39/mo (80 certs) | €0 · ~€16–€18 · ~€33–€36 mo | Monthly per certificate tier | Automated daily/periodic checks | `trackssl.com/pricing/` returned Cloudflare HTTP 520 on 2026-12-21; tier counts and prices relayed from prior index summaries. | moderate | [TrackSSL Pricing](https://trackssl.com/pricing/) (2026-12-21, HTTP 520 / relayed) |
| **Oh Dear** (SSL bundled) | From **€15/mo** (2 sites) · €49/mo (10 sites) · €149/mo (50 sites) | €15 / €49 / €149 mo | Monthly per site | **Every 30 minutes** | Full certificate chain & expiry check included on every plan alongside uptime and daily Lighthouse. | high | [Oh Dear Pricing](https://ohdear.app/pricing) (2026-12-21) |
| **UptimeRobot** (SSL bundled) | From **€9/mo** annual (€10 monthly) on Solo | €9/mo | Bundled in paid uptime plans | Tied to monitor check interval (60s/30s/15s) | **Excluded from Free plan** ("SSL monitoring is included only in paid plans"); Solo covers 10 monitors. | high | [UptimeRobot Pricing](https://uptimerobot.com/pricing/) (2026-12-21) |
| **HetrixTools** (SSL bundled) | **$0 Free** (15 monitors) · **$9.95/mo Pro** (30 monitors) | €0 · €9.30/mo | Bundled in uptime plans | Continuous (1-min monitor schedule) | SSL validity & expiration included even on Free forever plan (requires login every 90 days on Free). | high | [HetrixTools Pricing](https://hetrixtools.com/pricing/uptime-monitor/) (2026-12-21) |
| **x402 Bazaar peers** | **$0.005–$0.010 USDC/call** ($0.025 bundled) | €0.0047–€0.0093 (€0.0234 bundled) | Per call (Solana/Base USDC) | On-demand | `mekler.ai` $0.005; `x402atlas` $0.01; `orioncmd` $0.01 (expiry + stuck renewal); `how.is` $0.025 (full domain dossier). Strale live at $0.0324 / $0.054. | high | [CDP x402](https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources) (2026-12-21) |
| **Apify Store Actors** | **$0.001–$0.005/domain** | €0.0009–€0.0047 | Pay-per-event | On-demand or cron | `ssl-certificate-inspector` $0.002 (1 cert Free); `crt.sh` $0.001/record; `domain-authority-checker` $0.00505 bundled. | high | [Apify SSL Inspector](https://apify.com/santamaria-automations/ssl-certificate-inspector) (2026-12-21) |

## 5. Pricing rationale & Strale catalog alignment (€0.02–€1.00)

### 5.1 Where Strale's current manifests sit vs the market

Strale already ships point-in-time capabilities covering all five areas (checked in `manifests/*.yaml` on 2026-12-21), but none yet store prior state to emit structured change diffs:

| Existing manifest | Current price | Upstream cost class | Market fit verdict |
|---|---:|---|---|
| [manifests/uptime-check.yaml](manifests/uptime-check.yaml) | €0.02 | `free_unlimited` (direct HTTP) | **Keep at €0.02.** Already at the €0.02 floor; competitive for ad-hoc agent verification and daily/weekly checks, uncompetitive by design for 1-min polling. |
| [manifests/page-speed-test.yaml](manifests/page-speed-test.yaml) | €0.05 | `free_quota` (Google PSI, 25k/day; ToS check pending) | **Keep at €0.05.** Clean sweet spot between x402 ($0.015–$0.018) and GTmetrix Micro (~$0.10/test). Add a dual-device + regression-diff run at **€0.08** if monitoring is added. |
| [manifests/keyword-rank-check.yaml](manifests/keyword-rank-check.yaml) | **€0.15** | `paid_prepaid` (Serper ~$0.001/call; written approval recorded) | **Overpriced for recurring rank monitoring.** 3×–50× above x402 SERPs and 6× above SerpApi Starter. Lower single-keyword monitoring to **€0.05** (~98% gross margin) and/or offer a **10-keyword batch monitoring run at €0.20** (€0.02/keyword effective). |
| [manifests/tech-stack-detect.yaml](manifests/tech-stack-detect.yaml) / [manifests/company-tech-stack.yaml](manifests/company-tech-stack.yaml) | €0.03 / €0.30 | `free_unlimited` / `paid_prepaid` (rendered + Claude) | **Keep €0.03 for fast HTML+DNS.** Strongest opportunity for a new stateful **tech-stack change** monitoring run at **€0.10** (rendered browser + DNS + added/removed/version-changed diff), matching Wappalyzer PAYG (€0.092) and Apify's top actor (€0.093) while undercutting $200–$495/mo SaaS. |
| [manifests/ssl-check.yaml](manifests/ssl-check.yaml) / [manifests/ssl-certificate-chain.yaml](manifests/ssl-certificate-chain.yaml) | **€0.03** / €0.05 | `free_unlimited` (direct TLS handshake) | **Trim `ssl-check` to €0.02** (or keep €0.05 for full chain). At €0.02, daily monitoring of 20 domains costs €12/mo — beating SSLMate ($15/mo) and TrackSSL (~$17–$19/mo) on a pure pay-per-run basis. |

### 5.2 Break-even analysis: when Strale beats SaaS subscriptions

Because Strale charges zero monthly base fee, per-run pricing wins whenever `(targets × runs/month × per-run price) < SaaS entry plan`:

- **SSL expiry (€0.02/run):** Beats SSLMate Hobbyist ($15/mo = €14.01) up to **700 checks/month** — i.e., **23 domains checked daily** or **160 domains checked weekly**.
- **Page speed (€0.05/run single / €0.08 dual+diff):** Beats GTmetrix Advanced ($24.99/mo = €23.35) up to **467 single checks/month** (15 pages daily) and beats DebugBear (~€117/mo) up to **2,340 single checks/month** (78 pages daily).
- **Search ranking (€0.05 single / €0.20 per 10-keyword batch):**
  - At **€0.05/keyword**, beats Nightwatch Starter (€79/mo) up to **1,580 checks/month** (~52 keywords daily or ~365 weekly).
  - At **€0.20 per 10-keyword batch**, beats Nightwatch Starter up to **3,950 keyword-checks/month** (~130 keywords daily) and beats AccuRanker (€229/mo) up to **11,450 keyword-checks/month** (~380 keywords daily).
  - *Honest limit:* Ultra-budget SERPRobot ($4.99/mo for 75 daily keywords = €4.66/mo) still beats per-run APIs for human SEO freelancers who only need a dashboard and more than ~3 daily keywords. Strale wins where an **agent or developer needs programmatic JSON + zero subscription + low/bursty volume**.
- **Tech-stack change (€0.10/run rendered+diff):** Beats Wappalyzer Pro ($200/mo = €186.85 for 100 Watchlist sites) up to **1,868 runs/month** — i.e., **431 domains checked weekly** or **1,868 domains checked monthly** — and beats BuiltWith Basic (€275.60/mo) up to **2,756 runs/month**.
- **Uptime (€0.02/run):** Only beats UptimeRobot Solo (€9/mo) below **450 checks/month** (e.g., 15 URLs checked once a day, or ad-hoc agent pre-flight checks). Never beats SaaS for 1-minute or 5-minute continuous polling.

### 5.3 Why Strale can command a modest premium over raw x402 Bazaar & Apify prices

Raw x402 Bazaar endpoints ($0.001–$0.018) and Apify PPE actors ($0.0005–$0.037) are cheaper per raw HTTP call than €0.02–€0.10. Strale justifies the €0.02–€0.25 band only when it delivers four things those marketplaces routinely lack:

1. **Reliability & zero-charge failure handling:** Unlike `apimesh.xyz` (21 listed x402 routes all returning HTTP 404 on 2026-12-21), Strale enforces tested schemas, guaranteed output fields, and zero charge on refused/failed runs.
2. **One integration across all five jobs:** A developer or agent replaces 3–5 separate RapidAPI/SaaS keys or brittle Apify Actor schemas with one MCP server / REST API / x402 wallet rail.
3. **Stateful diffing (not just raw snapshots):** Especially for **tech-stack change** (€0.10) and **page-speed / rank regression**, returning `added`, `removed`, `delta`, and `previous_checked_at` turns a $0.005 commodity scrape into a high-value monitoring event.
4. **Composite monitoring bundles (€0.05 light / €0.25 full weekly):** Amortizes per-run transaction overhead across uptime, SSL, speed, tech stack, and rankings in one call.

### 5.4 Open items before any price change or product build

- This document is market evidence only. Any price change on existing capabilities (`keyword-rank-check`, `ssl-check`) or creation of new stateful/bundled monitoring capabilities requires a decision record and, for new capabilities, founder approval under [docs/company/CHARTER.md](docs/company/CHARTER.md).
- Before scaling `page-speed-test` as a scheduled monitoring product, resolve the pending `data_access` check in [manifests/page-speed-test.yaml](manifests/page-speed-test.yaml) regarding Google PageSpeed Insights API resale terms (or benchmark self-hosted Lighthouse on Strale compute).
