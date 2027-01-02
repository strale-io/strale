# apps/web — the website, strale.io

The public website (DEC-20260902-A), built from the adopted site structure, messaging and Open Flow design system (DEC-20261024-B). Live at `https://strale.io` since 2026-11-05; `strale.dev` redirects to it (DEC-20261105-A).

| Read | For |
|---|---|
| `docs/programs/brand-website/SITE-STRUCTURE.md` | Page set, sections, data sources per page |
| `docs/programs/brand-website/MESSAGING-LEVELS.md` | The L1/L2/L3 lines and what each may claim |
| `design/brand-kit/open-flow/README.md` | Components, imagery rules, accessibility checklist |
| `docs/company/claims.yaml` | Claim rulings; `npm run claims:check` scans `src/` |

## How it works

Astro, static output. Every catalogue fact on a page — tools, prices, countries, free tools, x402 eligibility, test dates — is read at build time; nothing is typed into a page.

- `src/lib/site-data.ts` is the only data entry point. `STRALE_SITE_DATA=live` (the default) reads the production API at `STRALE_API_BASE` (default `https://api.strale.io`): `/v1/platform/facts`, `/v1/capabilities`, `/v1/solutions`, `/x402/catalog` and the trust batch endpoint. A read that fails for a passing reason (429, 5xx, a network error, or the API restarting) is tried again for up to five minutes per request, following `Retry-After`. So is a tool, bundle or x402 list that comes back empty, and a tool or bundle list that is more than 5% (at least 5) away from the count in the platform facts. If it does not pass, the build fails (`src/lib/load-live.ts`).
- `dist/_redirects` is `public/_redirects` with one 302 in front for every tool and bundled check that is not on sale (`src/lib/off-sale.ts`, written by `src/endpoints/redirects.ts`). Without it Cloudflare Pages goes on serving a removed page from its cache for up to a week. The rules are worked out from `manifests/` and the bundle definitions in `apps/api/src/db` minus the live catalogue, so nothing needs editing when a tool is paused or returns: rebuild the site. A guide or use case that needs a paused tool is left out of the build and redirected to its listing in the same way; the build log names it.
- Every public page also has a Markdown version for agents (see "Markdown versions" below).
- `STRALE_SITE_DATA=manifests` builds a **preview** from this repository's `manifests/` for environments that cannot reach the API. Visibility, x402 eligibility and USD prices are approximated and bundled checks are absent. Every preview page carries a banner and `noindex`. Never publish a preview build.
- Fields the API does not expose (output-field reliability, example inputs) come from `manifests/<slug>.yaml`. Constants the site must state (free-tier monthly limit, minimum top-up, price cap) are read from the API source by `src/lib/code-facts.ts`.
- Editorial data lives in `src/content/`: the positioning sentence, the job groups visitors filter by, and the slug-to-country map. `npm test` fails when a manifest category, country or example slug is not placed.

## Markdown versions

Each public page has a Markdown version at its own address plus `.md` (`/pricing.md`, `/tools/iban-validate.md`; the homepage is `/index.md`). After a build, `src/lib/text-version.mjs` reads every built page and writes the file from the page's own `<main>`, so a new page gets one without extra work. A page built with `noindex` has none. The build fails if a page cannot be converted.

- `Base.astro` announces it with `<link rel="alternate" type="text/markdown">`, and `/llms.txt` says how to get it. `public/_headers` sets the content type and `noindex`, and it is not in the sitemap.
- Menus, controls with their labels and help, scripts and `aria-hidden` decoration are left out. `test-built/text-versions.test.ts` compares every other word with the page. Put `data-text-version="skip"` on a block that repeats something else on the page, such as cards that stand in for a wide table on a phone.
- On a card that is one big link, the element whose class ends in `-title` or `-name` becomes the link.

**Asking for Markdown at the normal address** (`Accept: text/markdown`) is not switched on; such a request gets the HTML page. It should not be done with a Pages Function: every page view would then count against the free plan's 100,000 requests a day, `_redirects` and `_headers` do not apply to what a Function serves, and there is no preview deployment to try it on. Two URL rewrite rules in the `strale.io` zone (Rules, Transform Rules, free) do it without code, and a request that matches neither gets the HTML page. **They have not been tried**; the gap below comes with them:

1. Homepage, rewrite the path to `/index.md`:

   ```
   http.host eq "strale.io" and http.request.uri.path eq "/" and any(http.request.headers["accept"][*] contains "text/markdown")
   ```

2. Every other page, rewrite the path to the expression `concat(http.request.uri.path, ".md")`:

   ```
   http.host eq "strale.io" and not ends_with(http.request.uri.path, ".md") and not ends_with(http.request.uri.path, "/") and any(http.request.headers["accept"][*] contains "text/markdown") and (http.request.uri.path in {"/tools" "/company-data" "/use-cases" "/pricing" "/docs" "/guides" "/security" "/about" "/privacy" "/terms" "/signup" "/topup"} or starts_with(http.request.uri.path, "/tools/") or starts_with(http.request.uri.path, "/solutions/") or starts_with(http.request.uri.path, "/company-data/") or starts_with(http.request.uri.path, "/use-cases/") or starts_with(http.request.uri.path, "/guides/") or starts_with(http.request.uri.path, "/docs/"))
   ```

The host condition matters: the API is in the same zone. Browsers do not ask for `text/markdown`. `Vary: Accept` in `_headers` asks caches to keep the two versions apart; not every cache follows it, so do not add a Cloudflare cache rule for these pages without checking that.

These rules have never been tried, and they have a known gap: the rewrite comes before `_redirects`. A request for Markdown at an address in rule 2 that only exists as a hand-written redirect gets a 404 instead of the redirect (the generated off-sale redirects also cover the `.md` address). Give such redirects a `.md` twin before switching the rules on. After switching the rules on, check `curl -sI -H 'Accept: text/markdown' https://strale.io/pricing` and the same address without the header.

## Design

Styles use tokens only. `src/styles/tokens.generated.css` is generated from the `website` surface of `design/tokens/active.json` (`npm run design:web-tokens` at the repo root). `src/styles/site.css` holds the shared components, derived from the Open Flow specimen. From the repo root, `npm run design:check` refuses hex, px/rem/ms literals, raw font stacks, unknown tokens and non-token breakpoints anywhere in `src/` (`.css`, `<style>` blocks and literal `style=""`), and fails if the generated token file is stale.

Fonts, the adopted kit-06 wordmark and the vector bands are copied from `design/` into `public/` by `scripts/prepare-assets.mjs` before every dev or build run; raster artwork is imported from `design/` through `astro:assets`, which emits resized WebP.

## Commands

```bash
npm ci
npm run dev                  # live data
STRALE_SITE_DATA=manifests npm run dev
npm run build                # live data, into dist/
npm run build:preview-data   # preview data, into dist/
npm test                     # editorial and helper tests
npm run check                # astro check (types)
npm run test:browser         # /topup wiring in Chromium against dist/ (build first; npx playwright install chromium)
node scripts/review.mjs --playwright <path-to-playwright>   # screenshots 1440/390 × light/dark + axe, into review/latest
```

Working notes (2026-10-26):

- `npm run dev` on live data fetches the catalogue on every render and can hang; to look at
  the site, `npm run build` (about 4.5 minutes, around 440 pages) then
  `npx astro preview --port 4321`. Stop the preview before rebuilding, and never run two live
  builds at once: the API answers 429.
- For a fast look at layout only, `STRALE_SITE_DATA=manifests npm run build`; that build has
  no bundled checks or test results.
- Screenshots for review: `scripts/review.mjs`, or Playwright from this folder's
  `node_modules` with `channel: "msedge"`. Scroll the page once before a full-page shot, or
  the scroll-reveal blocks below the fold are still waiting.
- Tool names and descriptions come from `manifests/` (canonical), everything else from the
  live API.

CI (`.github/workflows/ci.yml`, job `web`) runs the tests, the type check and a preview build on every code PR. When `apps/web/` or `design/` changed, a non-blocking live build follows, whose screenshots and accessibility report are uploaded as the `web-review` artifact. CI never deploys the site.

## Deployment

Cloudflare Pages, project `strale-web`, builds `main` (root directory `apps/web`, `npm run build`, output `dist`, Node 22). The site is static, so a new price, tool or limitation in the database shows only after the next build. A merge to `main` starts one, and `.github/workflows/web-daily-rebuild.yml` does so every day at 03:17 UTC and can be run by hand. `.github/workflows/web-catalogue-refresh.yml` compares the tools on sale with the site's tool pages every hour and starts a build when they differ, so a tool that goes on sale or is taken off needs no one to act. When a build fails, `.github/workflows/production-watch.yml` opens the issue `[production-watch] website-build`; the next good build closes it. What was set up at the switch-over is in `docs/programs/brand-website/SWITCH-OVER-READINESS.md`.
