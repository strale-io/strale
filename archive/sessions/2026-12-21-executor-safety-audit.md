# Executor Safety Audit — `apps/api/src/capabilities/`

- **Date:** 2026-12-21 (CET / Europe/Stockholm)
- **Repository:** `strale-io/strale` (fresh clone, commit `29ed4c81ce34e8568199ca4f00f1a988ea0c79ce`)
- **Branch:** `google/executor-safety-audit`
- **Scope:** All **409 production `.ts` files** (68,332 lines) under `apps/api/src/capabilities/` (excluding `*.test.ts`, `__fixtures__/`, and `__snapshots__/`), plus shared platform safety wrappers in `apps/api/src/lib/` (`safe-fetch.ts`, `url-validator.ts`, `input-validation.ts`, `sanitize.ts`, `anthropic-client.ts`, `browserless-launch.ts`, `vetted-connect.ts`, `do/dispatch.ts`, `upstream-result.ts`).
- **Mode:** Static code audit only. No code was modified, no `.env` files or production databases were accessed, and no paid APIs were called.

---

## Executive Summary

Strale's shared infrastructure already prevents many common failure modes:
- **HTTP timeouts (Check 1):** Zero `fetch()` or `safeFetch()` calls across all 409 capability files omit a timeout (`safeFetch` defaults to 60 s; `createAnthropicClient` enforces 30 s with `maxRetries: 0`; no capability instantiates `new Anthropic()` directly or passes `timeoutMs: 0`). The remaining timeout gaps are one caller-controlled TCP timeout bypass (`port-check.ts`) and 9 files calling `node:dns/promises` with no timeout.
- **SSRF baseline (Check 6):** Direct HTTP fetches of user URLs mostly go through `safeFetch()` (connect-time DNS-rebinding guard + manual redirect re-validation). However, **two active capabilities bypass `safeFetch` completely** (Critical), and **Browserless-backed capabilities** have a structural secondary-hop SSRF gap because Browserless runs outside `safeFetch`'s socket dispatcher.
- **Input validation (Check 2):** `validateDispatchInput()` in `apps/api/src/lib/input-validation.ts:44` is **report-only by default** (`if (process.env.INPUT_VALIDATION_MODE !== "enforce") return undefined`). Unless production sets `INPUT_VALIDATION_MODE=enforce` (unverified — no `.env` inspected), **75 paid-API executors** (64 active, 11 deactivated) accept 1-character strings like `"a"` and send them straight to paid vendors (Anthropic, OpenRegister, CBEAPI, Cobalt, EINsearch, sec-api.io, eSortcode, Browserless), and **81 paid executors** crash with an unstructured `TypeError: (...).trim is not a function` on non-string input (e.g. `123` or `{}`).
- **Error hygiene (Check 3):** `sanitizeFailureReason()` (`apps/api/src/lib/sanitize.ts`) strips stack frames, full `http(s)://...` URLs, hostnames, and 7 vendor names from thrown errors at `/v1/do`, but does **not** strip raw HTML tags, vendor JSON error bodies, other vendor names, secret query tokens outside matched URLs, or anything returned in `output` (which bypasses error sanitization entirely).

### Finding Counts by Severity

| Severity | Active (registered in runtime) | Deactivated in `auto-register.ts` | Total Findings |
| --- | ---: | ---: | ---: |
| **Critical** | 2 | 0 | **2** |
| **High** | 11 | 5 | **16** |
| **Medium** | 6 (covering 100+ files) | 1 | **7** |
| **Low** | 3 | 0 | **3** |

> **Runtime-status note:** "Active" vs "Deactivated" reflects `DEACTIVATED` in `apps/api/src/capabilities/auto-register.ts:33-395`. Because production database state (`capabilities.is_active`) and environment flags (`OPENAPI_ENABLED`, `INPUT_VALIDATION_MODE`) were not inspected, some "Active" executors may currently be disabled in the database or gated by env vars.

---

## Critical Findings

### CRIT-1 — SSRF via unsanitized caller HTML rendered inside Browserless
- **Check:** `(6)` Internal address reachability
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/html-to-pdf.ts:56-66`
- **Problem:** When the caller passes `input.html` instead of `input.url`, `html-to-pdf` skips `validateUrl()`, `assertTargetAllowed()`, `assertRobotsAllowed()`, and `assertPlainPreflightAllowed()`, and forwards raw caller HTML straight to Browserless `/pdf` (`bodyObj.html = html`). Headless Chrome inside the Browserless container loads subresources (`<iframe>`, `<img>`, `<link>`, `<script>fetch(...)</script>`) from Browserless's internal network with no URL validation or offline flag, rendering internal HTTP responses (localhost services, Railway internal hostnames, or cloud metadata endpoints) directly into the returned `base64_pdf`.
- **Concrete triggering input:**
  ```json
  { "html": "<iframe src=\"http://127.0.0.1:8080/\"></iframe>" }
  ```
  (Or an `<iframe>` targeting `http://169.254.169.254/latest/meta-data/` or an internal private IP.)
- **Suggested fix:** For the `input.html` path, pass Browserless request-interception / reject-request patterns or Chrome `--host-resolver-rules` / offline mode so raw HTML rendering cannot open external or internal network connections (allow only `data:` URIs or inline CSS/SVG), or parse and validate every referenced URL against `validateUrl()` while disabling JavaScript (`rejectResourceTypes` / `setJavaScriptEnabled(false)`).

### CRIT-2 — Direct SSRF via raw `fetch(..., { redirect: "follow" })` on user-derived domains
- **Check:** `(6)` Internal address reachability (and `(4)` internal redirect URL leaked in output)
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/startup-domain-check.ts:54-58`, `61`, `70`
- **Problem:** For each generated domain (`${slug}.com`, `.io`, `.ai`, `.co`, `.dev`), `checkWebPresence()` calls raw `fetch("https://" + domain, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(5000) })` instead of `safeFetch()`. Neither DNS resolution nor redirect hops are checked against private/loopback/link-local IPs. Any domain that resolves to `127.0.0.1` / `169.254.169.254` / `10.x.x.x` or responds with `302 Location: http://169.254.169.254/...` is followed directly from the API server, and `res.url` is echoed back to the caller in `output.domains[].current_owner` (`"Redirects to ${res.url}"`, line 61).
- **Concrete triggering input:**
  ```json
  { "company_name": "<attacker-controlled-label>" }
  ```
  where `<attacker-controlled-label>.com` has an `A` record pointing to `127.0.0.1` or returns an HTTP `302` redirect to `http://169.254.169.254/latest/meta-data/`.
- **Suggested fix:** Replace raw `fetch()` at `startup-domain-check.ts:54` with `safeFetch()` (which pins resolved public IPs and re-validates every redirect hop), and omit internal/non-public targets from `current_owner`.

---

## High Findings

### HIGH-1 — Structural Browserless secondary-hop SSRF (DNS rebinding, redirects, and JS navigation)
- **Check:** `(6)` Internal address reachability
- **Status:** **Active**
- **Locations:**
  - `apps/api/src/capabilities/lib/web-provider.ts:511-512, 701-715, 835-851` (used by ~25 Browserless-backed capabilities)
  - `apps/api/src/capabilities/screenshot-url.ts:133, 162`
  - `apps/api/src/capabilities/html-to-pdf.ts:43, 61`
  - `apps/api/src/capabilities/company-enrich.ts:245, 264`
  - `apps/api/src/capabilities/landing-page-roast.ts:26, 32`
- **Problem:** `validateUrl()` resolves DNS once on the API server (using `dns.resolve4/6`) before sending the URL string to Browserless. Browserless then resolves DNS independently inside its own container network without `safeDispatcher` IP pinning, follows HTTP redirects (up to 20 hops), and executes page JavaScript (`window.location`, `<iframe>`, `fetch()`). `assertRenderedTargetAllowed()` (`web-provider.ts:845`) checks `X-Response-URL` only against the ToS blocklist (`assertTargetAllowed`) and `robots.txt` — not `validateUrl()` — and only *after* Chrome has already fetched and rendered the redirected target. Additionally, `landing-page-roast.ts:32` sends a second `/screenshot` request to Browserless without re-running `validateUrl()` or `assertPlainPreflightAllowed()`.
- **Concrete triggering input:**
  ```json
  { "url": "https://<rebind-or-redirect-host.example>/page" }
  ```
  where the host initially serves a public page (or short-TTL DNS record) and redirects via JavaScript (`window.location = "http://169.254.169.254/..."` or `<iframe>`) or DNS rebinding to a private/loopback address inside the Browserless network.
- **Suggested fix:** Enforce egress controls at the Browserless network layer (firewall/egress proxy blocking RFC 1918, loopback, link-local `169.254.0.0/16`, and Railway internal subnets from the Browserless container), enable Browserless/Chrome request interception rejecting private IPs on all navigation and subresource requests, and add `validateUrl(finalUrl)` inside `assertRenderedTargetAllowed()`. In `landing-page-roast.ts:32`, use `buildBrowserlessRequestUrl` and run `validateUrl()` before the screenshot leg.

### HIGH-2 — Caller-controlled `timeout_ms` can disable the TCP socket timeout completely
- **Check:** `(1)` Every outside call has a timeout
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/port-check.ts:56` (passing timeout to `connectTcpVetted` at line 79)
- **Problem:** `const timeout = Math.min(Number(input.timeout_ms ?? 3000), 10000);` caps the maximum at 10,000 ms but enforces no minimum and does not guard against `NaN` or `<= 0`. Passing `timeout_ms: 0`, `-1`, or `"abc"` (`NaN`) calls `socket.setTimeout(0)` (or `NaN` coerced to `0`), which in Node.js **disables the socket idle timeout completely**, allowing a slow/blackholed host to hold the socket open until OS TCP timeout (~2+ minutes).
- **Concrete triggering input:**
  ```json
  { "host": "example.com", "ports": [81], "timeout_ms": 0 }
  ```
- **Suggested fix:** Clamp the lower bound and reject/default non-finite values:
  ```ts
  const rawTimeout = Number(input.timeout_ms ?? 3000);
  const timeout = Number.isFinite(rawTimeout) ? Math.min(Math.max(rawTimeout, 200), 10000) : 3000;
  ```

### HIGH-3 — Unredacted `BROWSERLESS_API_KEY` & internal `BROWSERLESS_URL` in raw fetch URL
- **Check:** `(4)` No secret, API key, or internal URL in output or error message
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/landing-page-roast.ts:30-45`
- **Problem:** Unlike `web-provider.ts`, `screenshot-url.ts`, and `html-to-pdf.ts`, `landing-page-roast.ts:32` constructs `${blessUrl}/screenshot?token=${key}` directly without `buildBrowserlessRequestUrl()`, without `encodeURIComponent(key)`, and without catching and redacting fetch errors/causes. If `browserlessFetch` throws a network error carrying the request URL (or if an internal Railway `BROWSERLESS_URL` appears in `err.message`/`err.cause`), the raw `token=<key>` or internal URL can be written to `transactions.error` or logs; `sanitizeFailureReason` only redacts full `http(s)://` URLs and does not scrub bare tokens or internal hostnames when formatted without scheme.
- **Concrete triggering input:**
  ```json
  { "url": "https://example.com" }
  ```
  when the Browserless service is unreachable or drops the connection during `/screenshot`.
- **Suggested fix:** Use `buildBrowserlessRequestUrl(blessUrl, "/screenshot", key)` and wrap the `browserlessFetch` call in a `try/catch` that throws a generic sanitized error (`"Browserless screenshot request failed (network/timeout)"`) without forwarding raw `err.cause` or the request URL.

### HIGH-4 — API keys passed in query strings without fetch-error redaction (4 active files)
- **Check:** `(4)` No secret, API key, or internal URL in output or error message
- **Status:** **Active**
- **Locations:**
  - `apps/api/src/capabilities/page-speed-test.ts:49, 53` (`&key=${apiKey}`, unencoded, no `try/catch` redaction)
  - `apps/api/src/capabilities/us-sec-filings-extended.ts:65` (`?token=${encodeURIComponent(token)}`, no `try/catch` redaction)
  - `apps/api/src/capabilities/uk-cop-check.ts:106, 115` (`key: apiKey` in `URLSearchParams`, no `try/catch` redaction)
  - `apps/api/src/capabilities/lib/etherscan-client.ts:39, 44` (`apikey: apiKey` in `URLSearchParams`, no `try/catch` redaction — contrast with `alchemy-client.ts` which explicitly uses `redactRpcSecrets` + `withoutCause`)
- **Problem:** All four pass vendor API keys in the request URL query string and let raw `fetch()` exceptions propagate without stripping the URL/query parameters or `err.cause`. While `sanitizeFailureReason()` strips `http(s)://...` substrings from the HTTP response body, `transactions.error` stores the raw error string and any non-URL error snippet containing `key=...` / `token=...` / `apikey=...` is not scrubbed.
- **Concrete triggering input:** Any valid input (e.g., `{"url": "https://example.com"}` for `page-speed-test`, `{"company_name": "Apple"}` for `us-sec-filings-extended`, `{"sort_code": "200000", "account_number": "12345678", "account_holder_name": "Acme Ltd"}` for `uk-cop-check`, or an address lookup using `etherscan-client`) when a transport/TLS/timeout error occurs.
- **Suggested fix:** Move credentials to headers where the vendor supports it (e.g. `Authorization` for `sec-api.io`), and wrap every query-key `fetch()` in a shared helper (like `alchemy-client.ts`'s `redactRpcSecrets` + `withoutCause`) that strips `key`, `apikey`, `token`, and `access_key` parameters before rethrowing.

### HIGH-5 — Swiss/Liechtenstein VAT validation treats HTTP 200 non-SOAP HTML/fault as billed `valid: false`
- **Check:** `(5)` Failed upstream reported as empty/false success
- **Status:** **Active** (invoked by `vat-validate.ts` for `CH` / `LI` VAT numbers)
- **Location:** `apps/api/src/capabilities/lib/vat-providers/uid-ch.ts:66-85` (specifically lines `75-76`)
- **Problem:** When `uid-wse.admin.ch` returns HTTP 200 with a maintenance HTML page, WAF challenge, or unexpected XML lacking `<ValidateVatNumberResult>`, `result` is `undefined` and line 76 evaluates `const valid = result?.toLowerCase() === "true"` → `false`. The caller receives a **billed 200 success with `valid: false`** (a false negative on a real VAT number). Note that `lib/vat-providers/vies.ts:116-123` explicitly fixed this exact bug for EU VIES, but `uid-ch.ts` did not.
- **Concrete triggering input:**
  ```json
  { "vat_number": "CHE-116.281.710 MWST" }
  ```
  when `uid-wse.admin.ch` responds with HTTP 200 containing an HTML maintenance page or XML missing `<ValidateVatNumberResult>`.
- **Suggested fix:** Check explicitly that `<ValidateVatNumberResult>` matched `"true"` or `"false"`; otherwise throw `UpstreamUnavailableError` (matching `vies.ts:116-123`).

### HIGH-6 — Swallowed upstream URL fetch failures silently generate fabricated LLM social posts
- **Check:** `(5)` Failed upstream reported as success (and `(6)` SSRF refusal swallowed into billed success)
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/social-post-generate.ts:27-48`
- **Problem:** When the caller passes `url` (without `content`), any non-2xx HTTP response (404, 403, 500) OR any thrown fetch error other than `ResourceLimitError` — including timeouts, DNS errors, network errors, and **SSRF `UrlValidationError` / `ESSRFBLOCKED`** — is swallowed. Line 48 sets `sourceContent = "Content from URL: " + url` and calls paid Claude to hallucinate a social post from just the URL string, billing the caller for a fabricated result.
- **Concrete triggering input:**
  ```json
  { "url": "http://127.0.0.1:8080/internal" }
  ```
  or
  ```json
  { "url": "https://example.com/returns-500" }
  ```
- **Suggested fix:** Never swallow `UrlValidationError`, `ESSRFBLOCKED`, `SiteAccessRefusedError`, non-2xx HTTP responses, or network/timeout errors. Fail the call immediately when `url` cannot be fetched so no LLM call is billed on unread content.

### HIGH-7 — `api-health-check` swallows SSRF blocks into billed `is_healthy: false`, exposes raw `err.message`, and crashes on invalid `timeout`
- **Check:** `(1)`, `(3)`, `(5)`
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/api-health-check.ts:19, 34, 85-98`
- **Problem:**
  1. **Swallowed SSRF refusal & raw `err.message` in `output` (lines 85-98):** The `catch (err)` block rethrows only `CapabilityRefusalError`. An SSRF block (`UrlValidationError` or `ESSRFBLOCKED`) is caught and returned as a **billed 200 success** `{ is_healthy: false, error: err.message }`. Furthermore, because `err.message` is placed inside `output.error` (not thrown), it completely bypasses `sanitizeFailureReason()`, returning raw undici/TLS/internal error messages verbatim to the caller.
  2. **Uncaught `RangeError`/`TypeError` on `timeout` (lines 19, 34):** `Math.min((input.timeout as number) ?? 10000, 30000)` does not guard against negative numbers or `NaN`; passing `timeout: -1` or `timeout: "abc"` makes `AbortSignal.timeout(timeout)` throw an unstructured `RangeError` / `TypeError` (which is then swallowed into `is_healthy: false` with the raw Node error string!).
- **Concrete triggering input:**
  ```json
  { "url": "http://127.0.0.1:8080/health" }
  ```
  and
  ```json
  { "url": "https://example.com", "timeout": -1 }
  ```
- **Suggested fix:** Rethrow `UrlValidationError` / `ESSRFBLOCKED` (never bill an SSRF refusal as a health-check result); clamp `timeout` to `[500, 30000]` with `Number.isFinite`; map caught network errors to a small structured `error_code` enum (`timeout`, `dns_failed`, `connection_refused`, `tls_error`, `network_error`) instead of returning raw `err.message`.

### HIGH-8 — UK Companies House 5xx/429/401 failures swallowed as "No UK company found"
- **Check:** `(5)` Failed upstream reported as not-found
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/uk-filing-events.ts:39` (called from lines 134, 152, 161)
- **Problem:** `chFetch()` returns `null` for **every** `!resp.ok` status (including HTTP 500, 502, 503, 429 rate limits, and 401 bad API key). In the main handler, `null` from search or profile lookup throws `"No UK company found matching ..."` — misreporting an upstream outage or auth failure as caller input not found (and hiding upstream degradation from failure taxonomy).
- **Concrete triggering input:**
  ```json
  { "company_number": "00445790" }
  ```
  when Companies House returns HTTP 503, 429, or 401.
- **Suggested fix:** Return `null` ONLY on HTTP 404. On 401/403/429/5xx, throw `UpstreamUnavailableError` (via `httpUnavailable("UK Companies House API", resp.status)`).

### HIGH-9 — World Bank 5xx/429/timeout failures swallowed and blamed on caller ISO code
- **Check:** `(5)` Failed upstream reported as invalid caller input
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/country-economic-indicators.ts:68-70, 133-137`
- **Problem:** `fetchIndicator()` returns `{ value: null, year: null }` on `!resp.ok` and on any `catch` (timeout/network error). When all indicator fetches fail due to a World Bank outage, line 133 sees `hasAnyData === false` and throws `"No World Bank data available for country \"SE\". Verify the ISO country code is valid."` — blaming the caller's valid country code instead of reporting an upstream failure.
- **Concrete triggering input:**
  ```json
  { "country_code": "SE" }
  ```
  when `api.worldbank.org` returns HTTP 503 or times out.
- **Suggested fix:** Track upstream errors separately from genuinely empty indicator arrays (matching `barcode-lookup.ts`'s `failures[]` pattern). If all calls errored or timed out, throw `UpstreamUnavailableError` instead of blaming the ISO code.

### HIGH-10 — eSortcode HTTP 400 error returned as billable `match_status: "no_match"` with raw vendor message
- **Check:** `(5)` Failed upstream reported as success & `(3)` raw vendor error body in output
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/uk-cop-check.ts:138-166`
- **Problem:** On HTTP 400 from eSortcode, `uk-cop-check` returns a **billed 200 success** with `match_status: "no_match"` and copies raw vendor `body.message` directly into `output.cop_description` (bypassing `sanitizeFailureReason`). In UK Confirmation of Payee, an API-level HTTP 400 (malformed request, unsupported field, or account/config error) is materially different from a banking-network "account name does not match" result.
- **Concrete triggering input:**
  ```json
  { "sort_code": "200000", "account_number": "12345678", "account_holder_name": "Acme Ltd" }
  ```
  when eSortcode returns HTTP 400.
- **Suggested fix:** Distinguish documented CoP non-match reason codes from API-level HTTP 400 errors; throw a structured validation or upstream error on HTTP 400 instead of returning `match_status: "no_match"`, and map vendor messages to fixed Strale descriptions.

### HIGH-11 — Swallowed Browserless 5xx/429 reported as caller domain or missing-caption errors
- **Check:** `(5)` Failed upstream reported as caller/target error
- **Status:** **Active**
- **Locations:**
  - `apps/api/src/capabilities/company-enrich.ts:276, 322-324` (`scrapeUrl` returns `""` on `!response.ok` from Browserless → throws `"Could not access website at ... Verify the domain is correct."`)
  - `apps/api/src/capabilities/youtube-summarize.ts:168, 184, 35` (`fetchTranscriptViaBrowserless` catches all Browserless errors and returns `null`, and line 168 ignores non-OK HTTP 500/429 on `timedtext` → throws `"Could not fetch transcript. The video may not have captions available."`)
- **Concrete triggering input:**
  - `company-enrich`: `{"domain": "stripe.com"}` when Browserless returns HTTP 503/429.
  - `youtube-summarize`: `{"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}` when Browserless is down or `timedtext` returns HTTP 500/429.
- **Suggested fix:** In `company-enrich.ts:276`, throw `httpUnavailable("Browserless", response.status)` on `!response.ok` instead of returning `""`. In `youtube-summarize.ts:168-184`, propagate Browserless and HTTP 5xx/429 failures instead of collapsing them into `null` / "no captions available".

---

### High Findings in Currently Deactivated Executors (Latent — Must Fix Before Any Reactivation)

The following 5 High findings exist in files currently listed in `DEACTIVATED` (`apps/api/src/capabilities/auto-register.ts:33-395`). They are not registered at runtime today, but remain in the codebase and would become live vulnerabilities if reactivated or called directly.

#### HIGH-12 (Deactivated) — Host/URL injection via `input.country` bypassing Google host restriction
- **Check:** `(6)` Internal/arbitrary address reachability
- **Status:** **Deactivated** in `auto-register.ts:81`
- **Location:** `apps/api/src/capabilities/product-search.ts:19-23`
- **Problem:** `const searchUrl = \`https://www.google.${tld}/search?...\`` interpolates unvalidated `input.country` directly into the URL authority. Supplying `"com@attacker.example/path#"` turns `www.google.com` into URL userinfo, redirecting Browserless to an arbitrary attacker host (bypassing the intended Google host and enabling secondary-hop Browserless SSRF).
- **Concrete triggering input:** `{"query": "headphones", "country": "com@attacker.example/path#"}`
- **Suggested fix:** Validate `country` against an explicit allowlist of Google ccTLDs (`new Set(["com", "co.uk", "de", "se", ...])`).

#### HIGH-13 (Deactivated) — Plaintext `http://` transmission of `AVIATIONSTACK_API_KEY` + unredacted query key
- **Check:** `(4)` Secret/API key exposure
- **Status:** **Deactivated** in `auto-register.ts:69`
- **Location:** `apps/api/src/capabilities/flight-status.ts:20-21, 85`
- **Problem:** Sends `AVIATIONSTACK_API_KEY` in the query string over **unencrypted `http://`** (`http://api.aviationstack.com/v1/flights?access_key=${aviationStackKey}...`) with no error redaction. Line 85 also exposes `"Set AVIATIONSTACK_API_KEY for real-time flight tracking."` inside `output.note`.
- **Concrete triggering input:** `{"flight": "LH400"}` when `AVIATIONSTACK_API_KEY` is configured.
- **Suggested fix:** Use `https://` (requires paid AviationStack tier, which commercial use already requires per `auto-register.ts:70`), redact query params on fetch errors, and remove env-var setup instructions from `output.note`.

#### HIGH-14 (Deactivated) — Swallowed upstream errors returning billed empty `[]` success
- **Check:** `(5)` Failed upstream reported as empty success
- **Status:** **Deactivated** in `auto-register.ts:44`
- **Location:** `apps/api/src/capabilities/keyword-suggest.ts:23, 30-31, 48-85`
- **Problem:** `fetchSuggestions()` returns `[]` on every `!resp.ok` (500/503/429) and every `catch` (timeout/network failure). An upstream outage produces a billed 200 success with `suggestions: [], total_suggestions: 0`.
- **Concrete triggering input:** `{"keyword": "crm"}` during upstream 503/429/timeout.
- **Suggested fix:** Throw `UpstreamUnavailableError` when all suggestion requests fail instead of returning `[]`.

#### HIGH-15 (Deactivated) — Swallowed upstream failures returning billed all-null success
- **Check:** `(5)` Failed upstream reported as empty success
- **Status:** **Deactivated** in `auto-register.ts:353`
- **Location:** `apps/api/src/capabilities/website-to-company.ts:88, 101, 150, 169-196`
- **Problem:** Swallows failures from `meta-extract`, `url-to-markdown`, `whois-lookup`, and the country registry executor. When all upstreams fail, returns a billed 200 success with `company_name_extracted: null, company: null, whois: null, confidence: "low"`.
- **Concrete triggering input:** `{"url": "https://example.se"}` when upstream fetch/WHOIS/registry calls fail.
- **Suggested fix:** Track errors across legs; if the primary website extraction AND WHOIS both fail with upstream/network errors, throw instead of returning an all-null success.

#### HIGH-16 (Deactivated) — Swallowed Companies House / SEC EDGAR & Glassdoor failures
- **Check:** `(5)` Failed upstream reported as not-found / silent fallback
- **Status:** **Deactivated** in `auto-register.ts:349, 270, 261`
- **Locations:**
  - `apps/api/src/capabilities/officer-search.ts:40, 102, 138` (`if (!resp.ok) return null` converts UK CH / SEC EDGAR 5xx/429/401 into `"No officers found"`).
  - `apps/api/src/capabilities/employer-review-summary.ts:36-45` & `apps/api/src/capabilities/salary-benchmark.ts:40-48` (bare `catch` swallows Glassdoor site-block / Browserless 5xx and retries `google.com/search`, which itself violates the ToS blocklist).
- **Concrete triggering input:** `{"company_name": "Tesco"}` (`officer-search`, on CH 503); `{"company": "Spotify"}` (`employer-review-summary`, on Browserless 503).
- **Suggested fix:** Throw `UpstreamUnavailableError` on non-404 HTTP/network failures; never fall back to `google.com/search` on error.

---

## Medium Findings

### MED-1 — Systemic: 75 paid-API executors accept under-2-character input straight into paid APIs
- **Check:** `(2)` Input validated before any paid outside API is called; empty, null, or `< 2`-char input rejected first
- **Status:** **64 Active**, 11 Deactivated
- **Root cause:** `validateDispatchInput()` (`apps/api/src/lib/input-validation.ts:44`) is report-only unless `INPUT_VALIDATION_MODE=enforce` is set in production (not verifiable without `.env`). Only ~10 paid executors (e.g. `canadian-company-data.ts:325`, `google-search.ts:23`, `google-news-search.ts:42`, `brand-mention-search.ts:23`, `serp-analyze.ts:26`, `serp-related-questions.ts:34`, `backlink-check.ts:44`, `diff-review.ts:9`, plus regex-validated ID tools like `swedish-company-data.ts`, `us-ein-match.ts` EIN mode, and `lib/openapi-resolver.ts`) reject `< 2`-character inputs before calling a paid API.
- **Concrete triggering input:** `{"<primary_field>": "a"}` (e.g., `{"company_name": "a"}` on `german-company-data` / `belgian-company-data` / `us-company-data-cobalt` (with `"state": "CA"`), `{"business_name": "a"}` on `us-ein-match`, `{"cik": "a"}` or `{"company_name": "a"}` on `us-sec-filings-extended`, `{"account_holder_name": "a", "sort_code": "200000", "account_number": "12345678"}` on `uk-cop-check`, `{"html": "a"}` on `html-to-pdf`, `{"text": "a"}` on `summarize` / `translate` / `pii-redact`, etc.).

#### A. Paid third-party data / verification APIs (6 Active)
| File | Validation line | Paid upstream hit by 1-char input | Example trigger |
| --- | --- | --- | --- |
| `apps/api/src/capabilities/german-company-data.ts` | `389` | OpenRegister (`api.openregister.de`) | `{"company_name": "a"}` |
| `apps/api/src/capabilities/belgian-company-data.ts` | `147` | CBEAPI (`cbeapi.be`) | `{"company_name": "a"}` |
| `apps/api/src/capabilities/us-company-data-cobalt.ts` | `43` | Cobalt Intelligence (\$2/call PAYG) | `{"company_name": "a", "state": "CA"}` |
| `apps/api/src/capabilities/us-ein-match.ts` | `46` | EINsearch (\$0.38–\$0.75/call) | `{"business_name": "a"}` |
| `apps/api/src/capabilities/us-sec-filings-extended.ts` | `41` | sec-api.io (also lacks numeric regex on `cik`, enabling Lucene query injection) | `{"cik": "a"}` or `{"company_name": "a"}` |
| `apps/api/src/capabilities/uk-cop-check.ts` | `91` | eSortcode CoP API | `{"sort_code": "200000", "account_number": "12345678", "account_holder_name": "a"}` |

#### B. Company registry executors calling paid Claude `extractCompanyName()` on 1-char name (7 Active, 2 Deactivated)
| File | Validation line | Status | Trigger |
| --- | --- | --- | --- |
| `apps/api/src/capabilities/cz-company-data.ts` | `240` | Active | `{"company_name": "a"}` |
| `apps/api/src/capabilities/danish-company-data.ts` | `106` | Active | `{"company_name": "a"}` |
| `apps/api/src/capabilities/estonian-company-data.ts` | `282` | Active | `{"company_name": "a"}` |
| `apps/api/src/capabilities/finnish-company-data.ts` | `228` | Active (`query`/`task` path) | `{"query": "a"}` |
| `apps/api/src/capabilities/norwegian-company-data.ts` | `119` | Active | `{"company_name": "a"}` |
| `apps/api/src/capabilities/french-company-data.ts` | `134` | Active | `{"company_name": "a"}` |
| `apps/api/src/capabilities/uk-company-data.ts` | `180` | Active | `{"company_name": "a"}` |
| `apps/api/src/capabilities/australian-company-data.ts` | `39` | Deactivated | `{"company_name": "a"}` |
| `apps/api/src/capabilities/business-license-check-se.ts` | `78` | Deactivated | `{"company": "a"}` |

*(Note: `us-company-data.ts:196` hits free SEC EDGAR ticker/title maps first, then calls paid `extractCompanyName()` at line 253 if `"a"` is not matched — note `"A"` is Agilent Technologies' real 1-letter NYSE ticker, whereas `"z"` misses the ticker map and calls paid Claude.)*

#### C. Pure-LLM Anthropic capabilities accepting 1-char input (50 Active)
All 50 of the following check only `if (!field)` and immediately call `createAnthropicClient` on a 1-character string:
`address-parse.ts:10`, `agent-trace-analyze.ts:9`, `api-docs-generate.ts:11`, `api-mock-response.ts:16`, `blog-post-outline.ts:10`, `changelog-generate.ts:13`, `classify-text.ts:10`, `code-convert.ts:9`, `code-review.ts:10`, `commit-message-generate.ts:9`, `company-industry-classify.ts:11`, `context-window-optimize.ts:16`, `contract-extract.ts:19` (`text: "a"` or `base64: "a"`), `crontab-generate.ts:9`, `curl-to-code.ts:9`, `dockerfile-generate.ts:9`, `docstring-generate.ts:9`, `email-draft.ts:9`, `env-template-generate.ts:11`, `error-explain.ts:9`, `fake-data-generate.ts:14` (`schema: "a"`), `github-actions-generate.ts:10`, `hs-code-lookup.ts:9`, `invoice-extract.ts:117` (`base64: "a"`), `job-posting-analyze.ts:13` (`text: "a"`), `jsdoc-generate.ts:9`, `meeting-notes-extract.ts:9`, `nginx-config-generate.ts:13`, `openapi-generate.ts:9`, `pdf-extract.ts:20` (`base64: "a"`), `pii-redact.ts:50`, `pr-description-generate.ts:9`, `prompt-compress.ts:9`, `prompt-optimize.ts:23`, `readme-generate.ts:19`, `receipt-categorize.ts:19` (`text: "a"` or `base64: "a"`), `regex-explain.ts:10`, `regex-generate.ts:10`, `release-notes-generate.ts:9`, `resume-parse.ts:19` (`text: "a"` or `base64: "a"`), `schema-migration-generate.ts:12`, `sentiment-analyze.ts:9`, `social-post-generate.ts:12` (`content: "a"`), `sql-explain.ts:9`, `sql-generate.ts:9`, `sql-optimize.ts:9`, `summarize.ts:9`, `test-case-generate.ts:9`, `translate.ts:9`, `webhook-test-payload.ts:11-12`. *(In addition, `invoice-extract`, `pdf-extract`, `contract-extract`, `receipt-categorize`, and `resume-parse` lack base64 syntax/magic-byte validation before Anthropic, unlike `image-to-text.ts:75-84` which validates image magic bytes first.)*

#### D. Browserless / fixed-host paid scrapers accepting 1-char input (1 Active, 9 Deactivated)
- **Active:** `html-to-pdf.ts:16` (`{"html": "a"}` hits Browserless `/pdf`).
- **Deactivated:** `employer-review-summary.ts:17`, `eu-court-case-search.ts:15`, `eu-trademark-search.ts:11`, `gdpr-fine-lookup.ts:18`, `patent-search.ts:11`, `price-compare.ts:29`, `product-search.ts:13`, `salary-benchmark.ts:17`, `trustpilot-score.ts:24`.

#### E. URL-taking paid capabilities lacking upfront `< 2`-char / hostname validation (17 Active, 1 Deactivated)
These accept `{"url": "a"}` and construct `"https://a"`, triggering unnecessary DNS/robots.txt lookups before `validateUrl()` fails with `ENOTFOUND` (they do not reach Browserless on `"a"`, except `return-policy-extract.ts:49` which crashes with uncaught `TypeError [ERR_INVALID_URL]` on malformed URLs):
`accessibility-audit.ts:6`, `company-enrich.ts:307`, `company-tech-stack.ts:25`, `competitor-compare.ts:56`, `cookie-scan.ts:140`, `landing-page-roast.ts:17`, `page-speed-test.ts:31`, `pricing-page-extract.ts:43`, `privacy-policy-analyze.ts:95`, `product-reviews-extract.ts:15`, `return-policy-extract.ts:25, 49`, `screenshot-url.ts:121`, `seo-audit.ts:24`, `structured-scrape.ts:10`, `terms-of-service-extract.ts:95`, `url-to-markdown.ts:243`, `web-extract.ts:14`, and `website-to-company.ts:132` (deactivated).

- **Suggested fix (for all of MED-1):**
  1. Switch `INPUT_VALIDATION_MODE` to `"enforce"` (after verifying manifest schemas cover all valid aliases) AND enforce `minLength: 2` on free-text string parameters in manifests/shared validator.
  2. Add a shared helper (e.g. `requireString(input, keys, { minLength: 2 })`) in `apps/api/src/capabilities/lib/` and adopt it across all paid executors, especially the 6 paid vendor-API executors (`german-company-data`, `belgian-company-data`, `us-company-data-cobalt`, `us-ein-match`, `us-sec-filings-extended`, `uk-cop-check`) and `lib/name-resolver.ts`'s `extractCompanyName()`.
  3. Validate `cik` in `us-sec-filings-extended.ts:46` with `/^\d{1,10}$/` before building the Lucene query.

### MED-2 — Systemic: Unvalidated non-string inputs throw raw `TypeError: (...).trim is not a function` across 81 paid executors
- **Check:** `(2)` Input validation & `(3)` Structured errors
- **Status:** **Active** (across 81 paid capability files; widespread in free executors as well)
- **Locations:** Every executor using the pattern `((input.x as string) ?? "").trim()` without checking `typeof input.x === "string"` — including `accessibility-audit.ts:5`, `address-parse.ts:9`, `agent-trace-analyze.ts:8`, `blog-post-outline.ts:9`, `brand-mention-search.ts:21`, `classify-text.ts:9`, `code-convert.ts:8`, `code-review.ts:9`, `company-tech-stack.ts:24`, `competitor-compare.ts:54`, `cookie-scan.ts:139`, `cz-company-data.ts:239`, `google-search.ts:21`, `landing-page-roast.ts:16`, `page-speed-test.ts:27`, `pep-check.ts`, `sanctions-check.ts`, `screenshot-url.ts:120`, `seo-audit.ts:23`, `structured-scrape.ts:9`, `summarize.ts:8`, `translate.ts:8`, `uk-cop-check.ts:84-89`, `url-to-markdown.ts:242`, `us-company-data-cobalt.ts:39-41`, `us-ein-match.ts:41-43`, `us-sec-filings-extended.ts:35-38`, and 54 others. (By contrast, `google-news-search.ts:35-39` and `serp-related-questions.ts:27-31` check `typeof input[k] !== "string"` first.)
- **Concrete triggering input:**
  ```json
  { "text": 12345 }
  ```
  or
  ```json
  { "url": ["https://example.com"] }
  ```
- **Problem:** Produces an uncaught JS `TypeError: ((input.text ?? input.task) ?? "").trim is not a function`, which fails with an internal-error classification instead of a clean caller-input validation error (`inputRefusal` / 400).
- **Suggested fix:** Enforce `typeof === "string"` inside a shared `readStringField(input, keys)` helper (like `firstString` in `lib/first-string.ts`) or turn on `INPUT_VALIDATION_MODE=enforce`.

### MED-3 — Systemic: 9 active capabilities call `node:dns/promises` with no explicit timeout
- **Check:** `(1)` Every outside call has a timeout
- **Status:** **Active**
- **Locations:**
  1. `apps/api/src/capabilities/dns-lookup.ts:27-32, 50` (`resolve4/6/Mx/Ns/Txt/Cname`)
  2. `apps/api/src/capabilities/mx-lookup.ts:28-33` (`resolveMx/4/6/Ns/Txt/Soa`)
  3. `apps/api/src/capabilities/email-validate.ts:79` (`resolveMx` — also invoked by `email-validate-bulk.ts` and `email-finder.ts`)
  4. `apps/api/src/capabilities/email-reputation-score.ts:84` (`dns.resolveMx`)
  5. `apps/api/src/capabilities/email-auth-check.ts:32, 131` (`dns.resolveTxt`, `dns.resolveMx`)
  6. `apps/api/src/capabilities/email-deliverability-check.ts:49, 52, 60, 77, 115, 152, 199` (`resolve4/6/Mx/Txt` + DNSBL `resolve4`)
  7. `apps/api/src/capabilities/domain-reputation.ts:33, 44, 51, 57` (`resolve4/Mx/Txt`)
  8. `apps/api/src/capabilities/email-pattern-discover.ts:67` (`dns.resolveMx`)
  9. `apps/api/src/capabilities/startup-domain-check.ts:149` (`dns.resolve4`)
- **Problem:** Node's default global `node:dns/promises` c-ares resolver has no per-call timeout (as documented in `host-exposure-lookup.ts:88`, a blackholed authoritative nameserver can stall ~20 s+, exceeding `SYNC_TRANSACTION_WALL_MS` = 15 s). Two files (`host-exposure-lookup.ts:91-93` and `lib/tech-dns.ts:10-40`) already use a 3–4 s timeout, while these 9 do not.
- **Concrete triggering input:** `{"domain": "<domain-with-blackholed-nameserver.example>"}` (or `{"email": "user@<blackholed-ns.example>"}`).
- **Suggested fix:** Use a shared `new Resolver({ timeout: 3000, tries: 1 })` (matching `lib/tech-dns.ts`) or wrap `dnsOrEmpty` / `dnsOrNull` in `apps/api/src/lib/upstream-result.ts` with a 4–5 s `Promise.race` timeout.

### MED-4 — Systemic: Raw vendor error bodies (HTML/JSON/stderr/LLM text) interpolated into caller-facing errors
- **Check:** `(3)` Structured errors, never raw HTML or vendor's full error body
- **Status:** **Active** (16 active files + 2 shared helpers; 7 deactivated files)
- **Problem:** `sanitizeFailureReason()` (`apps/api/src/lib/sanitize.ts`) truncates at 500 chars and strips URLs/hostnames/stack frames, but does **not** strip HTML markup (`<!DOCTYPE html><html>...`), raw vendor JSON payloads (`{"code":...,"traceId":...}`), subprocess `stderr`, or raw LLM completions. When an upstream proxy/WAF returns an HTML 502/503 page or vendor JSON error body, these files slice 200–300 chars of raw vendor body directly into `new Error(...)`.

#### Active locations:
| File | Line(s) | What is interpolated |
| --- | --- | --- |
| `apps/api/src/capabilities/brand-mention-search.ts` | `52-53` | `errText.slice(0, 200)` from Serper |
| `apps/api/src/capabilities/google-news-search.ts` | `85-86` | `errText.slice(0, 200)` from Serper |
| `apps/api/src/capabilities/google-search.ts` | `57-58` | `errText.slice(0, 200)` from Serper |
| `apps/api/src/capabilities/keyword-rank-check.ts` | `111-112` | `err.slice(0, 200)` from Serper |
| `apps/api/src/capabilities/serp-analyze.ts` | `45-46` | `err.slice(0, 200)` from Serper |
| `apps/api/src/capabilities/serp-related-questions.ts` | `56-57` | `errText.slice(0, 200)` from Serper |
| `apps/api/src/capabilities/cve-lookup.ts` | `36-37` | `errText.slice(0, 200)` from NVD |
| `apps/api/src/capabilities/html-to-pdf.ts` | `69-70` | `err.slice(0, 200)` from Browserless |
| `apps/api/src/capabilities/screenshot-url.ts` | `175` | `err.slice(0, 200)` from Browserless |
| `apps/api/src/capabilities/page-speed-test.ts` | `59, 78` | `err.slice(0, 300)` from Google PageSpeed |
| `apps/api/src/capabilities/nl-bag-address.ts` | `53, 57` | `body.slice(0, 200)` from Kadaster BAG |
| `apps/api/src/capabilities/nl-energy-label.ts` | `53, 62` | `body.slice(0, 200)` from EP-Online |
| `apps/api/src/capabilities/ted-procurement.ts` | `76-77` | `body.slice(0, 300)` from TED API |
| `apps/api/src/capabilities/uk-cop-check.ts` | `136, 144, 168-169` | `body.slice(0, 200)` & raw `msg` from eSortcode |
| `apps/api/src/capabilities/us-company-data-cobalt.ts` | `89-90` | `body.slice(0, 200)` from Cobalt |
| `apps/api/src/capabilities/us-sec-filings-extended.ts` | `79-80` | `text.slice(0, 200)` from sec-api.io |
| `apps/api/src/capabilities/lib/openapi-resolver.ts` | `93-95, 629, 704, 737` | `body.slice(0, 200)` / `r.text.slice(0, 200)` / raw `msg` |
| `apps/api/src/capabilities/lib/ocr/engine.ts` | `168` | Raw `pdftoppm`/`tesseract` `stderr.trim().slice(0, 300)` |
| `apps/api/src/capabilities/lib/overture-places/client.ts` | `83, 92` | Raw DuckDB worker error text (`msg.error`) |
| `apps/api/src/capabilities/croatian-company-data.ts` | `134` | Raw vendor `data.message` |
| `apps/api/src/capabilities/cz-unreliable-vat-payer.ts` | `188` | Raw SOAP fault `statusText` |
| `apps/api/src/capabilities/lib/vat-providers/uid-ch.ts` | `69` | Raw SOAP `<faultstring>` |
| `apps/api/src/capabilities/company-enrich.ts`, `pdf-extract.ts`, `pii-redact.ts`, `web-extract.ts` | `336`, `93`, `68`, `153` | Raw LLM completion `responseText.slice(0, 300)` in `parseFailureError` |

*(Deactivated files with the same pattern: `flight-status.ts:26`, `approval-security-check.ts:36`, `phishing-site-check.ts:47`, `token-security-check.ts:40`, `wallet-risk-score.ts:43`, `ip-geolocation.ts:21`, `ip-risk-score.ts:74`, `annual-report-extract.ts:315`.)*

- **Concrete triggering input:** Any valid call to one of the above tools when the upstream vendor or CDN/WAF returns an HTTP 502/503 HTML error page or verbose JSON error payload.
- **Suggested fix:** Log the raw vendor body/stderr/LLM snippet server-side (`logWarn`/`logError`), and throw only a structured message containing the HTTP status code and Strale error category (matching `httpUnavailable()` in `lib/upstream-result.ts`). Also harden `sanitizeFailureReason()` in `apps/api/src/lib/sanitize.ts` to detect and replace HTML tags (`<html`, `<!doctype`, `<body`) and JSON error objects.

### MED-5 — Unstructured runtime `TypeError` via prototype-property TLD lookup
- **Check:** `(3)` Structured errors
- **Status:** **Active**
- **Locations:**
  - `apps/api/src/capabilities/whois-lookup.ts:87`
  - `apps/api/src/capabilities/domain-age-check.ts:175`
- **Problem:** `TLD_SERVERS[tld]` is looked up on a plain object without `Object.hasOwn(TLD_SERVERS, tld)`. Passing a domain whose TLD is an `Object.prototype` property (such as `toString`, `constructor`, `valueOf`) resolves `server` to a `Function` instead of `undefined`, causing `connectTcpVetted(server, 43)` / `net.createConnection` to throw an unstructured Node `TypeError [ERR_INVALID_ARG_TYPE]`.
- **Concrete triggering input:**
  ```json
  { "domain": "example.toString" }
  ```
- **Suggested fix:** Use `Object.hasOwn(TLD_SERVERS, tld) ? TLD_SERVERS[tld] : ...` (or convert `TLD_SERVERS` to a `Map<string, string>`), and validate the domain/TLD with a hostname regex before lookup.

### MED-6 — `lib/etherscan-client.ts` returns raw `status: "0"` vendor error envelopes to callers
- **Check:** `(5)` Failed upstream reported as failure & `(3)` Structured errors
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/lib/etherscan-client.ts:52-62`
- **Problem:** `etherscanFetch()` checks for rate-limit messages when `data.status === "0"` and retries, but any other `data.status === "0"` error (e.g. invalid API key, deprecated endpoint, or internal Etherscan error where `data.result` is a vendor error string rather than the expected array/object) is returned unchanged to callers instead of throwing a structured upstream error.
- **Concrete triggering input:** Any Etherscan-backed lookup when Etherscan returns HTTP 200 `{ "status": "0", "message": "NOTOK", "result": "Invalid API Key" }`.
- **Suggested fix:** When `data.status === "0"` and `data.message === "NOTOK"` (excluding legitimate `"No transactions found"` / `"No records found"` responses), log `data.result` server-side and throw `UpstreamUnavailableError`.

### MED-7 (Deactivated) — `docker-hub-info.ts` unencoded path interpolation & silent empty `recent_tags: []`
- **Check:** `(5)` Swallowed upstream error on `/tags` & `(2)` Unencoded path input
- **Status:** **Deactivated** in `auto-register.ts:73`
- **Location:** `apps/api/src/capabilities/docker-hub-info.ts:14, 27-43`
- **Problem:** `namespace` and `repo` are interpolated into `https://hub.docker.com/v2/repositories/${namespace}/${repo}/` without `encodeURIComponent` or format validation (allowing `../` path traversal or `?` query injection within `hub.docker.com`), and any failure on the `/tags` fetch is silently swallowed into `recent_tags: []` (indistinguishable from an image with zero tags).
- **Concrete triggering input:** `{"image": "library/nginx"}` when `/tags` returns HTTP 503 (or `{"image": "../search"}`).
- **Suggested fix:** Validate `namespace`/`repo` against `/^[a-z0-9._-]+$/i`, use `encodeURIComponent`, and return `recent_tags: null` (with a degradation flag) or fail if `/tags` returns 5xx.

---

## Low / Informational Findings

### LOW-1 — Internal environment variable names, setup URLs, and internal case IDs exposed in caller-facing messages
- **Check:** `(4)` Internal details in output / error messages
- **Status:** **Active** (values are NOT leaked — only env var names and internal operator notes)
- **Locations:**
  - `apps/api/src/capabilities/lib/openapi-resolver.ts:75, 588` (exposes `OPENAPI_COM_EMAIL`, `OPENAPI_COM_API_TOKEN_PROD`, `OPENAPI_ENABLED`, and internal legal note `"resale addendum countersignature (case 151296)"`)
  - `apps/api/src/capabilities/nl-bag-address.ts:55`, `nl-energy-label.ts:55`, `us-sec-filings-extended.ts:30, 76`, `us-company-data-cobalt.ts:35, 66`, `uk-cop-check.ts:80, 125`, `us-ein-match.ts:37, 83, 116`, `lib/vat-providers/hmrc.ts:113`, `beneficial-ownership-lookup.ts:58`, plus ~50+ executors throwing `"ANTHROPIC_API_KEY is required."`
- **Concrete triggering input:** Any call to those capabilities when the corresponding env var is unset or rejected with 401/403.
- **Suggested fix:** Log missing/rejected env-var names and operator instructions server-side only; throw a generic `"This capability is temporarily unavailable due to a service configuration issue."` to callers.

### LOW-2 — Unencoded `company_number` interpolated into Companies House URL path
- **Check:** `(2)` Input validation
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/beneficial-ownership-lookup.ts:98, 102`
- **Problem:** Caller-supplied `input.company_number` is interpolated directly into `${CH_API}/company/${resolvedNumber}` without format validation or `encodeURIComponent`, allowing path traversal within `api.company-information.service.gov.uk` (e.g. `{"company_number": "../search/companies?q=a"}`). Also line 110 silently leaves `company_status: "unknown"` if `profileRes` returns 5xx while `pscRes` succeeds.
- **Concrete triggering input:** `{"company_number": "../company/00445790"}`
- **Suggested fix:** Validate UK company numbers with `/^[A-Z0-9]{6,8}$/i` and `encodeURIComponent(resolvedNumber)`.

### LOW-3 — `risk-narrative-generate.ts` silently falls back to algorithmic assessment on Anthropic failure without `fallback_reason`
- **Check:** `(5)` Failed upstream visibility
- **Status:** **Active**
- **Location:** `apps/api/src/capabilities/risk-narrative-generate.ts:502-508`
- **Problem:** Catching an Anthropic API failure intentionally falls back to `algorithmicAssessment()` and sets `output.note: "AI narrative was unavailable — algorithmic fallback used"` and `provenance.source: "algorithmic-fallback"`, which is mostly transparent — however, unlike lines 385, 421, and 445, the `catch` block (line 507) and unparseable-JSON branch (line 463) omit `provenance.fallback_reason`.
- **Concrete triggering input:** `{"check_results": {"vat-validate": {"valid": true}}, "context": "kyb"}` when Anthropic returns HTTP 503.
- **Suggested fix:** Add `fallback_reason: "llm_unavailable"` at line 507 and `fallback_reason: "llm_parse_failed"` at line 463 for audit consistency.

---

## Notable Verified-Clean Patterns

Several files examined closely during the audit already handle edge cases cleanly and can serve as templates for the fixes above:
- `apps/api/src/capabilities/barcode-lookup.ts` — tracks per-source `UpstreamUnavailableError` failures and only returns `found: false` when both sources affirmatively report absence.
- `apps/api/src/capabilities/lib/vat-providers/vies.ts:116-123` — rejects HTTP 200 non-SOAP responses instead of returning `valid: false` (the exact fix needed in `uid-ch.ts`).
- `apps/api/src/capabilities/lib/alchemy-client.ts` — redacts URL secrets and strips `err.cause` on transport errors (the exact fix needed in `etherscan-client.ts` and the query-key callers in HIGH-4).
- `apps/api/src/capabilities/adverse-media-check.ts:307-315` — on non-4xx Dilisense failure, falls back to Serper with explicit `source: "serper"` and `fallback_reason: "dilisense_unavailable"`, and throws if Serper also fails.
- `apps/api/src/capabilities/lib/tech-dns.ts` & `host-exposure-lookup.ts:91-93` — bound `node:dns` lookups to 3–4 s timeouts (the pattern needed across the 9 files in MED-3).
- `apps/api/src/capabilities/google-news-search.ts:35-42` & `serp-related-questions.ts:27-34` — check `typeof === "string"` and `.length < 2` before calling paid Serper.

---

## Verification Boundaries & Uncertainties

1. **Production environment variables were not read:** Whether `INPUT_VALIDATION_MODE=enforce` or `OPENAPI_ENABLED=true` is set in production could not be verified from the repository alone. If `INPUT_VALIDATION_MODE=enforce` is active in production, MED-2 (`TypeError` on non-string inputs) is mitigated at the `/v1/do` route boundary, though direct internal executor calls (`getExecutor(...)`) and manifests without `minLength: 2` remain affected.
2. **Production database catalog state was not read:** "Active" vs "Deactivated" status is derived strictly from `apps/api/src/capabilities/auto-register.ts`. Capabilities disabled only in the database `capabilities.is_active` column may not be publicly reachable even if listed as Active above.
3. **No live upstream or paid APIs were called:** All triggers involving upstream 5xx/429/400/HTML responses or DNS stalls were verified by static code inspection rather than live fault injection.
4. **Files outside `apps/api/src/capabilities/`:** Shared helpers in `apps/api/src/lib/` (`safe-fetch.ts`, `url-validator.ts`, `input-validation.ts`, `sanitize.ts`, `anthropic-client.ts`, `do/dispatch.ts`, `fx/rates.ts`, `nta-corporate.ts`, `brreg-fetch.ts`) were inspected for context and confirmed to apply timeouts and SSRF checks where called; full auditing of non-capability routes and background jobs was out of scope.
