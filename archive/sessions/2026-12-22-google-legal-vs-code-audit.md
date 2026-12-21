# Audit: Privacy Policy and Terms vs. Code Reality

**Date:** 2026-12-22  
**Commit audited:** `a53e199` (`main` fresh clone)  
**Scope:** `apps/web/src/pages/privacy.astro` (last updated 5 November 2026; sub-processor table last reviewed 30 April 2026) and `apps/web/src/pages/terms.astro` (last updated 21 December 2026), audited against `apps/api/src/**`, `apps/web/src/**`, `manifests/*.yaml`, `config/vendors.yaml`, `config/env-manifest.yaml`, `apps/api/railway-config.md`, `docs/dpia/*.md`, and `.github/workflows/*.yml`.  
**Confidence note:** All code findings below are high confidence based on direct inspection of the repository. Runtime-only facts (live Railway environment variables, Stripe dashboard toggles, signed vendor DPAs/SCCs) cannot be verified from source code alone and are explicitly marked under **Caveats**.

---

## Executive Summary

Strale's codebase has strong privacy engineering in several areas (pino log redaction, truncated/salted IP hashing, a single-source account-closure plan, and a 90-day customer-content redaction sweep), **but both legal pages contain serious factual contradictions against what production code actually does**:

1. **Anthropic receives customer signup emails and public search queries, contradicting Privacy §4.** Daily digest analysis sends every new external customer's plaintext email address to Anthropic (`apps/api/src/lib/daily-digest/analyze.ts:52,208-216`), and `POST /v1/suggest` sends catalogue search queries to Anthropic (`apps/api/src/lib/search/smart.ts:89-115,191-195`). Those signup emails are also persisted indefinitely in `digest_snapshots.data` with no retention purge and no erasure on `DELETE /v1/auth/me`.
2. **Browserless processing region is US East, not EU, and Serper.dev / Resend scopes are misstated.** Privacy §4 lists Browserless.io as **EU**, whereas production runs self-hosted Chromium on **Railway US East (Virginia)** and its documented cloud fallback is **US West (San Francisco)** (`apps/api/railway-config.md:21,134,160-165`; `config/env-manifest.yaml:270-281`). Privacy §4 also says Serper.dev is only an adverse-media fallback (it is the primary upstream for 7 active search tools) and Resend receives "Account email address only" (it receives plaintext API keys, GDPR Art. 22 dispute PII, signup email lists, and Stripe dispute details).
3. **Retention and erasure claims diverge from code in both directions.** Privacy §6 states customer inputs are kept for 3 years (configurable up to 7 years), when code actually redacts them at **90 days** (`apps/api/src/lib/data-retention.ts:70,499-525`) and implements **no** configurable 7-year retention, **no** 7-year account purge, **no** 24-month marketing purge, and **no** retention limit on `dispute_requests`, `digest_snapshots`, `batch_orders`, or `x402_*` payer-address tables. Meanwhile, server log shipping uses Better Stack's **3-day** free tier, not 90 days.
4. **Terms §4 billing/closure clauses contradict auto top-up and account-closure code.** Declined auto top-up charges and `PUT /v1/wallet/auto-topup` (`enabled: false`) do **not** remove the saved card; `DELETE /v1/auth/me` immediately forfeits the remaining balance ("refund-on-delete is out of scope") with no 60-day refund flow; and no web dashboard exists for self-serve account closure.
5. **Unlisted sub-processors and data recipients.** Website analytics (**Umami Cloud**), website hosting (**Cloudflare Pages**), optional founder-alert routing (**GitHub Issues**), bulk EU director caches (`ee_directors`, `cy_directors` in US East), and ~20 commercial/aggregator APIs receiving customer inputs (including **eSortcode**, which receives UK bank account holder names, sort codes, and account numbers) are missing from Privacy §4's sub-processor table — and the per-call `provenance.upstream_vendor` carve-out is omitted from `/v1/audit/:id` and absent from most capabilities.

---

## Findings (Ranked Most Serious First)

### 1. [CRITICAL] Anthropic receives plaintext customer signup emails daily and `/v1/suggest` search queries — contradicting Privacy §4

- **Legal claim:** `apps/web/src/pages/privacy.astro:156-160` lists Anthropic's data shared as:  
  > `Capability input + output for ai_generated / mixed transparency-tagged calls only`
- **What the code does:**
  1. **Plaintext signup emails sent to Anthropic daily:** `apps/api/src/lib/daily-digest/fetch-platform.ts:114-116,173` fetches all external email addresses that signed up in the last 24 hours (`pa.signups.emails`). `apps/api/src/lib/daily-digest/analyze.ts:52` interpolates them verbatim into the prompt (`- New signups: ... — ${pa.signups.emails.join(", ")}`) and sends that prompt to Anthropic's Messages API at `apps/api/src/lib/daily-digest/analyze.ts:208-216`.
  2. **Public/customer search queries sent to Anthropic:** `apps/api/src/routes/suggest.ts:115` invokes `suggest()`, which calls `apps/api/src/lib/search/smart.ts:89-115,191-195` (`client.messages.create`) with the caller's raw `query` string — regardless of whether the caller ever invokes an `ai_generated` or `mixed` capability.
  3. **Compound retention/erasure failure on signup emails:** `apps/api/src/jobs/daily-digest.ts:44` calls `saveSnapshot(data)` (`apps/api/src/lib/daily-digest/snapshots.ts:28-41`), storing the full `DigestData` JSON — including `platformActivity.signups.emails` — into `digest_snapshots.data` (`apps/api/src/db/schema.ts:1319-1326`). Neither `data-retention.ts` nor `db-retention.ts` prunes `digest_snapshots`, and `apps/api/src/lib/account-closure.ts` never scrubs it on `DELETE /v1/auth/me`.
- **Impact:** Direct GDPR Art. 13/14 transparency breach (unauthorised third-party transfer of account emails to a US LLM processor outside the disclosed scope) plus a permanent Art. 17 erasure leak in `digest_snapshots`.

---

### 2. [CRITICAL] Browserless region stated as "EU" while production runs self-hosted Chromium in Railway US East (and fallback is US West / SFO)

- **Legal claim:** `apps/web/src/pages/privacy.astro:161-166`:  
  > `Browserless.io | Headless-browser rendering for scrape-tier capabilities | EU | URL + capability input for browserless-tagged calls only`  
  (Also repeated in `docs/dpia/company-enrich.md:29`: `Browserless (EU region; see Privacy §4)`.)
- **What the code and config do:**
  1. Production does **not** use Browserless.io EU. `apps/api/railway-config.md:21,54,134` and `config/env-manifest.yaml:270-281` document that production runs a self-hosted `browserless/chrome:1.61.1-chrome-stable` container inside the same **Railway US East (Virginia)** project at `BROWSERLESS_URL=http://chromium.railway.internal:8080`.
  2. The documented cloud fallback (`apps/api/railway-config.md:160-161`) is `https://production-sfo.browserless.io/chromium` — **San Francisco (US)**, not EU.
  3. There is no `browserless` tag on capabilities; 20 active capability executors invoke `fetchRenderedHtml` / `fetchPage` / `fetchCompanyPage` / `BROWSERLESS_URL` (via `apps/api/src/capabilities/lib/web-provider.ts:459-466,684-701`), many as a Tier-3 fallback after plain HTTP fetch (`apps/api/src/lib/dependency-manifest.ts:146-165`).
- **Impact:** Tells EU/UK customers and DPIA readers that headless-browser scraping stays in the EU when it actually runs in the US (Virginia, or SFO on fallback).

---

### 3. [CRITICAL] Customer-input retention stated as 3 years (configurable up to 7 years), while code redacts at 90 days and has no per-customer retention configuration

- **Legal claim:** `apps/web/src/pages/privacy.astro:248-257`:  
  > **Audit records:** 3 years by default (Colorado AI Act SB 24-205 minimum); configurable up to 7 years for customers with longer regulatory record-keeping obligations.  
  > **Customer-input:** stored alongside the audit record under Art. 30 (records of processing) **for the same period as the audit itself**; redacted in place when retention expires so the audit-chain integrity hash remains verifiable.
- **What the code does:**
  1. **90-day content redaction, not 3 years:** `apps/api/src/lib/data-retention.ts:70,499-525,615-617` runs `purgeCustomerContent()` daily (scheduled via `apps/api/src/jobs/test-scheduler.ts:162,727-731`), redacting `input`, `output`, `error`, `audit_trail`, `provenance`, and `idempotency_key` (`apps/api/src/lib/customer-content.ts:40-71`) on **every** transaction at **90 days** (`PII_RETENTION_DAYS = 90`), not 1,095 days. Async `job_files` and `job_callbacks` are likewise purged at 90 days (`apps/api/src/jobs/async-jobs.ts:24,73-101`).
  2. **Internal self-contradiction already noted in code:** `apps/api/src/lib/platform-facts.ts:96-109` explicitly warns that *"Claiming only the 1095 figure would tell a data subject we keep their data three times longer than we do."* Strale's own `/security` page (`apps/web/src/pages/security.astro:124-137` + `apps/web/src/content/retention.ts:1-6`) reports the true 90-day / 1,095-day split, directly contradicting `/privacy`.
  3. **No configurable retention up to 7 years:** `TRANSACTION_RETENTION_DAYS = 1095` (`apps/api/src/lib/data-retention.ts:44`) is hardcoded globally in `cleanupOldTestData()` (`apps/api/src/lib/data-retention.ts:601-610`). There is no per-user or per-organisation retention column anywhere in `apps/api/src/db/schema.ts`, despite `privacy.astro:249-251` and `docs/dpia/sanctions-and-pep-check.md:73-75` advertising "account-level controls ... configurable up to 7 years".
- **Impact:** Misstates actual data-retention periods by 12x (90 days vs. 3 years) and advertises a configurable 7-year compliance control that does not exist in code.

---

### 4. [CRITICAL] Serper.dev disclosed only as "Adverse-media fallback ... only when Dilisense unavailable", while it is the primary upstream for 7 active capabilities

- **Legal claim:** `apps/web/src/pages/privacy.astro:174-178`:  
  > `Serper.dev | Adverse-media fallback (Google Search wrapper) | US | Entity name; only when Dilisense unavailable`
- **What the code does:**
  - While `adverse-media-check` does use Serper as a fallback when Dilisense is unavailable (`apps/api/src/capabilities/adverse-media-check.ts:305-327`), Serper is the **primary** upstream vendor for **7 other active capabilities** (`apps/api/src/lib/dependency-manifest.ts:240-245`):
    - `google-search` (`apps/api/src/capabilities/google-search.ts:46`)
    - `google-news-search` (`apps/api/src/capabilities/google-news-search.ts:77`)
    - `serp-analyze` (`apps/api/src/capabilities/serp-analyze.ts:37`)
    - `serp-related-questions` (`apps/api/src/capabilities/serp-related-questions.ts:48`)
    - `keyword-rank-check` (`apps/api/src/capabilities/keyword-rank-check.ts:103`)
    - `brand-mention-search` (`apps/api/src/capabilities/brand-mention-search.ts:41`)
    - `backlink-check` (`apps/api/src/capabilities/backlink-check.ts:67`)
  - All 7 send arbitrary customer search queries, brand/person names, or domains directly to `https://google.serper.dev` on every call — regardless of Dilisense availability.
- **Impact:** Materially understates what customer inputs are transmitted to a US search-wrapper sub-processor.

---

### 5. [CRITICAL] Resend disclosed as receiving "Account email address only", while code sends plaintext API keys, GDPR Art. 22 dispute PII, signup lists, and payment dispute details

- **Legal claim:** `apps/web/src/pages/privacy.astro:180-184`:  
  > `Resend | Transactional email (signup, alerts) | US, EU regional | Account email address only`
- **What the code does:**
  1. **Plaintext API keys & recovery codes:** `apps/api/src/lib/welcome-email.ts:140-142,216,254-261` emails the live plaintext `apiKey` via Resend on every signup; `apps/api/src/lib/welcome-email.ts:58,82-89` emails single-use key-recovery tokens.
  2. **GDPR Art. 22(3) dispute PII:** `apps/api/src/routes/dispute.ts:235-258` calls `sendAlert({ audience: "founder", ... })`, which sends the data subject's `contactEmail`, `userId`, `transactionId`, `affectedField`, and the entire free-text `reason` (up to 4,000 characters, `dispute.ts:39`) through Resend (`apps/api/src/lib/alerting.ts:184-189,300-303`).
  3. **Daily signup email lists:** `apps/api/src/lib/daily-digest/render-email.ts:147` and `apps/api/src/lib/daily-digest/send.ts:19-30` send all new external customer email addresses in the daily digest body via Resend.
  4. **Stripe dispute/refund/closure alerts:** `apps/api/src/routes/webhook.ts:217-238,346-358,370-381` and `apps/api/src/lib/close-account.ts:164-170` email `userId`, Stripe session/charge/dispute IDs, and refund/forfeit details via Resend.
  5. **Low/zero-balance conversion emails:** `apps/api/src/lib/conversion-emails.ts:112-113,165-166` emails customer balance amounts and account addresses via Resend.
- **Impact:** Understates sensitive personal and credential data transmitted to Resend (especially Art. 22 dispute submissions containing special-category/adverse-media context and live bearer credentials).

---

### 6. [CRITICAL] Unnamed infrastructure sub-processors (Umami Cloud, Cloudflare Pages, GitHub Alert Bus) and undisclosed bulk EU director databases

- **Legal claim:** `apps/web/src/pages/privacy.astro:40-73,119-198` (sub-processor table "last reviewed 30 April 2026") lists 10 infrastructure/shared vendors and states Strale processes only Account & billing, Usage, and Customer-input data.
- **What the code does:**
  1. **Umami Cloud (omitted):** Every live website page injects `https://cloud.umami.is/script.js` with `UMAMI_WEBSITE_ID` (`apps/web/src/lib/analytics.ts:8-9,28`; `apps/web/src/layouts/Base.astro:56,77`; `apps/web/src/scripts/analytics.ts:43-57`). Although cookieless and configured with `excludeSearch=true` / `excludeHash=true`, Umami Cloud receives visitor IP/user-agent/page URLs and custom events (`tool_run_*`, `signup_*`) and is **not** named as a sub-processor.
  2. **Cloudflare Pages (omitted):** `strale.io` — including `/signup`, `/topup`, and `/audit` — is deployed to and served through Cloudflare Pages (`.github/workflows/web-daily-rebuild.yml:5-41`; `apps/api/src/lib/daily-digest/analyze.ts:49`; `apps/web/src/lib/analytics.ts:21`). Cloudflare terminates TLS and sees visitor IP/request headers for all web traffic, but is **not** named as a sub-processor.
  3. **GitHub Issues as Alert Bus (omitted):** `apps/api/src/lib/alerting.ts:300-306` routes operational warnings/criticals — and copies `audience: "founder"` alerts in the background (`deliverToBusInBackground`, line 301) — to `https://api.github.com/repos/${cfg.repo}/issues/${issue}/comments` (`apps/api/src/lib/alert-bus.ts:48,156-160`) whenever `BUS_GITHUB_TOKEN` and `BUS_REPO` are set. Founder alerts include GDPR Art. 22 dispute PII (`dispute.ts:235-258`) and Stripe dispute/refund user IDs (`webhook.ts:346-358`). GitHub is **not** named as a sub-processor. *(Per `config/env-manifest.yaml:288-299`, these env vars were unset as of 2026-10-29; if enabled in production, GitHub immediately becomes a sub-processor for dispute/billing PII.)*
  4. **Outbound `WEBHOOK_URL` (omitted, dormant):** `apps/api/src/routes/auth.ts:154-166,603-612` sends plaintext `user.email` to `process.env.WEBHOOK_URL` (`apps/api/src/lib/webhook.ts:8,26`). Unset in production per `config/env-manifest.yaml:1388-1390`, but undocumented if turned on.
  5. **Undisclosed bulk EU natural-person director caches in US East:** `apps/api/src/db/schema.ts:1328-1409` defines `ee_directors` (Estonian natural-person directors: `first_name`, `last_name`, `isikukood_hash`, `address_text`, `start_date`, `end_date`) and `cy_directors` (Cyprus directors: `person_or_organisation_name`, `official_position`), populated via recurring bulk ingests (`apps/api/src/jobs/ingest-ee-directors.ts`, `apps/api/src/jobs/ingest-cy-directors.ts`) into Railway US East Postgres. Storing bulk EU public-registry personal data makes Strale an **independent controller** subject to GDPR Art. 14 transparency obligations, which `privacy.astro:40-73` never discloses.

---

### 7. [HIGH] Terms §4 promises saved card is removed on decline and when switching auto top-up off — code keeps the card in both cases

- **Legal claim:** `apps/web/src/pages/terms.astro:115-118`:  
  > "You can change or switch off auto top-up at any time; **switching it off removes the saved card**. **If a charge is declined**, or you dispute a card payment to us, **auto top-up switches itself off and the saved card is removed**."
- **What the code does:**
  1. **Card NOT removed on decline:** In `apps/api/src/lib/auto-topup.ts:325-328,350-354,491-512`, when a card charge fails or is declined, `switchOff()` sets `enabled: false, lastStatus: "failed", lastError: reason` — it does **not** null `stripePaymentMethodId` / `cardBrand` / `cardLast4` and does **not** detach the payment method at Stripe. (Line 176 explicitly relies on the card still being saved: `// Turning it back on after a decline starts clean.`)
  2. **Card NOT removed when switching off via `PUT /v1/wallet/auto-topup`:** `apps/api/src/routes/wallet.ts:169-191` lets a caller pass `{ enabled: false }`, calling `updateAutoTopUp()` (`apps/api/src/lib/auto-topup.ts:165-183`), which sets `enabled: false` while **retaining** the saved card in Postgres and Stripe. Only `DELETE /v1/wallet/auto-topup` (`apps/api/src/routes/wallet.ts:194-206`, used by the web UI at `apps/web/src/scripts/topup.ts:241`) removes and detaches the card.
  3. **Undisclosed refund behaviour:** On a Stripe refund (`apps/api/src/lib/stripe-dispute.ts:314-317`; `apps/api/src/lib/auto-topup.ts:191-198`), `pauseAutoTopUp()` switches auto top-up off while keeping the card saved (consistent with avoiding an immediate re-charge, though not disclosed in Terms §4).
- **Impact:** Direct breach of a freshly approved (2026-12-20) payment-method representation in Terms §4.

---

### 8. [HIGH] Terms §4 promises a 60-day account-closure refund (and §10 promises dashboard closure), while `DELETE /v1/auth/me` immediately forfeits the balance and no dashboard exists

- **Legal claim:**
  - `apps/web/src/pages/terms.astro:133-139`: *"If you close your account, unused wallet balance is refundable on request within 60 days of closure. After 60 days the unused balance is forfeit. The refundable amount is your unused balance minus any top-up bonus credit you received, and never less than zero."*
  - `apps/web/src/pages/terms.astro:287-288`: *"You may close your account at any time from your dashboard or by emailing us."*
- **What the code does:**
  1. **Immediate forfeit on closure:** `apps/api/src/lib/close-account.ts:95-109` calls `walletService.forfeitOnClosure(tx, { userId, description: "Balance forfeited on account closure (Art. 17 erasure)" })`, immediately zeroing the wallet. Its own comment (lines 95-96) states: *"Forfeit whatever remains — refund-on-delete is out of scope (it would need a Stripe payout flow) and is documented in the response."* The closure response returns `wallet_status: "balance_zeroed"` (`close-account.ts:226`) and makes **no** mention of the 60-day refund right or bonus-adjusted refundable amount. There is no code anywhere in `apps/api/src/` to compute or process a post-closure refund minus top-up bonuses (if handled manually, the `closure_forfeit` ledger entry preserves the forfeited cents, though the customer's email is already overwritten with `redacted-<uuid>@deleted.local`).
  2. **No dashboard exists:** `apps/web/src/pages/` contains no account dashboard and no UI to close an account — only `/signup`, `/topup`, `/audit`, docs, and catalogue pages. Self-serve closure is API-only (`DELETE /v1/auth/me`).
- **Impact:** Customers closing via `DELETE /v1/auth/me` see their balance recorded as immediately forfeited, contradicting Terms §4's 60-day refund right, and non-API users cannot find the promised dashboard closure control.

---

### 9. [HIGH] Activation drip emails run without consent or unsubscribe mechanism — and send closed accounts' `redacted-<uuid>@deleted.local` addresses to Resend

- **Legal claim:**
  - `apps/web/src/pages/privacy.astro:95-96`: *"Consent (Art. 6(1)(a) GDPR): for marketing emails, withdrawable at any time."*
  - `apps/web/src/pages/privacy.astro:278-279`: *"Marketing data: until consent is withdrawn or 24 months of inactivity."*
- **What the code does:**
  1. **No consent check or opt-out:** `apps/api/src/jobs/activation-drip.ts:54-104` and `apps/api/src/lib/activation-emails.ts:58-202` send promotional/activation nudges (Day-2 nudge, Day-5 "Free tools to try", and post-first-call cross-sell suggestions) to every signed-up user. The `users` table (`apps/api/src/db/schema.ts:34-68`) has **no** marketing-consent column, **no** unsubscribe endpoint, and **no** unsubscribe link in any email template.
  2. **Emails closed accounts:** Neither query in `apps/api/src/jobs/activation-drip.ts:54-63,81-90` filters `isNull(users.deletedAt)`. When a user closes their account before making an API call, `account-closure.ts:397-401` overwrites `users.email` with `redacted-${userId}@deleted.local`. `apps/api/src/lib/activation-emails.ts:22` only skips `@strale.io`, `@strale.internal`, and `@example.com` — **not** `@deleted.local` — so the drip job attempts to send Day-2 and Day-5 emails to `redacted-<uuid>@deleted.local` through Resend!
- **Impact:** Promotional emails lack GDPR Art. 6(1)(a) consent / withdrawal mechanics (or clear Art. 6(1)(f) disclosure) and leak erased users' UUIDs to Resend on bounce attempts.

---

### 10. [HIGH] Erasure gaps in `DELETE /v1/transactions/{id}` and `DELETE /v1/auth/me` vs. Privacy §8

- **Legal claim:** `apps/web/src/pages/privacy.astro:352-370`:  
  > `DELETE /v1/auth/me` for full-account erasure ... `DELETE /v1/transactions/{id}` for transaction-level erasure. ... everything you sent and everything derived from it is cleared from your transaction rows by the request itself — the request payload, the response, failure messages, the audit body, upstream source records and your idempotency keys.
- **What the code misses:**
  1. **`DELETE /v1/transactions/:id` (`apps/api/src/routes/transactions.ts:390-409`)**:
     - Does **not** clear `transactions.clientMeta` (which stores referer, user-agent, day-salted IP HMAC, MCP client info — cleared by `account-closure.ts:432-437` on full closure, but omitted on single-transaction erasure).
     - Does **not** delete `job_files` or `job_callbacks` synchronously in the transaction. Deletion is deferred to the 60s background job `apps/api/src/jobs/async-jobs.ts:73-101`, where `purgeSettledCallbacks()` (lines 93-97) only deletes callbacks in state `'delivered'` or `'failed'` — leaving a `'pending'` callback URL on a deleted transaction until 90 days!
  2. **`DELETE /v1/auth/me` (`apps/api/src/lib/account-closure.ts`)**:
     - Leaves `batch_orders.idempotency_key` untouched (`account-closure.ts:293-300`; `schema.ts:1532`), even though `apps/api/src/lib/customer-content.ts:67-69` classifies caller-chosen idempotency keys as customer content.
     - Clears `dispute_requests.user_id` and `contact_email` (`account-closure.ts:449-452`), but leaves `dispute_requests.reason` (up to 4,000 chars of free-text personal data) intact.
     - Leaves plaintext signup emails archived in `digest_snapshots.data` (`apps/api/src/lib/daily-digest/snapshots.ts:32-41`) intact forever.

---

### 11. [HIGH] Multiple Privacy §6 retention limits have no enforcement code or contradict actual windows

| Privacy §6 statement (`privacy.astro`) | Actual code behaviour | Status |
|---|---|---|
| **Server & security logs: 90 days** (`privacy.astro:275`) | Better Stack log sink is on free tier with **3-day** retention (`apps/api/src/lib/platform-facts.ts:84-85`; `config/env-manifest.yaml:226`). Railway stdout retention is platform-controlled and not configured to 90 days in repo. | **Contradicts** (3 days, not 90) |
| **Account data: lifetime of account plus 7 years** (`privacy.astro:244-245`) | No purge job exists anywhere in `data-retention.ts` or `db-retention.ts` for closed `users`, `wallets`, `wallet_transactions`, `api_keys`, `oauth_grants`, `oauth_tokens`, or `batch_orders`. Retained indefinitely. | **Not enforced** |
| **Marketing data: until consent is withdrawn or 24 months of inactivity** (`privacy.astro:278-279`) | No marketing-data table, consent flag, or 24-month purge exists in code. | **Not enforced** |
| **Customer-input: same period as audit (3–7 years)** (`privacy.astro:254-257`) | Redacted at **90 days** (`apps/api/src/lib/data-retention.ts:70,499-525`); no 7-year option. | **Contradicts** (see Finding 3) |
| **Undisclosed PII-bearing tables with NO retention rule** | `dispute_requests` (anonymous data-subject `contact_email` + `reason`, `schema.ts:677-695`), `digest_snapshots` (plaintext signup emails, `schema.ts:1319-1326`), `x402_settlement_intents` & `x402_orphan_settlements` (raw `payer_address`, `schema.ts:703-757`), `batch_orders` (`idempotency_key`, `schema.ts:1525-1547`) have **no** retention purge in `data-retention.ts` or `db-retention.ts`. | **Undisclosed indefinite retention** |

---

### 12. [HIGH] Commercial third-party APIs receiving customer inputs (including UK bank details & street addresses) are omitted from Privacy §4, and the per-call `provenance.upstream_vendor` carve-out is incomplete

- **Legal claim:** `apps/web/src/pages/privacy.astro:126-208` names 10 infrastructure/shared vendors (last reviewed `30 April 2026`) and relies on:  
  > *"Country-registry, vendor-API, and other upstream data sources for individual capabilities are documented per-call in the audit record's `data_source` and `provenance.upstream_vendor` fields."*
- **What the code does:**
  1. **Sensitive commercial vendors missing from Privacy §4's table** (even ones listed on Strale's own `/security` page via `STATIC_FACTS.vendors` at `apps/api/src/lib/platform-facts.ts:55-74`):
     - **eSortcode** (`https://wsp.esortcode.com/uk/v1/cop`, `apps/api/src/capabilities/uk-cop-check.ts:35,84-88,115`, `ESORTCODE_API_KEY` set in Railway per `config/env-manifest.yaml:537-545`) — receives **UK bank account holder names, sort codes, and account numbers**.
     - **Cobalt Intelligence** (`https://apigateway.cobaltintelligence.com`, `apps/api/src/capabilities/us-company-data-cobalt.ts:29`; listed in `STATIC_FACTS.vendors` on `/security`, missing on `/privacy`).
     - **EINsearch / Liberty Data** (`https://einsearch.com/api/v1/search`, `apps/api/src/capabilities/us-ein-match.ts:111`; listed in `STATIC_FACTS.vendors` on `/security`, missing on `/privacy`).
     - **OpenRegister** (`https://api.openregister.de`, `apps/api/src/capabilities/german-company-data.ts:22,147,284`, `OPENREGISTER_API_KEY` set in Railway).
     - **CBE API** (`https://cbeapi.be/api/v1/company/...`, `apps/api/src/capabilities/belgian-company-data.ts:78-79`, `CBEAPI_KEY` set in Railway).
     - **Alchemy** (`https://eth-mainnet.g.alchemy.com/v2/...`, `apps/api/src/lib/eth-rpc-endpoints.ts:37`, `ALCHEMY_API_KEY` set in Railway) — receives customer-queried ENS names and EVM wallet addresses across 6 active capabilities (`ens-resolve`, `ens-reverse-lookup`, `gas-price-check`, `wallet-age-check`, `wallet-balance-lookup`, `wallet-transactions-lookup`).
     - **Google PageSpeed Insights** (`https://www.googleapis.com/pagespeedonline/v5/runPagespeed`, `apps/api/src/capabilities/page-speed-test.ts:46`, `PAGESPEED_API_KEY` set in Railway) — receives customer-submitted URLs.
     - **OpenStreetMap Nominatim** (`https://nominatim.openstreetmap.org/search`, `apps/api/src/capabilities/address-geocode.ts:112`, `address-validate.ts:77`) — receives **personal street addresses**.
     - Plus additional third-party commercial/aggregator APIs in active capabilities (see full inventory table below): **sec-api.io**, **OpenMercantil.es**, **cvrapi.dk**, **ReceitaWS**, **FindThatCharity**, **Have I Been Pwned**, **Spamhaus**, **SSLMate (CertSpotter)**, **Algolia (HN)**, **Yahoo Finance**, and **Openapi.com** (9 EU company-data capabilities, currently disabled by `OPENAPI_ENABLED !== "true"` at `apps/api/src/capabilities/lib/openapi-resolver.ts:582`).
  2. **The `provenance.upstream_vendor` carve-out does not hold on `/v1/audit/:id` or for most capabilities:**
     - `apps/api/src/routes/audit.ts:320-323` explicitly drops `provenance` (`void provenance;`) when composing `GET /v1/audit/:transactionId`, so the shareable audit record never displays `provenance.upstream_vendor` at all! (`provenance` is only returned on `POST /v1/do` and `GET /v1/transactions/:id`.)
     - Across 329 active capabilities, only **85** declare `upstream_vendor` in their manifest `data_access` block (244 omit it — including 125 `computed`, 52 `customer_directed_fetch`, and many `direct_api` / `primary_source` tools).
  3. **Contractual-binding caveat on Dilisense:** `privacy.astro:117-119` states *"Each recipient is bound by an appropriate contract (data processing agreement, standard contractual clauses, or independent-controller terms)."* However, `docs/dpia/sanctions-and-pep-check.md:6` records a 2026-10-24 correction noting that as of 2026-04-29 Strale had no signed reseller service agreement with Dilisense (using starter tier informally), and `config/vendors.yaml` marks `verification.terms.status: unknown` and `authorization.status: unknown` for Dilisense (`vendors.yaml:264-274`), OpenRegister (`286-296`), eSortcode (`329-339`), Cobalt Intelligence (`350-360`), and most other active vendors. *(See Caveats: actual signed DPAs outside the repo could not be verified.)*

---

### 13. [MEDIUM] Privacy §7.5 claims "every audit response carries `gdpr.art_22_classification` ... and a `dispute_endpoint` URL", but inline `POST /v1/do` and `GET /v1/transactions/:id` audit trails omit both

- **Legal claim:** `apps/web/src/pages/privacy.astro:303-310`:  
  > *"every audit response carries a `gdpr.art_22_classification` field (one of `data_lookup`, `screening_signal`, or `risk_synthesis`) plus a plain-language disclosure of what that classification means and a `dispute_endpoint` URL."*
- **What the code does:**
  - Only `GET /v1/audit/:transactionId` (`apps/api/src/routes/audit.ts:366-409`) emits `gdpr.art_22_classification`, `art_22_disclosure`, and `dispute_endpoint`.
  - The inline `audit_trail` returned by `POST /v1/do` and `GET /v1/transactions/:id` (`apps/api/src/lib/do/audit.ts:162-233`, `buildFullAudit`, and `267-349`, `buildFailureAudit`) emits **neither** `gdpr.art_22_classification` **nor** `dispute_endpoint`.

---

### 14. [MEDIUM] Terms §7 promises serving cached results when an upstream source is unavailable — only implemented for `vat-validate`

- **Legal claim:** `apps/web/src/pages/terms.astro:209-210`:  
  > *"When an upstream source is unavailable, we serve cached results where we have them and return a structured error otherwise."*
- **What the code does:**
  - Only `vat-validate` implements stale-cache fallback on upstream unavailability (`apps/api/src/capabilities/lib/vat-providers/types.ts:6`, `vies.ts:7`, `uid-ch.ts:7`).
  - General web-scraping capabilities (`apps/api/src/capabilities/lib/web-provider.ts:246-254,514-525`) delete expired cache entries immediately on read and do **not** fall back to stale cache when an upstream target fails. Compliance/screening and registry capabilities do not serve stale cached answers on upstream outage either. *(The other stale-cache fallbacks in `routes/ai-catalog.ts:83`, `routes/llms-txt.ts:179`, and `routes/platform-facts.ts:69` apply to catalogue metadata, not capability execution.)*

---

### 15. [MEDIUM] Terms §4 "Failed calls are not charged" omits partial-failure billing on bundled Solutions

- **Legal claim:** `apps/web/src/pages/terms.astro:122-124`:  
  > *"Failed calls are not charged. If a capability execution fails on our side or returns a structured error before the upstream call succeeds, no fee is debited."*
- **What the code does:**
  - Verified true for single-capability calls on `/v1/do` (wallet holds release on failure) and `/x402/*` (verify → execute → settle order, `apps/api/src/routes/x402-gateway-v2.ts:700-701,737`).
  - **Undisclosed exception for Solutions:** `apps/api/src/routes/solution-execute.ts:13` states: *"Full failure refunds the wallet. Partial success does NOT refund."* When one or more steps in a multi-step solution fail while at least one succeeds (and no gate trips), the full bundle price is still charged — not disclosed in Terms §4.

---

### 16. [MEDIUM] Terms §8 references `decision-readiness` objects that only exist on a disabled endpoint (503 by default)

- **Legal claim:** `apps/web/src/pages/terms.astro:231-234`:  
  > *"Where a capability returns an explicit `decision-readiness` object, you should consult that object before treating a response as actionable."*
- **What the code does:**
  - No active `/v1/do` capability returns a `decision-readiness` object. The only `decision-readiness` logic in the codebase is in `apps/api/src/web3-assurance/verdict.ts:2`, which sits behind `POST /v1/web3-assurance` — disabled (returns HTTP 503) unless `WEB3_ASSURANCE_ENABLED` is explicitly set (`config/env-manifest.yaml:1373-1381`).

---

### 17. [LOW] Cookies, browser storage, logging edge cases, and contact-email / entity-name drift

1. **Undisclosed essential cookie & `sessionStorage`:**
   - `apps/web/src/pages/privacy.astro:62` mentions *"minimal cookieless website analytics"* and has no cookies/storage section.
   - `apps/web/src` sets **zero cookies** and **zero `localStorage`**, and uses `sessionStorage` (`strale_topup_api_key`) only on `/topup` (`apps/web/src/scripts/topup.ts:271,288,402`).
   - `api.strale.io` sets one strictly necessary `HttpOnly; Secure; SameSite=Strict` CSRF cookie `__Host-strale-oauth-csrf` on `GET/POST /oauth/authorize` (`apps/api/src/routes/oauth.ts:64,180-182`). Strictly necessary security cookies are ePrivacy-exempt, but should be noted for completeness.
2. **Logging redaction edge cases (`privacy.astro:189` — "Application logs (PII redacted at source)"):**
   - Pino redaction (`apps/api/src/lib/log.ts:19-90`) is well-implemented for structured sensitive keys (`authorization`, `api_key`, `token`, `email`, `to`, `input`, `body`, `payload`, `card`, etc.) and regex-scrubs bearer tokens, Strale/Stripe keys, JWTs, secret query params, and email addresses inside strings. Request logs (`apps/api/src/middleware/request-context.ts:34-51`) omit raw client IPs.
   - **Gaps:** (a) `apps/api/src/app.ts:210` falls back to `console.error("[unhandled]", JSON.stringify(logCtx))` if `reqLog` is absent, bypassing pino redaction (`log.ts:11-12` notes `console.*` never passes through pino, though it still goes to Railway stdout); (b) `log.ts:31-37` does not scrub non-email PII (person names, IBANs, VAT/tax IDs, raw IPs) if an upstream or validation `err.message` echoes them into `logError` (`app.ts:201`, `log.ts:129`).
3. **Raw IP vs. hashed IP wording (`privacy.astro:59`):**
   - `privacy.astro:59` says Strale stores *"request metadata (timestamp, IP, capability, response status, latency)"*. In code, persisted IPs are always hashed (16-char truncated SHA-256 via `apps/api/src/lib/middleware.ts:145-146`, or daily-salted HMAC in `discovery_hits`/`client_meta`); raw IPs are held only transiently in process memory for rate limiting (`lib/rate-limit.ts`, `lib/search/smart.ts:141,178`).
4. **Card metadata (`privacy.astro:54-55`):**
   - `privacy.astro:54-55` states *"Card and bank details are handled by our payment processor — we do not see or store them."* PCI card numbers/CVCs are indeed never stored, though `auto_topup_settings` stores `card_brand` and `card_last4` (`apps/api/src/db/schema.ts:165-166`).
5. **Contact email & controller-name drift:**
   - `privacy.astro:13,34` and `terms.astro:19,33` name **Moonlighter AB** and **`compliance@strale.io`**.
   - `apps/api/src/lib/platform-facts.ts:123-127`, `apps/web/src/pages/security.astro:25,252`, `apps/api/src/lib/close-account.ts:83,227`, `apps/api/src/routes/dispute.ts:272`, and `apps/api/src/routes/auth.ts:419` output **`Strale`** and **`petter@strale.io`**.

---

## Complete Verification Matrix: Concrete Claims in Privacy & Terms

| Source | Concrete Claim | Code Status | Key Code Evidence |
|---|---|---|---|
| `privacy.astro:34-35` | Operated by Moonlighter AB (Sweden, 559395-7979) | **Partial drift** (`platform-facts` says `"Strale"`) | `apps/api/src/lib/platform-facts.ts:123-127` |
| `privacy.astro:53-54` | API keys stored hashed | **Matches** (SHA-256) | `apps/api/src/lib/auth.ts`; `apps/api/src/db/schema.ts:38,74` |
| `privacy.astro:54-55` | Card/bank details handled by payment processor, not stored | **Mostly matches** (`card_brand`/`card_last4` saved for auto top-up) | `apps/api/src/db/schema.ts:165-166` |
| `privacy.astro:55-56` | On-chain x402 wallet addresses public by design | **Matches** (stored in `audit_trail`, `x402_settlement_intents`, `x402_orphan_settlements`) | `apps/api/src/db/schema.ts:620-626,730` |
| `privacy.astro:59-62` | Usage metadata: IP, audit SHA-256 input hash, schema validation, transparency markers, cookieless analytics | **Mostly matches** (IPs hashed at rest; Umami is cookieless but unnamed as sub-processor) | `apps/api/src/lib/do/audit.ts:27-30,40-55,181-185`; `apps/web/src/lib/analytics.ts:5-29` |
| `privacy.astro:70-71` | Customer-input processed only to execute capability; not used to train models or sold | **Matches in code** (no training/resale path found; provider training terms depend on vendor contracts) | `apps/api/src/routes/do.ts`; `apps/api/src/capabilities/*` |
| `privacy.astro:95-96` | Consent (Art. 6(1)(a)) for marketing emails, withdrawable anytime | **Contradicts** (drip emails sent without consent/unsubscribe) | `apps/api/src/jobs/activation-drip.ts:54-104`; `apps/api/src/lib/activation-emails.ts:58-202` |
| `privacy.astro:138-141` | Railway: US East (Virginia), app hosting + Postgres | **Matches** | `apps/api/src/lib/processing-location.ts:14,34-68`; `apps/api/railway-config.md:11-28,215-224` |
| `privacy.astro:144-147` | Stripe: wallet top-ups (no Connect), US/EU | **Matches** | `apps/api/src/routes/wallet.ts:97-132`; `apps/api/src/routes/webhook.ts:95-385` |
| `privacy.astro:150-153` | Coinbase x402 facilitator: USDC on Base, US | **Matches** | `apps/api/src/routes/x402-gateway-v2.ts`; `config/env-manifest.yaml:319-338` |
| `privacy.astro:156-160` | Anthropic: capability input/output for `ai_generated`/`mixed` only | **Contradicts** (also receives daily signup emails & `/v1/suggest` queries) | `apps/api/src/lib/daily-digest/analyze.ts:52,208-216`; `apps/api/src/lib/search/smart.ts:89-115,191-195` |
| `privacy.astro:162-165` | Browserless.io: EU, browserless-tagged calls only | **Contradicts** (self-hosted on Railway US East; fallback SFO US; no tag) | `apps/api/railway-config.md:21,134,160-165`; `config/env-manifest.yaml:270-281` |
| `privacy.astro:168-171` | Dilisense: Switzerland, screening names + identifiers | **Matches code** (note: `provenance-builder.ts:251` says Frankfurt DE/EU; DPIA notes unsigned reseller contract as of 2026-04-29) | `apps/api/src/capabilities/sanctions-check.ts:16,51`; `docs/dpia/sanctions-and-pep-check.md:6,44` |
| `privacy.astro:174-177` | Serper.dev: adverse-media fallback only when Dilisense unavailable | **Contradicts** (primary upstream for 7 active search capabilities) | `apps/api/src/lib/dependency-manifest.ts:240-245` |
| `privacy.astro:180-183` | Resend: account email address only | **Contradicts** (also plaintext API keys, Art. 22 dispute PII, signup lists, Stripe alerts) | `apps/api/src/lib/welcome-email.ts:142,254`; `apps/api/src/routes/dispute.ts:235-258`; `apps/api/src/lib/daily-digest/render-email.ts:147` |
| `privacy.astro:186-189` | Better Stack: EU, logs (PII redacted at source) | **Mostly matches** (host pattern allows any `*.betterstackdata.com`; pino redacts structured PII; `console.*` bypasses pino) | `apps/api/src/lib/log.ts:19-90`; `apps/api/src/lib/log-sink.ts:25,33-46` |
| `privacy.astro:200-208` | Per-call upstreams in `data_source` and `provenance.upstream_vendor` | **Contradicts / Incomplete** (`/v1/audit/:id` drops `provenance`; only 85/329 active caps set `upstream_vendor`) | `apps/api/src/routes/audit.ts:320-323`; `manifests/*.yaml` |
| `privacy.astro:244-245` | Account data: lifetime + 7 years | **Not enforced** (no 7-year purge job) | `apps/api/src/lib/data-retention.ts`; `apps/api/src/jobs/db-retention.ts` |
| `privacy.astro:248-251` | Audit records: 3 years default, configurable up to 7 years | **Partial contradiction** (3 years enforced via redaction; 7-year config does not exist) | `apps/api/src/lib/data-retention.ts:44,126-188,601-610` |
| `privacy.astro:254-257` | Customer-input: same period as audit (3–7 years), redacted in place | **Contradicts** (actually redacted at **90 days**) | `apps/api/src/lib/data-retention.ts:70,499-525,615-617` |
| `privacy.astro:260-273` | Trial-credit record: SHA-256 email hash retained indefinitely; account link & IP hash cleared on closure | **Matches** | `apps/api/src/db/schema.ts:215-233`; `apps/api/src/lib/account-closure.ts:110-125,420`; `apps/api/src/jobs/db-retention.ts:108-111` |
| `privacy.astro:275` | Server & security logs: 90 days | **Contradicts** (Better Stack free tier is 3 days) | `apps/api/src/lib/platform-facts.ts:84-85`; `config/env-manifest.yaml:226` |
| `privacy.astro:278-279` | Marketing data: until consent withdrawn or 24 months inactivity | **Not enforced** | No code in `apps/api/src/` |
| `privacy.astro:303-310` | Every audit response carries `gdpr.art_22_classification` + `dispute_endpoint` | **Contradicts** (only `GET /v1/audit/:id`, not inline `/v1/do` or `/v1/transactions/:id`) | `apps/api/src/lib/do/audit.ts:162-233`; `apps/api/src/routes/audit.ts:366-409` |
| `privacy.astro:321-338` | 4 published DPIAs on GitHub | **Matches** (all 4 files exist in `docs/dpia/`, though 2 repeat stale EU-Browserless / 7-year-config claims) | `docs/dpia/{sanctions-and-pep-check,adverse-media-check,risk-narrative-generate,company-enrich}.md` |
| `privacy.astro:352-380` | `DELETE /v1/auth/me` and `DELETE /v1/transactions/{id}` erasure | **Partial contradiction** (`batch_orders.idempotency_key`, `dispute_requests.reason`, `digest_snapshots.data` survive `/me`; `clientMeta` and pending `job_callbacks` survive `/:id`) | `apps/api/src/lib/account-closure.ts:293-300,449-452`; `apps/api/src/routes/transactions.ts:390-409` |
| `terms.astro:98-106` | Top-up bonus (€100+ → 10%, €500+ → 15%; taken back on dispute) | **Matches** | `apps/api/src/lib/pricing-constants.ts:10-23`; `apps/api/src/lib/topup-bonus.ts:29-41`; `apps/api/src/lib/stripe-dispute.ts:221-252` |
| `terms.astro:110-118` | Auto top-up (max 3/24h; Stripe emails receipt; switch-off & decline remove saved card) | **Contradicts** (max 3/24h matches; decline and `PUT enabled:false` do **not** remove saved card; `receipt_email` not passed) | `apps/api/src/lib/auto-topup.ts:51,165-183,253-259,325-328,473-490`; `apps/api/src/routes/wallet.ts:169-206` |
| `terms.astro:122-124` | Failed calls not charged | **Partial contradiction** (true for single caps & x402; partial-failure Solutions are charged in full) | `apps/api/src/routes/solution-execute.ts:13`; `apps/api/src/routes/x402-gateway-v2.ts:700-701,737` |
| `terms.astro:127-130` | Refunds & disputes take back credit + bonus up to remaining balance | **Matches** | `apps/api/src/lib/stripe-dispute.ts:115-134,228-265`; `apps/api/src/routes/webhook.ts:317-382` |
| `terms.astro:133-139` | Account closure refund within 60 days minus bonus | **Contradicts** (`DELETE /v1/auth/me` immediately forfeits balance; no refund flow) | `apps/api/src/lib/close-account.ts:95-109,226` |
| `terms.astro:209-210` | Serve cached results when upstream unavailable | **Contradicts** (only `vat-validate` has stale-cache fallback) | `apps/api/src/capabilities/lib/vat-providers/types.ts:6`; `apps/api/src/capabilities/lib/web-provider.ts:246-254` |
| `terms.astro:231-234` | `decision-readiness` object | **Stale / Disabled** (only on `/v1/web3-assurance`, 503 by default) | `apps/api/src/web3-assurance/verdict.ts:2`; `config/env-manifest.yaml:1373-1381` |
| `terms.astro:244-245` | `sanctions-check` returns `is_sanctioned: false` | **Matches** | `apps/api/src/capabilities/sanctions-check.ts:108` |
| `terms.astro:287-288` | Close account from dashboard or by emailing us | **Contradicts** (no dashboard in `apps/web/src/pages/`; API or email only) | `apps/web/src/pages/` |

---

## Inventory of Outside Services Receiving Customer Data Not Named as Sub-Processors

### A. Platform / Infrastructure Services Missing from Privacy §4

| Service | Data Sent | Code Reference | Active in Prod? |
|---|---|---|---|
| **Umami Cloud** (`cloud.umami.is`) | Visitor requests, URLs (query/hash stripped), referrers, tool-run & signup events | `apps/web/src/lib/analytics.ts:8-9`; `apps/web/src/scripts/analytics.ts:43-57` | Yes (all live web builds) |
| **Cloudflare Pages** | All `strale.io` HTTP traffic (visitor IP, headers, `/signup`, `/topup`, `/audit` page loads) | `.github/workflows/web-daily-rebuild.yml:5-41`; `apps/api/src/lib/daily-digest/analyze.ts:49` | Yes |
| **GitHub (Issues API)** | Founder & ops alerts, including GDPR Art. 22 dispute PII (`contact_email`, `reason`) & Stripe dispute `userId`s | `apps/api/src/lib/alert-bus.ts:48,156-160`; `apps/api/src/lib/alerting.ts:300-306`; `apps/api/src/routes/dispute.ts:235-258` | Gated on `BUS_GITHUB_TOKEN` + `BUS_REPO` (unset 2026-10-29 per `env-manifest.yaml:288-299`) |
| **Generic `WEBHOOK_URL`** | Plaintext `user.email` on signup | `apps/api/src/lib/webhook.ts:8,26`; `apps/api/src/routes/auth.ts:154-166,603-612` | Dormant (unset 2026-09-02 per `env-manifest.yaml:1388-1390`) |

*(Note: `apps/api/src/lib/daily-digest/fetch-notion.ts` and `fetch-beacon.ts` only **read** from Notion and Beacon Supabase; they do not transmit Strale customer data outbound.)*

### B. Third-Party Commercial / Aggregator / Non-Registry APIs Receiving Customer Inputs in Active Capabilities

None of the following are named in `privacy.astro:126-198` (even where `STATIC_FACTS.vendors` lists them on `/security`):

| Vendor / Host | Customer Input Sent | Active Capabilities & Code Reference | Production Key Status (`env-manifest.yaml`) |
|---|---|---|---|
| **eSortcode** (`wsp.esortcode.com`) | UK bank account holder name, sort code, account number | `uk-cop-check` (`apps/api/src/capabilities/uk-cop-check.ts:35,84-88,115`) | `ESORTCODE_API_KEY` set in Railway (`537-545`) |
| **OpenRegister** (`api.openregister.de`) | Company names / German register IDs | `german-company-data` (`apps/api/src/capabilities/german-company-data.ts:22,147,284`) | `OPENREGISTER_API_KEY` set in Railway (`872-880`) |
| **CBE API** (`cbeapi.be`) | Belgian enterprise numbers / company names | `belgian-company-data` (`apps/api/src/capabilities/belgian-company-data.ts:78-79`) | `CBEAPI_KEY` set in Railway (`309-318`) |
| **Alchemy** (`eth-mainnet.g.alchemy.com` + L2s) | Customer-queried ENS names & EVM wallet addresses | `ens-resolve`, `ens-reverse-lookup`, `gas-price-check`, `wallet-age-check`, `wallet-balance-lookup`, `wallet-transactions-lookup` (`apps/api/src/lib/eth-rpc-endpoints.ts:37`) | `ALCHEMY_API_KEY` set in Railway (`76-85`) |
| **Google PageSpeed Insights** (`www.googleapis.com`) | Customer-submitted URLs | `page-speed-test` (`apps/api/src/capabilities/page-speed-test.ts:46`) | `PAGESPEED_API_KEY` set in Railway (`891-902`) |
| **OSM Nominatim** (`nominatim.openstreetmap.org`) | Customer-submitted street addresses (PII) | `address-geocode` (`address-geocode.ts:112`), `address-validate` (`address-validate.ts:77`) | Keyless (live) |
| **OpenMercantil.es** (`openmercantil.es/api/v1`) | Spanish company names / CIFs | `spanish-company-data` (`apps/api/src/capabilities/spanish-company-data.ts:27`) | Keyless (live) |
| **cvrapi.dk** (`cvrapi.dk/api`) | Danish CVR numbers / company names | `danish-company-data` (`apps/api/src/capabilities/danish-company-data.ts:12`) | Keyless (live) |
| **ReceitaWS** (`receitaws.com.br/v1/cnpj`) | Brazilian CNPJ numbers | `brazilian-company-data` (`apps/api/src/capabilities/brazilian-company-data.ts:15,29`) | Keyless (live) |
| **Have I Been Pwned** (`haveibeenpwned.com`) | Customer-submitted domains | `breach-exposure-check` (`apps/api/src/capabilities/breach-exposure-check.ts:16,113`) | Keyless (live) |
| **Spamhaus** (`zen.spamhaus.org`) | Customer-queried email domains / mail-server IPs | `email-deliverability-check` (`apps/api/src/capabilities/email-deliverability-check.ts:28`) | Keyless DNS (live) |
| **FindThatCharity** (`findthatcharity.uk`) | UK charity numbers / search names | `charity-lookup-uk` (`apps/api/src/capabilities/charity-lookup-uk.ts:23,52`) | Keyless (live) |
| **SSLMate / CertSpotter** (`api.certspotter.com`) & `crt.sh` | Customer-queried domain names | `cert-transparency-search` (`cert-transparency-search.ts:9-10`) | Keyless (live) |
| **Cobalt Intelligence** (`apigateway.cobaltintelligence.com`) | US company names / state IDs | `us-company-data-cobalt` (`us-company-data-cobalt.ts:29`) | `COBALT_API_KEY` unset 2026-09-02 (`338-346`) |
| **EINsearch / Liberty Data** (`einsearch.com`) | US EINs / company names | `us-ein-match` (`us-ein-match.ts:111`) | `EINSEARCH_API_KEY` unset 2026-09-02 (`491-499`) |
| **sec-api.io** (`api.sec-api.io`) | SEC filing search queries | `us-sec-filings-extended` (`us-sec-filings-extended.ts:25`) | `SEC_API_IO_TOKEN` unset 2026-09-02 (`1018-1026`) |
| **Openapi.com** (`company.openapi.com`) | EU company names / registration numbers | 9 EU company-data caps (`apps/api/src/capabilities/lib/openapi-resolver.ts:402-424`) | Gated off (`OPENAPI_ENABLED !== "true"`, line 582) |
| **Algolia (HN), GDELT, Yahoo Finance, Open-Meteo, OpenAlex, Crossref, DataCite, DeFiLlama, Alternative.me, Sourcify, OSV, deps.dev, npm, PyPI, GitHub, Nager.Date, Frankfurter, Zippopotam, Open Food Facts** | Customer-queried keywords, domains, tickers, packages, repos, addresses, wallet/contract IDs | Active capabilities across `apps/api/src/capabilities/` (see `apps/api/src/lib/dependency-manifest.ts` and `config/vendors.yaml`) | Mostly keyless (`GITHUB_TOKEN` set in Railway, `env-manifest.yaml:646-655`) |

In addition, **77 active `direct_api` capabilities** send customer-supplied entity names, registration numbers, VAT numbers, addresses, or identifiers to official government/public registries (including Bolagsverket, UK Companies House, Brønnøysundregistrene, PRH, ARES, Ariregister, VIES, GLEIF, Zefix, JustizOnline/BRZ, Sudreg, GEMI, ABR, NTA Houjin, KRS, Kadaster BAG, RVO EP-Online, SEC EDGAR, FMCSA, BODACC, etc.), and **52 `customer_directed_fetch` capabilities** fetch arbitrary caller-chosen URLs directly (or via self-hosted Chromium on Railway US East).

---

## Caveats & Verification Limits

1. **Live runtime configuration not inspected:** Per audit rules, no `.env` files, secrets, or production databases were accessed. Railway variable presence (`set_in: railway`) is cited from `config/env-manifest.yaml`, whose last Railway variable audit was 2026-09-02 (or later per-entry dates such as 2026-10-27/29).
2. **Stripe auto top-up receipt emails:** `apps/api/src/lib/auto-topup.ts:473-490` does not pass `receipt_email` when creating off-session `PaymentIntent`s, and `apps/api/src/routes/wallet.ts:98-132` does not pass `customer_email` to Checkout. Whether Stripe still emails receipts depends on Stripe's account-level *"Email customers for successful payments"* dashboard setting plus Stripe Checkout populating the Customer's email — verify in the Stripe dashboard before relying on `terms.astro:114`.
3. **Better Stack region & actual shipping state:** `apps/api/src/lib/log-sink.ts:25` accepts any `*.betterstackdata.com` or `*.betterstack.com` host (not restricted to EU hosts, though `log.ts:110` logs `eu_region` at boot). Confirm `BETTERSTACK_INGEST_HOST` in Railway is an EU host.
4. **Dilisense jurisdiction & contract status:** `privacy.astro:170` and `docs/dpia/sanctions-and-pep-check.md:44` state Switzerland, whereas `apps/api/src/lib/provenance-builder.ts:251` says Frankfurt (DE/EU), and `docs/dpia/sanctions-and-pep-check.md:6` notes no signed reseller agreement as of 2026-04-29. Signed vendor DPAs/SCCs (including Dilisense, Railway, Stripe, Anthropic, Resend, Better Stack, Umami, Cloudflare, eSortcode, OpenRegister, CBE API, Alchemy) live outside the repository and must be checked against Petter's records.
