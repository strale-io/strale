# Website Claims Audit (`apps/web/src/`)

- **Date:** 2026-12-21 (Europe/Stockholm)
- **Repository / Commit:** `strale-io/strale` at `29ed4c81`
- **Branch:** `google/website-claims-audit`
- **Scope:** Every page, layout, component, content module, helper, client script, machine-readable endpoint, and all 59 guides under `apps/web/src/`, **excluding** `apps/web/src/pages/terms.astro` and `apps/web/src/pages/privacy.astro` (legal texts).
- **Ground truth checked:** `docs/company/claims.yaml`, `docs/company/VOICE.md`, `apps/api/src/lib/platform-facts.ts`, active capability manifests (`manifests/*.yaml`), `apps/api/src/capabilities/auto-register.ts`, API routes and libraries under `apps/api/src/`, and SDK/MCP packages under `packages/`.
- **Report-only:** No website pages were modified. No `.env` files, API keys, passwords, production databases, or paid APIs were accessed.

---

## Summary

| Category | Count | Highlights |
| --- | ---: | --- |
| **Forbidden (`claims.yaml` regex rules)** | **0** | All 23 `status: forbidden` rules in `docs/company/claims.yaml` pass across `apps/web/src/`. |
| **Out of date / Contradicted by code** | **14** | Switched-off `strale_web3_assurance` advertised as live; `strale_trust_profile` misdescribed; API key claimed "shown once" while signup emails the plaintext key; `/audit` hardcodes `Completed` and single-step `Schema: Valid` and omits 90-day clearing; unconditional trial-credit promises; false LLM & Core Web Vitals claims in SEO guide; false `country`-filter advice in screening guide; nonexistent financial figures in Norway guide. |
| **Unsupported / Overstated** | **9** | `/security` sourcing rules claim licensed resale, universal robots.txt/blocklist/User-Agent enforcement, and no people contact-detail extraction while active manifests/executors still have pending reseller agreements (`Dilisense` starter grace, 100+ `checks: pending`), raw `Mozilla/5.0` fetch (`ticker-lookup`), and homepage email extraction (`email-pattern-discover`); US-only processing omits EU log sink; failure-removal claim overstates circuit breaker; `/topup` says key is "never stored on Strale's servers"; overbroad "official records", "any page", and failure-refund phrasing. |
| **Uncertain (cannot verify from repo alone)** | **5** | Unverified contact mailboxes (`hello@strale.io`, `compliance@strale.io`), live Glama directory listing, Stripe email-receipt setting, current live production DB state for retention clearing and `kyb-*` / `invoice-verify-*` step rows. |

---

## 1. Out of Date or Contradicted by Code

### 1.1 `strale_web3_assurance` advertised as a live MCP tool (and dead "tool's page" reference)
- **File & line:** `apps/web/src/pages/docs/mcp.astro:42` (also reflected in tool count at `apps/web/src/pages/docs/mcp.astro:117`)
- **Exact sentence:**
  > `["strale_web3_assurance", "Checks an on-chain counterparty (wallet, contract, token, protocol or bridge) in one call.", "See the tool’s page"]`
  > `The server adds {metaTools.length} tools that cover the whole catalogue.` (renders as 10)
- **Why it is a problem:** Commit `6ada6be3` (PR #1139) switched `POST /v1/web3-assurance` off by default (`WEB3_ASSURANCE_ENABLED` defaults to false, returning HTTP 503: `"Web3 Assurance is switched off while it is rebuilt with billing and an audit record."`) and removed it from the A2A agent card and MCP server card. In addition, there is no `/tools/web3-assurance` page for `"See the tool’s page"` to refer to, and when enabled the endpoint required an API key.
- **Suggested replacement:** Remove the `strale_web3_assurance` row from `metaTools` until the rebuilt endpoint is re-enabled and billed (letting line 117 render 9 tools, and noting that the Claude connector exposes a subset).

### 1.2 `strale_trust_profile` description promises fields the tool does not return
- **File & line:** `apps/web/src/pages/docs/mcp.astro:37`
- **Exact sentence:**
  > `["strale_trust_profile", "Returns a tool’s last test, test history, limitations and source.", "No"]`
- **Why it is a problem:** `packages/mcp-server/src/tools.ts:1383–1461` calls `/v1/public/ops/trust/capabilities/batch` (or `/solutions/batch`), which returns only `badge`, `badge_label`, `tested`, `last_tested_at`, and `pass_rate` (`apps/api/src/routes/public-trust.ts:34–46`, plus `capabilities_total` and `capabilities_tested` for solutions). `tools.ts:1385` explicitly notes: *"Use the catalogue for inputs, limitations and sources."* It does **not** return test history, limitations, or source.
- **Suggested replacement:**
  > `["strale_trust_profile", "Returns a tool’s latest test date, latest-run pass rate and status label.", "No"]`

### 1.3 API key claimed to be "shown once", while signup emails the plaintext key
- **Files & lines:**
  - `apps/web/src/pages/security.astro:151`
  - `apps/web/src/pages/signup.astro:79`
  - `apps/web/src/pages/docs/api.astro:120`
- **Exact sentences:**
  - `security.astro:151`: `API keys are stored only as SHA-256 hashes. The full key is shown once, when it is created. Strale cannot show it again: a lost key is replaced, never recovered.`
  - `signup.astro:79`: `Save this key now. It is shown only once and cannot be retrieved later.`
  - `docs/api.astro:120`: `Sign up for a key. It starts with sk_live_ and is shown once, so store it.`
- **Why it is a problem:** On account registration, `apps/api/src/routes/auth.ts:170` calls `sendWelcomeEmail(user.email, apiKey, account.grantedCents)`. `apps/api/src/lib/welcome-email.ts:140–142, 215–216` emails the full plaintext `apiKey` via Resend to every non-internal signup (`Here's your API key: ${apiKey}`). While Strale's database stores only the SHA-256 hash and 16-character prefix (`apps/api/src/lib/auth.ts:14–20`), a plaintext copy of the key is sent by email (and therefore passes through Resend and lands in the user's mailbox) — unlike key recovery, which was changed in WP11/CR-10 to send a single-use token instead.
- **Suggested replacement:** Either stop emailing the raw API key in `welcome-email.ts` (matching `sendRecoveryEmail`), or soften the website copy to match current behaviour:
  - `security.astro:151`: `API keys are stored in Strale’s database only as SHA-256 hashes and a short prefix. The full key is returned when created and emailed in the welcome message; Strale cannot retrieve it later, so a lost key is replaced.`
  - `signup.astro:79`: `Save this key now. Strale does not keep a readable copy and cannot retrieve it later.`
  - `docs/api.astro:120`: `Sign up for a key. It starts with sk_live_; store it safely, because Strale cannot retrieve it later.`

### 1.4 `/audit/:id` hardcodes "Completed", "All steps completed", and single-step "Schema: Valid"
- **Files & lines:**
  - `apps/web/src/pages/audit.astro:54`
  - `apps/web/src/scripts/audit.ts:57`
  - `apps/web/src/scripts/audit.ts:72`
- **Exact sentences / rendered values:**
  - `audit.astro:54`: `<span class="tag badge-success">Completed</span>`
  - `scripts/audit.ts:57`: `fill("result", isCapability ? "Completed" : "All steps completed");`
  - `scripts/audit.ts:72`: `fill("step_schema", "Valid");`
- **Why it is a problem:** `GET /v1/audit/:id` serves failed transactions as well as completed ones (`apps/api/src/lib/do/audit.ts:266` issues a `shareable_url` for failed calls, and `apps/api/src/routes/audit.ts:599` returns `transaction_status: txn.status`). Similarly, `audit.steps[0].schema_valid` can be `false` (`apps/api/src/routes/audit.ts:292`). Yet `audit.astro` unconditionally displays a green `Completed` badge, `scripts/audit.ts:57` always writes `Completed` or `All steps completed` (even for failed or partial runs), and `scripts/audit.ts:72` hardcodes `Schema: Valid` for single-capability calls (even though line 100 was fixed to branch on `step.schema_valid` for multi-step tables).
- **Suggested replacement:** Read `transaction_status` from the API payload to render the actual status (`Completed`, `Failed`, `Partial`, etc.) in both the header badge and `§ 1 Execution Summary`, and set `step_schema` from `step.schema_valid ? "Valid" : "Not validated"` (matching `§ 6`).

### 1.5 `/audit/:id` overstates data retention and unconditionally claims API deletion is available
- **Files & lines:**
  - `apps/web/src/pages/audit.astro:14, 126`
  - `apps/web/src/pages/audit.astro:128`
- **Exact sentences:**
  - `audit.astro:126`: `Data retention: 3 years from execution` (from `formatPeriod(data.facts.static.retention_days_default)`)
  - `audit.astro:128`: `Data deletion: available via API`
- **Why it is a problem:**
  1. `apps/api/src/lib/platform-facts.ts:100–104` explicitly warns against publishing `retention_days_default` (1,095 days) without `pii_retention_days` (90 days): *"Claiming only the 1095 figure would tell a data subject we keep their data three times longer than we do."* Call content (inputs, outputs, errors, audit trail, provenance) is cleared after 90 days; only the skeleton record is kept for 3 years.
  2. `DELETE /v1/transactions/:id` only works for API-key accounts; free-tier and x402 transactions have `userId = null` and return HTTP 404 on deletion (`apps/api/src/routes/x402-gateway-v2.ts:877–879`, `apps/web/src/lib/audit-record.ts:65–66`). Printing `Data deletion: available via API` unconditionally on every rendered record overstates what anonymous/x402 callers can do.
- **Suggested replacement:**
  - `audit.astro:126`: `Call content cleared after 90 days; skeleton record kept for 3 years from execution` (populated from `pii_retention_days` and `retention_days_default`).
  - `audit.astro:128`: `Data deletion: available via API for calls made with an API key (DELETE /v1/transactions/:id).`

### 1.6 `/security` claims "Every call’s audit record" states GDPR Art. 22 classification and gives the dispute endpoint
- **File & line:** `apps/web/src/pages/security.astro:226`
- **Exact sentence:**
  > `Every call’s audit record states how the tool’s output relates to automated decisions about people, and gives the dispute endpoint.`
- **Why it is a problem:** This is only true of the JSON returned by `GET /v1/audit/:id` (`apps/api/src/routes/audit.ts:365–409`). It is not true in three other places callers actually see:
  1. Inline `meta.audit` on `POST /v1/do` (`apps/api/src/lib/do/audit.ts:162–233`) and `POST /v1/solutions/:slug/execute` (`apps/api/src/routes/solution-execute.ts:742–766`) does **not** include `art_22_classification` or `dispute_endpoint`.
  2. The human-readable `/audit/:id` webpage (`apps/web/src/pages/audit.astro`, `apps/web/src/scripts/audit.ts`) does not render `audit.gdpr` (`art_22_classification`, `art_22_disclosure`, or `dispute_endpoint`) at all.
  3. x402 calls (`apps/api/src/routes/x402-gateway-v2.ts:1984–1994`) do not return a `transaction_id` or `shareable_url` to the caller, so x402 callers cannot fetch `GET /v1/audit/:id`.
- **Suggested replacement:**
  > `The compliance record served at GET /v1/audit/:id for calls with an audit link states how the tool’s output relates to automated decisions about people and includes the dispute endpoint.`

### 1.7 Unconditional trial-credit promises contradict conditional trial eligibility
- **Files & lines:**
  - `apps/web/src/pages/pricing.astro:168`
  - `apps/web/src/pages/docs/mcp.astro:134`
- **Exact sentences:**
  - `pricing.astro:168`: `Yes. New accounts start with trial credit, and the free tools need no account at all.`
  - `docs/mcp.astro:134`: `Sign up for an API key. New accounts start with a small trial balance.`
- **Why it is a problem:** WP11 (`apps/api/src/lib/trial-eligibility.ts`, `apps/api/src/lib/welcome-email.ts:106–110`) made trial grants conditional; accounts that fail eligibility checks (for example disposable email domains or IP/domain caps) are created with a €0.00 balance. `signup.astro:36, 45` already qualifies this as `"New accounts can start with..."`, but these two pages still promise trial credit unconditionally.
- **Suggested replacement:**
  - `pricing.astro:168`: `Yes. Eligible new accounts can start with trial credit, and the free tools need no account at all.`
  - `docs/mcp.astro:134`: `Sign up for an API key. Eligible new accounts can start with a small trial balance.`

### 1.8 SEO Audit guide claims both a nonexistent language-model step and Core Web Vitals on `page-speed-test`
- **File & line:** `apps/web/src/data/guides/seo-audit-agent-python.md:40`
- **Exact sentence:**
  > `The tool's results include a language-model step, so wording can vary between runs. Its performance signal comes from the HTTP response, not from a full browser timing run: use [Page Speed Test](/tools/page-speed-test) when you need Core Web Vitals.`
- **Why it is a problem:** Two independent errors in one paragraph:
  1. `apps/api/src/capabilities/seo-audit.ts` (228 lines) performs pure deterministic regex parsing of HTML and `robots.txt` — it calls **no language model** at all. (Its manifest at `manifests/seo-audit.yaml:109` also has a stale `transparency_tag: ai_generated`, which should be fixed alongside the guide.)
  2. `page-speed-test` returns **Lighthouse lab metrics only**, not CrUX real-user data, INP, or a Core Web Vitals pass/fail assessment — directly contradicting `apps/web/src/content/tool-pages.ts:185` and `apps/web/src/data/guides/page-speed-test-api.md:44`. (Note: `manifests/page-speed-test.yaml:6` also still says "Core Web Vitals" in its description.)
- **Suggested replacement:**
  > `The tool parses the page's HTML and robots.txt with fixed rules; no language model is involved. It checks on-page markup rather than page load performance: use [Page Speed Test](/tools/page-speed-test) when you need Lighthouse lab performance metrics (it does not return real-user Core Web Vitals or INP).`

### 1.9 Screening comparison guide tells callers to pass `country` to reduce false matches
- **File & line:** `apps/web/src/data/guides/sanctions-pep-adverse-media-comparison.md:87`
- **Exact sentence:**
  > `- **Fuzzy name matching produces false matches on common names.** Pass country and, for a person, birth_date where you have them.`
- **Why it is a problem:** On both `sanctions-check` and `pep-check`, the `country` parameter is echoed in `country_filter` (`country_filter_applied: false`) and does **not** restrict or filter the Dilisense search (`manifests/sanctions-check.yaml:19, 211`; `manifests/pep-check.yaml:27, 199`; `apps/web/src/content/tool-pages.ts:359`; commit `e99f649d`). Advising callers to pass `country` to reduce false matches gives them false confidence and contradicts Strale's own tool pages and other guides.
- **Suggested replacement:**
  > `- **Fuzzy name matching produces false matches on common names.** For a person, pass birth_date (or date_of_birth on pep-check) where you have it. The country input on sanctions-check and pep-check is echoed in the response but does not filter the provider search.`

### 1.10 Norwegian company guide warns about annual-report financial figures the tool does not return
- **File & line:** `apps/web/src/data/guides/norwegian-company-lookup-api.md:71`
- **Exact sentence:**
  > `- **Financial figures can be up to 12 months old.** They come from annual reports. Check Brreg's accounts register for the latest filing if freshness matters.`
- **Why it is a problem:** `apps/api/src/capabilities/norwegian-company-data.ts` calls only Brreg's entity (`/enheter`) and roles (`/roller`) endpoints. It returns no financial figures (revenue, profit, equity, balance sheet) and no `report_date` field. Telling readers that financial figures can be up to 12 months old implies the tool returns them. (Inherited from a stale limitation in `manifests/norwegian-company-data.yaml:192–196`.)
- **Suggested replacement:**
  > `- **Financial statements are not included.** The tool returns entity details and active roles from Brreg, not annual accounts. Query Brreg's accounts register (Regnskapsregisteret) directly when you need financial figures.`

### 1.11 Wrong `error_code` documented for an unknown `capability_slug` on `POST /v1/do`
- **File & line:** `apps/web/src/pages/docs/index.astro:125`
- **Exact sentence:**
  > `no_matching_capability` | `404` | `No tool matches the task or slug within the budget.`
- **Why it is a problem:** When a caller sends an unknown `capability_slug` to `POST /v1/do`, `apps/api/src/routes/do.ts:162` returns `error_code: "not_found"` (HTTP 404) — or `invalid_request` (400) if a solution slug is sent to `/v1/do`. `no_matching_capability` (`apps/api/src/routes/do.ts:549`) is returned only for natural-language `task` matching. Because line 108 tells callers *"Branch on `error_code`; the codes are stable"*, conflating `not_found` and `no_matching_capability` can break caller error handling.
- **Suggested replacement:** Keep `no_matching_capability` (`404`) for `task` matching (`No tool matches the task within the budget.`) and add a `not_found` (`404`) row for an unknown or unavailable `capability_slug`.

### 1.12 Async routing described as a runtime duration trigger instead of a pre-call average-latency threshold
- **Files & lines:**
  - `apps/web/src/pages/docs/index.astro:111`
  - `apps/web/src/pages/docs/mcp.astro:126`
- **Exact sentences:**
  - `docs/index.astro:111`: `Tools that take longer than 10 seconds run in the background. The call returns HTTP 202 with status: "executing", the transaction_id and meta.audit.poll_url.`
  - `docs/mcp.astro:126`: `A tool that runs longer than 10 seconds returns a transaction_id and a poll_url.`
- **Why it is a problem:** `apps/api/src/lib/execution-routing.ts:40, 75` (`shouldExecuteAsync`) decides sync vs async **before the tool runs** based on the tool's stored `avg_latency_ms > 10_000`. A synchronous tool that happens to run for 12 seconds does not switch to HTTP 202; it stays synchronous and, if it exceeds `timeout_seconds`, fails with HTTP 503 `timeout_exceeded`.
- **Suggested replacement:**
  - `docs/index.astro:111`: `Tools whose expected average runtime is above 10 seconds are routed to run in the background. Those calls return HTTP 202 immediately with status: "executing", the transaction_id and meta.audit.poll_url.`
  - `docs/mcp.astro:126`: `Tools configured for background execution (those with an average runtime above 10 seconds) return HTTP 202 with a transaction_id and a poll_url.`

### 1.13 x402 docs show legacy v1 solution path while recommending v2, and mislabel HTTP 400 / omit 405, 409, 502
- **Files & lines:**
  - `apps/web/src/pages/docs/x402.astro:152`
  - `apps/web/src/pages/docs/x402.astro:168`
- **Exact sentences:**
  - `docs/x402.astro:152`: `POST https://api.strale.io/x402/solutions/{slug} with a JSON body of inputs.`
  - `docs/x402.astro:168`: `400` | `The inputs are wrong. The body has error_code (invalid_request or execution_failed), charged: false, the tool’s input_schema and an example.`
- **Why it is a problem:**
  1. Five lines later (L157) the page instructs `"Use v2 for new code"`, and `/.well-known/x402.json` and `/openapi.json` advertise `/x402/v2/solutions/{slug}` (`apps/api/src/routes/x402-gateway-v2.ts:2041, 2103`).
  2. Describing `400` as `"The inputs are wrong"` contradicts the same cell's mention of `execution_failed` (which also returns 400 for single tools when an upstream fails). In addition, the response table omits `405` (calling `GET` on a `POST`-only tool, L1749), `409` (`payment_already_used` when a payment is presented for a different tool, L1328/1720), and `502` (solution execution failure, L1479).
- **Suggested replacement:**
  - L152: `POST https://api.strale.io/x402/v2/solutions/{slug} with a JSON body of inputs.`
  - L168: `400` | `Invalid input (invalid_request) or a tool execution failure (execution_failed). The body includes charged: false, input_schema and an example.` And add rows or a brief note for `405` (wrong HTTP method), `409` (`payment_already_used`), and `502` (bundled-check execution failed, not charged).

### 1.14 SDK docs say every framework package requires an API key, omit `strale_execute` on LangChain, and overstate `result.meta`
- **Files & lines:**
  - `apps/web/src/pages/docs/sdks.astro:194`
  - `apps/web/src/pages/docs/sdks.astro:91`
  - `apps/web/src/pages/docs/sdks.astro:151`
- **Exact sentences:**
  - `docs/sdks.astro:194`: `Every package takes an API key.`
  - `docs/sdks.astro:91`: `Each Strale tool becomes a LangChain tool, plus search and balance tools.`
  - `docs/sdks.astro:151`: `result.meta holds the audit record.`
- **Why it is a problem:**
  1. `packages/langchain-strale/langchain_strale/toolkit.py:34–35` allows `api_key=None` for search and free tools (unlike `crewai-strale` and `composio-strale`).
  2. `packages/langchain-strale/langchain_strale/toolkit.py:66` also registers `strale_execute` in addition to per-tool wrappers, search, and balance.
  3. In the Python SDK (`packages/sdk-python/straleio/client.py:210, 316`), `result.meta` is `None` when omitted by the API — and on async calls that the SDK polls via `GET /v1/transactions/:id`, `_poll_transaction` does not populate `result.meta` at all.
- **Suggested replacement:**
  - L194: `Pass an API key to run paid tools (LangChain can also search and call free tools without one).`
  - L91: `Python 3.10 or later. Wraps Strale tools as LangChain tools, plus strale_search, strale_execute and strale_balance.`
  - L151: `On synchronous calls, result.meta holds the audit record when returned by the API.`

---

## 2. Unsupported or Overstated Claims

### 2.1 Sourcing rules on `/security` overstate current licensing and technical enforcement across active tools
- **File & lines:** `apps/web/src/pages/security.astro:183, 186, 187, 188, 189`
- **Exact sentences:**
  - L183: `Strale goes to the source of record first: official registers and APIs, then licensed data from vendors whose terms allow resale, then direct reads of public pages, one request at a time. The rules are the same for every tool.`
  - L186: `A refusal, a challenge page or a robots.txt rule ends the request.`
  - L187: `Every request says who it is. Strale identifies itself by name in each request it sends to a website.`
  - L188: `No harvesting people data. Strale does not collect profiles or contact details of people. Personal data comes back only where a court or registry publishes it, as published, for the one request that asked. Sanctions, PEP and adverse-media screening runs on licensed data, for compliance checks.`
  - L189: `Platforms that forbid it and enforce it, and commercial data aggregators, are on a blocklist Strale checks before every fetch.`
- **Why it is a problem:** Checking only **active** capabilities (excluding every slug in `DEACTIVATED` in `apps/api/src/capabilities/auto-register.ts`):
  1. **Resale / "licensed data" (L183, L188):** All three screening manifests (`manifests/sanctions-check.yaml:221–222`, `manifests/pep-check.yaml:217–218`, `manifests/adverse-media-check.yaml:259–260`) carry `checks: pending` with the note: *"Dilisense is used on an informal starter arrangement with vendor-granted grace (2026-04-29); the reseller service agreement is not signed."* Over 100 active manifests still have `checks: pending` (including `page-speed-test.yaml:126`: *"Google's terms on reselling it are not recorded"*; `email-deliverability-check.yaml`: *"Spamhaus ZEN, SpamCop and Barracuda... terms for commercial use are not recorded"*; `youtube-summarize.yaml`: *"the rule allows YouTube only through its official API; this reads YouTube pages"*).
  2. **User-Agent, robots.txt, and blocklist (L186, L187, L189):** Active `apps/api/src/capabilities/ticker-lookup.ts:9–15` uses raw `fetch()` with `"User-Agent": "Mozilla/5.0 (compatible; Strale/1.0)"`, bypassing `safeFetch`, `assertTargetAllowed`, and `assertRobotsAllowed`. Active `manifests/cookie-scan.yaml` and `manifests/email-pattern-discover.yaml` record that redirects are not checked against `robots.txt`. Active `manifests/page-speed-test.yaml:126` notes that Google's upstream fetch identifies as `Chrome-Lighthouse`, not Strale.
  3. **No contact details of people (L188):** Active `apps/api/src/capabilities/email-pattern-discover.ts:149–155` scrapes company homepages for email addresses (`public_emails_found`, `processes_personal_data: true`), and its manifest records `checks: pending` because this *"needs checking against the rule's never lane item 3."*
- **Suggested replacement:** Narrow the section to describe Strale's sourcing policy and shared web-fetch controls honestly without claiming universal completion across every active tool, and stop claiming Dilisense runs under a signed resale licence until that agreement is signed:
  - L183: `Strale prefers official registers and APIs first, then third-party data vendors, then single-request reads of public pages.`
  - L186–187: `On Strale’s web-fetch path, requests identify as Strale and stop on HTTP blocks, anti-bot challenge pages and robots.txt disallows; Strale never solves CAPTCHAs or rotates proxies to bypass a block. Some older tools still have individual fetch-review checks pending.`
  - L188: `Strale does not build databases of people’s profiles. Screening tools query a third-party screening provider (Dilisense, with Serper as adverse-media fallback) per call for compliance checks.`
  - L189: `Known platforms that forbid automated access and commercial data aggregators are placed on a blocklist checked by Strale’s web-fetch layer.`

### 2.2 US-only processing statement omits EU operational logs and audit-location gaps
- **File & line:** `apps/web/src/pages/security.astro:109` (and Vendors table at `security.astro:170`)
- **Exact sentence:**
  > `Strale’s API and database run in the United States. Every call is processed there, and each call’s audit record names where it ran.`
- **Why it is a problem:**
  1. Operational logs are shipped to **Better Stack in the EU** (`STATIC_FACTS.log_sink.ingestion_region: "EU"`, 3-day retention in `apps/api/src/lib/platform-facts.ts:82–89`; `docs/company/claims.yaml:323–335` `logs-processed-in-eu`). `security.astro:170` lists `Operational logs | Better Stack` without stating that it runs in the EU, creating tension with *"Every call is processed there."*
  2. Inline `meta.audit` on `POST /v1/solutions/:slug/execute` (`apps/api/src/routes/solution-execute.ts:742–766`) and x402 solution records (`apps/api/src/routes/x402-gateway-v2.ts:938–950`) do not contain `processing_location`, and x402 callers receive no audit record or `transaction_id` at all (`x402-gateway-v2.ts:1984–1994`).
- **Suggested replacement:**
  > `Strale’s API and primary database run in the United States; operational logs are sent to Better Stack in the EU (kept for 3 days). Calls made through the API carry their processing location on the compliance record.`

### 2.3 Failure-handling claim on `/security` overstates automatic catalogue removal
- **File & line:** `apps/web/src/pages/security.astro:211`
- **Exact sentence:**
  > `When a tool’s real calls fail too often, Strale takes it out of the catalogue, and it comes back once a fix passes its checks.`
- **Why it is a problem:** Automated lifecycle delisting was removed along with the SQS engine (DEC-20260503-B). At runtime, automatic protection is a **circuit breaker** (`apps/api/src/lib/circuit-breaker.ts:14–84, 326–355`) that temporarily pauses execution for 5–30 minutes (returning HTTP 503 `capability_unavailable`) after 3 consecutive transient failures or 1 non-retryable failure, then automatically allows a test request (`half_open`) to check recovery. Removing a tool from the catalogue (`DEACTIVATED` in `auto-register.ts` or `visible = false`) is a manual operator action, not automatic.
- **Suggested replacement:**
  > `When a tool fails repeatedly, a circuit breaker pauses calls for 5 to 30 minutes before testing recovery. Tools with ongoing breakages are taken out of the catalogue manually until a fix passes its checks.`

### 2.4 `/topup` says the API key is "never stored on Strale’s servers"
- **File & line:** `apps/web/src/pages/topup.astro:55`
- **Exact sentence:**
  > `Your key is kept temporarily in this browser tab until you close it. It is never stored on Strale’s servers, never logged, and never sent anywhere except the Strale API over HTTPS.`
- **Why it is a problem:** Strale does store a SHA-256 hash and the first 16 characters (`key_prefix`: `sk_live_` + 8 characters) of every API key in its database (`apps/api/src/lib/auth.ts:14–20`, `security.astro:151`). Saying *"It is never stored on Strale’s servers"* is inaccurate without specifying the **plaintext / full** key.
- **Suggested replacement:**
  > `Your key is kept in this browser tab’s session storage until you close the tab. Strale stores only a SHA-256 hash and short prefix on its servers—never the full key—and this page sends it only to the Strale API over HTTPS.`

### 2.5 Dispute and key-rotation docs omit the primary-key-only restriction (and `expires_at` on audit tokens)
- **Files & lines:**
  - `apps/web/src/pages/security.astro:221, 223`
  - `apps/web/src/pages/docs/api.astro:125`
- **Exact sentences:**
  - `security.astro:221, 223`: `You can ask for a person to review the result of any call made with an API key... Someone who was given the call’s shareable audit link can dispute with the link’s token instead, and adds a contact_email so Strale can reply.`
  - `docs/api.astro:125`: `POST https://api.strale.io/v1/auth/api-key, called with your current key, issues a new key and ends the old one.`
- **Why it is a problem:** Both `POST /v1/transactions/:id/dispute` (`apps/api/src/routes/dispute.ts:107`) and `POST /v1/auth/api-key` (`apps/api/src/routes/auth.ts:430`) enforce `requirePrimaryKey`, so additional keys created under `/v1/api-keys` cannot file disputes or rotate the account's primary key (and rotating the primary key does not invalidate additional keys). In addition, current signed audit links require both `token` and `expires_at` query parameters when disputing without a key (`dispute.ts:132–139`).
- **Suggested replacement:**
  - `security.astro:221, 223`: `You can ask for a person to review the result of any call made with an API key (using the account’s primary key)... Someone with the call’s shareable audit link can dispute using the link’s token and expires_at parameters instead, with a contact_email so Strale can reply.`
  - `docs/api.astro:125`: `POST https://api.strale.io/v1/auth/api-key, called with your primary key, replaces that primary key and ends the old one.`

### 2.6 "Official records" / "official sources" overgeneralised across vendor-wrapped registries and non-register tools
- **Files & lines:**
  - `apps/web/src/content/bundles.ts:14`
  - `apps/web/src/content/jobs.ts:30`
  - `apps/web/src/pages/index.astro:144`
  - `apps/web/src/pages/company-data/index.astro:46`
- **Exact sentences:**
  - `bundles.ts:14`: `Look the company up in official company records, check its VAT registration and LEI, and screen it against sanctions lists.`
  - `jobs.ts:30`: `Companies in official records: name and registration number, plus status, address and directors where the source provides them.`
  - `index.astro:144`: `Company records from official sources in {N} countries`
  - `company-data/index.astro:46`: `Look up companies in official records in {N} countries`
- **Why it is a problem:** `docs/company/claims.yaml:272–276` (`official-records-company-data`) limits `"official records"` to company-registry tools and requires acknowledging that US EDGAR covers SEC filers only and that several countries come through vendor aggregators wrapping the register (`ES, DE, BE, BR`, plus in current manifests `BG, CY, DK, HU, IT, LU, MT, NL, PT, RO, US-Cobalt` — all `acquisition_method: vendor_aggregation`). Furthermore:
  1. `jobs.ts:89–94` places `company-enrich` (which scrapes a company's own website) and `company-fundamentals` inside the `company` ("Company records") group.
  2. `company-data/index.astro:148–155` notes that some country bundles have **no** register lookup step (`missingRegistry` / `orphanBundles`), contradicting the blanket description in `bundles.ts:14`.
  *(Credit: `company-data/index.astro:166` does include a good qualifier in its Limits section, and each country row names its actual `data_source`.)*
- **Suggested replacement:**
  - `bundles.ts:14`: `Look the company up in its country’s registry source where covered, check its VAT registration and LEI, and screen it against sanctions lists.`
  - `jobs.ts:30`: `Company registry lookups (direct registers and registry vendors) plus related company data: name and registration number, and status, address or directors where available.`
  - `index.astro:144` / `company-data/index.astro:46`: `Company records across {N} countries (direct official registers and registry vendors)` — or keep the shorter headline and add *"Direct official registers where available; vendor wrappers and SEC-filer coverage are named per country."* immediately underneath.

### 2.7 Overbroad "any page", failure-refund wording on `/pricing` and `/`, and missing per-IP free-tier qualifier
- **Files & lines:**
  - `apps/web/src/content/jobs.ts:26`
  - `apps/web/src/pages/index.astro:188`
  - `apps/web/src/pages/pricing.astro:44, 118, 169`
  - `apps/web/src/pages/pricing.astro:154` and `apps/web/src/pages/signup.astro:104`
- **Exact sentences:**
  - `jobs.ts:26`: `Search results, search-result analysis, and any page as clean text for the model.` (and `card`: `Search results and any page as clean text for the model.`)
  - `index.astro:188` / `pricing.astro:44`: `Every tool has one price [per call], and a call that fails costs nothing.`
  - `pricing.astro:169`: `A single tool is charged only when it succeeds, so a failed call costs nothing. A bundled check is one price for all its steps, and if every step fails you get it back.`
  - `pricing.astro:154` / `signup.astro:104`: `up to 300 times a month` / `No API key needed, up to 300 calls a month.`
- **Why it is a problem:**
  1. `"any page"` overstates `url-to-markdown` / `web-extract`: login-protected pages, paywalls, ToS-blocklisted sites (LinkedIn, Reddit, Google, Trustpilot, Glassdoor, Facebook, X), `robots.txt`-disallowed URLs, anti-bot challenge pages, and pages over 16 MiB are refused (`manifests/url-to-markdown.yaml:72–107`).
  2. `pricing.astro:118, 169` and `index.astro:188` do not disclose that a bundled check with **partial** failures (`status: "partial"`) is still charged in full (properly disclosed on `docs/index.astro:116`, `docs/api.astro:159`, and `solutions/[slug].astro:91`).
  3. `pricing.astro:154` and `signup.astro:104` omit `"per IP address"` (and the 60/hour burst guard in `apps/api/src/lib/free-tier-allowance.ts:9`), which can mislead users behind shared office/CI IPs.
- **Suggested replacement:**
  - `jobs.ts:26`: `Search results, search-result analysis, and public web pages as clean text for the model.`
  - `pricing.astro:169`: `A single tool is charged only when it succeeds, so a failed call costs nothing. A bundled check is one price for all its steps: if every step fails (or a step stops or withholds the check), it is refunded; if some steps return results and others fail, it is charged in full.`
  - `pricing.astro:154` / `signup.astro:104`: `up to 300 calls a month per IP address`

### 2.8 Switchboard hero labels a static build-time example as `source fetched live`
- **File & line:** `apps/web/src/components/SwitchboardHero.astro:28, 118`
- **Exact text:**
  > `{ slug: "url-to-markdown", ..., src: "fetched live" }` (rendered in console footer as `source fetched live`)
- **Why it is a problem:** All six Switchboard ports render static published examples from `output_schema.example` at build time. Although the top bar reads `your agent · example call`, showing `source fetched live` in the console footer (below a pulsing green dot in the hero eyebrow) implies the displayed `example.com` output was fetched live.
- **Suggested replacement:** Change `src: "fetched live"` to `src: "public web page (example)"` or `src: "target URL"`.

### 2.9 Guides claim "Every API call returns a `transaction_id`" without excluding x402
- **Files & lines:**
  - `apps/web/src/data/guides/audit-trail-compliance-agent.md:15, 62`
  - `apps/web/src/data/guides/free-apis-for-ai-agents.md:49`
- **Exact sentences:**
  - `audit-trail-compliance-agent.md:15`: `Every API call returns a transaction_id.`
  - `audit-trail-compliance-agent.md:62`: `Each API call is recorded on Strale's side under its transaction_id: the input, the answer, the source, the price and the time.`
  - `free-apis-for-ai-agents.md:49`: `Yes. Every call, with a key or without, returns a transaction_id and the source of the data.`
- **Why it is a problem:** Calls made over x402 return no `transaction_id` (`apps/api/src/routes/x402-gateway-v2.ts:1984–1994`, accurately documented on `docs/index.astro:173` and `docs/x402.astro:175`). Also, `apps/api/src/lib/never-persist-inputs.ts` masks sensitive fields (such as passwords) before persistence rather than storing raw inputs for every call.
- **Suggested replacement:**
  - `audit-trail-compliance-agent.md:15`: `Every call through POST /v1/do returns a transaction_id.`
  - `audit-trail-compliance-agent.md:62`: `Each /v1/do call is recorded on Strale's side under its transaction_id: the input (with sensitive fields masked where configured), the answer, the source, the price and the time.`
  - `free-apis-for-ai-agents.md:49`: `Yes. Every free-tool call through POST /v1/do, with a key or without, returns a transaction_id and the source of the data.`

---

## 3. Uncertain — Cannot Verify from the Repository Alone

1. **Three different contact email addresses across the website:**
   - `apps/web/src/pages/signup.astro:20, 119` hardcodes `hello@strale.io` (`Email hello@strale.io for a free API key.`).
   - `apps/web/src/pages/audit.astro:143` hardcodes `compliance@strale.io` (`For questions: compliance@strale.io`).
   - `apps/api/src/lib/platform-facts.ts:125` defines `STATIC_FACTS.controller.contact_email = "petter@strale.io"` (used by `Footer.astro`, `about.astro`, `security.astro`, `docs/index.astro`, `tools/index.astro`).
   - **Why uncertain:** Email routing and inbox monitoring cannot be verified from Git. Notably, Strale's own internal promise inventory (`docs/research/2026-11-06-customer-promise-inventory.md:245`, row `P-076`) flags these three addresses as `unverified`. **Suggested action:** Verify all three mailboxes receive mail, or consolidate to `STATIC_FACTS.controller.contact_email`.
2. **External Glama listing (`apps/web/src/pages/docs/mcp.astro:64`):**
   - Exact sentence: `The hosted server is listed in Glama’s directory of remote MCP servers: Strale on Glama.`
   - **Why uncertain:** `glama.json` is in the repository and commit `18c9d807` added the link, but whether the external page at `https://glama.ai/mcp/connectors/io.github.strale-io/strale` is currently live and accurately listed cannot be verified without checking Glama externally.
3. **Stripe receipt emails (`apps/web/src/scripts/topup.ts:104`):**
   - Exact sentence: `Stripe also emails you a receipt.`
   - **Why uncertain:** Automatic Stripe receipt emails are controlled in the Stripe Dashboard, not in `apps/api/src/routes/wallet.ts`. Cannot confirm from code alone whether they are enabled in production. *(Minor note: `topup.astro:105` and `topup.ts:104` also hardcode `"Stripe"` instead of reading `facts.static.vendors.payments_card` as `topup.astro:17` does.)*
4. **Live production database state for retention clearing and bundled-check steps:**
   - `apps/web/src/content/retention.ts:1–7` sets `CONTENT_CLEARING_VERIFIED = true` based on a 2026-10-25 production check. The retention sweep (`apps/api/src/lib/data-retention.ts:515–559`) runs daily and caps at 50,000 rows per run, so clearing occurs on the daily schedule rather than instantaneously at 90 days; current backlog/execution status cannot be verified without querying production.
   - `apps/web/src/content/use-cases.ts:197` describes `kyb-complete-uk` steps (`the register, VAT, legal entity and ownership links, sanctions, politically exposed persons, adverse media, the company’s web domain and an insolvency check, with an AI-written summary for your reviewer`), and `apps/web/src/data/guides/multi-step-due-diligence-agent.md:64` summarises KYB Essentials/Complete. Because live `kyb-*` and `invoice-verify-*` step rows are stored in the production PostgreSQL `solutions`/`solution_steps` tables (not all defined in `solution-catalogue.ts`), their exact current step lists cannot be verified from this repo alone.
5. **Gasless x402 signing caveat (`apps/web/src/pages/docs/x402.astro:100`):**
   - Exact sentence: `Signing costs the buyer no gas, so the wallet needs USDC and no ETH.`
   - **Why noted:** Accurate for standard EOA wallets signing EIP-3009 `TransferWithAuthorization` via the facilitator (`apps/api/src/lib/x402-gateway.ts:713–715`), which covers the documented `@x402/evm` + `viem` private-key flow on the page. However, `x402-gateway.ts:716–718` also accepts Permit2, and smart-contract wallets or initial Permit2 approvals can require gas. Consider adding *"for a standard EOA wallet"* if non-EOA wallets are supported.

---

## 4. Areas Checked and Found Clean

- **`docs/company/claims.yaml` forbidden rules:** Zero matches across all 135 files scanned in `apps/web/src/`. No SQS / quality-score / trust-layer claims, no "Sign in" / login-product claims, no SOC 2 / ISO 27001 / HIPAA / PCI / SLA / uptime-percentage claims, no "most popular" / popularity ranking, and no stale vendor names (`OpenSanctions`, `ScrapingBee`, `Jina`, `Render.com`, `Railway EU` / `Frankfurt`).
- **Dynamic numbers, prices, and countries:** Capability counts, solution counts, country counts, EUR/USD prices, free-tier limits, rate limits, timeout defaults, spend caps, and retention constants are consistently read at build time from `/v1/platform/facts`, manifests, or `apps/api/src` (`lib/code-facts.ts`, `content/docs-facts.ts`, `lib/guides.ts`) rather than hardcoded in prose.
- **Voice & spelling (`docs/company/VOICE.md`):** British English (`catalogue`, `analyse`, `authorisation`, `licence`, `normalised`) is used consistently across pages and guides; tone avoids self-praise and hype.
- **Specific tool/guide mechanics verified accurate against code:** `iban-validate` (`bank_code: "500"` for `SE4550000000058398257466`), `url-health-check` (`HEAD` request, 2xx/3xx `is_up`), `eu-ai-act-classify` (rule-based, no LLM), `gdpr-website-check` (no LLM), `beneficial-ownership-lookup` (UK Companies House PSC only), `german-company-data` (OpenRegister, up to 4-week refresh), `swedish-company-data` (Bolagsverket HVD, `org_number` only, sole trader first-entry caveat), `vat-validate` (48-hour cache TTL, `stale: true` fallback), `adverse-media-check` (12-month window, Serper fallback), `auto-topup` (max 3 charges in 24h), and `strale_execute_batch` (max 100 inputs, 5 concurrent, 90s budget, `not_run` uncharged).
