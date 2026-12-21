# Audit Report: Personal Data and Secrets in API Logs

- **Date:** 2026-12-22 (Europe/Stockholm)
- **Scope:** Every log call (`log.*`, `jobLog.*`, `reqLog.*`, `c.get("log").*`, `logError`, `logWarn`, `console.*`, `process.stdout/stderr.write`) in `apps/api/src`, plus the redaction and log-shipping pipeline (`apps/api/src/lib/log.ts` and `apps/api/src/lib/log-sink.ts`).
- **Commit audited:** `db10acce6f5f444900aad1440463716dcc9d0455`
- **Method:** Static source audit of all 961 non-test TypeScript files under `apps/api/src` (1,010 production log call lines: 758 in runtime server modules and 252 in CLI/seed/diagnostic scripts). No production databases, `.env` files, live logs, or external services were accessed.

---

## Executive Summary

Strale's logging architecture is more disciplined than average — raw request headers, raw client IPs, and auth emails are deliberately kept out of structured log contexts in core auth/IP modules, and `apps/api/src/lib/log.ts` applies key-based and regex-based redaction before output reaches either Railway stdout or Better Stack.

However, **four systemic gaps let personal data, customer tool inputs/outputs, wallet addresses, and several secret formats pass straight through to both Railway logs and Better Stack**:

1. **Unwrapped `DrizzleQueryError` leaks SQL bind values (`params: [...]`) into logs (Critical):** `logError` (`apps/api/src/lib/log.ts:125-134`), `app.onError` (`apps/api/src/app.ts:201-210`), and several route error handlers log `err.message` and `err.stack` verbatim. In `drizzle-orm` 0.45.x, `DrizzleQueryError.message` embeds every bound query parameter — meaning a DB write failure on `transactions`, `test_results` (piggyback monitoring), `x402_orphan_settlements`, or `suggest_log` can dump **full customer tool inputs and outputs** (including company officer lists, sanctions/PEP hits, beneficial owners, IBANs, and payer wallet addresses) into logs. The codebase already notes this hazard in `apps/api/src/lib/startup-error.ts:4-5`, but only startup code unwraps it.
2. **`log-sink.ts` performs zero redaction of its own, and `log.ts` has concrete redaction blind spots (High):** `apps/api/src/lib/log-sink.ts` ships pino's JSON lines verbatim to Better Stack. `apps/api/src/lib/log.ts` misses: `URL` and `Buffer`/`Uint8Array` instances (`log.ts:51`), non-auth/payment keys (such as `output`, `payerAddress`, `target`, `from`, `identifier`, `url`), Stripe webhook secrets (`whsec_` without `_live_`/`_test_`), Strale's own OAuth tokens (`sto_at_`, `sto_rt_`, `sto_ac_`), third-party key formats (`sk-ant-`, `re_`, `ghp_`, `Basic `, `postgres://user:pass@`), non-listed query parameters (`authenticationGuid=`, `access_key=`), wallet addresses, IP addresses, and person/officer names. Separately, 13 runtime `console.*` calls bypass `log.ts` completely (reaching Railway stdout/stderr unredacted, though not Better Stack).
3. **Payment wallet addresses and customer targets are logged directly in plain text (High):** `apps/api/src/lib/x402-recording.ts:45-52` logs `payerAddress` on orphan double-write failures, and `apps/api/src/web3-assurance/routes.ts:73-76, 120-133` logs `target: body.target` (wallet address/contract/domain) at `info` level on every request (caveat: `web3-assurance` is currently feature-flagged off by default via `WEB3_ASSURANCE_ENABLED`).
4. **Raw capability/upstream error messages and customer identifiers are logged directly (High/Medium):** `apps/api/src/lib/retry.ts:129-134`, `apps/api/src/routes/solution-execute.ts:387-390`, `apps/api/src/lib/data-provider.ts:130-134`, and `apps/api/src/lib/process-guards.ts:28-37` log unsanitized error messages/objects that frequently echo customer inputs (company names, registration numbers, URLs). In addition, `capabilities/lib/openapi-resolver.ts` (currently gated off by `OPENAPI_ENABLED`), `latvian-company-data.ts`, `spanish-company-data.ts`, `safe-fetch.ts`, `annual-report-extract.ts`, and `routes/reply-webhook.ts` log customer identifiers, URLs, or sender display names directly.

---

## Inventory of Log Calls in `apps/api/src`

| Scope | Total call lines | Breakdown by mechanism |
|---|---:|---|
| Runtime server code (`app.ts`, `index.ts`, `middleware/`, `routes/`, `lib/`, `jobs/`, `capabilities/`, `web3-assurance/`, `db/pg-notice.ts`) | 759 | `logError` (248), `logWarn` (183), `log.info` (178), `log.warn` (39), `jobLog.*` (47), `c.get("log").*` (27), `console.*` (13), `log.error` (10), `log.child`/`reqLog.child` (9), `log.debug` (4), `reqLog.error` (1), `process.stderr.write` (1 in `log-sink.ts`) |
| CLI, seed, backfill, diagnostic & test-support scripts (`db/*.ts` except `pg-notice.ts`, `scripts/`, `diagnostics/`, `test-support/`) | 251 | `console.log` (201), `console.error` (43), `console.warn` (2), `process.stdout.write` (3), `process.stderr.write` (2) |
| **Total (`apps/api/src`, excluding `*.test.ts`)** | **1,010** | — |

---

## Analysis of `log-sink.ts` and `log.ts`: What Is Redacted vs. What Gets Through

### What `apps/api/src/lib/log-sink.ts` does
- **Redaction performed in `log-sink.ts`:** **None.**
- `toEvent()` (`apps/api/src/lib/log-sink.ts:74-84`) parses each pino JSON line, renames `time` to ISO `dt` and numeric `level` to a label string, spreads `...rest` untouched, and `send()` (`apps/api/src/lib/log-sink.ts:117-127`) POSTs the NDJSON batch directly to Better Stack (`*.betterstackdata.com` / `*.betterstack.com`).
- `log-sink.ts` relies 100% on `apps/api/src/lib/log.ts` (`logOptions`) having already redacted every line before pino writes to `pino.multistream` (`apps/api/src/lib/log.ts:96-100`).
- **Sink-failure safety:** `log-sink.ts:94, 114, 129, 133` writes sink-delivery errors to `process.stderr` with only `why: err.name` or HTTP status — it does **not** leak `BETTERSTACK_SOURCE_TOKEN` or buffered log contents.
- **`console.*` routing:** Calls to `console.log`/`console.warn`/`console.error` do **not** pass through `log.ts` or `log-sink.ts` (`apps/api/src/lib/log.ts:11-12`). They bypass all redaction and go directly to Railway's stdout/stderr log collector, but are never shipped to Better Stack.

### What `apps/api/src/lib/log.ts` redacts
1. **Case-insensitive recursive key redaction** (`sensitiveFields` at `apps/api/src/lib/log.ts:19-23`, applied via `redactNested` in `formatters.log` at `log.ts:46-70, 80` and top-level pino `redact` at `log.ts:74-77`):
   - Auth/secret keys: `authorization`, `api_key`, `apiKey`, `token`, `tokens`, `api_token`, `accessToken`, `refreshToken`, `idToken`, `access_token`, `refresh_token`, `id_token`, `password`, `cookie`, `set-cookie`, `x-api-key`, `proxy-authorization`, `secret`, `client_secret`, `private_key`, `signature`
   - Payment keys: `x-payment`, `payment-signature`, `paymentSignature`, `payment_signature`, `payment_payload`, `paymentPayload`, `payload`, `card`, `card_number`
   - Email keys: `email`, `to`, `user_email`, `recipient`, `email_to`
   - Input/body keys: `input`, `inputs`, `user_input`, `capability_input`, `body`, `request_body`
2. **String-value regex scrubbing** (`sensitiveValues` + `scrubString` at `apps/api/src/lib/log.ts:31-45`, applied to string values in `redactNested` and string arguments + standalone `Error.message` in `hooks.logMethod` at `log.ts:83-89`, after truncating strings at `16_384` chars):
   - `Bearer <token>` (`log.ts:32`)
   - `(sk|rk|whsec)_(live|test)_[A-Za-z0-9]{1,256}` (`log.ts:33`) — matches Strale API keys (`sk_live_<64 hex>`) and Stripe `sk_live_`/`sk_test_`/`rk_live_`/`rk_test_` keys
   - 3-segment `eyJ...` JWTs (`log.ts:34`)
   - Query params `api_key`, `apikey`, `key`, `token`, `access_token`, `password`, `secret`, `signature`, `email` (`log.ts:35`)
   - Email addresses containing `@` or `%40` (`log.ts:36`)

### What gets through `log.ts` to BOTH Railway stdout and Better Stack

| Category | Gets through? | Exact cause in `apps/api/src/lib/log.ts` |
|---|---|---|
| **Full tool outputs** (`output`, `outputs`, `result`, `response`, `data`, `actualOutput`, or inside `DrizzleQueryError.message`) | **Yes** | None of these keys are in `sensitiveFields` (`log.ts:19-23`); `scrubString` only masks emails/Bearer/JWT/`sk_live_`. |
| **Company officer names, UBOs, person names** | **Yes** | No key (`name`, `officers`, `directors`, `from`, `query`) or value pattern redacts names. |
| **Payment wallet addresses** (`0x...`, `payerAddress`, `wallet`, `target`) | **Yes** | Neither `payerAddress`/`wallet`/`target` keys nor `0x[0-9a-fA-F]{40}` values are redacted. |
| **IP addresses (IPv4 & IPv6)** | **Yes** | Neither `ip`/`address`/`addresses`/`x-forwarded-for` keys nor IP regex patterns exist. |
| **Tool inputs under non-listed keys or inside error strings** (`target`, `identifier`, `regcode`, `url`, `link`, `start`, `slug`, `err.message`) | **Yes** | Exact-key match in `secretKeys` (`log.ts:46, 67`) only matches `input`/`inputs`/`user_input`/`capability_input`/`body`/`request_body`. |
| **Non-listed request headers** (`stripe-signature`, `x-forwarded-for`, `cf-connecting-ip`, `x-webhook-secret`, `referer`, `user-agent`) | **Yes** | `headers` itself is not stripped; only 7 specific header names are in `sensitiveFields`. |
| **Stripe webhook secrets (`whsec_...`)** | **Yes** | Regex at `log.ts:33` requires `whsec_(live|test)_`, whereas real Stripe webhook secrets have format `whsec_<random>` with no `_live_`/`_test_`. |
| **Strale OAuth tokens (`sto_at_`, `sto_rt_`, `sto_ac_`)** | **Yes** (unless preceded by `Bearer `) | Defined in `apps/api/src/lib/oauth.ts:52-54`; not covered by `log.ts:33`. |
| **Third-party API keys & DB URLs** (`sk-ant-...`, `re_...`, `ghp_`/`ghs_`/`github_pat_`, `Basic <b64>`, `postgres://user:pass@host`, Alchemy `/v2/<key>`, `?authenticationGuid=`, `?access_key=`) | **Yes** | Not matched by `log.ts:32-35`. |
| **`URL` objects and `Buffer`/`Uint8Array` values** | **Yes** (even secrets/emails!) | `log.ts:51` returns `URL`, `ArrayBuffer`, and typed arrays/Buffers directly before `scrubString` runs; `URL.prototype.toJSON()` then emits the full raw href including userinfo and query secrets. |
| **Objects passed as pino printf args** (e.g. `log.info("x %o", obj)`) | **Latent yes** | `log.ts:85` only scrubs `typeof arg === "string"`; non-string printf args bypass `formatters.log`. *(No current runtime call site uses printf objects.)* |
| **Values truncated across 16 KiB boundary** | **Edge case** | `scrubString` (`log.ts:41-44`) slices to 16,384 chars *before* running regexes, which can cut the tail off a JWT or email so the pattern fails to match the prefix. |

---

## Findings (Ranked Most Serious First)

### 1. [CRITICAL] Unwrapped `DrizzleQueryError` in `logError` and error handlers leaks full customer inputs, outputs, officer names, and wallet addresses via SQL `params:`

- **Confidence:** High
- **Reaches:** Railway stdout **and** Better Stack (`log-sink.ts`), plus unredacted stderr on the `app.ts:210` fallback.
- **Root cause:**
  - `apps/api/src/lib/log.ts:125-134` (`logError`) serializes `{ message: err.message, stack: err.stack, name: err.name }` verbatim without unwrapping `DrizzleQueryError`.
  - `apps/api/src/app.ts:194-211` (`app.onError`) calls `classifyError(err)` (which unwraps `DrizzleQueryError` via `unwrapDbError`), yet immediately logs the raw wrapper's `err_message: err.message` (`app.ts:201`) and `stack: err.stack` (`app.ts:204`).
  - As documented in `apps/api/src/lib/db-error.ts:5-11` and `apps/api/src/lib/startup-error.ts:4-5`, `drizzle-orm` 0.45.2 constructs `DrizzleQueryError.message` (and therefore the top of `.stack`) as `Failed query: <sql>\nparams: <bind values>`. While `scrubString` masks emails and `sk_live_` keys inside that string, **full JSON tool inputs, full JSON tool outputs (including company officer lists, PEP/sanctions matches, beneficial owners, IBANs), person names, wallet addresses, and search queries pass through unredacted** (up to 16,384 chars per field).
- **Highest-risk call sites:**
  - `apps/api/src/lib/do/dispatch.ts:522, 714, 1138, 1712` and `apps/api/src/lib/do/batch.ts:435` -> `apps/api/src/lib/fire-and-forget.ts:49` (`logError("piggyback-record", err, ...)`): wraps `recordPiggybackResult` (`apps/api/src/lib/piggyback-monitor.ts:34-42`), which executes `db.insert(testResults).values({ actualOutput: output, ... })` on **real customer `/v1/do` traffic**. Any DB insert failure (transient timeout, connection blip, bad Unicode) logs the full customer tool output in `err.message` and `err.stack`.
  - `apps/api/src/routes/solution-execute.ts:368, 418, 463, 609`: logs `err.message` (and `err.stack` on lines 368, 609) on failed `transactions` insert/update. Line 368 binds solution `inputs`; line 609 binds full multi-step solution `output` (e.g., KYB bundles containing registry officer lists, PEP/sanctions results, and beneficial owners) and `auditTrail`.
  - `apps/api/src/lib/x402-recording.ts:18, 45` (called from `apps/api/src/lib/do/dispatch.ts:503` and `apps/api/src/routes/x402-gateway-v2.ts:1052`): logs raw `err` from failed `transactions` insert (`input`, `output`, `auditTrail`, `payerAddress`) and `orphanErr` from failed `x402_orphan_settlements` insert (`payerAddress`, `rawArgs` with customer inputs).
  - `apps/api/src/routes/x402-gateway-v2.ts:1016, 1446, 1903`: logs raw `updErr`/`recordErr` on failed `transactions` audit-trail update and failed x402 transaction recording (carrying `inputs`, `output`, `payerAddress`, `auditTrail`).
  - `apps/api/src/lib/do/dispatch.ts:1501` (`async-exec-unhandled`): catches any unhandled DB failure in `executeInBackground`, including `db.update(transactions).set({ output, auditTrail, ... })`.
  - `apps/api/src/app.ts:207, 210`: global unhandled error handler covering `/v1/do`, `/v1/auth/register`, `/v1/transactions/:id/dispute` (binds `reason`, `affectedField`, `contactEmail`), `/v1/internal/health-monitor/reply`, and `/oauth/*`.
  - `apps/api/src/routes/suggest.ts:40`: `logError("suggest-log-insert-failed", err)` on failed `suggest_log` insert binding the caller's free-text `query`.
  - `apps/api/src/lib/x402-demand.ts:85` and `apps/api/src/lib/attribution.ts:195`: log `(err as Error).message` from `db.execute(sql...)`, which on failure carries bound `user_agent`, `error_detail`, or `endpoint`/`src`.
  - `apps/api/src/routes/oauth.ts:240, 296, 308, 319`: logs raw DB errors during OAuth code/token/client operations (note: raw OAuth tokens/codes are SHA-256 hashed before DB queries per `apps/api/src/lib/oauth.ts:21`, so DB bind values contain hashes, `redirect_uri`, and `client_id` rather than raw bearer tokens).

---

### 2. [HIGH] `log.ts` redaction blind spots (`URL`/`Buffer` bypass, missing secret formats, missing PII/wallet/IP patterns)

- **Confidence:** High
- **Reaches:** Railway stdout **and** Better Stack (`log-sink.ts`).
- **Locations:** `apps/api/src/lib/log.ts:19-37, 51`.
- **Details:**
  - **`URL` object bypass (`log.ts:51`):** `redactNested` short-circuits on `value instanceof URL`, returning the `URL` object without scrubbing `value.href`. If any caller logs a `URL` instance containing query secrets or basic-auth userinfo (`https://user:pass@host/?api_key=...&email=...`), `pino` serializes the raw URL unredacted. (The same line skips `Buffer` and `Uint8Array`.)
  - **Missing secret patterns (`log.ts:31-37`):**
    - Stripe webhook secrets (`whsec_<random>`, no `_live_`/`_test_`).
    - Strale's own OAuth tokens (`sto_at_`, `sto_rt_`, `sto_ac_`, defined in `apps/api/src/lib/oauth.ts:52-54`) when not preceded by `Bearer `.
    - Vendor credentials present in `config/env-manifest.yaml` (64 secret env vars): Anthropic (`sk-ant-...`), Resend (`re_...`), GitHub (`ghp_`, `ghs_`, `github_pat_`), HTTP `Basic <base64>` (used by Companies House in `capabilities/beneficial-ownership-lookup.ts:7` and Openapi.com in `capabilities/lib/openapi-resolver.ts:86`), Postgres URIs (`postgres(ql)://user:pass@host`).
    - URL-embedded vendor keys not matched by `log.ts:35`: `authenticationGuid=` (`apps/api/src/capabilities/au-company-data.ts:168`), `access_key=` (`apps/api/src/capabilities/flight-status.ts:20`), and path-embedded keys such as Alchemy `/v2/<key>` (`apps/api/src/lib/eth-rpc-endpoints.ts:37`, `apps/api/src/capabilities/lib/alchemy-client.ts:71` — note that Alchemy clients currently run `redactRpcSecrets` before throwing, so the Alchemy risk is defense-in-depth rather than an active leak).
  - **Missing personal/financial patterns:** No scrubbing for EVM wallet addresses (`0x[a-fA-F0-9]{40}`), IPv4/IPv6 addresses, IBANs, or non-auth headers such as `stripe-signature` or `x-webhook-secret`.

---

### 3. [HIGH] Unredacted `console.*` calls in runtime error paths bypass `log.ts` completely

- **Confidence:** High
- **Reaches:** Railway stdout/stderr (unredacted). Does **not** reach Better Stack.
- **Locations:**
  - `apps/api/src/app.ts:210`: `console.error("[unhandled]", JSON.stringify(logCtx))` — fallback when `reqLog` is absent (an error thrown before `requestContext()` sets `c.get("log")`). Because `console.error` completely bypasses `log.ts`, `err_message`, `stack`, and `path` receive **zero** redaction — even emails, `Bearer` tokens, `sk_live_` keys, and Drizzle bind params would be printed raw.
  - `apps/api/src/app.ts:492`: `console.error("[health/deep] Write-path probe failed:", err instanceof Error ? err.message : err)` — unredacted DB error message to stderr.
  - `apps/api/src/index.ts:405`: `console.warn("[suggest] Catalog warm-up failed:", err.message)` — unredacted error message.
  - `apps/api/src/index.ts:445`: `console.error("Fatal startup error:", startupErrorDetails(err))` — `startupErrorDetails` safely unwraps Drizzle bind params (`apps/api/src/lib/startup-error.ts:14-30`), but non-Drizzle errors (e.g., an error quoting a malformed `DATABASE_URL` or vendor credential) bypass `scrubString`.
  - *(Other runtime `console.*` calls — `app.ts:758, 760`, `index.ts:36, 106, 111, 120, 139, 374`, `lib/processing-location.ts:42` — log static startup text, env var names, port, facilitator URL, or the first 8 chars of Strale's own public x402 wallet address; none contain customer PII or secrets.)*

---

### 4. [HIGH] Customer payment wallet addresses and targets logged directly in plain text

- **Confidence:** High
- **Reaches:** Railway stdout **and** Better Stack (`log-sink.ts`).
- **Locations:**
  - `apps/api/src/lib/x402-recording.ts:45-52`:
    ```ts
    logError("x402-orphan-settlement-write-also-failed", orphanErr, {
      settlementId: args.settlementId,
      payerAddress: args.payerAddress,
      ...
    });
    ```
    Explicitly logs the customer's full EVM payment wallet address (`payerAddress`) in a non-redacted field on double-write failure. Although rare (requires both `transactions` and `x402_orphan_settlements` inserts to fail), `payerAddress` is unredacted and also shipped to Better Stack.
  - `apps/api/src/web3-assurance/routes.ts:73-76` and `120-133`:
    Logs `{ label: "web3-assurance-start", target: body.target, ... }` and `{ label: "web3-assurance-complete", target: body.target, ... }` at `info` level on **every** call. `body.target` is a caller-supplied wallet address, contract, token, or domain (customer tool input).
    - **Caveat:** Currently gated off by default (`apps/api/src/web3-assurance/enabled.ts:8-10` returns `false` unless `WEB3_ASSURANCE_ENABLED=true`). Not emitting in default production today, but will immediately log every queried wallet/domain to stdout and Better Stack as soon as the feature is turned back on.

---

### 5. [HIGH] Unsanitized capability, vendor, and rejection error strings logged across retries, solution execution, and screening tools

- **Confidence:** High
- **Reaches:** Railway stdout **and** Better Stack (`log-sink.ts`).
- **Locations:**
  - `apps/api/src/lib/retry.ts:129-134`: logs `err: error.message` on every retried capability execution (`executeWithRetry` wraps capability calls across `/v1/do`, `/x402`, solutions, and scheduled tests). Executors regularly embed customer inputs in thrown errors — e.g., company/person names (`capabilities/beneficial-ownership-lookup.ts:89`, `capabilities/spanish-company-data.ts:175, 183`), registration numbers/ABNs (`capabilities/latvian-company-data.ts:198`, `capabilities/au-company-data.ts:163`, `capabilities/lib/openapi-resolver.ts:604, 687, 704`), or full customer URLs (`lib/safe-fetch.ts:338`). In addition, if `fetch` in `au-company-data.ts:170` or `flight-status.ts:21` throws an error quoting the request URL, `authenticationGuid=` / `access_key=` would not be scrubbed by `log.ts:35`.
  - `apps/api/src/routes/solution-execute.ts:387-390`: logs raw `{ message: err.message, stack: err.stack }` on `solutions-execute-error`, **before** `sanitizeFailureReason(errorMessage)` is applied for the DB/client on lines 400 and 431.
  - `apps/api/src/lib/data-provider.ts:130-134`: logs `err: msg.slice(0, 120)` on DataProvider fallback failures (arbitrary provider error text, up to 120 chars).
  - `apps/api/src/lib/process-guards.ts:28-37`: `onUnhandledRejection` logs raw `err`, raw non-Error `reason`, and `cause` (`{ name, message, stack }` or raw object) for any unhandled promise rejection anywhere in the API process — which can carry upstream HTTP error objects, non-allowlisted headers, or `DrizzleQueryError` bind values.
  - `apps/api/src/capabilities/beneficial-ownership-lookup.ts:187`: catches `No UK company found matching '${companyName}'.` (thrown at line 89) and logs it via `logError("beneficial-ownership-lookup-companies-house-failed", err)` on every UK company lookup miss — directly logging customer-queried company names.
  - `apps/api/src/capabilities/adverse-media-check.ts:314, 325`, `apps/api/src/capabilities/officer-pep-screen.ts:276`, `apps/api/src/capabilities/pep-check.ts:101`, `apps/api/src/capabilities/sanctions-check.ts:130`, `apps/api/src/capabilities/risk-narrative-generate.ts:596`: log raw `err` on failures in personal/officer screening capabilities. On normal HTTP error statuses, these throw clean status-only messages (`Dilisense screening API unavailable: HTTP <status>`), **but** network/parse errors from `meteredVendorFetch` (whose URL carries `?names=<person>&dob=<dob>` in `adverse-media-check.ts:121-122`, `officer-pep-screen.ts:179-181`, `pep-check.ts:37-40`, `sanctions-check.ts:49-51`) or LLM SDK errors would flow into `err.message` if the thrown error quotes the request URL or body.
  - `apps/api/src/routes/a2a.ts:727-730, 879-882`, `apps/api/src/routes/suggest.ts:77-80, 137`, `apps/api/src/lib/jobs/callbacks.ts:261`: log raw `err.message` (and `err.stack` in `a2a.ts` and `suggest.ts:78`). In `callbacks.ts:261`, `String(err)` on a DB or callback-delivery failure could include the customer's callback URL or DB bind params.

---

### 6. [MEDIUM] Customer tool inputs (tax/company IDs, company slugs, target URLs, dispute text) logged directly

- **Confidence:** High
- **Reaches:** Railway stdout **and** Better Stack (`log-sink.ts`).
- **Locations:**
  - `apps/api/src/capabilities/lib/openapi-resolver.ts:634-643, 677-685, 693-702`: logs `identifier: trimmed` at `info` level on every success, 204 not-found, and 406 rejection, plus `vendor_message: msg` on 406. Used by 9 EU company-data capabilities (`bulgarian`, `cypriot`, `dutch`, `hungarian`, `italian`, `luxembourgish`, `maltese`, `portuguese`, `romanian`). For Italian sole proprietors (`italian-company-data.ts`), the tax identifier can be a natural person's **Codice Fiscale** (personal data under GDPR).
    - **Caveat:** Currently gated off in production unless `OPENAPI_ENABLED === "true"` (`openapi-resolver.ts:582`).
  - `apps/api/src/capabilities/latvian-company-data.ts:154, 162, 189`: logs `{ regcode }` (customer-supplied registration number) and raw `(err as Error).message` whenever the Latvian officers datastore query fails.
  - `apps/api/src/capabilities/spanish-company-data.ts:231`: logs `{ slug }` when OpenMercantil returns no officers block. Here `slug` is the **resolved company slug** (derived from the customer's queried company name/NIF, line 208), not the capability slug.
  - `apps/api/src/lib/safe-fetch.ts:330-333`: logs `{ start: url, hops: hop }` on redirect-cap refusal. `url` is a caller-supplied target URL (tool input). Only the 9 query keys in `log.ts:35` are scrubbed; the hostname, path, and any other query parameters (e.g., `?name=`, `?iban=`, `?q=`) are logged verbatim.
  - `apps/api/src/capabilities/annual-report-extract.ts:180-183`: logs `{ link: targetLink, err: ... }` — the scraped Allabolag PDF URL identifying the company the customer queried.
  - `apps/api/src/routes/dispute.ts:215-225`: logs `affected_field: affectedField` (unconstrained caller-supplied string, alongside `user_id` and `transaction_id`). While intended to be a field name, a caller can submit personal text or values in `affected_field`.

---

### 7. [MEDIUM] Inbound email sender (`from`) and subject logged in `reply-webhook.ts` — person display names survive redaction

- **Confidence:** High
- **Reaches:** Railway stdout **and** Better Stack (`log-sink.ts`).
- **Locations:** `apps/api/src/routes/reply-webhook.ts:84-87, 118-121, 561`.
- **Details:**
  - Lines 84-87 (`reply-webhook-unauthorized`) and 118-121 (`reply-webhook-received`) log `{ from }` directly. `from` is **not** in `log.ts`'s `sensitiveFields` (`log.ts:19-23`).
  - `scrubString`'s email regex (`log.ts:36`) replaces bare email addresses (`alice@example.com` -> `[Redacted email]`), **but** if the email forwarder passes a display-name header (`"Jane Doe <jane@example.com>"`), the output becomes `"jane doe <[Redacted email]>"` — leaking the sender's full name. Any non-email string posted to the endpoint is also logged verbatim.
  - Line 561 logs `{ subject }` (inbound email subject line) on confirmation failure.

---

### 8. [MEDIUM] Resolved target IP addresses and caller-supplied hostnames logged by SSRF guards

- **Confidence:** High
- **Reaches:** Railway stdout **and** Better Stack (`log-sink.ts`).
- **Locations:**
  - `apps/api/src/lib/safe-fetch.ts:38-41`: `logWarn("ssrf-blocked-resolution", ..., { hostname, address })`
  - `apps/api/src/lib/vetted-connect.ts:61-64`: `logWarn("ssrf-blocked-connect", ..., { hostname, addresses })`
- **Details:** These fire only when a caller-supplied hostname resolves to a blocked/private/loopback/metadata IP range — so `address`/`addresses` are blocked destination IPs rather than customer client IPs. However, `hostname` is customer tool input (and neither key is redacted by `log.ts`). Operational usefulness is high for SSRF monitoring, so if kept, consider hashing or omitting non-public/customer hostnames or documenting this as an explicit security-telemetry exception.

---

### 9. [LOW] Email recipient `to` passed to logger in two modules (currently masked by `log.ts`, but fragile)

- **Confidence:** High
- **Reaches:** Currently redacted to `"[Redacted]"` before stdout and Better Stack.
- **Locations:**
  - `apps/api/src/lib/activation-emails.ts:33, 47, 50, 52` (`{ subject, to }`)
  - `apps/api/src/lib/digest-sender.ts:51` (`{ subject, to }`)
- **Details:** Both pass raw email addresses under the key `to`. Because `"to"` is in `log.ts:19`'s `sensitiveFields`, pino replaces the value with `"[Redacted]"` today. This is fragile defense-in-depth compared to `apps/api/src/lib/welcome-email.ts` and `apps/api/src/lib/conversion-emails.ts`, which omit `to` entirely. Note also `digest-sender.ts:51` logs `subject` (unlike `sendPrivateDigestEmail` at line 85, which deliberately omits both `to` and `subject`).

---

### 10. [LOW] Every HTTP request logs `c.req.path`, and CLI/diagnostic scripts log full inputs/outputs via `console.log`

- **Confidence:** High
- **Locations & Details:**
  - **Request path logging (`apps/api/src/middleware/request-context.ts:34-38, 48-51`):** Logs `path: c.req.path` on every request. All 27 parameterized routes under `apps/api/src/routes/` were checked: every path param is an opaque UUID/ID (`:transactionId`, `:id`) or catalog slug (`:slug`, `:check`, `:entry`), and audit tokens travel in query strings (not part of `c.req.path`). Residual risk is limited to callers mistakenly placing PII or non-matching tokens in a 404 URL path.
  - **Scheduled test failures (`apps/api/src/jobs/test-scheduler.ts:990-999`):** Logs `err: r.failureReason` for synthetic/fixture tests (not customer traffic, though live-registry fixture failures can include public entity details).
  - **Estonian director ingestion stderr (`apps/api/src/jobs/ingest-ee-directors.ts:252-256`):** Logs up to 400 chars of `unzip` stderr (`chunk`) during bulk director ingestion; normally file/archive warnings, not record data.
  - **Manual CLI/seed/diagnostic scripts in `apps/api/src/` (not imported by the HTTP server):**
    - `apps/api/src/scripts/dk-cvr-retry-2026-05-06.ts:47`: `console.log(JSON.stringify({ ..., result }))` prints full Danish CVR company data (including officers) to stdout when invoked manually.
    - `apps/api/src/scripts/audit-live-registries.ts:308`: `console.log(JSON.stringify(out, null, 2))` prints live registry audit output when invoked without `--out`.
    - `apps/api/src/db/seed-tests.ts:902`, `apps/api/src/db/generate-availability-tests.ts:143`, `apps/api/src/db/generate-edge-case-tests.ts:164`, `apps/api/src/db/generate-tests.ts:85`: print test fixture inputs to stdout during manual CLI runs.
  - **Startup wallet prefix (`apps/api/src/app.ts:758`):** `console.log` prints `_x402Wallet.slice(0, 8)` — Strale's own public receiving wallet prefix, already broadcast in HTTP 402 responses (informational).

---

## Verified Clean Surfaces (Checked, No Leak Found)

To confirm coverage of every category requested in the audit brief:

- **Request headers:** No log call anywhere in `apps/api/src` logs `c.req.raw.headers`, `c.req.header()`, or an HTTP headers object. `middleware/request-context.ts:32-35` reads only `x-request-id` (restricted to `^[A-Za-z0-9_-]{1,128}$`).
- **Client IP addresses:** `apps/api/src/lib/client-ip.ts:179-182` explicitly logs only entry counts (`public_entries`, `total_entries`), never IP addresses. `lib/search/smart.ts:164, 180` logs `ip_count` (integer count), never an IP. `routes/auth.ts:626` explicitly drops email and raw IP.
- **Auth & key-recovery routes:** `apps/api/src/routes/auth.ts:282, 294, 343, 357, 626`, `lib/welcome-email.ts:37-270`, and `lib/conversion-emails.ts:78-174` log only `user_id` and status labels — never email addresses, API keys, or recovery tokens.
- **Stripe disputes & refunds:** `apps/api/src/routes/webhook.ts:344, 368` spread `TakeBackOutcome` (`lib/stripe-dispute.ts:46-73`), which contains only `userId`, Stripe IDs (`cs_`/`pi_`/`pm_`), cent totals, and booleans — no customer email, name, or card number.
- **Piggyback guaranteed-field sentinel:** `apps/api/src/lib/piggyback-monitor.ts:170` logs `breach` (`{ calls, fields: { [fieldName]: missCount }, window_ms }`) — schema field names and counts only, no output values (the leak risk in piggyback monitoring is strictly the `DrizzleQueryError` path in Finding 1).
- **Outbound webhook helper:** `apps/api/src/lib/webhook.ts:11-18, 33, 36` masks `WEBHOOK_URL` to `protocol//host/***` before logging.
- **Invoice counterparty composition:** `apps/api/src/lib/invoice-counterparty/compose.ts:70-77` classifies errors into fixed enum strings (`timeout`, `upstream_unavailable`, etc.) rather than logging raw upstream text — a good template for the rest of the codebase.
- **Readability HTML converter:** `apps/api/src/capabilities/lib/readability-convert.ts:479` logs only `input_chars: html.length` and explicitly omits the URL.

---

## Prioritized Remediation Summary

1. **Unwrap `DrizzleQueryError` centrally in `logError` (`apps/api/src/lib/log.ts:125-134`), `redactNested` (`log.ts:63`), and `app.onError` (`apps/api/src/app.ts:196-205`):** Reuse `unwrapDbError`/`wasWrapped`/`pgErrorCode` from `lib/db-error.ts` so `Failed query: ...\nparams: ...` can never be serialized into `err.message` or `err.stack` anywhere in the API.
2. **Harden `apps/api/src/lib/log.ts`:**
   - Scrub `URL` instances (`value instanceof URL ? scrubString(value.href) : ...`) instead of returning them raw at line 51.
   - Expand `sensitiveFields` to include `output`, `outputs`, `result`, `response`, `response_body`, `payerAddress`, `payer_address`, `wallet`, `wallet_address`, `from`, `stripe-signature`, `x-webhook-secret`, `x-forwarded-for`, `cf-connecting-ip`.
   - Expand `sensitiveValues` to scrub Stripe `whsec_[A-Za-z0-9]{16,}`, Strale OAuth tokens (`sto_(?:at|rt|ac)_[A-Za-z0-9]+`), vendor key prefixes (`sk-ant-`, `re_`, `gh[ps]_`, `github_pat_`), `Basic <base64>`, Postgres URI credentials (`postgres(?:ql)?://[^:@\s]+:[^@\s]+@`), query params `authenticationGuid` and `access_key`, EVM wallet addresses (`0x[a-fA-F0-9]{40}`), and IPv4/IPv6 addresses (or keep an explicit allowlist where needed).
3. **Remove `console.error` from runtime request/probe error paths (`app.ts:210, 492`, `index.ts:405, 445`)** or route them through `scrubString`/pino.
4. **Stop logging raw customer inputs/wallets/identifiers at call sites:**
   - Remove `payerAddress` from `lib/x402-recording.ts:47` (or log `hashX402Payer(args.payerAddress)`).
   - Remove `target: body.target` from `web3-assurance/routes.ts:74, 123` before `WEB3_ASSURANCE_ENABLED` is ever turned on.
   - Remove `identifier: trimmed` (and `vendor_message`) from `capabilities/lib/openapi-resolver.ts:638, 681, 697-698` before `OPENAPI_ENABLED` is turned on.
   - Classify or sanitize error messages (as `invoice-counterparty/compose.ts:70-77` does) in `lib/retry.ts:132`, `routes/solution-execute.ts:388`, `lib/data-provider.ts:133`, and `capabilities/beneficial-ownership-lookup.ts:187`.
   - Drop `regcode` (`latvian-company-data.ts:154, 162, 189`), company `slug` (`spanish-company-data.ts:231`), raw URLs (`safe-fetch.ts:331`, `annual-report-extract.ts:181`), `from` (`routes/reply-webhook.ts:85, 119`), and `to` (`activation-emails.ts:33, 47, 50, 52`, `digest-sender.ts:51`).
