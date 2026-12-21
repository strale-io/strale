---
doc_type: research
type: product
topic: bundle-ideas
question: Which 15 new single-call bundles priced between EUR 0.02 and EUR 1.00 can Strale assemble solely from existing active, non-deactivated capabilities without duplicating current solutions or collecting data on private people?
date: 2026-12-22
status: current
decisions:
  - DEC-20260815-A
  - DEC-20261023-A
  - DEC-20261023-B
sources:
  - apps/api/src/capabilities/auto-register.ts
  - apps/api/src/db/solution-catalogue.ts
  - apps/api/src/db/seed-solutions.ts
  - apps/api/scripts/seed-kyb-solutions.ts
  - apps/api/src/lib/solution-pricing.ts
  - apps/api/src/lib/solution-executor.ts
  - https://corporate.visa.com/en/sites/visa-perspectives/security-trust/the-threats-landscape-of-agentic-commerce.html
  - https://www.signifyd.com/blog/agentic-commerce-fraud/
  - https://www.apivoid.com/api/site-trustworthiness/
  - https://www.apivoid.com/pricing/
  - https://www.scamadviser.com/scamadviser-api
  - https://dev.to/martinpython/automate-eu-b2b-customer-onboarding-in-n8n-vies-vat-sanctions-iban-checks-live-tested-bgh
  - https://apify.com/henrycrawl/sanctions-vat-iban-check/api/cli
  - https://www.automationanywhere.com/company/blog/vendor-onboarding-software
  - https://www.chromatic.com/blog/developers-guide-to-european-accessibility-act-2025/
  - https://getwcag.com/en/blog/european-accessibility-act-and-wcag-22-what-you-need-to-know-in-2025
  - https://github.com/marketplace/actions/lighthouse-check
  - https://n8n.io/workflows/5940-automated-website-audit-and-personalized-outreach-with-lighthouse-and-gpt-4/
  - https://www.vendr.com/marketplace/middesk
  - https://www.capterra.com/p/199701/Persona/pricing/
  - https://apify.com/donzely/gleif-lei-ownership
  - https://dev.to/afx/we-probed-20338-x402-endpoints-161-are-agent-honeypots-4c3n
  - https://agentgrade.com/tools/x402-checker
  - https://forgemesh.io/scan
  - https://www.mycarrierportal.com/features/pricing/
  - https://www.carrierassure.com/pricing
  - https://www.reddit.com/r/FreightBrokers/comments/1f154d6/best_vetting_system/
  - https://zonos.com/docs/supply-chain/landed-cost/create-a-landed-cost
  - https://www.avalara.com/us/en/blog/eu-customs-inbound-handling-fee.html
  - https://taxation-customs.ec.europa.eu/customs/customs-procedures-import-and-export/customs-operations/economic-operators-registration-and-identification-number-eori_en
  - https://socket.dev/blog/slopsquatting-how-ai-hallucinations-are-fueling-a-new-class-of-supply-chain-attacks
  - https://www.endorlabs.com/learn/slopsquatting-when-ai-agents-hallucinate-malicious-packages
  - https://www.wiz.io/blog/github-action-tj-actions-changed-files-supply-chain-attack-cve-2025-30066
  - https://github.com/advisories/ghsa-mrrh-fwg8-r2c3
  - https://docs.gitguardian.com/internal-monitoring/prevent/detect-secrets-in-real-time-in-github
  - https://www.upguard.com/pricing/vendor-risk
  - https://www.vanta.com/products/third-party-risk-management
  - https://n8n.io/workflows/20611-detect-recalled-shopify-products-with-cpsc-fda-openai-slack-and-google-sheets/
  - https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information
  - https://open.fda.gov/apis/food/enforcement/
  - https://dev.to/ismail183/sepa-pain001-xml-in-5-minutes-generate-and-validate-for-free-3nfg
  - https://compliance.bltech.tech/tools/sepa-validator
  - https://sec-api.io/pricing
  - https://finnhub.io/pricing-fundamental-data
  - https://site.financialmodelingprep.com/developer/docs/stable/financials-latest
  - https://www.gleif.org/en/lei-data/gleif-api
  - https://ofac.treasury.gov/media/6186/download?inline
  - https://www.moodys.com/web/en/us/capabilities/company-reference-data/data-applications.html
  - https://rapidlei.com/knowledge-base/what-is-level-1-and-level-2-legal-entity-data/
  - https://censys.com/resources/pricing/
  - https://haveibeenpwned.com/Subscription
  - https://securitytrails.com/
---

# 15 new bundles from active tools Strale already runs

All repository files and public demand sources cited below were inspected on **2026-12-21**. Report-only research: no capabilities were added, no existing files were modified, no paid APIs or accounts were used.

## 1. Answer first

1. **Strale already has 329 active, non-deactivated capabilities** across `manifests/*.yaml` (361 total manifests minus 32 manifests listed in `DEACTIVATED` in `apps/api/src/capabilities/auto-register.ts:L33-L395`, where 44 total slugs are deactivated; 0 active manifests are missing executors).
2. **Existing bundles leave clear €0.02–€1.00 gaps.** The repo defines 47 general solutions in `apps/api/src/db/solution-catalogue.ts:L75-L2918` plus 63 country-specific KYB/Invoice solutions (`kyb-essentials-{cc}` at €1.50, `kyb-complete-{cc}` at €2.50, `invoice-verify-{cc}` at €2.50 across 21 countries in `apps/api/scripts/seed-kyb-solutions.ts:L71-L95,L195-L643`). Several newly shipped, high-value capabilities — including `company-status-check`, `us-carrier-check`, `paid-api-preflight`, `gleif-l2-children-lookup`, `us-product-recall-search`, `fda-safety-search`, `workflow-security-audit`, `cert-transparency-search`, `breach-exposure-check`, `return-policy-extract`, `terms-of-service-extract`, and `sepa-xml-validate` — are not yet packaged into sub-€1.00 workflow bundles.
3. **All 15 bundles below require zero new executors**, fit Strale's €0.02–€1.00 per-call band (`apps/api/src/db/seed-solutions.ts:L149-L151`), follow the orchestration syntax supported by `apps/api/src/lib/solution-executor.ts:L10-L15`, and avoid collecting data on private individuals.
4. **Top 3 highest-conviction launches first:**
   - **`supplier-quick-check` (€0.65 vs €0.45 sum):** multi-country sub-€1.00 supplier re-check combining `company-status-check`, VIES VAT, IBAN/bank lookup, company-only sanctions, domain age, and a plain-language risk summary — fills the gap below €1.50–€2.50 single-country KYB bundles.
   - **`online-shop-trust-check` (€0.79 vs €0.66 sum):** pre-checkout merchant vetting for shopping agents (domain age, reputation, SSL, corporate contact transparency, return policy, and terms of service).
   - **`us-carrier-vetting-check` (€0.85 vs €0.59 sum):** freight-broker carrier vetting anchored on `us-carrier-check` (FMCSA open data) plus company-only sanctions/adverse media, dispatch domain age/SPF/DMARC, address check, and risk narrative — pay-per-load alternative to $149–$500+/month carrier portals.

---

## 2. Guardrails & methodology

- **Active-tool gate:** Every capability slug below was verified to exist in `manifests/<slug>.yaml`, have an executor in `apps/api/src/capabilities/<slug>.ts`, and NOT appear in `DEACTIVATED` (`apps/api/src/capabilities/auto-register.ts:L33-L395`). Deactivated tools (`trustpilot-score`, `price-compare`, `product-search`, `gdpr-fine-lookup`, `ip-geolocation`, `ip-risk-score`, `token-security-check`, `wallet-risk-score`, `phishing-site-check`, `github-user-profile`, `keyword-suggest`, `us-court-search`, `eu-court-case-search`, `eu-trademark-search`, etc.) are strictly excluded.
- **No-duplicate gate:** Every bundle was cross-checked against all 47 entries in `apps/api/src/db/solution-catalogue.ts` and all 63 country templates in `apps/api/scripts/seed-kyb-solutions.ts`. Where an adjacent solution exists, the exact difference is stated.
- **No private-person data gate:** None of the 15 bundles profiles, enriches, or collects data on private individuals. Individual-oriented capabilities (`pep-check`, `officer-pep-screen`, `resume-parse`, `uk-disqualified-director-check`, `uk-companies-house-officers`, `beneficial-ownership-lookup`, `age-verify`, `id-number-validate`, `name-parse`, personal `email-validate` / `phone-validate`) are excluded. Wherever `sanctions-check` (`manifests/sanctions-check.yaml:L20-L26`) or `adverse-media-check` (`manifests/adverse-media-check.yaml:L23-L28`) is used, `entity_type` is pinned to `"company"`. `domain-contact-extract` (`manifests/domain-contact-extract.yaml:L1,L20`) extracts published corporate role channels and explicitly withholds personal email addresses (`personal_addresses_withheld`).
- **Pricing baseline:** `apps/api/src/lib/solution-pricing.ts:L24-L30` defines dynamic bundle markups of `1.25x` (`data-lookup`), `1.40x` (`verification`), `1.75x` (`compliance`), and `1.30x` (default). Each proposed price stays inside €0.02–€1.00 and states its exact multiplier against the component sum; three higher-sum bundles (`online-shop-trust-check`, `saas-vendor-terms-check`, `eu-import-readiness-check`) use lower convenience markups (1.20x–1.27x) to stay competitive and under €1.00.
- **Confidence note:** Public demand evidence (competing APIs, workflow templates, regulatory triggers, developer threads) proves people pay for or automate these checks today (**high confidence** on problem existence); actual per-call willingness to pay on Strale's x402/API rails remains **moderate/low confidence** until tested against live call logs.

---

## 3. Summary table of all 15 proposed bundles

| # | Proposed slug | Steps | Component sum | Proposed price | Multiplier | Primary buyer (agent / workflow) |
|---|---|---:|---:|---:|---:|---|
| 1 | `online-shop-trust-check` | 6 | €0.66 | **€0.79** | 1.20x | AI shopping / buyer agents & checkout middleware |
| 2 | `supplier-quick-check` | 7 | €0.45 | **€0.65** | 1.44x | AP / procurement agents running supplier checks & re-checks |
| 3 | `website-launch-check` | 8 | €0.59 | **€0.75** | 1.27x | Coding agents, web agencies & CI/CD deploy pipelines |
| 4 | `b2b-customer-onboarding-check` | 8 | €0.41 | **€0.55** | 1.34x | B2B SaaS / fintech self-serve signup & fraud-triage agents |
| 5 | `paid-api-trust-check` | 7 | €0.30 | **€0.40** | 1.33x | Autonomous agents buying x402 / L402 / MPP APIs |
| 6 | `us-carrier-vetting-check` | 7 | €0.59 | **€0.85** | 1.44x | Freight broker TMS workflows & dispatch agents |
| 7 | `eu-import-readiness-check` | 7 | €0.51 | **€0.65** | 1.27x | Cross-border e-commerce & trade-quoting agents |
| 8 | `oss-adoption-gate` | 5 | €0.25 | **€0.35** | 1.40x | Coding agents (Claude Code, Cursor, Devin) before install |
| 9 | `pr-security-gate` | 5 | €0.25 | **€0.35** | 1.40x | PR review bots & CI/CD merge-gate workflows |
| 10 | `saas-vendor-terms-check` | 6 | €0.78 | **€0.95** | 1.22x | IT procurement, legal-ops & TPRM triage agents |
| 11 | `product-safety-recall-check` | 5 | €0.20 | **€0.28** | 1.40x | Marketplace compliance & catalog-merchandising agents |
| 12 | `sepa-batch-preflight` | 6 | €0.15 | **€0.22** | 1.47x | ERP / treasury automation agents before bank upload |
| 13 | `us-public-company-brief` | 6 | €0.35 | **€0.45** | 1.29x | Equity-research, credit & enterprise sales agents |
| 14 | `corporate-hierarchy-map` | 6 | €0.58 | **€0.80** | 1.38x | Sanctions-compliance (OFAC 50%), credit & supply-chain agents |
| 15 | `domain-attack-surface-check` | 7 | €0.30 | **€0.45** | 1.50x | AppSec / vendor-triage & external attack-surface agents |

---

## 4. Detailed bundle specifications

### Bundle 1: `online-shop-trust-check` — Online-Shop Trust & Return Policy Check

**What it solves:** Lets a shopping agent verify whether an unfamiliar online store is an established, transparent merchant with clear return and legal terms before placing an order. Distinct from `domain-trust` (`apps/api/src/db/solution-catalogue.ts:L1516`), which checks only DNS/WHOIS/SSL/headers and knows nothing about return policies, terms of service, or merchant contact pages.

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Parallel 1 | `domain-age-check` | `manifests/domain-age-check.yaml:L1,L7` | €0.03 | `domain: $input.domain` |
| 2 | Parallel 1 | `domain-reputation` | `manifests/domain-reputation.yaml:L4,L10` | €0.05 | `domain: $input.domain` |
| 3 | Parallel 1 | `ssl-check` | `manifests/ssl-check.yaml:L4,L10` | €0.03 | `domain: $input.domain` |
| 4 | Parallel 1 | `domain-contact-extract` | `manifests/domain-contact-extract.yaml:L1,L20` | €0.05 | `domain: $input.domain` |
| 5 | Parallel 1 | `return-policy-extract` | `manifests/return-policy-extract.yaml:L4,L10` | €0.20 | `url: $input.return_policy_url` |
| 6 | Parallel 1 | `terms-of-service-extract` | `manifests/terms-of-service-extract.yaml:L4,L10` | €0.30 | `url: $input.terms_url` |

- **Component sum:** 3 + 5 + 3 + 5 + 20 + 30 = **66c (€0.66)**.
- **Proposed price:** **€0.79 (79c)** — **1.20x** (+13c convenience margin). Intentionally priced below the 1.40x `verification` tier (`apps/api/src/lib/solution-pricing.ts:L26`) so buyer agents can justify running it ahead of €50–€200 checkouts. Note: optional `return_policy_url` / `terms_url` inputs degrade cleanly via `isAbsentStepInput` (`apps/api/src/lib/solution-executor.ts:L69-L71`) if a store omits one.
- **Who buys it:** Builders of AI shopping assistants, agentic checkout middleware (ACP/UCP), corporate-card browser extensions, and marketplace onboarding teams.
- **Public demand evidence (read 2026-12-21):**
  - Visa's threat landscape report on agentic commerce warns that autonomous shopping agents face fake storefronts and brand impersonation and need automated pre-checkout merchant verification (`https://corporate.visa.com/en/sites/visa-perspectives/security-trust/the-threats-landscape-of-agentic-commerce.html`).
  - Signifyd documents rising agentic-commerce fraud and fake-merchant risk (`https://www.signifyd.com/blog/agentic-commerce-fraud/`).
  - Dedicated merchant-trust APIs exist as standalone paid products: APIVoid sells a Site Trustworthiness API starting around $20–$24/mo for 50k credits (`https://www.apivoid.com/api/site-trustworthiness/`, `https://www.apivoid.com/pricing/`), and Scamadviser sells a B2B Domain Trust Score API for PSPs and marketplaces (`https://www.scamadviser.com/scamadviser-api`) — neither extracts structured return windows or terms-of-service clauses in the same call.

---

### Bundle 2: `supplier-quick-check` — Cross-Border Supplier Status & Payment Pre-Check

**What it solves:** A single multi-country, sub-€1.00 check that confirms a supplier is still active in its official national registry (with insolvency flags where published), validates its VAT and IBAN/bank routing, screens the company against sanctions, checks its domain age, and produces a plain-language summary. Distinct from `vendor-onboard` (Sweden-only, €1.50, `apps/api/src/db/solution-catalogue.ts:L1858`), `vendor-risk-assess` (US-only, €1.80, `apps/api/src/db/solution-catalogue.ts:L1075`), and the 21 country-specific `kyb-essentials-{cc}` bundles (€1.50 each, `apps/api/scripts/seed-kyb-solutions.ts:L195-L203`).

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Sequential | `company-status-check` | `manifests/company-status-check.yaml:L1,L15` | €0.08 | `country: $input.country`, `identifier: $input.identifier` |
| 2 | Parallel 1 | `vat-validate` | `manifests/vat-validate.yaml:L18,L24` | €0.02 | `vat_number: $input.vat_number` |
| 3 | Parallel 1 | `iban-validate` | `manifests/iban-validate.yaml:L4,L10` | €0.05 | `iban: $input.iban` |
| 4 | Parallel 1 | `iban-to-bank` | `manifests/iban-to-bank.yaml:L1,L7` | €0.02 | `iban: $input.iban` |
| 5 | Parallel 1 | `sanctions-check` | `manifests/sanctions-check.yaml:L1,L7` | €0.20 | `name: $steps[0].company_name`, `entity_type: "company"` |
| 6 | Parallel 1 | `domain-age-check` | `manifests/domain-age-check.yaml:L1,L7` | €0.03 | `domain: $input.supplier_domain` |
| 7 | Sequential | `risk-narrative-generate` | `manifests/risk-narrative-generate.yaml:L1,L7` | €0.05 | `check_results: $all_results`, `context: "kyb"` |

- **Component sum:** 8 + 2 + 5 + 2 + 20 + 3 + 5 = **45c (€0.45)**.
- **Proposed price:** **€0.65 (65c)** — **1.44x** (tracks the 1.40x `verification` tier in `apps/api/src/lib/solution-pricing.ts:L26`, rounded to 5c). Undercuts €1.50 country KYB bundles by 57% to make routine supplier re-checks economical.
- **Who buys it:** Builders of AP automation agents, ERP/procurement workflow bots (n8n/Make/Zapier), and SME spend platforms without enterprise Trustpair/Coupa contracts.
- **Public demand evidence (read 2026-12-21):**
  - Developers already hand-assemble this exact check chain in workflow tools: a live-tested n8n tutorial combines VIES VAT, sanctions, and IBAN validation for EU B2B onboarding (`https://dev.to/martinpython/automate-eu-b2b-customer-onboarding-in-n8n-vies-vat-sanctions-iban-checks-live-tested-bgh`).
  - Commercial wrappers sell the exact combination on Apify (`https://apify.com/henrycrawl/sanctions-vat-iban-check/api/cli`).
  - Enterprise AP vendors highlight automated tax ID, bank-code, and watchlist checks at onboarding and pre-payment as core fraud controls (`https://www.automationanywhere.com/company/blog/vendor-onboarding-software`).

---

### Bundle 3: `website-launch-check` — Website Launch & Pre-Deploy QA Gate

**What it solves:** One pre-launch gate for web and coding agents that catches the classic production launch failures in parallel: broken uptime/redirects, accidental `Disallow: /` in `robots.txt`, missing XML sitemap, missing HTTP security headers, broken social-share OG cards, poor Core Web Vitals, and WCAG 2.1 accessibility violations. Distinct from `website-health` (3 steps, €0.40, `apps/api/src/db/solution-catalogue.ts:L785`), `page-seo-check` (4 steps, €0.30, `apps/api/src/db/solution-catalogue.ts:L2773`), and `website-security-audit` (4 steps, €0.45, `apps/api/src/db/solution-catalogue.ts:L1252`), none of which include `robots-txt-parse`, `sitemap-parse`, `redirect-trace`, or `accessibility-audit`.

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Parallel 1 | `uptime-check` | `manifests/uptime-check.yaml:L4,L10` | €0.02 | `url: $input.url` |
| 2 | Parallel 1 | `redirect-trace` | `manifests/redirect-trace.yaml:L4,L10` | €0.05 | `url: $input.url` |
| 3 | Parallel 1 | `robots-txt-parse` | `manifests/robots-txt-parse.yaml:L4,L10` | €0.02 | `url: $input.url` |
| 4 | Parallel 1 | `sitemap-parse` | `manifests/sitemap-parse.yaml:L4,L10` | €0.05 | `url: $input.url` |
| 5 | Parallel 1 | `header-security-check` | `manifests/header-security-check.yaml:L4,L10` | €0.05 | `url: $input.url` |
| 6 | Parallel 1 | `og-image-check` | `manifests/og-image-check.yaml:L4,L10` | €0.05 | `url: $input.url` |
| 7 | Parallel 1 | `page-speed-test` | `manifests/page-speed-test.yaml:L4,L11` | €0.05 | `url: $input.url` |
| 8 | Parallel 1 | `accessibility-audit` | `manifests/accessibility-audit.yaml:L4,L10` | €0.30 | `url: $input.url` |

- **Component sum:** 2 + 5 + 2 + 5 + 5 + 5 + 5 + 30 = **59c (€0.59)**.
- **Proposed price:** **€0.75 (75c)** — **1.27x** (aligns with `data-lookup` 1.25x / default 1.30x in `apps/api/src/lib/solution-pricing.ts:L25,L30`). Cheap enough to trigger automatically on staging previews or post-deploy webhooks.
- **Who buys it:** Autonomous web-building agents (v0, Lovable, Bolt, Claude Code), digital agencies launching client sites, and CI/CD post-deploy workflows.
- **Public demand evidence (read 2026-12-21):**
  - The EU European Accessibility Act (EAA, enforced from June 2025) pushed WCAG 2.1/2.2 AA compliance into automated CI/CD launch gates for EU-facing sites (`https://www.chromatic.com/blog/developers-guide-to-european-accessibility-act-2025/`, `https://getwcag.com/en/blog/european-accessibility-act-and-wcag-22-what-you-need-to-know-in-2025`).
  - Developers stitch Lighthouse CI actions and n8n audit workflows together for launch QA (`https://github.com/marketplace/actions/lighthouse-check`, `https://n8n.io/workflows/5940-automated-website-audit-and-personalized-outreach-with-lighthouse-and-gpt-4/`).

---

### Bundle 4: `b2b-customer-onboarding-check` — New B2B Customer Signup & Entity Verification

**What it solves:** Lightweight, strictly corporate B2B signup triage: detects the country/format of a supplied company ID, resolves it against GLEIF where an LEI exists, validates EU VAT, checks domain age, domain reputation, corporate email authentication (SPF/DMARC/DKIM — no personal email lookup), and business address validity, then returns a risk summary. Distinct from `customer-risk-screen` (€1.00, individual/entity AML screening with `pep-check`, `apps/api/src/db/solution-catalogue.ts:L1665`) and `lead-enrich` (€0.65, sales tech-stack lookup, `apps/api/src/db/solution-catalogue.ts:L1172`).

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Sequential | `company-id-detect` | `manifests/company-id-detect.yaml:L1,L7` | €0.05 | `id: $input.company_id` |
| 2 | Parallel 1 | `entity-resolve` | `manifests/entity-resolve.yaml:L1,L5` | €0.15 | `identifier: $input.company_id`, `country: $input.country` |
| 3 | Parallel 1 | `vat-validate` | `manifests/vat-validate.yaml:L18,L24` | €0.02 | `vat_number: $input.vat_number` |
| 4 | Parallel 1 | `domain-age-check` | `manifests/domain-age-check.yaml:L1,L7` | €0.03 | `domain: $input.domain` |
| 5 | Parallel 1 | `domain-reputation` | `manifests/domain-reputation.yaml:L4,L10` | €0.05 | `domain: $input.domain` |
| 6 | Parallel 1 | `email-auth-check` | `manifests/email-auth-check.yaml:L1,L7` | €0.03 | `domain: $input.domain` |
| 7 | Parallel 1 | `address-validate` | `manifests/address-validate.yaml:L1,L12` | €0.03 | `address: $input.business_address`, `country_code: $input.country` |
| 8 | Sequential | `risk-narrative-generate` | `manifests/risk-narrative-generate.yaml:L1,L7` | €0.05 | `check_results: $all_results`, `context: "kyb"` |

- **Component sum:** 5 + 15 + 2 + 3 + 5 + 3 + 3 + 5 = **41c (€0.41)**.
- **Proposed price:** **€0.55 (55c)** — **1.34x** (between 1.30x default and 1.40x `verification`). Roughly 75–85% cheaper per verification than Middesk ($2–$5/check on $10k–$15k/yr minimums) with zero annual commitment.
- **Who buys it:** B2B SaaS startups fighting free-trial/API-credit abuse, B2B marketplaces approving seller accounts, and fintech onboarding agents needing fast pre-KYB triage.
- **Public demand evidence (read 2026-12-21):**
  - SaaS procurement data shows B2B verification buyers paying ~$2–$5 per check and $10k–$15k+ annual minimums for Middesk (`https://www.vendr.com/marketplace/middesk`) and $250+/mo starter tiers for Persona before full KYB unlocks (`https://www.capterra.com/p/199701/Persona/pricing/`).
  - Third-party wrappers charge for GLEIF LEI lookups because integrating raw entity resolution plus domain/VAT checks takes custom plumbing (`https://apify.com/donzely/gleif-lei-ownership`).

---

### Bundle 5: `paid-api-trust-check` — Paid API (x402 / L402 / MPP) Pre-Payment Trust Check

**What it solves:** Before an autonomous agent sends USDC or a machine-payment token to an unfamiliar paid API, this bundle inspects the live HTTP 402 payment handshake (`paid-api-preflight`), verifies endpoint health, validates the full TLS certificate chain, checks domain age and reputation, grades HTTP security headers, and checks historical domain breaches. Distinct from `domain-trust` (`apps/api/src/db/solution-catalogue.ts:L1516`), which does not inspect HTTP 402 payment challenges, endpoint health, or breach exposure.

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Parallel 1 | `paid-api-preflight` | `manifests/paid-api-preflight.yaml:L1,L7` | €0.02 | `url: $input.url` |
| 2 | Parallel 1 | `api-health-check` | `manifests/api-health-check.yaml:L4,L10` | €0.05 | `url: $input.url` |
| 3 | Parallel 1 | `ssl-certificate-chain` | `manifests/ssl-certificate-chain.yaml:L4,L10` | €0.05 | `host: $input.domain` |
| 4 | Parallel 1 | `domain-age-check` | `manifests/domain-age-check.yaml:L1,L7` | €0.03 | `domain: $input.domain` |
| 5 | Parallel 1 | `domain-reputation` | `manifests/domain-reputation.yaml:L4,L10` | €0.05 | `domain: $input.domain` |
| 6 | Parallel 1 | `header-security-check` | `manifests/header-security-check.yaml:L4,L10` | €0.05 | `url: $input.url` |
| 7 | Parallel 1 | `breach-exposure-check` | `manifests/breach-exposure-check.yaml:L1,L7` | €0.05 | `domain: $input.domain` |

- **Component sum:** 2 + 5 + 5 + 3 + 5 + 5 + 5 = **30c (€0.30)**.
- **Proposed price:** **€0.40 (40c)** — **1.33x** (near default 1.30x / `verification` 1.40x). Called once when an agent discovers and allowlists a new paid API vendor, amortised over many downstream tool calls.
- **Who buys it:** Agent wallet frameworks, MCP/x402 routers, autonomous research agents with spending budgets, and paid-API directories auditing listed endpoints.
- **Public demand evidence (read 2026-12-21):**
  - An independent probe of 20,338 x402 Bazaar endpoints documented widespread dead routes and 161 agent honeypots (including absurd payment demands) targeting blind micropayment clients (`https://dev.to/afx/we-probed-20338-x402-endpoints-161-are-agent-honeypots-4c3n`).
  - Dedicated x402 pre-payment endpoint scanners have emerged specifically to solve this problem: AgentGrade (`https://agentgrade.com/tools/x402-checker`) and ForgeMesh (`https://forgemesh.io/scan`).

---

### Bundle 6: `us-carrier-vetting-check` — US Freight Carrier Safety & Fraud Vetting

**What it solves:** Gives freight brokers and logistics agents an auditable pre-dispatch vetting bundle: checks FMCSA census status, interstate for-hire operating authority, and out-of-service orders (`us-carrier-check`), then screens the carrier's legal name against company sanctions and adverse media, checks its dispatch domain's age and SPF/DMARC setup (to flag double-brokering lookalike domains), validates its physical address, and outputs a risk narrative. Zero freight/carrier solutions exist in `apps/api/src/db/solution-catalogue.ts` or `apps/api/scripts/seed-kyb-solutions.ts`.

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Sequential | `us-carrier-check` | `manifests/us-carrier-check.yaml:L1,L7` | €0.05 | `usdot_number: $input.usdot_number`, `docket_number: $input.docket_number` |
| 2 | Parallel 1 | `sanctions-check` | `manifests/sanctions-check.yaml:L1,L7` | €0.20 | `name: $steps[0].carrier.legal_name`, `entity_type: "company"` |
| 3 | Parallel 1 | `adverse-media-check` | `manifests/adverse-media-check.yaml:L1,L7` | €0.20 | `name: $steps[0].carrier.legal_name`, `entity_type: "company"` |
| 4 | Parallel 1 | `domain-age-check` | `manifests/domain-age-check.yaml:L1,L7` | €0.03 | `domain: $input.carrier_domain` |
| 5 | Parallel 1 | `email-auth-check` | `manifests/email-auth-check.yaml:L1,L7` | €0.03 | `domain: $input.carrier_domain` |
| 6 | Parallel 1 | `address-validate` | `manifests/address-validate.yaml:L1,L12` | €0.03 | `address: $input.carrier_address`, `country_code: "US"` |
| 7 | Sequential | `risk-narrative-generate` | `manifests/risk-narrative-generate.yaml:L1,L7` | €0.05 | `check_results: $all_results`, `context: "kyb"` |

- **Component sum:** 5 + 20 + 20 + 3 + 3 + 3 + 5 = **59c (€0.59)**.
- **Proposed price:** **€0.85 (85c)** — **1.44x** (tracks 1.40x `verification` tier). Offers small brokers and AI freight-dispatch tools a pay-per-load alternative to $149–$500+/month portal subscriptions.
- **Who buys it:** Small/mid-sized US freight brokerages, AI carrier-booking/dispatch agents, and 3PL TMS builders needing documented pre-load verification.
- **Public demand evidence (read 2026-12-21):**
  - Freight brokers actively compare paid carrier-vetting stacks to stop double brokering and compromised MC numbers (`https://www.reddit.com/r/FreightBrokers/comments/1f154d6/best_vetting_system/`).
  - Incumbent vetting platforms charge substantial monthly subscriptions: Carrier Assure lists tiered monthly plans starting around $149/mo (`https://www.carrierassure.com/pricing`) and Descartes MyCarrierPortal sells enterprise/subscription tiers (`https://www.mycarrierportal.com/features/pricing/`).
  - Note: `manifests/us-carrier-check.yaml:L154` explicitly omits officer names, personal emails, phones, and street addresses; callers should be aware that FMCSA sole-proprietor legal names can be a business owner's trade name (`manifests/us-carrier-check.yaml:L211-L213`).

---

### Bundle 7: `eu-import-readiness-check` — EU Cross-Border Import Duty, VAT & EORI Check

**What it solves:** Turns a product description, origin/destination country, parcel weight, and trader EORI into a single pre-shipment EU import readiness snapshot: 6-digit HS code suggestion, EU customs duty & anti-dumping check, destination VAT rate, EU EORI trader validation, courier shipping cost estimate, Incoterms 2020 rule breakdown, and ECB exchange rate. Zero trade/customs bundles exist in `apps/api/src/db/solution-catalogue.ts`.

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Sequential | `hs-code-lookup` | `manifests/hs-code-lookup.yaml:L4,L10` | €0.03 | `product: $input.product` |
| 2 | Parallel 1 | `customs-duty-lookup` | `manifests/customs-duty-lookup.yaml:L4,L10` | €0.20 | `hs_code: $steps[0].primary_hs_code`, `origin_country: $input.origin_country`, `destination_country: $input.destination_country` |
| 3 | Parallel 1 | `vat-rate-lookup` | `manifests/vat-rate-lookup.yaml:L4,L10` | €0.03 | `country_code: $input.destination_country`, `category: $input.vat_category` |
| 4 | Parallel 1 | `eori-validate` | `manifests/eori-validate.yaml:L4,L10` | €0.05 | `eori: $input.eori` |
| 5 | Parallel 1 | `shipping-cost-estimate` | `manifests/shipping-cost-estimate.yaml:L4,L10` | €0.15 | `origin_country: $input.origin_country`, `destination_country: $input.destination_country`, `weight_kg: $input.weight_kg` |
| 6 | Parallel 1 | `incoterms-explain` | `manifests/incoterms-explain.yaml:L1,L7` | €0.03 | `incoterm: $input.incoterm` |
| 7 | Parallel 1 | `exchange-rate` | `manifests/exchange-rate.yaml:L4,L10` | €0.02 | `from: $input.origin_currency`, `to: "EUR"` |

- **Component sum:** 3 + 20 + 3 + 5 + 15 + 3 + 2 = **51c (€0.51)**.
- **Proposed price:** **€0.65 (65c)** — **1.27x** (aligns with 1.25x `data-lookup` tier). Much cheaper than Zonos's per-order landed-cost guarantee (~$2 + percentage of duties/taxes) or $500/mo catalog classification subscriptions when an agent only needs an upfront estimate.
- **Who buys it:** Cross-border e-commerce quoting agents, B2B sourcing/procurement assistants, and Shopify/ERP middleware estimating EU landed cost before checkout.
- **Public demand evidence (read 2026-12-21):**
  - EU abolition of the €150 customs-duty exemption and introduction of flat low-value parcel duties/handling fees forces cross-border merchants to calculate duties and VAT upfront (`https://www.avalara.com/us/en/blog/eu-customs-inbound-handling-fee.html`).
  - Commercial landed-cost APIs like Zonos sell dedicated API workflows combining HS classification, duty, VAT, and shipping (`https://zonos.com/docs/supply-chain/landed-cost/create-a-landed-cost`).
  - EU customs law mandates valid EORI registration for commercial imports (`https://taxation-customs.ec.europa.eu/customs/customs-procedures-import-and-export/customs-operations/economic-operators-registration-and-identification-number-eori_en`).
  - Caveat: `hs-code-lookup` is an AI-assisted 6-digit suggestion (`manifests/hs-code-lookup.yaml:L6,L56-L58`), not binding tariff information; bundle output must keep that disclaimer visible.

---

### Bundle 8: `oss-adoption-gate` — Open-Source Package & Repository Adoption Gate

**What it solves:** Before a coding agent runs `npm install` or `pip install` for a new dependency, this bundle verifies the package exists with real README/release history (`package-docs`), extracts its `repository_url`, and runs supply-chain anomaly checks (`package-security-audit`), pinned-version OSV CVE scanning (`cve-lookup`), GitHub repo maintenance & bus-factor health (`github-repo-analyze`), and commercial licence compatibility (`license-compatibility-check`). Distinct from `dependency-risk-check` (`apps/api/src/db/solution-catalogue.ts:L2623-L2679`), which runs only 2 steps (`package-security-audit` + `license-compatibility-check`) and does not fetch docs/release history, GitHub maintenance/bus-factor health, or explicit version CVE lists.

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Sequential | `package-docs` | `manifests/package-docs.yaml:L1,L6` | €0.05 | `ecosystem: $input.ecosystem`, `package: $input.package`, `version: $input.version` |
| 2 | Parallel 1 | `package-security-audit` | `manifests/package-security-audit.yaml:L1,L7` | €0.05 | `name: $input.package`, `version: $input.version`, `ecosystem: $input.ecosystem` |
| 3 | Parallel 1 | `cve-lookup` | `manifests/cve-lookup.yaml:L4,L10` | €0.05 | `package_name: $input.package`, `version: $steps[0].version`, `ecosystem: $input.ecosystem` |
| 4 | Parallel 1 | `github-repo-analyze` | `manifests/github-repo-analyze.yaml:L4,L10` | €0.05 | `url: $steps[0].repository_url` |
| 5 | Sequential | `license-compatibility-check` | `manifests/license-compatibility-check.yaml:L1,L7` | €0.05 | `licenses: $steps[1].license.spdx`, `use_case: $input.use_case` |

- **Component sum:** 5 + 5 + 5 + 5 + 5 = **25c (€0.25)**.
- **Proposed price:** **€0.35 (35c)** — **1.40x** (exact `verification` tier in `apps/api/src/lib/solution-pricing.ts:L26`). Low enough for coding agents to run as a pre-install hook whenever adding a new package.
- **Who buys it:** Coding-agent users and orchestrators (Claude Code, Cursor, Windsurf, Devin), developer platforms, and AppSec teams building pre-install MCP hooks.
- **Public demand evidence (read 2026-12-21):**
  - Socket and Endor Labs document "slopsquatting," where LLMs hallucinate plausible npm/PyPI package names in 4–22% of generation scenarios and attackers register those names with malware (`https://socket.dev/blog/slopsquatting-how-ai-hallucinations-are-fueling-a-new-class-of-supply-chain-attacks`, `https://www.endorlabs.com/learn/slopsquatting-when-ai-agents-hallucinate-malicious-packages`).
  - Note: in step 5, `license-compatibility-check` runs strictly after `package-security-audit` (avoiding the parallel-group race documented in `apps/api/src/db/solution-catalogue.ts:L2668-L2677`).

---

### Bundle 9: `pr-security-gate` — Pull Request & CI/CD Pre-Merge Security Gate

**What it solves:** One pre-merge security and quality gate for AI-generated or human pull requests: reviews the git diff for security/bug risks, scans the diff for leaked API keys/tokens/JWTs, audits modified `package.json` / `requirements.txt` dependencies, audits changed GitHub Actions workflow YAML for supply-chain flaws (mutable tags, excessive permissions, `pull_request_target`), and generates a structured PR summary + test checklist. Zero PR/CI-security bundles exist in `apps/api/src/db/solution-catalogue.ts`.

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Parallel 1 | `diff-review` | `manifests/diff-review.yaml:L1,L7` | €0.10 | `diff: $input.diff`, `focus: "security"` |
| 2 | Parallel 1 | `secret-scan` | `manifests/secret-scan.yaml:L4,L10` | €0.02 | `text: $input.diff` |
| 3 | Parallel 1 | `dependency-audit` | `manifests/dependency-audit.yaml:L4,L10` | €0.05 | `package_json: $input.package_json`, `requirements_txt: $input.requirements_txt` |
| 4 | Parallel 1 | `workflow-security-audit` | `manifests/workflow-security-audit.yaml:L1,L7` | €0.03 | `workflow: $input.workflow` |
| 5 | Parallel 1 | `pr-description-generate` | `manifests/pr-description-generate.yaml:L4,L10` | €0.05 | `diff: $input.diff`, `title: $input.title` |

- **Component sum:** 10 + 2 + 5 + 3 + 5 = **25c (€0.25)**.
- **Proposed price:** **€0.35 (35c)** — **1.40x** (exact `verification` tier). Gives solo founders, agencies, and agentic coding repos a pay-per-PR security gate with no per-seat GitHub Advanced Security / GitGuardian contract.
- **Who buys it:** Autonomous coding agents opening PRs, small engineering teams on GitHub Free/Team, and CI/CD GitHub Action authors.
- **Public demand evidence (read 2026-12-21):**
  - The March 2025 `tj-actions/changed-files` supply-chain attack (CVE-2025-30066, GHSA-mrrh-fwg8-r2c3) compromised >23,000 repositories via unpinned GitHub Actions tags and dumped CI secrets into logs (`https://www.wiz.io/blog/github-action-tj-actions-changed-files-supply-chain-attack-cve-2025-30066`, `https://github.com/advisories/ghsa-mrrh-fwg8-r2c3`).
  - Real-time PR secret scanning (e.g. GitGuardian `ggshield`) is now standard pre-merge hygiene to stop leaked credentials (`https://docs.gitguardian.com/internal-monitoring/prevent/detect-secrets-in-real-time-in-github`).

---

### Bundle 10: `saas-vendor-terms-check` — SaaS Vendor Legal Terms & Breach Posture Check

**What it solves:** Combines legal-document extraction (Terms of Service liability/termination/arbitration clauses + Privacy Policy data-sharing/GDPR/CCPA signals) with outside-in security hygiene (breach exposure, HTTP security headers, full TLS certificate chain, and domain age) into one sub-€1.00 pre-procurement screen. Distinct from `gdpr-audit` (€1.00, cookie/consent compliance on a website without ToS or breach checks, `apps/api/src/db/solution-catalogue.ts:L921`) and `vendor-risk-assess` (€1.80, US SEC/sanctions/DNS check without legal terms or breach history, `apps/api/src/db/solution-catalogue.ts:L1075`).

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Parallel 1 | `terms-of-service-extract` | `manifests/terms-of-service-extract.yaml:L4,L10` | €0.30 | `url: $input.terms_url` |
| 2 | Parallel 1 | `privacy-policy-analyze` | `manifests/privacy-policy-analyze.yaml:L4,L10` | €0.30 | `url: $input.privacy_url` |
| 3 | Parallel 1 | `breach-exposure-check` | `manifests/breach-exposure-check.yaml:L1,L7` | €0.05 | `domain: $input.domain` |
| 4 | Parallel 1 | `header-security-check` | `manifests/header-security-check.yaml:L4,L10` | €0.05 | `url: $input.url` |
| 5 | Parallel 1 | `ssl-certificate-chain` | `manifests/ssl-certificate-chain.yaml:L4,L10` | €0.05 | `host: $input.domain` |
| 6 | Parallel 1 | `domain-age-check` | `manifests/domain-age-check.yaml:L1,L7` | €0.03 | `domain: $input.domain` |

- **Component sum:** 30 + 30 + 5 + 5 + 5 + 3 = **78c (€0.78)**.
- **Proposed price:** **€0.95 (95c)** — **1.22x** (+17c margin, capped cleanly below the €1.00 ceiling). Replaces manual first-pass SaaS vetting or $1,750/mo TPRM platforms for occasional vendor evaluations.
- **Who buys it:** IT procurement agents, legal-ops / GRC triage bots, startup founders vetting new SaaS tools, and MSP security reviewers.
- **Public demand evidence (read 2026-12-21):**
  - Enterprise TPRM vendors price heavily for automated SaaS vendor reviews: UpGuard's Vendor Risk plans start around $1,750/mo billed annually (`https://www.upguard.com/pricing/vendor-risk`), and Vanta markets AI-driven Third-Party Risk Management agents to review vendor policies and external security posture (`https://www.vanta.com/products/third-party-risk-management`).

---

### Bundle 11: `product-safety-recall-check` — Product Recall, Safety & Hazmat Pre-Listing Check

**What it solves:** Given a product barcode (UPC/EAN) and/or product name and hazardous-material keyword, resolves the product identity and checks US CPSC consumer recalls, US FDA food/drug/device enforcement recalls, UN dangerous-goods hazmat classification (e.g., lithium batteries, aerosols), and 6-digit HS code in one call. Zero product-safety or recall bundles exist in `apps/api/src/db/solution-catalogue.ts`.

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Sequential | `barcode-lookup` | `manifests/barcode-lookup.yaml:L4,L15` | €0.05 | `barcode: $input.barcode` |
| 2 | Parallel 1 | `us-product-recall-search` | `manifests/us-product-recall-search.yaml:L1,L7` | €0.05 | `query: $input.product_name`, `manufacturer: $input.brand` |
| 3 | Parallel 1 | `fda-safety-search` | `manifests/fda-safety-search.yaml:L1,L12` | €0.05 | `query: $input.product_name`, `domain: $input.fda_domain` |
| 4 | Parallel 1 | `dangerous-goods-classify` | `manifests/dangerous-goods-classify.yaml:L1,L7` | €0.02 | `substance: $input.substance` |
| 5 | Parallel 1 | `hs-code-lookup` | `manifests/hs-code-lookup.yaml:L4,L10` | €0.03 | `product: $input.product_name` |

- **Component sum:** 5 + 5 + 5 + 2 + 3 = **20c (€0.20)**.
- **Proposed price:** **€0.28 (28c)** — **1.40x** (exact `verification` tier). Scanning a 1,000-SKU catalog costs €280 total.
- **Who buys it:** Online marketplace trust-and-safety agents, dropshipping/resale catalog bots (Shopify, Amazon, eBay sellers), and consumer shopping agents avoiding recalled goods.
- **Public demand evidence (read 2026-12-21):**
  - Builders already publish automation workflows combining CPSC + openFDA recall APIs against Shopify catalogs (`https://n8n.io/workflows/20611-detect-recalled-shopify-products-with-cpsc-fda-openai-slack-and-google-sheets/`).
  - Official public recall APIs are maintained specifically for automated compliance screening: CPSC Recalls API (`https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information`) and openFDA Enforcement API (`https://open.fda.gov/apis/food/enforcement/`).
  - Caveat: `barcode-lookup` does not cover every non-food UPC; accepting `$input.product_name` alongside optional `$input.barcode` ensures steps 2, 3, and 5 still run when a barcode is absent or not found.

---

### Bundle 12: `sepa-batch-preflight` — SEPA XML Payment File & Settlement Pre-Flight

**What it solves:** Validates an ISO 20022 SEPA XML batch (`pain.001` / `pain.008`), resolves the beneficiary IBAN to its bank and BIC, verifies that BIC, checks whether the requested execution date is a business day (not a weekend or bank holiday) in the target country, pulls the ECB FX rate for non-EUR invoices, and generates a valid Nordic/ISO 11649 payment reference with check digit. Distinct from `payment-validate` (only 1 IBAN + 1 VAT, €0.25, `apps/api/src/db/solution-catalogue.ts:L360`) and `sepa-readiness` (1 IBAN + 1 VAT + FX, €0.30, `apps/api/src/db/solution-catalogue.ts:L417`), neither of which validates SEPA XML files, bank holidays, BIC lookups, or payment references.

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Parallel 1 | `sepa-xml-validate` | `manifests/sepa-xml-validate.yaml:L4,L10` | €0.02 | `xml: $input.xml` |
| 2 | Parallel 1 | `iban-to-bank` | `manifests/iban-to-bank.yaml:L1,L7` | €0.02 | `iban: $input.creditor_iban` |
| 3 | Parallel 1 | `business-day-check` | `manifests/business-day-check.yaml:L1,L7` | €0.02 | `date: $input.execution_date`, `country_code: $input.country_code` |
| 4 | Parallel 1 | `exchange-rate` | `manifests/exchange-rate.yaml:L4,L10` | €0.02 | `from: $input.from_currency`, `to: "EUR"` |
| 5 | Parallel 1 | `payment-reference-generate` | `manifests/payment-reference-generate.yaml:L4,L10` | €0.02 | `type: $input.reference_type`, `base_number: $input.invoice_number` |
| 6 | Sequential | `bank-bic-lookup` | `manifests/bank-bic-lookup.yaml:L4,L10` | €0.05 | `bic: $steps[1].bic` |

- **Component sum:** 2 + 2 + 2 + 2 + 2 + 5 = **15c (€0.15)**.
- **Proposed price:** **€0.22 (22c)** — **1.47x** (~1.40x `verification` tier rounded up 1c). Negligible compared to bank `pain.002` rejection fees or a 24-hour missed cut-off on payroll/supplier runs.
- **Who buys it:** ERP/accounting automation agents, Nordic/EU fintech treasury workflows, and CFO/bookkeeping copilots preparing SEPA payment batches.
- **Public demand evidence (read 2026-12-21):**
  - Developer tutorials and standalone validators exist specifically to catch `pain.001` XML schema, control-sum, IBAN/BIC, and execution-date errors before bank upload (`https://dev.to/ismail183/sepa-pain001-xml-in-5-minutes-generate-and-validate-for-free-3nfg`, `https://compliance.bltech.tech/tools/sepa-validator`).

---

### Bundle 13: `us-public-company-brief` — US Public Company SEC Filings & Financial Snapshot

**What it solves:** Turns a US public company name into a complete, grounded financial & regulatory brief in one call: resolves the ticker (`ticker-lookup`), pulls SEC EDGAR company identity (`us-company-data`), extracts 10-K annual financials (`company-fundamentals`), lists recent 8-K material events (`sec-filing-events`), fetches the latest stock quote (`stock-quote`), and pulls recent news with sentiment (`company-news`). Distinct from `verify-us-company` (€1.30, sanctions/adverse-media compliance, `apps/api/src/db/solution-catalogue.ts:L547`) and `prospect-profile` (€1.80, tech-stack/SEO sales profile, `apps/api/src/db/solution-catalogue.ts:L1322`).

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Sequential | `ticker-lookup` | `manifests/ticker-lookup.yaml:L4,L10` | €0.05 | `query: $input.company_name` |
| 2 | Parallel 1 | `us-company-data` | `manifests/us-company-data.yaml:L4,L14` | €0.05 | `ticker: $steps[0].top_match.symbol` |
| 3 | Parallel 1 | `company-fundamentals` | `manifests/company-fundamentals.yaml:L1,L12` | €0.10 | `ticker: $steps[0].top_match.symbol` |
| 4 | Parallel 1 | `sec-filing-events` | `manifests/sec-filing-events.yaml:L1,L12` | €0.05 | `ticker: $steps[0].top_match.symbol` |
| 5 | Parallel 1 | `stock-quote` | `manifests/stock-quote.yaml:L4,L10` | €0.05 | `symbol: $steps[0].top_match.symbol` |
| 6 | Parallel 1 | `company-news` | `manifests/company-news.yaml:L1,L12` | €0.05 | `company_name: $steps[0].top_match.name` |

- **Component sum:** 5 + 5 + 10 + 5 + 5 + 5 = **35c (€0.35)**.
- **Proposed price:** **€0.45 (45c)** — **1.29x** (tracks 1.25x `data-lookup` / 1.30x default). Eliminates stitching 3–4 separate market/SEC subscriptions whose entry tiers restrict commercial redistribution.
- **Who buys it:** Financial-research AI agents, credit/underwriting assistants, M&A/corp-dev copilots, and enterprise B2B sales prep agents.
- **Public demand evidence (read 2026-12-21):**
  - Purpose-built SEC/fundamentals APIs charge recurring monthly subscriptions for this data: SEC-API starts around $29/mo (`https://sec-api.io/pricing`), Finnhub fundamental plans start around $49.99/mo for non-commercial tiers (`https://finnhub.io/pricing-fundamental-data`), and Financial Modeling Prep markets structured SEC financial statement endpoints (`https://site.financialmodelingprep.com/developer/docs/stable/financials-latest`).
  - Caveat: `ticker-lookup` uses Yahoo Finance autocomplete (`manifests/ticker-lookup.yaml:L70`), so callers that already know the exact ticker can also benefit from an optional `$input.ticker` override if implemented.

---

### Bundle 14: `corporate-hierarchy-map` — Corporate Parent/Subsidiary & Sanctions Structure Map

**What it solves:** Resolves any LEI, ISIN, BIC, VAT, or registry ID to its canonical GLEIF entity (`entity-resolve`), fetches full LEI metadata (`lei-lookup`), maps both upward parent ownership (`gleif-l2-ubo-lookup`) AND downward child subsidiaries (`gleif-l2-children-lookup`), screens the resolved corporate entity against sanctions (`sanctions-check`, pinned to `entity_type: "company"`), and adds World Bank macroeconomic indicators for its headquarters jurisdiction (`country-economic-indicators`). Distinct from `kyb-complete-*` (€2.50, country-specific, never calls `gleif-l2-children-lookup` or `country-economic-indicators`, `apps/api/scripts/seed-kyb-solutions.ts:L239-L445`). `gleif-l2-children-lookup` is currently unused in any existing solution.

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Sequential | `entity-resolve` | `manifests/entity-resolve.yaml:L1,L5` | €0.15 | `identifier: $input.identifier`, `type: $input.type`, `country: $input.country` |
| 2 | Parallel 1 | `lei-lookup` | `manifests/lei-lookup.yaml:L4,L10` | €0.05 | `lei: $steps[0].entity.lei` |
| 3 | Parallel 1 | `gleif-l2-ubo-lookup` | `manifests/gleif-l2-ubo-lookup.yaml:L1,L7` | €0.05 | `lei: $steps[0].entity.lei` |
| 4 | Parallel 1 | `gleif-l2-children-lookup` | `manifests/gleif-l2-children-lookup.yaml:L1,L7` | €0.05 | `lei: $steps[0].entity.lei` |
| 5 | Parallel 1 | `sanctions-check` | `manifests/sanctions-check.yaml:L1,L7` | €0.20 | `name: $steps[0].entity.legal_name`, `entity_type: "company"` |
| 6 | Parallel 1 | `country-economic-indicators` | `manifests/country-economic-indicators.yaml:L1,L7` | €0.08 | `country_code: $steps[0].entity.headquarters_country` |

- **Component sum:** 15 + 5 + 5 + 5 + 20 + 8 = **58c (€0.58)**.
- **Proposed price:** **€0.80 (80c)** — **1.38x** (tracks 1.40x `verification` tier). Offers a pay-per-entity corporate tree for agents that cannot justify enterprise Moody's Orbis, Sayari, or D&B Direct+ contracts.
- **Who buys it:** Trade-compliance and sanctions-screening agents (OFAC 50% rule triage), supply-chain concentration analysts, and B2B credit/insurance underwriting agents.
- **Public demand evidence (read 2026-12-21):**
  - OFAC's 50% Rule automatically blocks entities owned 50%+ by sanctioned parties even when unlisted, making parent/subsidiary tree resolution mandatory for compliance screening (`https://ofac.treasury.gov/media/6186/download?inline`).
  - GLEIF Level 2 ("who owns whom") is the global open standard for legal-entity hierarchy linking (`https://www.gleif.org/en/lei-data/gleif-api`, `https://rapidlei.com/knowledge-base/what-is-level-1-and-level-2-legal-entity-data/`), while enterprise alternatives like Moody's Orbis sell expensive annual corporate-linkage subscriptions (`https://www.moodys.com/web/en/us/capabilities/company-reference-data/data-applications.html`).
  - Caveat: `entity-resolve` only resolves entities with a GLEIF LEI (`manifests/entity-resolve.yaml:L136-L137`); it does not cover small private SMEs without an LEI.

---

### Bundle 15: `domain-attack-surface-check` — External Domain Attack-Surface & Breach Hygiene Check

**What it solves:** Gives security, TPRM, and cyber-insurance agents an outside-in external exposure snapshot of a company's domain in one call: discovers certificates and subdomains from Certificate Transparency logs (`cert-transparency-search`), checks historical domain breaches (`breach-exposure-check`), probes common open TCP ports (`port-check`), inspects the full TLS certificate chain (`ssl-certificate-chain`), grades HTTP security headers (`header-security-check`), audits live SPF/DMARC/DKIM email authentication (`email-auth-check`), and resolves MX/NS/email provider (`mx-lookup`). Distinct from `domain-intel` (€0.35, `apps/api/src/db/solution-catalogue.ts:L612`), `domain-trust` (€0.40, `apps/api/src/db/solution-catalogue.ts:L1516`), and `website-security-audit` (€0.45, `apps/api/src/db/solution-catalogue.ts:L1252`), none of which include Certificate Transparency discovery, breach history, open port scanning, full cert chains, or DKIM/DMARC auth checks.

**Steps & exact manifest pricing:**

| Order | Group | Capability slug | Manifest citation | Price | Input wiring |
|---:|---|---|---|---:|---|
| 1 | Parallel 1 | `cert-transparency-search` | `manifests/cert-transparency-search.yaml:L1,L8` | €0.05 | `domain: $input.domain`, `include_subdomains: true` |
| 2 | Parallel 1 | `breach-exposure-check` | `manifests/breach-exposure-check.yaml:L1,L7` | €0.05 | `domain: $input.domain` |
| 3 | Parallel 1 | `port-check` | `manifests/port-check.yaml:L4,L10` | €0.05 | `host: $input.domain` |
| 4 | Parallel 1 | `ssl-certificate-chain` | `manifests/ssl-certificate-chain.yaml:L4,L10` | €0.05 | `host: $input.domain` |
| 5 | Parallel 1 | `header-security-check` | `manifests/header-security-check.yaml:L4,L10` | €0.05 | `url: $input.url` |
| 6 | Parallel 1 | `email-auth-check` | `manifests/email-auth-check.yaml:L1,L7` | €0.03 | `domain: $input.domain` |
| 7 | Parallel 1 | `mx-lookup` | `manifests/mx-lookup.yaml:L4,L10` | €0.02 | `domain: $input.domain` |

- **Component sum:** 5 + 5 + 5 + 5 + 5 + 3 + 2 = **30c (€0.30)**.
- **Proposed price:** **€0.45 (45c)** — **1.50x** (between `verification` 1.40x and `compliance` 1.75x). Consolidates external security checks that otherwise require separate Censys, SecurityTrails, and HIBP accounts.
- **Who buys it:** Security-operations / SOC triage agents, cyber-insurance underwriting bots, MSP onboarding scripts, and vendor-risk screening workflows.
- **Public demand evidence (read 2026-12-21):**
  - Incumbent attack-surface and breach APIs carry monthly subscription floors: Censys paid tiers start at ~$79–$599+/mo (`https://censys.com/resources/pricing/`), SecurityTrails targets commercial domain/ASM buyers starting at $500/mo (`https://securitytrails.com/`), and Have I Been Pwned sells tiered domain/breach API subscriptions (`https://haveibeenpwned.com/Subscription`).

---

## 5. Risks, caveats & next steps

1. **Catalogue naming & x402 rail readiness:** As recorded in `apps/api/src/startup-migrations/blocks/0092-x402-growth-bundles.ts:L5-L18`, adding a solution to `solution-catalogue.ts` alone does not put it on `/x402/catalog`; any bundle approved for launch must be seeded with `x402_enabled = true` so agentic buyers can pay for it immediately.
2. **Optional-input step skipping:** Bundles with optional URLs or secondary IDs (`online-shop-trust-check`, `supplier-quick-check`, `b2b-customer-onboarding-check`, `product-safety-recall-check`) rely on `isAbsentStepInput` (`apps/api/src/lib/solution-executor.ts:L69-L71`) to skip unprovided optional steps gracefully. If a caller omits an expensive optional step (e.g. `terms_url` at 30c in `online-shop-trust-check`), solution billing still charges the flat bundle price — consider making `terms_url` and `return_policy_url` required in `inputSchema` for `online-shop-trust-check` (and `terms_url` + `privacy_url` required in `saas-vendor-terms-check`) so callers always get full value.
3. **Founder-gate reminder (`DEC-20260815-A`):** Every bundle proposed here is priced inside the €0.02–€1.00 band and uses only existing active capabilities. Prioritise shipping 3–5 highest-conviction bundles first (`supplier-quick-check`, `online-shop-trust-check`, `us-carrier-vetting-check`, `paid-api-trust-check`, `website-launch-check`) and measure real external calls before seeding all 15.
