# Website Quality Audit — `https://strale.io`

- **Date:** 21 December 2026 (CET, Europe/Stockholm)
- **Branch:** `google/site-quality-audit` (report only; no site files modified)
- **Scope:** Live accessibility (WCAG 2.1 AA), speed (Lighthouse mobile & desktop), search basics, `strale.dev` redirects, and first-time AI-agent builder clarity across every page of `https://strale.io`, mapped to `apps/web/src/`.
- **Method:**
  - Full crawl of all **496 sitemap URLs** plus internal link discovery (**497 live HTML pages**, 24 unique external links, 13 static assets, `robots.txt`, `sitemap.xml`, `llms.txt`, `.well-known/agent.json`, `.well-known/mcp.json`, and 35 redirect/host/404 checks across `strale.dev` and `strale.io`).
  - Real headless Chrome (Playwright + `axe-core` WCAG 2.0/2.1 A/AA + best-practice rules) across **27 representative pages** (all templates, desktop `1440×900`, mobile `375×812`, WCAG reflow `320×640`, keyboard Tab/Escape traversal, `prefers-reduced-motion`, JS-disabled checks, and root font-size scaling).
  - Real **Lighthouse** runs (mobile + desktop) on **11 main pages** (including verification reruns on `/`, `/tools/swedish-company-data`, `/signup`, and `/docs/x402`).
  - No logins, form submissions, or signups were performed.

---

## Executive Summary

The site is fast, cleanly structured, and well-built overall: 9 of 10 main templates score **100 Performance / 100 Accessibility / 100 Best Practices** on Lighthouse mobile and desktop, every page has a valid `<html lang="en">`, single `<h1>`, no heading skips, proper landmarks, valid self-referencing canonicals, and text contrast ≥ 6.66:1 on both light and dark surfaces.

However, live testing caught **22 concrete issues** across accessibility, speed, SEO, and first-time builder UX. The highest-impact problems are:

1. **Cloudflare Email Address Obfuscation** rewrites email strings across all 497 pages — breaking the footer `Contact` link for crawlers/agents/no-JS users (resolves to `/cdn-cgi/l/email-protection`, HTTP 404), corrupting the `curl` signup command on `/signup` into `[email protected]`, and injecting a render-blocking script on every page.
2. **Focus rings fail WCAG 2.1 AA (1.4.11 Non-text Contrast)** on dark-violet inverse sections (`#3027ff` on `#29164b` = **2.18:1**, below the 3.0:1 minimum), even though `--focus-inverse: #ffffff` is already defined in tokens.
3. **`/pricing` overflows horizontally at 320px and 375px** (`scrollWidth: 378px`), failing WCAG 2.1 AA 1.4.10 Reflow due to a missing `position: relative` on `.table-wrap`.
4. **Homepage mobile TBT is 290–490 ms** (Lighthouse Mobile Performance **87–94**, vs 100 / 0 ms TBT everywhere else) due to `SwitchboardHero` layout thrashing and blurred `<h1>` word animation.
5. **73 of 94 `/solutions/*` pages** have mid-word truncated `<meta name="description">` / `og:description` tags from a raw `.slice(0, 160)`.
6. **437 of 497 pages emit zero JSON-LD structured data**, including Home, Tools, Solutions, Pricing (despite a 6-item FAQ), Company Data, and Use Cases.
7. **All typography tokens use fixed `px`** rather than `rem`, so browser base font-size preferences do not scale text at all.

---

## Lighthouse Summary (Mobile & Desktop)

| Page | Mobile Perf | Mobile A11y | Mobile BP | Mobile SEO | Mobile LCP / FCP / TBT / CLS | Desktop Perf | Desktop SEO | Desktop LCP / CLS |
|---|---:|---:|---:|---:|---|---:|---:|---|
| `/` (run 1) | **94** | 100 | 100 | 100 | 1.2s / 1.2s / **290 ms** / 0 | 100 | 100 | 0.5s / 0.001 |
| `/` (run 2, verify) | **87** | 100 | 100 | 100 | 1.4s / 1.4s / **490 ms** / 0 | — | — | — |
| `/tools` | 100 | 100 | 100 | 100 | 1.5s / 1.5s / 0 ms / 0 | 100 | 100 | 0.6s / 0 |
| `/tools/swedish-company-data` (run 1*) | **88*** | 100 | 100 | 100 | 2.3s / 2.3s / 0 ms / 0.002 | 100 | 100 | 0.5s / 0.011 |
| `/tools/swedish-company-data` (run 2) | 100 | 100 | 100 | 100 | 1.1s / 1.1s / 0 ms / 0.002 | — | — | — |
| `/tools/iban-validate` | 100 | 100 | 100 | 100 | 1.2s / 1.2s / 0 ms / 0 | 100 | 100 | 0.4s / 0.002 |
| `/company-data` | 100 | 100 | 100 | 100 | 1.3s / 1.3s / 0 ms / 0 | 100 | 100 | 0.6s / 0 |
| `/use-cases` | 100 | 100 | 100 | 100 | 1.1s / 1.1s / 0 ms / 0 | 100 | 100 | 0.7s / 0 |
| `/pricing` | 100 | 100 | 100 | 100 | 1.1s / 1.1s / 0 ms / 0 | 100 | 100 | 0.6s / 0 |
| `/docs` | 100 | 100 | 100 | **92** | 1.2s / 1.2s / 0 ms / 0 | 100 | **92** | 0.6s / 0 |
| `/docs/x402` | 100 | 100 | 100 | **92** | 1.2s / 1.2s / 0 ms / 0 | — | — | — |
| `/guides` | 100 | 100 | 100 | 100 | 1.1s / 1.1s / 0 ms / 0 | 100 | 100 | 0.5s / 0 |
| `/signup` | 100 | 100 | 100 | 100 | 1.1s / 1.1s / 0 ms / 0 | 100 | 100 | 0.6s / 0 |

*\*Run 1 of `/tools/swedish-company-data` hit a transient 3.96s TTFB spike (Speed Index 8.3s); rerun 2 returned to 1.1s LCP / 100 Performance. By contrast, homepage mobile TBT (290–490 ms) reproduced on both runs.*

---

## Findings Ranked by Impact

### High Impact

#### 1. Cloudflare Email Address Obfuscation breaks footer `Contact` links (404), corrupts `/signup` CLI code examples, and injects a render-blocking script on every page
- **Category:** Search / Broken Links, Speed, Agent-Builder UX
- **Page URLs:** All 497 live pages (via footer `Contact` link); prominently `https://strale.io/signup`, `https://strale.io/about`, `https://strale.io/security`, `https://strale.io/tools`, `https://strale.io/privacy`, `https://strale.io/terms`.
- **Source files:**
  - `apps/web/src/components/Footer.astro` (line 11)
  - `apps/web/src/pages/signup.astro` (lines 20, 26, 29, 119)
  - `apps/web/src/pages/about.astro` (lines 83, 104)
  - `apps/web/src/pages/security.astro` (line 252)
  - `apps/web/src/pages/tools/index.astro` (line 182)
  - `apps/web/src/pages/privacy.astro` (lines 28, 37, 272, 348)
  - `apps/web/src/pages/terms.astro` (lines 25, 64)
  - Cloudflare zone setting for `strale.io` (Scrape Shield → Email Address Obfuscation)
- **What is wrong:** Cloudflare rewrites every email address in HTML before serving it — including `you@example.com` inside the `<CodeBlock>` `curl` and JSON snippets on `/signup`. For search crawlers, AI agents/LLMs fetching raw HTML, and JS-disabled browsers:
  - Every footer `Contact` link becomes `/cdn-cgi/l/email-protection#...`; requesting `/cdn-cgi/l/email-protection` returns **HTTP 404** (the only internal broken link on the site, present on all 497 pages).
  - The `/signup` CLI snippet reads `-d '{"email": "[email protected]"}'` instead of `you@example.com`.
  - Contact links on `/about`, `/security`, `/signup`, and `/tools` render as `Email [email protected]`.
  - Cloudflare injects `/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js` on every page, which Lighthouse flags as **both render-blocking and short cache TTL (2 days)**.
- **Suggested fix:** Disable **Email Address Obfuscation** in the Cloudflare dashboard for `strale.io` (or via a Cloudflare Configuration Rule for `strale.io/*`). No code edits are needed once disabled; `mailto:` links and code snippets will serve cleanly as built.

#### 2. Focus indicators on dark-violet sections fail WCAG 2.1 AA 1.4.11 Non-text Contrast (2.18:1)
- **Category:** Accessibility (WCAG 2.1 AA — 1.4.11 Non-text Contrast, 2.4.7 Focus Visible)
- **Page URLs:**
  - `https://strale.io/` (`.stage` section: 28 links/buttons; `.cta` section: 6 links/buttons)
  - `https://strale.io/pricing` (`.cta-band`: 2 buttons)
  - All 6 `https://strale.io/use-cases/*` pages (`.cta-band`: 2 buttons each)
- **Source files:**
  - `apps/web/src/styles/site.css` (line 22 global `:focus-visible`, lines 393–397 `.cta-band`)
  - `apps/web/src/pages/index.astro` (lines 308–352 `.stage`, lines 374–391 `.cta`)
  - `apps/web/src/styles/tokens.generated.css` (line 283 defines `--focus-inverse: #ffffff`, currently unused)
- **What is wrong:** Keyboard focus draws `2px solid rgb(48, 39, 255)` (`--focus: #3027ff`) over `rgb(41, 22, 75)` (`--surface-inverse: #29164b`). Measured contrast ratio is **2.18:1**, below the WCAG 2.1 AA 3.0:1 requirement for user interface components and focus indicators.
- **Suggested fix:** Set `--focus: var(--focus-inverse);` (or `:focus-visible { outline-color: var(--focus-inverse); }`) inside `.cta-band` in `apps/web/src/styles/site.css` and inside `.stage` and `.cta` in `apps/web/src/pages/index.astro`. White (`#ffffff`) on `#29164b` provides **16.02:1** contrast.

#### 3. Horizontal overflow on `/pricing` fails WCAG 2.1 AA 1.4.10 Reflow at 320px and 375px
- **Category:** Accessibility (WCAG 2.1 AA — 1.4.10 Reflow)
- **Page URL:** `https://strale.io/pricing` (`scrollWidth: 378px` on both `320px` and `375px` viewports)
- **Source files:**
  - `apps/web/src/styles/site.css` (line 315 `.table-wrap`, line 23 `.visually-hidden`)
  - `apps/web/src/pages/pricing.astro` (lines 131–133)
- **What is wrong:** `.table-wrap` sets `overflow-x: auto` without `position: relative`. In `.jobs-table`, the 4th column header `<th scope="col"><span class="visually-hidden">Browse</span></th>` uses `position: absolute` with no explicit `left`/`top`. Because no ancestor inside `.table-wrap` is positioned, the `1×1px` `.visually-hidden` span lays out at its static x-position (`left: 376.8px`, `right: 377.8px`) relative to `<html>`, escaping `.table-wrap`'s horizontal scroll clip and causing page-level horizontal scroll. Verified in Chrome: setting `position: relative` on `.table-wrap` immediately fixes `scrollWidth` from `378px` to `375px`.
- **Suggested fix:** Add `position: relative;` to `.table-wrap` in `apps/web/src/styles/site.css`.

#### 4. Homepage mobile Total Blocking Time (290–490 ms) drops Lighthouse Mobile Performance to 87–94
- **Category:** Speed (Lighthouse Mobile)
- **Page URL:** `https://strale.io/` (Run 1: Performance 94, TBT 290 ms; Run 2: Performance 87, TBT 490 ms, SI 2.2s — vs 100 Performance and 0 ms TBT on every other audited page)
- **Source files:**
  - `apps/web/src/scripts/switchboard.ts` (lines 129–172 `sizeRows()`, `layout()`, `ResizeObserver`)
  - `apps/web/src/components/SwitchboardHero.astro` (lines 84, 139–140 `@keyframes sb-rise`)
- **What is wrong:** Lighthouse attributes 265 ms+ main-thread time to the Switchboard script and 511 ms combined Style/Layout/Rendering on mobile. Two causes combine at initial load:
  1. Below `1024px`, `sizeRows()` runs synchronously on load and inside a `ResizeObserver` watching `desk`; it loops over all 6 example ports, writes `innerHTML`, and reads `box.scrollHeight` on each iteration (6× forced synchronous layout), then mutates `.sb-rows` height.
  2. `@keyframes sb-rise` animates `filter: blur(4px)` across 8 separate `inline-block` word spans inside `<h1>` right at FCP/LCP.
- **Suggested fix:** Remove `filter: blur()` from `@keyframes sb-rise` (animate `opacity`/`transform` only, or skip the blur on initial load so `<h1>` paints immediately); in `switchboard.ts`, disconnect `ro` around `sizeRows()` or compute a CSS `min-height` from the longest example at build time instead of mutating DOM 6 times in a `scrollHeight` loop on load; start the first animated `play()` cycle after first paint (`requestIdleCallback` / `setTimeout`).

#### 5. 73 of 94 `/solutions/*` pages have mid-word truncated `<meta name="description">` and OpenGraph/Twitter descriptions
- **Category:** Search (Meta Descriptions & Social Cards)
- **Page URLs:** 73 pages under `https://strale.io/solutions/*` — e.g.:
  - `https://strale.io/solutions/customer-risk-screen` (`"...compliance screen for every new cus"`)
  - `https://strale.io/solutions/defi-risk-check` (`"...L certificate is valid. The off-cha"`)
  - `https://strale.io/solutions/invoice-verify-se` (`"...BIC, VAT), screens for sanctions an"`)
  - `https://strale.io/solutions/enhanced-due-diligence` (`"...d adverse media analysis. Returns e"`)
  - `https://strale.io/solutions/web3-counterparty-kyb` (`"...Answers \"shoul"`)
- **Source files:**
  - `apps/web/src/pages/solutions/[slug].astro` (line 33: `solution.description.slice(0, 160)`)
  - `apps/web/src/pages/tools/[slug].astro` (line 50: same latent `tool.description.slice(0, 160)` pattern)
  - `apps/web/src/layouts/Base.astro` (lines 39, 46, 52 propagate `description` to `<meta name="description">`, `og:description`, and `twitter:description`)
- **What is wrong:** Slicing raw strings at character 160 chops words and sentences in half on 78% of all bundled-check pages, degrading search snippets and link previews.
- **Suggested fix:** Add a `metaDescription(text: string, max = 155)` helper in `apps/web/src/lib/describe.ts` that prefers `firstSentence(text)` when it fits `<= max`, otherwise trims to the last whole word and appends `…`. Use it in both `solutions/[slug].astro` and `tools/[slug].astro`.

#### 6. 437 of 497 pages lack JSON-LD structured data
- **Category:** Search (Structured Data)
- **Page URLs:** `https://strale.io/`, `/tools`, all 296 `/tools/*`, all 94 `/solutions/*`, `/pricing` (has a 6-question `<details>` FAQ with no `FAQPage`), `/company-data`, all 25 `/company-data/*`, `/use-cases`, all 6 `/use-cases/*`, `/docs*`, `/about`. Only `/guides` (`ItemList`) and 59 `/guides/*` (`Article` + `HowTo` + 7 `FAQPage`) currently emit JSON-LD.
- **Source files:**
  - `apps/web/src/layouts/Base.astro` (lines 24, 59 — already accepts `jsonLd`)
  - `apps/web/src/pages/index.astro`
  - `apps/web/src/pages/pricing.astro` (lines 166–173)
  - `apps/web/src/pages/tools/[slug].astro`
  - `apps/web/src/pages/solutions/[slug].astro`
  - `apps/web/src/pages/company-data/[country].astro`
  - `apps/web/src/pages/guides/[slug].astro` (lines 24–32 — `Article` omits `url`, `image`, and `publisher`)
- **What is wrong:** Core commercial and discovery pages expose no schema.org metadata for rich results, pricing offers, site search, breadcrumbs, or FAQ snippets.
- **Suggested fix:** Emit:
  - `Organization` + `WebSite` (with `SearchAction` → `https://strale.io/tools?q={search_term_string}`) on `index.astro`.
  - `FAQPage` matching the 6 `<details>` questions on `pricing.astro`.
  - `SoftwareApplication` / `WebAPI` + `Offer` (live EUR price) + `BreadcrumbList` on `tools/[slug].astro` and `solutions/[slug].astro`.
  - `BreadcrumbList` on `company-data/[country].astro` and `use-cases/[slug].astro`.
  - Add `url`, `image` (`/og-image.png`), and `publisher` to `Article` in `guides/[slug].astro`.

#### 7. Fixed `px` font-size tokens prevent browser text-size scaling (WCAG 2.1 AA 1.4.4)
- **Category:** Accessibility (WCAG 2.1 AA — 1.4.4 Resize Text)
- **Page URLs:** All 497 pages (tested on `https://strale.io/docs`: raising root `font-size` to `32px` leaves `body` and `<p>` at `16px` and `<h1>` at `52px`).
- **Source files:**
  - `apps/web/src/styles/tokens.generated.css` (lines 38–141 — generated from `design/tokens/active.json` via `scripts/generate-web-tokens.mjs`)
  - `apps/web/src/styles/site.css` (lines 14, 32–45)
- **What is wrong:** Every `--type-*-size` token is defined in `px` (including `clamp()` endpoints). Page zoom works, but users who raise their browser's default font size (e.g., Chrome Settings → Appearance → Font size: Very large, or Firefox "Zoom text only") get no text scaling.
- **Suggested fix:** Update `scripts/generate-web-tokens.mjs` to emit `--type-*-size` values in `rem` (`px / 16`) so the default `16px` rendering is pixel-identical while respecting user font-size settings.

---

### Medium Impact

#### 8. Duplicate `<title>` and `<h1>` on two distinct DeFi bundled checks
- **Category:** Search (Duplicate Titles) & First-Time Visitor Clarity
- **Page URLs:**
  - `https://strale.io/solutions/defi-risk-check` (€1.50 — 4 steps: SSL, Domain Reputation, Sanctions Check, WHOIS Lookup)
  - `https://strale.io/solutions/defi-protocol-risk` (€0.24 — 5 steps: SSL, Security Header Check, DNS Lookup, Domain Reputation, Tech Stack Detection)
- **Source files:**
  - `apps/web/src/pages/solutions/[slug].astro` (lines 33, 38)
  - `apps/web/src/pages/tools/index.astro` (line 153)
  - Upstream solution catalog data in `apps/api` (live `/v1/solutions`)
- **What is wrong:** Both pages render `<title>DeFi Protocol Risk Check · Strale</title>` and `<h1>DeFi Protocol Risk Check</h1>` despite different scopes and a 6× price difference (€1.50 vs €0.24). On `/tools#bundled`, a visitor sees two identically titled cards side by side.
- **Suggested fix:** Rename one of the two solutions in the catalog (e.g., `"DeFi Protocol Infrastructure Check"` for `defi-protocol-risk` and `"DeFi Protocol & Sanctions Risk Check"` for `defi-risk-check`) and add a duplicate-`<title>` assertion in `apps/web/test-built/`.

#### 9. Render-blocking external CSS and an unsubsetted 77 KiB body font add 100–250 ms mobile FCP/LCP overhead
- **Category:** Speed (Lighthouse Mobile)
- **Page URLs:** All pages (`_astro/api.FTIzmtoE.css` ~10 KiB + per-page CSS ~2–5 KiB flagged by Lighthouse `render-blocking-insight` for 100–240 ms estimated savings; `InstrumentSans.woff2` is 76.8 KiB — ~32–51% of total page bytes).
- **Source files:**
  - `apps/web/astro.config.mjs` (line 12 — `inlineStylesheets` not set)
  - `apps/web/static/fonts/InstrumentSans.woff2` (76.8 KiB)
  - `apps/web/src/styles/tokens.generated.css` (lines 3–5 reference nonexistent `.ttf` fallback URLs `/fonts/SpaceGrotesk.ttf`, `/fonts/InstrumentSans.ttf`, `/fonts/IBMPlexMono-Regular.ttf`)
- **What is wrong:** External stylesheet requests block first paint on slow mobile connections even though the combined CSS is tiny (~12–15 KiB). Meanwhile, `InstrumentSans.woff2` ships full character sets and axes that an English-only site does not use, and `@font-face` lists `.ttf` files that do not exist in `apps/web/static/fonts/`.
- **Suggested fix:** Set `build: { format: "file", inlineStylesheets: "always" }` in `apps/web/astro.config.mjs`; subset `InstrumentSans.woff2` to Latin/Latin-Ext (saving ~40–50 KiB on every first visit); and remove the dead `.ttf` entries from the `@font-face` generator.

#### 10. Duplicate `region` landmark accessible name on `/docs/sdks` (`axe-core` `landmark-unique` violation)
- **Category:** Accessibility (WCAG 1.3.1 Info & Relationships / ARIA Landmarks)
- **Page URL:** `https://strale.io/docs/sdks`
- **Source file:** `apps/web/src/pages/docs/sdks.astro` (lines 156–158)
- **What is wrong:** `<section id="options" aria-labelledby="options-title">` (heading `"Client options"`) wraps `<div class="table-wrap" tabindex="0" role="region" aria-label="Client options">`. Both create `region` landmarks named `"Client options"`, failing `axe-core` `landmark-unique` (the only `axe-core` violation across all 27 tested templates).
- **Suggested fix:** Change the table wrapper's label to `aria-label="Client options table"` (matching `InputsTable.astro` and `OutputsTable.astro`).

#### 11. Bare URLs as anchor text drop Lighthouse SEO to 92 on `/docs` and `/docs/x402`
- **Category:** Search (Lighthouse SEO `link-text`) & Accessibility (WCAG 2.4.4 Link Purpose)
- **Page URLs:**
  - `https://strale.io/docs` (Lighthouse SEO = 92 mobile & desktop)
  - `https://strale.io/docs/x402` (Lighthouse SEO = 92 mobile)
- **Source files:**
  - `apps/web/src/pages/docs/index.astro` (line 179: `{API_BASE}/openapi.json`)
  - `apps/web/src/pages/docs/x402.astro` (lines 149–150: `{API_BASE}/x402/catalog` and `{API_BASE}/.well-known/x402.json`)
- **What is wrong:** Lighthouse fails `link-text` ("Links do not have descriptive text") when a link's visible text is a bare URL.
- **Suggested fix:** Use descriptive anchor text (e.g., `OpenAPI JSON reference`, `x402 catalog JSON`, `x402 discovery document`) and place the raw endpoint URL in plain `<code>` beside it if needed.

#### 12. `<select>` controls have no visible dropdown chevron (`appearance: none` without a trailing icon)
- **Category:** Accessibility / Form Usability (Affordance)
- **Page URLs:**
  - `https://strale.io/tools` (`#country` — "Company records for")
  - `https://strale.io/topup` (`#auto-threshold`)
- **Source files:**
  - `apps/web/src/styles/site.css` (line 197 `.select { appearance: none; }`)
  - `apps/web/src/pages/tools/index.astro` (lines 75–78)
  - `apps/web/src/pages/topup.astro` (lines 99–103)
- **What is wrong:** `site.css` removes the native `<select>` arrow via `appearance: none` (styled to pair with `.input-wrap` + `.trail-icon`), but neither `<select>` on the site wraps itself in `.input-wrap` with an arrow icon. Both look like plain text boxes with no visual sign they open a menu.
- **Suggested fix:** Wrap both `<select>` elements in `<div class="input-wrap">` with a trailing chevron `<svg class="icon trail-icon" aria-hidden="true">` (or remove `appearance: none` on `.select` unless inside `.input-wrap`).

#### 13. 2-hop redirect chains on legacy renamed `strale.dev` URLs
- **Category:** Search (Redirects from `strale.dev`)
- **Page URLs:** Verified live:
  - `https://strale.dev/capabilities` → `301 https://strale.io/capabilities` → `301 /tools` (2 hops)
  - `https://strale.dev/capabilities/swedish-company-data` → `301 https://strale.io/capabilities/swedish-company-data` → `301 /tools/swedish-company-data` (2 hops)
  - `https://strale.dev/solutions` → `301 https://strale.io/solutions` → `301 /tools` (2 hops)
  - `https://strale.dev/trust` → `301 https://strale.io/trust` → `301 /security` (2 hops)
  - `https://strale.dev/integrations` → `301 https://strale.io/integrations` → `301 /docs` (2 hops)
  - `https://strale.dev/learn/mcp-server-claude-code-setup` → `301 https://strale.io/learn/...` → `301 /guides/...` (2 hops)
  - `https://strale.dev/openapi.json` → `301 https://strale.io/openapi.json` → `301 https://api.strale.io/openapi.json` (2 hops)
  - `https://strale.dev/.well-known/agent-card.json` → `301 https://strale.io/.well-known/agent-card.json` → `301 https://api.strale.io/.well-known/agent-card.json` (2 hops)
  - *(Good: `http://strale.dev/`, `https://strale.dev/`, `http(s)://www.strale.dev/`, `http(s)://www.strale.io/`, `http://strale.io/`, and unrenamed paths like `/pricing`, `/tools`, `/docs`, `/signup`, `/sitemap.xml`, `/robots.txt`, `/llms.txt` all redirect in **1 single 301 hop** to `https://strale.io/...`.)*
- **Source files:** Cloudflare Redirect Rules for `strale.dev` + `apps/web/public/_redirects` (lines 11–88).
- **What is wrong:** Because `strale.dev` blindly swaps the hostname before `strale.io`'s `_redirects` maps renamed paths, legacy backlinks hit two sequential 301s.
- **Suggested fix:** Add direct 1-hop Cloudflare Redirect Rules on `strale.dev` for the high-volume legacy prefixes (`/capabilities/*` → `https://strale.io/tools/$1`, `/solutions` → `https://strale.io/tools`, `/trust/*` → `https://strale.io/security`, `/learn` → `https://strale.io/guides`, `/openapi.json` → `https://api.strale.io/openapi.json`, `/.well-known/agent-card.json` → `https://api.strale.io/.well-known/agent-card.json`).

#### 14. 404 page has zero top/bottom padding and colliding CTA button rows on mobile
- **Category:** Visual / Responsive Layout & Touch Spacing
- **Page URL:** Any missing path, e.g. `https://strale.io/nonexistent-test-404-page` (HTTP 404).
- **Source file:** `apps/web/src/pages/404.astro` (lines 8–22).
- **What is wrong:** Every other page defines `.page-head` padding in its own scoped `<style>` block; `404.astro` has no `<style>` block, so `.page-head` renders with `padding-top: 0px; padding-bottom: 0px` flush against the navbar and footer. In addition, its four CTA buttons sit inside a `<p>` instead of `<div class="row">`, so on 375px mobile row 1 (`bottom: 272px`) and row 2 (`top: 272px`) touch with **0px vertical gap**.
- **Suggested fix:** Add `<style>.page-head { padding-block: var(--_page-head-top) var(--_page-section-space); }</style>` (or move `.page-head` into `apps/web/src/styles/site.css` to eliminate duplication) and replace `<p>` around the buttons with `<div class="row">`.

#### 15. First-time AI-agent builder clarity & trust friction
- **Category:** First-Time Visitor UX (AI-Agent Builders)
- **Issues & source mapping:**
  1. **"Dashboard" contradiction & buried wallet management:** `apps/web/src/pages/terms.astro` (line 279) says `"You may close your account at any time from your dashboard or by emailing us"`, yet Strale deliberately has no login and no dashboard (`apps/web/src/components/Header.astro` line 5). Meanwhile, a developer who already has an API key and wants to check balance or top up finds no link in the header, `/pricing`, or `/signup` — `/topup` is only in the footer ("Top up wallet").
     - *Fix:* Update Terms wording (with founder approval, since Terms are legal copy) to reflect `DELETE /v1/auth/me` / email instead of "your dashboard", and add a clear `"Manage balance / Top up"` link on `/pricing`, `/signup`, and `/docs`.
  2. **Unlabeled icon-only Switchboard buttons on mobile (`< 768px`) + focus triggers live update:** `apps/web/src/components/SwitchboardHero.astro` (line 175 `.sb-name { display: none; }` below `768px`) hides all 6 tool names on phones, leaving 6 colored squares whose meaning can only be guessed by tapping. Also, `apps/web/src/scripts/switchboard.ts` (line 242 `b.addEventListener("focus", ...)`) immediately swaps the console and fires `aria-live="polite"` on Tab focus rather than click/Enter (borderline WCAG 3.2.1 On Focus surprise).
     - *Fix:* Show short visible labels (or show the active port's name cleanly) on mobile, and switch console content on `click` / `Enter` / `Space` (or arrow-key tab pattern) rather than passive Tab focus.
  3. **Omitted trial-credit amount on `/pricing` and `/docs/mcp`:** `apps/web/src/pages/pricing.astro` (line 168) says `"trial credit"` and `apps/web/src/pages/docs/mcp.astro` (line 134) says `"a small trial balance"` without stating the actual amount (`€2.00`, already rendered via `TRIAL_CREDITS_CENTS` in `apps/web/src/pages/signup.astro` line 19). Similarly, `/pricing` quotes API-key prices in EUR and x402 prices in USD without a brief note explaining why two currencies appear.
     - *Fix:* Render `formatEur(TRIAL_CREDITS_CENTS)` on `/pricing` and `/docs/mcp`, and add a one-line note on `/pricing` clarifying EUR (Stripe card balance) vs USD/USDC (x402 on Base).
  4. **Inconsistent hero CTA across tool pages:** Only the 8 hand-authored entries in `apps/web/src/content/tool-pages.ts` render the primary `"Get an API key"` / `"Try it without a key"` buttons in the hero of `apps/web/src/pages/tools/[slug].astro` (lines 57–61 `{page && ...}`). The remaining ~289 tool pages have no hero CTA at all — only `"Copy the call"` in the sidebar.
     - *Fix:* Render a consistent primary CTA (`Try it without a key` for free tools, `Get an API key` + `Copy the call` for paid tools) on all tool pages, not only the 8 `toolPages` overrides.
  5. **Stale/mismatched sub-processor table on `/privacy` vs `/security`:** `apps/web/src/pages/privacy.astro` (lines 120–198) states `(last reviewed 30 April 2026)` (older than the page's `5 November 2026` update date), omits vendors listed live on `/security` (`apps/web/src/pages/security.astro` lines 39–56, such as embeddings, US registry/EIN, French litigation, and Cloudflare Pages/proxy), and lists internal developer tooling (`Anthropic Claude (Claude Code)`) inside customer sub-processors.
     - *Fix:* Reconcile the Privacy Policy sub-processor list with `/v1/platform/facts` (founder sign-off required for legal text) or link directly to the live vendor table on `/security#vendors`.

---

### Low Impact

#### 16. Large `/tools` catalogue HTML (326 KiB raw, 2,936 DOM nodes)
- **Category:** Speed / DOM Size
- **Page URL:** `https://strale.io/tools` (326 KiB uncompressed HTML, ~48 KiB compressed transfer, 2,936 DOM elements).
- **Source files:** `apps/web/src/pages/tools/index.astro` (lines 94–111), `apps/web/src/scripts/catalogue.ts`.
- **What is wrong:** All 296 tool cards (each carrying a multi-field `data-search` attribute) are rendered into the initial DOM, then collapsed behind "Show all" buttons via CSS. While still scoring 100 on Lighthouse today, 2,936 DOM nodes is nearly 2× Lighthouse's 1,500-node soft threshold and will grow linearly as more tools launch.
- **Suggested fix:** Trim `data-search` payloads or move the search index into a small build-time JSON file loaded on first search/filter interaction, keeping initial SSR markup lean while retaining full crawlable links.

#### 17. Overlong `<title>` tags on 38 pages (> 65 chars) and generic 1-word titles on 3 core hub pages
- **Category:** Search (Title Tags)
- **Page URLs:**
  - 35 of 59 `/guides/*` pages exceed 65 chars (max 94 chars, e.g. `/guides/aml-screening-agent-workflow`: `"How do I screen a person against sanctions, PEP and media lists in a CrewAI workflow? · Strale"`).
  - 3 `/tools/*` pages exceed 65 chars: `/tools/header-security-check` (71), `/tools/protocol-fees-lookup` (69), `/tools/latvian-company-data` (67).
  - 3 hub pages have generic short titles: `/tools` (`"Tools · Strale"`, 14 chars), `/docs` (`"Docs · Strale"`, 13 chars), `/about` (`"About · Strale"`, 14 chars).
- **Source files:**
  - `apps/web/src/pages/guides/[slug].astro` (line 40) + `apps/web/src/data/guides/*.md`
  - `apps/web/src/content/tool-pages.ts`
  - `apps/web/src/pages/tools/index.astro` (line 41), `apps/web/src/pages/docs/index.astro` (line 55), `apps/web/src/pages/about.astro` (line 28)
- **Suggested fix:** Add an optional `seo_title` front-matter field for guides (50–60 chars including ` · Strale`), shorten the 3 overlong `tool-pages.ts` titles, and expand hub titles (e.g., `"AI Agent Tools Catalogue · Strale"`, `"Developer Docs — MCP, REST API, SDKs & x402 · Strale"`).

#### 18. Meta descriptions exceed 160 chars on Homepage (223 chars) and 5 other pages
- **Category:** Search (Meta Descriptions)
- **Page URLs:** `https://strale.io/` (223 chars), `/pricing` (175 chars), `/guides` (165 chars), `/guides/verify-supplier-registration-vat` (185 chars), `/guides/check-websites-after-deploy` (173 chars), `/guides/sec-edgar-filings-api` (164 chars).
- **Source files:**
  - `apps/web/src/content/positioning.ts` (line 9 `SHORT_DESCRIPTION` — 223 chars; used as the default in `Base.astro`)
  - `apps/web/src/pages/pricing.astro` (line 38), `apps/web/src/pages/guides/index.astro` (line 24), and the 3 guide `.md` files under `apps/web/src/data/guides/`.
- **What is wrong:** Google typically truncates descriptions around ~155–160 characters; on the homepage, `"Connect once over MCP, the REST API or x402."` sits past character 175 and is likely cut off in SERPs.
- **Suggested fix:** Tighten `SHORT_DESCRIPTION` (or pass a dedicated ≤ 155-char meta description on `index.astro`) and shorten the 5 other descriptions to ≤ 155 chars.

#### 19. Undersized tap/click targets: Footer brand link (`10px` tall) and `/pricing` "See tools" links (`23px` tall)
- **Category:** Accessibility (WCAG 2.2 AA 2.5.8 Target Size / Touch Usability)
- **Page URLs:** All 497 pages (footer `<a class="brand">` measured `368×10px`); `https://strale.io/pricing` (11 `"See tools"` links measured `84×23px`).
- **Source files:**
  - `apps/web/src/styles/site.css` (lines 86–87 `.footer-brand .brand` has no `min-height` padding, unlike `.site-nav .brand` on line 96)
  - `apps/web/src/pages/pricing.astro` (line 228 `.jobs-table .link-standalone { min-height: 0; }`)
- **Suggested fix:** Add `min-height: var(--space-32); align-items: center; justify-self: start;` to `.footer-brand .brand` in `site.css`, and raise `.jobs-table .link-standalone` `min-height` to at least `var(--space-32)` (32px).

#### 20. Concatenated screen-reader text on homepage country pills (`"BEBelgium"`, `"ATAustria"`)
- **Category:** Accessibility (Screen Reader Output)
- **Page URL:** `https://strale.io/` (all 25 country links in `.stage`)
- **Source file:** `apps/web/src/pages/index.astro` (line 168: `<abbr title={c.name}>{c.iso}</abbr>{c.name}`).
- **What is wrong:** There is no space between `</abbr>` and `{c.name}`, so the accessible name concatenates as `"BEBelgium"` (or `"BelgiumBelgium"` when `<abbr title>` is expanded).
- **Suggested fix:** Render `<span aria-hidden="true">{c.iso}</span> {c.name}` so screen readers announce the clean country name `"Belgium"` while sighted users keep the ISO prefix pill.

#### 21. Six live tool/solution pages still reference `strale.dev` in example inputs/outputs
- **Category:** Search / Brand Consistency
- **Page URLs:** `https://strale.io/solutions/domain-security-check`, `https://strale.io/tools/base64-encode-url`, `https://strale.io/tools/meta-extract`, `https://strale.io/tools/og-image-check`, `https://strale.io/tools/page-exists`, `https://strale.io/tools/url-to-text`.
- **Source files:** `apps/web/src/lib/site-data.ts` (lines 40–46 reads manifest fixtures), `apps/web/src/pages/tools/[slug].astro`, `apps/web/src/pages/solutions/[slug].astro`, plus upstream manifests (`manifests/base64-encode-url.yaml`, `manifests/meta-extract.yaml`, `manifests/og-image-check.yaml`, `manifests/page-exists.yaml`, `manifests/url-to-text.yaml`, `manifests/cert-transparency-search.yaml`) and the API solution fixture for `domain-security-check`.
- **Suggested fix:** Replace `strale.dev` example URLs with `strale.io` (or `example.com`) in those manifests and API fixtures.

#### 22. Minor technical hygiene (security headers, 404 canonical, `/topup` indexing policy, scroll-reveal focus flash, `/privacy` table row headers)
- **Source files & notes:**
  - `apps/web/public/_headers` (lines 22–25): Sets `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy`, but omits `Content-Security-Policy` and `X-Frame-Options` (or `frame-ancestors`). Add a CSP + `frame-ancestors 'none'` header.
  - `apps/web/src/pages/404.astro` + `apps/web/src/layouts/Base.astro` (line 30): Emits `<link rel="canonical" href="https://strale.io/404">` on 404 responses (safe because `noindex` is set, but omitting `canonical` when `noindex` is true or on 404 is cleaner).
  - `apps/web/src/lib/sitemap.ts` (line 16) + `apps/web/src/pages/topup.astro` (line 20): `/topup` is excluded from `sitemap.xml` yet linked in the global footer without `noindex`. Either add `noindex` (if intended as a utility flow like `/audit`) or include it in `STATIC_PATHS`.
  - `apps/web/src/scripts/site.ts` (lines 112–132): Offscreen `[data-reveal]` blocks carry `.is-pending` (`opacity: 0`); focusing a link inside one via keyboard briefly focuses an `opacity: 0` element until `IntersectionObserver` fires. Add a `focusin` listener to remove `.is-pending` immediately on focus.
  - `apps/web/src/pages/privacy.astro` (lines 136–197): First column of the sub-processors table uses `<td>` instead of `<th scope="row">`.

---

## Verified Passing Controls (Not Issues)

To avoid false positives, the following were explicitly verified on live `https://strale.io` and pass:

- **Zero broken internal links** (other than Cloudflare's `/cdn-cgi/l/email-protection` rewrite in Finding #1) across all 497 HTML pages and all 13 static assets (`favicon.ico`, `favicon.svg`, `og-image.png`, `apple-touch-icon.png`, `brand/bands.svg`, WebP illustrations, WOFF2 fonts).
- **External links:** All 24 unique external links resolved cleanly except `https://ico.org.uk/` on `/privacy`, which was verified in real Chrome to be live behind Cloudflare's bot challenge ("Just a moment…", HTTP 403 to automated HTTP clients — not a dead link).
- **Text contrast:** Every sampled text color on both light and dark-violet surfaces passes WCAG 2.1 AA (≥ 6.66:1 on light surfaces, ≥ 10.56:1 on dark-violet `.stage` / `.cta`, ≥ 6.90:1 in code blocks, 7.18:1 on input placeholders).
- **Document structure & landmarks:** 100% of 497 pages have `<html lang="en">`, a single `<h1>`, zero skipped heading levels, `<header>`, `<main>`, `<footer>`, labeled `<nav>` elements, a working "Skip to content" link, zero duplicate IDs, and zero empty links or buttons.
- **Images & alt text:** All decorative illustrations carry empty `alt` attributes (`alt=""`, minified by Astro to boolean `alt`) and explicit `width`/`height`; zero broken images.
- **Mobile menu & reduced motion:** Mobile menu updates `aria-expanded`, swaps label `"Menu"` → `"Close"`, closes on `Escape`, and returns focus to the trigger button. Under `prefers-reduced-motion: reduce`, animations stop, the hero pause button hides, and zero elements remain `.is-pending`.
- **Core redirects & canonicals:** All 497 live pages emit matching self-referencing `https://strale.io/...` canonicals; trailing slashes 308 to non-trailing-slash; `http://` and `www.` variants of both `strale.dev` and `strale.io` 301 to `https://strale.io/` in 1 hop.
- **Agent discovery surfaces:** `/robots.txt`, `/sitemap.xml` (496 URLs, all HTTP 200), `/llms.txt`, `https://api.strale.io/llms.txt`, `/.well-known/agent.json`, and `/.well-known/mcp.json` all return HTTP 200 with valid content and CORS headers where configured.
