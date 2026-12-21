---
doc_type: research
type: user
topic: first-hour-walkthrough
question: What happens during a new developer's first hour trying to make a working free, no-account call to Strale across the website, docs, npm package strale-mcp, and GitHub README, and which 10 changes would most reduce time to first working call?
date: 2026-12-22
status: current
sources:
  - https://strale.io/
  - https://strale.io/docs
  - https://strale.io/docs/api
  - https://strale.io/docs/mcp
  - https://strale.io/docs/sdks
  - https://strale.io/docs/x402
  - https://strale.io/tools?free=1
  - https://strale.io/tools/email-validate
  - https://strale.io/tools/dns-lookup
  - https://strale.io/tools/iban-validate
  - https://strale.io/pricing
  - https://strale.io/guides
  - https://strale.io/guides/iban-validation-mcp
  - https://strale.io/about
  - https://strale.io/signup
  - https://strale.io/llms.txt
  - https://api.strale.io/
  - https://api.strale.io/v1/platform/facts
  - https://api.strale.io/v1/capabilities/email-validate
  - https://api.strale.io/v1/capabilities/dns-lookup
  - https://api.strale.io/v1/capabilities/iban-validate
  - https://api.strale.io/v1/capabilities/eu-vat-validate
  - https://api.strale.io/v1/capabilities/vat-validate
  - https://api.strale.io/v1/do
  - https://api.strale.io/mcp
  - https://api.strale.io/llms.txt
  - https://api.strale.io/SKILL.md
  - https://github.com/strale-io/strale-examples
  - https://gist.github.com/petterlindstrom79/7f83fdc892dcafbc280735af5d0e360d
  - https://www.npmjs.com/package/strale-mcp
  - README.md
  - packages/mcp-server/README.md
  - packages/mcp-server/src/server.ts
  - packages/mcp-server/src/tools.ts
  - packages/sdk-typescript/README.md
  - packages/sdk-typescript/src/index.ts
  - packages/sdk-typescript/src/client.ts
  - packages/sdk-python/README.md
  - packages/sdk-python/straleio/client.py
  - apps/api/src/routes/welcome.ts
  - apps/api/src/routes/do.ts
  - apps/web/src/pages/index.astro
  - apps/web/src/pages/docs/index.astro
  - apps/web/src/pages/docs/api.astro
  - apps/web/src/pages/docs/mcp.astro
  - apps/web/src/pages/docs/sdks.astro
  - apps/web/src/pages/docs/x402.astro
  - apps/web/src/pages/tools/[slug].astro
  - apps/web/src/lib/site-data.ts
  - apps/web/src/lib/snippets.ts
  - apps/web/src/components/Header.astro
  - apps/web/src/components/Footer.astro
  - apps/web/src/scripts/try-it.ts
  - manifests/email-validate.yaml
  - manifests/iban-validate.yaml
---

# A new developer's first hour on Strale (free, no-account walkthrough)

Empirical walkthrough conducted on **2026-12-21** (14:33–14:43 CET) acting as a developer who has never heard of Strale and wants to make a first working call using only free, no-account tools (`email-validate`, `dns-lookup`, `iban-validate`). No account was created, no signup form was submitted, and no paid endpoint was called.

## 1. Executive verdict

The **website (`strale.io`)** gets a developer to a working free browser or `curl` call fast (~2–3 minutes if you click Docs or a free tool page), and the **live API (`POST https://api.strale.io/v1/do`)** works cleanly without auth in `< 1s` (`email-validate`, `dns-lookup`, `iban-validate` all returned HTTP 200 with `price_cents: 0` and 300 free calls/month per IP).

By contrast, **every developer entry point outside the website — GitHub `README.md`, npm `strale-mcp` (`0.2.13`), the official SDKs, the linked "free IBAN" Gist, `strale-examples`, and `GET https://api.strale.io/` — contains broken examples, direct contradictions, or auth traps** that block or mislead a first-time developer trying to run a free call without signing up:

1. **GitHub `README.md` has zero runnable free-tier calls and two broken SDK quickstarts.** Its TypeScript and Python snippets (`README.md:55-58,72-73`) call non-existent slug `eu-vat-validate` (live HTTP 404), use wrong positional `do(slug, inputs)` signatures, and use a non-existent default export (`import Strale from "straleio"`). Its "Get started without an API key" section (`README.md:78-85`) has no `curl` command and does not even name `POST https://api.strale.io/v1/do`. Its only linked free code example (GitHub Gist, `README.md:151`) reads `result["output"]` instead of `result["result"]["output"]`, references deleted `sqs_score`, and prints `Valid: Unknown / Country: N/A / Bank: N/A`.
2. **Copy-pasting the MCP config from `README.md`, npm `strale-mcp`, or `strale.io/docs/mcp` (`Local (npx)` tab) breaks free tools.** All three ship placeholder `sk_live_your_key_here`. Sending that dummy key returns `Error (unauthorized): Invalid API key.` on `email-validate` (HTTP 401 on REST, `isError: true` on MCP), and the error message never tells the caller to remove the header for free tools. Worse, `packages/mcp-server/README.md` directly contradicts itself on line 78 (`strale_execute ... require authentication`) vs line 162 (`Free-tier capabilities work without an API key`), tells npm users to run `"command": "node", "args": ["/path/to/strale/packages/mcp-server/dist/server.js"]`, and `npx -y strale-mcp` took **55.51s cold / 14.34s warm** before answering `initialize` because `server.ts` blocks startup on four remote fetches.
3. **Both official SDKs (`straleio` on npm and PyPI) refuse to instantiate without an API key** (`packages/sdk-typescript/src/client.ts:54-56`, `packages/sdk-python/straleio/client.py:60-61`), forcing any developer who wants to test a free tool first out of the SDKs entirely. Meanwhile, `GET https://api.strale.io/` (`apps/api/src/routes/welcome.ts:120-124,275`) still tells developers to install the deprecated package `@petter_lindstrom/strale`.

---

## 2. Step-by-step developer walkthrough log (2026-12-21)

All web visits below were observed live on `https://strale.io` on 2026-12-21 (zero browser console errors). All API/CLI timings are wall-clock measurements from Stockholm, Sweden on 2026-12-21.

### Step 1 — Landing on the homepage
- **Surface:** `https://strale.io/` (read 2026-12-21; source `apps/web/src/pages/index.astro`, `Header.astro`, `Footer.astro`)
- **Expected:** Immediately learn what Strale does, see a runnable free call above the fold, and find links to docs and GitHub.
- **What happened:** HTTP 200 (`0.46s` initial fetch). H1: `"New tools for your agent. No new accounts."` Subline: `"297 tools · one connection · pay per call"`. Top nav has `Tools`, `Company data`, `Use cases`, `Pricing`, `Docs`, and primary CTA `Get an API key` (`/signup`). Hero has a search input, `"Read the docs"`, and interactive chips including `IBAN Validation, free`, `URL to Markdown, free`, `DNS Lookup, free`. Scrolling down reveals `"One call, start to finish"` (`apps/web/src/pages/index.astro:117-134`) with a clean, keyless `curl` for `iban-validate` (no `Authorization` header, no `max_price_cents`). Bottom CTA has `"Try a free tool"` (`/tools?free=1`).
- **Time:** ~1 min to scan and locate the `curl` snippet.
- **Friction / defects:**
  - **No GitHub link anywhere on `strale.io`** (checked header `apps/web/src/components/Header.astro:9-15`, footer `apps/web/src/components/Footer.astro:8-12`, `/docs`, `/docs/sdks`, `/about`, `/guides`). A developer cannot jump from the website to the open-source repo or issues.
  - **Above-the-fold primary CTA pushes signup, not free trial:** Both the header (`Header.astro:28`) and closing band lead with `Get an API key`. `"Try a free tool"` only appears at the bottom of the page.
  - **Reveal animation hid below-the-fold text before scroll:** Initial DOM `innerText` had only 978 chars until scrolling triggered reveal attributes (`data-reveal` in `apps/web/src/pages/index.astro:92,100,120`), exposing 5,042+ chars.

### Step 2 — Reading the Docs overview
- **Surface:** `https://strale.io/docs` (read 2026-12-21; source `apps/web/src/pages/docs/index.astro`, `apps/web/src/lib/snippets.ts`)
- **Expected:** Clear quickstart for free no-account calls across REST, MCP, and SDKs.
- **What happened:** HTTP 200 (`0.27s`). H1: `"From zero to your first call"`. Explicitly states: `"The free tools need no key."` and `"Without a key you get 300 free calls a month per IP address, across all free tools."` Gives a working keyless `curl` for `iban-validate` (`SE4550000000058398257466`).
- **Time:** ~2 min to read.
- **Friction / defects:**
  - **Confusing `max_price_cents` on a free call:** The `/docs` API snippet (`apps/web/src/lib/snippets.ts:43-59`) sends `"max_price_cents": 5` for `iban-validate`, even though the page's own request table (`apps/web/src/pages/docs/index.astro:92`) says `max_price_cents` is *"Optional without one, where only free tools run."* Across the site, the exact same `iban-validate` call omits `max_price_cents` on `/` (`index.astro:50`), sends `5` on `/docs` (`snippets.ts:47`), and sends `1` on `/docs/api` (`docs/api.astro:19,28,43`).
  - **Conventional URL `/quickstart` is a 404:** Probing `https://strale.io/quickstart` returned HTTP 404 (`0.32s`).

### Step 3 — Checking REST API docs and SDK docs
- **Surface:** `https://strale.io/docs/api` and `https://strale.io/docs/sdks` (read 2026-12-21; sources `apps/web/src/pages/docs/api.astro`, `apps/web/src/pages/docs/sdks.astro`)
- **Expected:** Copy-paste `curl`, JavaScript, Python, and SDK examples that work without an account.
- **What happened:**
  - `/docs/api` (HTTP 200, `0.58s`) is strong: provides keyless `curl`, native `fetch` (JS), and `requests.post` (Python) for `iban-validate` against `POST https://api.strale.io/v1/do`.
  - `/docs/sdks` (HTTP 200) hits an **auth dead end for keyless developers**: `"The SDKs send your API key with every call, so they need one even for free tools. Sign up, then set STRALE_API_KEY in your environment... To call without a key, use the REST API."` (`apps/web/src/pages/docs/sdks.astro:139`). Confirmed in code: `packages/sdk-typescript/src/client.ts:54-56` throws `new Error("apiKey is required")` and `packages/sdk-python/straleio/client.py:60-61` raises `ValueError("api_key is required")`.
- **Time:** ~2 min.
- **Friction / defects:**
  - Developers who install `straleio` (TypeScript or Python) expecting to try free tools first cannot even construct `new Strale()` without signing up.

### Step 4 — Checking x402 docs and Pricing
- **Surface:** `https://strale.io/docs/x402` and `https://strale.io/pricing` (read 2026-12-21; source `apps/web/src/pages/docs/x402.astro`)
- **Expected:** Clarify whether free tools require a wallet, and see pricing cleanly.
- **What happened:**
  - `/docs/x402` (HTTP 200, `0.94s`) clearly clarifies: `"Free tools need no payment at all: call them with the REST API without a key."` (`apps/web/src/pages/docs/x402.astro:157`).
  - `/pricing` (HTTP 200) clearly highlights `"Free: 11 tools you can call right now, with no key and no account"` and links all 11 slugs.
- **Time:** ~2 min (plus 30s timeout on `/pricing` full `load` event).
- **Friction / defects:**
  - **Unlinked repo path on `/docs/x402`:** Line 133 of `apps/web/src/pages/docs/x402.astro` says `"A runnable version is in the repository at examples/x402-autonomous-buyer."` with no hyperlink (and there is no GitHub link anywhere on the site).
  - **`/pricing` `load` event hang:** Navigating to `https://strale.io/pricing` with default `waitUntil: 'load'` timed out after 30s (rendered immediately with `domcontentloaded`), indicating a slow or stalled subresource during full page load.

### Step 5 — Browsing Free Tools and testing live in browser (`email-validate`, `dns-lookup`, `iban-validate`)
- **Surface:** `https://strale.io/tools?free=1`, `https://strale.io/tools/email-validate`, `https://strale.io/tools/dns-lookup`, `https://strale.io/tools/iban-validate` (read 2026-12-21; sources `apps/web/src/pages/tools/[slug].astro`, `apps/web/src/lib/site-data.ts`, `manifests/email-validate.yaml`, `manifests/iban-validate.yaml`, `apps/web/src/scripts/try-it.ts`)
- **Expected:** See free badges, valid default test inputs, accurate schemas, and execute all three tools live without an account.
- **What happened:**
  - `/tools?free=1` listed all 11 free tools out of 297.
  - All three tool pages have an interactive **"Try it"** browser playground (`apps/web/src/scripts/try-it.ts`) that sends `POST https://api.strale.io/v1/do` directly from the browser (CORS `access-control-allow-origin: https://strale.io` verified via `OPTIONS` HTTP 204).
  - **Live browser results (no key, no account):**
    - `email-validate`: HTTP 200, `price_cents: 0`, `latency_ms: 8`, `free_tier: true`, `usage.monthly_limit: 300`, plus an undocumented `unlocked` bonus granting 24-hour free access to `mx-lookup`, `domain-reputation`, `dns-lookup`.
    - `dns-lookup` (`{"domain": "strale.io"}`): HTTP 200, `price_cents: 0`, `latency_ms: 139`, returned A/AAAA/MX/NS/TXT/SPF/DMARC records cleanly.
    - `iban-validate` (`{"iban": "SE4550000000058398257466"}`): HTTP 200, `price_cents: 0`, `latency_ms: 13`, `valid: true`.
- **Time:** ~4 min total across all 4 pages.
- **Friction / defects:**
  - **`/tools/email-validate` defaults to an invalid email!** Both the live `"Try it"` textarea AND all 5 `"How to call it"` code snippets (`API`, `MCP`, `TypeScript`, `Python`, `x402`) pre-fill `{"email": "clearly-invalid"}`, so clicking Run returns `valid: false` (`format_valid: false`) right below an `"Example answer"` box showing `test@google.com` (`valid: true`). Root cause: `apps/web/src/lib/site-data.ts:43` prefers `m?.test_fixtures?.known_answer?.input` over `health_check_input`, and `manifests/email-validate.yaml:55-57` uses a negative fixture (`email: clearly-invalid`) as its `known_answer`.
  - **Confusing paid x402 prices and badges on "Free" tools:** On `/tools?free=1`, the first 5 free tools display three overlapping badges (`Free`, `Free to try`, `x402`). On each tool page, the sidebar says `"Price per call: Free"` followed immediately by `"Over x402 it is a paid call: $0.0324 USDC per request"` (`email-validate`, `dns-lookup`) or `"$0.054 USDC per request"` (`iban-validate`), and the `x402` tab gives a paid curl URL. A developer skimming badges or clicking the `x402` tab can easily think free tools still cost money.
  - **Free tools carry non-zero `price_cents` in REST API and `max_price_cents` in snippets:** `GET /v1/capabilities/email-validate` returns `is_free_tier: true, price_cents: 3` (`manifests/email-validate.yaml:10-11`); `iban-validate` returns `is_free_tier: true, price_cents: 5` (`manifests/iban-validate.yaml:10-11`). Because `apps/web/src/lib/snippets.ts:43,47` computes `max = Math.max(priceCents, 1)`, the copy-paste `curl` on `/tools/email-validate` sends `"max_price_cents": 3` and `/tools/iban-validate` sends `"max_price_cents": 5` on a tool labelled **Free**.
  - **Schema table omits returned fields on `/tools/iban-validate`:** Both the `"Example answer"` (`manifests/iban-validate.yaml:22-29`) and live API responses return `bban`, `check_digits`, and `expected_length`, but the `Output fields` table omits all three because `manifests/iban-validate.yaml:30-40,65-70` only declare `error`, `valid`, `bank_code`, `branch_code`, `country_code`. Also, the input description cites `SE3550000000054910000003` (`manifests/iban-validate.yaml:19`) while the playground uses `SE4550000000058398257466`.
  - **Stale comment in `try-it.ts`:** `apps/web/src/scripts/try-it.ts:2` still says *"The API accepts browser calls from strale.dev only"*, though live CORS allows `https://strale.io`.

### Step 6 — Direct REST API tests (`curl` from terminal, no account)
- **Surface:** `https://api.strale.io/`, `/v1/platform/facts`, `/v1/capabilities/*`, `POST /v1/do` (tested 2026-12-21)
- **Expected:** Discover free tools, test natural developer payloads, and verify `email-validate`, `dns-lookup`, and `iban-validate` work via `curl`.
- **What happened:**
  - `GET https://api.strale.io/` (HTTP 200, `0.55s`): Rich JSON discovery doc, **but** `sdks.typescript` (`apps/api/src/routes/welcome.ts:120-124,275`) recommends `npm install @petter_lindstrom/strale`. Running `npm view @petter_lindstrom/strale` confirms it is `0.1.0` and **deprecated** (`Package no longer supported`).
  - `GET https://api.strale.io/v1/platform/facts` (HTTP 200, `1.07s`): Cleanly returned all 11 `free_tier_slugs` and `free_tier_monthly_limit: 300`.
  - `POST https://api.strale.io/v1/do` with common developer guess `{"capability":"email-validate","input":{"email":"hello@example.com"}}` (HTTP 400, `0.63s`): Helpful error: `"Either 'task' or 'capability_slug' is required."`
  - `POST https://api.strale.io/v1/do` (no auth) for `email-validate` (`0.70s`), `dns-lookup` (`0.57s`), `iban-validate` (`0.54s`): **All three succeeded with HTTP 200, `price_cents: 0`, `free_tier: true`.**
- **Time:** ~3 min.
- **Friction / defects:**
  - **Dummy placeholder key breaks free tools with zero keyless hint:** Sending `Authorization: Bearer sk_live_your_key_here` (copied from `README.md` or MCP configs) to `POST /v1/do` on `email-validate` returns HTTP 401 (`0.57s`): `{"error_code":"unauthorized","message":"Invalid API key.","details":{"fix":"Send a valid API key in the Authorization: Bearer <api_key> header; recover a lost key with POST /v1/auth/recover."}}`. It never says *"Omit Authorization to run free-tier tools without an account."*
  - **`email-validate` flags RFC 7505 null-MX `hello@example.com` as valid:** `packages/mcp-server/README.md:196` and `packages/sdk-typescript/README.md:89` both suggest testing `hello@example.com`. Live `POST /v1/do` returned `"valid": true, "has_mx_records": true, "mx_records": [""]` — `example.com` publishes a null MX record (`0 .`, meaning *"accepts no mail"*), yet Strale reports `valid: true` and `has_mx_records: true` with an empty string `""`.
  - **Anonymous `task`-based calls misroute and reject extracted values:**
    - `POST /v1/do` with `{"task":"validate email hello@example.com"}` (no auth) returned HTTP 400 (`2.13s`): `"Missing required input fields: email"` — even though its own `details.hint` extracted `"hello@example.com"` from the task string!
    - `POST /v1/do` with `{"task":"validate VAT number SE556703748501"}` (no auth) returned HTTP 400 (`0.53s`): `"Missing required input fields: email"`! Instead of saying `vat-validate` requires an API key or x402 payment, anonymous task matching matched `email-validate` and demanded an `email` field.
  - **Two different programmatic signup paths advertised:** `api.strale.io/`, `SKILL.md`, and `strale.io/signup` advertise `POST /v1/auth/register`, whereas the `upgrade.self_signup.url` field inside every free-tier `POST /v1/do` response points to `POST https://api.strale.io/v1/signup` (verified live: exists, returns HTTP 400 on `{}` requiring `email`, and requires a prior free-tier call per `apps/api/src/routes/do.ts:99`).

### Step 7 — Setting up MCP (`strale.io/docs/mcp`, npm `strale-mcp@0.2.13`, remote `/mcp`, local `npx strale-mcp`)
- **Surface:** `https://strale.io/docs/mcp`, `https://strale.io/guides/iban-validation-mcp`, npm `strale-mcp@0.2.13` (`packages/mcp-server/README.md`, `src/server.ts`, `src/tools.ts`), `https://api.strale.io/mcp`, and local `npx -y strale-mcp` (tested 2026-12-21)
- **Expected:** Connect without an API key (either hosted HTTP or local `npx strale-mcp`) and execute `email-validate` via `strale_execute`.
- **What happened:**
  - `strale.io/docs/mcp` (`apps/web/src/pages/docs/mcp.astro:16,66`) gives a working **`Hosted, no key`** snippet (`https://api.strale.io/mcp`, no `headers`), plus `claude mcp add --transport http strale https://api.strale.io/mcp`.
  - Testing `POST https://api.strale.io/mcp` with no `Authorization` header succeeded immediately: `initialize` (`0.54s`), `tools/list` (`0.54s`), `strale_getting_started` (`<1s`), and `strale_execute` on `email-validate` (`0.83s`, `price_cents: 0`).
  - Testing local `npx -y strale-mcp` with `STRALE_API_KEY=""` over stdio also succeeded (`strale_ping` + `strale_execute` on `email-validate` returned `price_cents: 0`) — **after 55.51s cold start and 14.34s warm start**.
- **Time:** ~6 min (including waiting on `npx` startup and diagnosing config contradictions).
- **Friction / defects:**
  - **Direct contradiction in npm `strale-mcp` README (`packages/mcp-server/README.md`):**
    - Section `Setup` step 1 (`line 27-29`) says `"### 1. Get a Strale API key — Sign up at the Strale API and get your API key (starts with sk_)."` with no URL!
    - Line 78 explicitly states: `> **Note:** strale_ping, strale_search, strale_methodology, and strale_trust_profile work without an API key. strale_execute and strale_balance require authentication.`
    - Line 135 marks `STRALE_API_KEY` as `Required: Yes (for execution)`.
    - Yet line 162 says `strale_execute | No* | ... *Free-tier capabilities work without an API key.` and line 201 says `These use free capabilities — no API key needed`.
  - **Broken Local stdio config in npm `strale-mcp` README (`packages/mcp-server/README.md:86-114`):** Both Claude Desktop and Cursor local snippets instruct npm users to configure `"command": "node", "args": ["/path/to/strale/packages/mcp-server/dist/server.js"]` instead of `"command": "npx", "args": ["-y", "strale-mcp"]`. Nobody installing from npm has a local monorepo build path.
  - **Placeholder key in `Local (npx)` snippet on `strale.io/docs/mcp` (`apps/web/src/pages/docs/mcp.astro:18,27`) and in `packages/mcp-server/README.md:48,64,93,109`:** Copying that config without replacing `sk_live_your_key_here` makes `strale_execute` fail on `email-validate` with `Error (unauthorized): Invalid API key.` (`0.61s` tested live against `/mcp`). The **only** keyless `npx` JSON snippet on the entire site is buried in `https://strale.io/guides/iban-validation-mcp`.
  - **Severe `npx strale-mcp` startup latency (55.51s cold / 14.34s warm):** `packages/mcp-server/src/server.ts:54-62` awaits two sequential `Promise.all` rounds (`capabilities` + `solutions`, then `trustBatch` for 297 capabilities + `solutionTrust` for 94 solutions) **before** calling `server.connect(transport)` (line 85). MCP clients with 10–30s startup timeouts will kill the server before `initialize` completes.
  - **Broken grammar and drifted prices/counts in `packages/mcp-server/README.md`:**
    - Line 261 reads `"available capabilities work without an API key or signup:"` (missing leading word/count, lowercase sentence start) and lists only 5 of the 11 free capabilities.
    - Line 150 says `vat-validate` costs `€0.10` (live API: `€0.02`).
    - Line 151 says `swedish-company-data` costs `€0.05`, while line 218 of the **same file** says `€0.80`.
    - Live `strale_ping` on npm `strale-mcp@0.2.13` returned `"tools_registered": 9`, whereas `packages/mcp-server/README.md:157-168` and `packages/mcp-server/src/tools.ts:815` document 10 meta-tools (the published npm tarball lags `main` on `tools_registered` while carrying the same `0.2.13` version).
  - **Misleading `next_steps` hint on anonymous `strale_execute`:** `packages/mcp-server/src/tools.ts:572` emits: `Call strale_transaction with id "<uuid>" to retrieve the full audit record.` Two bugs in one sentence: (1) the parameter name in `strale_transaction`'s schema is `transaction_id`, not `id`; (2) calling `strale_transaction` without an API key (tested live on `83203178-c83d-4d95-99c9-15b063e700bf`) returns `body_redacted: true` (*"input, output, error, provenance, and audit_trail are redacted for unauthenticated callers"*), NOT the full audit record.
  - **Missing `example_input` for 4 of 11 free tools in `strale_getting_started`:** `dogecoin-address-validate`, `solana-address-validate`, `tron-address-validate`, and `xrp-address-validate` returned slugs with no `example_input` object.

### Step 8 — Reading the GitHub `README.md` and linked examples
- **Surface:** `README.md`, `https://gist.github.com/petterlindstrom79/7f83fdc892dcafbc280735af5d0e360d`, `https://github.com/strale-io/strale-examples`, `https://api.strale.io/llms.txt`, `https://api.strale.io/SKILL.md` (read 2026-12-21)
- **Expected:** Fast copy-paste free call from GitHub, accurate SDK snippets, and working linked examples.
- **What happened:** Every primary quickstart in `README.md` failed when checked against the live API and SDK source.
- **Time:** ~5 min.
- **Friction / defects:**
  - **Zero runnable free-tier code in `README.md:78-85`:** `"Get started without an API key"` gives no `curl`, no `POST https://api.strale.io/v1/do` URL, and uses a relative path `` `GET /v1/platform/facts` ``.
  - **MCP snippet in `README.md:30-42` hardcodes `"Authorization": "Bearer sk_live_your_key_here"`**, breaking free tools if copied as-is.
  - **TypeScript snippet in `README.md:54-59` fails in three ways:**
    1. `import Strale from "straleio";` fails — `packages/sdk-typescript/src/index.ts:1` has only a named export `export { Strale }`.
    2. `strale.do("eu-vat-validate", { ... })` fails — `client.ts:72-76` takes a single `DoRequest` object `{ capability_slug, inputs, max_price_cents }`.
    3. Slug `"eu-vat-validate"` returns live **HTTP 404** (`Capability 'eu-vat-validate' not found.`). Real slug is `"vat-validate"`.
  - **Python snippet in `README.md:69-74` fails in two ways:**
    1. `strale.do("eu-vat-validate", { ... })` fails — `packages/sdk-python/straleio/client.py:90` requires `DoRequest(capability_slug=..., inputs=..., max_price_cents=...)`.
    2. Slug `"eu-vat-validate"` returns live **HTTP 404**.
  - **Linked "Validate IBANs — free, no API key" Gist (`README.md:151`) is broken:** It parses `result.get("output", {})` instead of `result["result"]["output"]`, looks up non-existent keys `country`, `bank_name`, and deleted `sqs_score`, claims `10 executions/day` and `5 free capabilities`, and links to `https://strale.dev/capabilities` (which timed out at 10.25s on `curl --max-time 10` before redirecting).
  - **Linked `strale-examples` repo (`README.md:162`) is stale:** Its README still claims `"5 capabilities are free"`, `"250+ capabilities"`, `"trust and quality infrastructure"`, and points all docs/pricing/signup/methodology links at legacy `https://strale.dev/*`.
  - **Internal repo governance takes over `README.md:164-249`:** Nearly 90 lines of the public GitHub README explain internal Notion-to-repo migration, `tracks.yaml`, `handoff-check.mjs`, and `docs/company/LESSONS.md`, while a developer cannot find a single working `curl` for `POST /v1/do`.
  - **x402 method mismatch between `api.strale.io/llms.txt` and `strale_getting_started`:** `api.strale.io/llms.txt` shows `GET https://api.strale.io/x402/v2/iban-validate?iban=...`, whereas `strale_getting_started` says `"POST to /x402/v2/{slug}"`.

---

## 3. Summary table of broken links, contradictions, and dead ends

| # | Category | Surface & Citation | What breaks or confuses |
|---|---|---|---|
| 1 | Broken code | `README.md:54-74` vs `packages/sdk-typescript/src/index.ts:1`, `client.ts:72`, `packages/sdk-python/straleio/client.py:90`, live API | TS default import fails; both TS and Python use wrong positional `do()` args; slug `eu-vat-validate` returns HTTP 404. |
| 2 | Auth trap | `README.md:37`, `packages/mcp-server/README.md:48,64,93,109`, `apps/web/src/pages/docs/mcp.astro:18,27` | Copy-pasting placeholder `sk_live_your_key_here` fails free calls with HTTP 401 / `Invalid API key` and no hint to omit the header. |
| 3 | Contradiction | `packages/mcp-server/README.md:78,135` vs `162,201` | Top of npm README says `strale_execute` requires auth; middle says free tools work without an API key. |
| 4 | Broken config | `packages/mcp-server/README.md:86-114` | Local stdio snippet tells npm users to run `node /path/to/strale/packages/mcp-server/dist/server.js` instead of `npx -y strale-mcp`. |
| 5 | Startup latency | `packages/mcp-server/src/server.ts:54-85` | `npx -y strale-mcp` blocks `server.connect()` on 4 remote fetches: 55.51s cold, 14.34s warm — risks MCP client init timeout. |
| 6 | Auth dead end | `packages/sdk-typescript/src/client.ts:54-56`, `packages/sdk-python/straleio/client.py:60-61` | Official SDKs throw if `apiKey`/`api_key` is omitted, blocking keyless testing of free tools. |
| 7 | Broken example | `README.md:151` -> Gist `7f83fdc892dcafbc280735af5d0e360d` | Reads `result["output"]` instead of `result["result"]["output"]`, references deleted `sqs_score` and old `strale.dev`; prints `Unknown`/`N/A`. |
| 8 | Bad default input | `manifests/email-validate.yaml:55-57`, `apps/web/src/lib/site-data.ts:43`, `https://strale.io/tools/email-validate` | Playground and all 5 code tabs default to `{"email": "clearly-invalid"}` (`valid: false`), contradicting the Example answer (`test@google.com`). |
| 9 | Deprecated SDK | `apps/api/src/routes/welcome.ts:120-124,275`, live `GET https://api.strale.io/` | Recommends `npm install @petter_lindstrom/strale`, which is deprecated on npm (`0.1.0`). |
| 10 | Missing repo link | `apps/web/src/components/Header.astro`, `Footer.astro`, `apps/web/src/pages/docs/x402.astro:133` | No GitHub link anywhere on `strale.io`, even when `/docs/x402` tells readers to open `examples/x402-autonomous-buyer` in the repository. |
| 11 | Broken copy / drift | `packages/mcp-server/README.md:150-151,218,261` | Lowercase sentence fragment (`"available capabilities work..."`), wrong `vat-validate` price (`€0.10` vs `€0.02`), self-contradicting `swedish-company-data` price (`€0.05` vs `€0.80`). |
| 12 | Misleading hint | `packages/mcp-server/src/tools.ts:572`, live `strale_execute` | Tells anonymous callers `Call strale_transaction with id "..." to retrieve the full audit record` (wrong arg name `id` vs `transaction_id`; response is redacted). |
| 13 | Pricing confusion | `apps/web/src/lib/snippets.ts:43-59`, `apps/web/src/pages/tools/[slug].astro:154`, `manifests/*.yaml:10` | Free tools return non-zero `price_cents` (`3`/`5`), inject `"max_price_cents": 3/5` in free `curl` snippets, and show paid USDC x402 prices on free tool pages. |
| 14 | Schema / bug | `manifests/iban-validate.yaml:30-40`, live `email-validate` & `POST /v1/do` `task` | `iban-validate` output table omits `bban`/`check_digits`/`expected_length`; `email-validate` marks null-MX `hello@example.com` as `valid: true`; anonymous `task` for VAT asks for `email`. |
| 15 | Broken / slow URLs | `https://strale.io/quickstart` (404), `https://strale.dev/*` (10s+ timeout), `https://strale.io/pricing` (`load` timeout >30s) | Common quickstart path 404s; legacy `strale.dev` links in Gists/`strale-examples` stall; `/pricing` hangs full `load`. |

---

## 4. Top 10 changes to get a new developer to a working call faster

Ranked by expected reduction in time-to-first-working-call for a cold developer arriving via `strale.io`, GitHub, npm, or MCP:

1. **Fix `README.md` top-to-bottom and lead with a zero-key `curl` + keyless MCP snippet (`README.md:28-85`).**
   Put a copy-pasteable `curl -X POST https://api.strale.io/v1/do` for `iban-validate` or `email-validate` (no `Authorization`, no `max_price_cents`) right at the top of `## How to use it`. Show the hosted MCP config **without** `headers` first (with a separate optional key block below). Fix the broken TypeScript (`import { Strale }`, `DoRequest` object, `vat-validate`) and Python (`DoRequest(...)`, `vat-validate`) examples, and update or remove the broken IBAN Gist link (`README.md:151`) and stale `strale-examples` links.

2. **Fix and republish `packages/mcp-server/README.md` on npm (`strale-mcp`).**
   Remove the direct contradiction at line 78 (`strale_execute ... require authentication`) and line 135 (`Required: Yes (for execution)`). Make Step 1 *"Connect immediately for free tools (no key needed)"* with a keyless hosted config AND a real keyless local config (`"command": "npx", "args": ["-y", "strale-mcp"]`, no `env` block, deleting the broken `/path/to/strale/.../dist/server.js` path at lines 90-112). Fix the broken sentence at line 261, align prices (`vat-validate` €0.02, `swedish-company-data` €0.05), and list all 11 free tools (or link `/v1/platform/facts`).

3. **Make `strale-mcp` stdio connect immediately without blocking on 4 catalog fetches (`packages/mcp-server/src/server.ts:48-89`).**
   Call `await server.connect(transport)` immediately (or lazy-load/background-fetch `capabilities`, `solutions`, and `trustBatch` on first `strale_search` / `strale_trust_profile` call) so `npx -y strale-mcp` answers `initialize` in `< 1s` instead of 14.34s warm / 55.51s cold, eliminating MCP client startup timeouts.

4. **Stop breaking free tools when a placeholder API key is sent, and improve 401 guidance (`apps/api/src/routes/do.ts`, `apps/web/src/pages/docs/mcp.astro:18,27`).**
   First, add a keyless `Local (npx)` tab (no `STRALE_API_KEY`) to `apps/web/src/pages/docs/mcp.astro` alongside the keyed one. Second, when `POST /v1/do` or `/mcp` rejects an invalid `Authorization` header on a free-tier capability (or sees a literal placeholder like `sk_live_your_key_here`), include in `details.fix`: *"To run free tools without an account, omit the Authorization header."*

5. **Allow keyless free-tier execution in both official SDKs (`packages/sdk-typescript/src/client.ts:53-57`, `packages/sdk-python/straleio/client.py:50-76`).**
   Make `apiKey` / `api_key` optional in `new Strale()` / `Strale()`, omitting the `Authorization` header and `max_price_cents` requirement when unset. A developer who runs `npm install straleio` or `pip install straleio` can then execute `email-validate`, `dns-lookup`, and `iban-validate` in 3 lines without signing up, then drop in `STRALE_API_KEY` when ready for paid tools.

6. **Fix `email-validate`'s default playground/snippet input (`manifests/email-validate.yaml:55-63`, `apps/web/src/lib/site-data.ts:43`).**
   Change `apps/web/src/lib/site-data.ts:43` (or add a dedicated `example_input` manifest field) so tool pages prefer a valid positive input (e.g., `health_check_input` or `test@google.com`) rather than a negative `known_answer` test fixture (`clearly-invalid`). Also fix `email-validate` to treat RFC 7505 null-MX (`mx_records: [""]`) as `has_mx_records: false` so the README's own `hello@example.com` example behaves honestly.

7. **Clean up free-tool pricing presentation across API responses and website snippets (`apps/web/src/lib/snippets.ts:43-59`, `apps/web/src/pages/docs/api.astro:19,28,43`, `apps/web/src/pages/tools/[slug].astro:63-64,150-155`).**
   Omit `max_price_cents` from keyless free-tool snippets everywhere (matching the homepage), hide or de-emphasize the paid `x402` badge/tab on free tools unless the user explicitly wants paid higher-volume x402 access, and remove the redundant double badge (`Free` + `Free to try`) on `/tools?free=1`.

8. **Update `GET https://api.strale.io/` to stop recommending the deprecated `@petter_lindstrom/strale` package (`apps/api/src/routes/welcome.ts:120-124,275`).**
   Replace `@petter_lindstrom/strale` with `straleio` (`npm install straleio`), and explicitly note in `sandbox.description` (`welcome.ts`) that `iban-validate` and the other 10 free tools run with **no `Authorization` header**.

9. **Add a GitHub repository link to `strale.io` and link `examples/x402-autonomous-buyer` (`apps/web/src/components/Footer.astro:10`, `apps/web/src/pages/docs/x402.astro:133`).**
   Add `GitHub` (`https://github.com/strale-io/strale`) under Developers in `Footer.astro` (and on `/docs/sdks`), hyperlink `examples/x402-autonomous-buyer` on `/docs/x402`, add a `"Try a free tool"` secondary CTA in the homepage hero, and redirect `/quickstart` to `/docs`.

10. **Fix post-call developer rough edges: `strale_execute` `next_steps`, `iban-validate` output schema, anonymous `task` matching, and `/pricing` load speed.**
    - In `packages/mcp-server/src/tools.ts:572`: change `with id "..."` to `with transaction_id "..."` and for unauthenticated calls state that `strale_transaction` returns redacted metadata (not the full audit record).
    - In `manifests/iban-validate.yaml:30-40,65-70`: document `bban`, `check_digits`, and `expected_length` so the Output fields table matches live responses.
    - In `apps/api/src/routes/do.ts`: when an anonymous `task` clearly asks for a paid capability (e.g., VAT validation), return `anonymousPaidRefusal` instead of falling back to `email-validate` and complaining `Missing required input fields: email`.
    - Investigate why `https://strale.io/pricing` hung past 30s on browser `load` event, and retire/fix legacy `https://strale.dev/*` links in `strale-examples` and Gists.

---

## 5. Caveats & methodology notes

- **Scope:** Free, no-account flows only (`email-validate`, `dns-lookup`, `iban-validate`, plus read-only discovery endpoints and unauthenticated MCP). Paid flows, account signup, wallet top-up, and x402 settlement were intentionally not executed.
- **IP allowance side effect:** Live testing consumed calls against the test machine's monthly free-tier IP counter (`calls_this_month` incremented up to 9 of 300) and triggered the automatic 24-hour progressive unlock (`mx-lookup`, `domain-reputation`, `dns-lookup`, etc.).
- **Local `npx` cold-start timing:** The 55.51s cold-start measurement includes npm downloading `strale-mcp@0.2.13` and its dependencies (`@modelcontextprotocol/sdk`, `zod`) over the network on Windows; the 14.34s warm measurement isolates `npx` + `strale-mcp` startup catalog/trust fetches.
- **Browser verification:** Live visual/DOM inspection of `https://strale.io` was performed via the built-in browser subagent on 2026-12-21; host facts confirmed `visited_origins: https://strale.io`, `blocked_origins: none`.
