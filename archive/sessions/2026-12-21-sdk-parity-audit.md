# SDK & MCP Parity Audit Against the Strale API

- **Date:** 2026-12-21 (CET)
- **Repository commit audited:** `29ed4c81` (`strale-io/strale`, fresh clone on `google/sdk-parity`)
- **Packages audited:**
  - TypeScript SDK: `packages/sdk-typescript` (`straleio@0.1.4`)
  - Python SDK: `packages/sdk-python` (`straleio==0.1.5`)
  - MCP Server: `packages/mcp-server` (`strale-mcp@0.2.13`)
- **API surfaces audited against:** `apps/api/src/app.ts`, `apps/api/src/routes/*.ts`, `apps/api/src/lib/do/*.ts`, `apps/api/src/lib/errors.ts`, `apps/api/src/web3-assurance/routes.ts`, `apps/api/src/openapi.ts`, `apps/api/src/openapi-public-paths.ts`
- **Scope:** Report only. No code was modified. No live APIs, `.env` files, or databases were accessed.

---

## Executive Summary

All three client packages lag significantly behind the live HTTP API, and several bugs break documented workflows out of the box:

1. **MCP `strale_execute` cannot run solutions** — it posts solution slugs to `POST /v1/do`, which always rejects them with HTTP 400.
2. **Neither SDK supports Solutions, x402, or anonymous free-tier calls** — both constructors require an API key, blocking unauthenticated discovery, free tools, self-signup, and x402 payment flows.
3. **TypeScript SDK misclassifies every client-side HTTP timeout** — `AbortSignal.timeout()` throws `TimeoutError`, but the catch block only checks `AbortError`, turning timeouts into `execution_failed` (HTTP status `0`).
4. **Error handling is incomplete and drops real HTTP status codes** — only 9 of 28+ public API error codes have typed classes, subclasses overwrite real HTTP statuses (e.g. `503` timeout becomes `408`), async polling throws untyped `StraleError`, and neither SDK implements retries or `Retry-After` handling.
5. **Python SDK is far behind TypeScript** — missing `doBatch`, API-key management, `reissueAuditToken`, error recovery fields (`fix`/`retryable`/`next_step`), and async client support, while shipping a client for `POST /v1/web3-assurance` which is switched off (HTTP 503).
6. **OpenAPI itself disagrees with route handlers** on several live contracts (including `POST /v1/do` 202 shape/status and `GET /v1/suggest/typeahead` response key), which will also mislead anyone generating clients from `/openapi.json`.

---

## 1. Findings Ranked by User Impact

Ranked from broadest / highest-severity impact to narrowest.

### Rank 1 — Critical: MCP `strale_execute` always fails with HTTP 400 for solutions (bundles)
- **Who is affected:** Every MCP user or agent trying to run a bundled solution (KYB Essentials, KYB Complete, Invoice Verify, etc.) — the exact workflow shown in `packages/mcp-server/README.md:188-189`.
- **What happens:** `strale_search` returns both capabilities and solutions (`packages/mcp-server/src/tools.ts:1080-1119, 1193-1208`). `strale_execute` detects `isSolution` (`tools.ts:972`) and passes it into `executeCapability()` (`tools.ts:997`). Inside `executeCapability()`, `context?.isSolution` is only used to format the unauthenticated x402 URL (`tools.ts:419`). For authenticated execution, it unconditionally sends `POST /v1/do` with `{ capability_slug: slug, inputs, max_price_cents }` (`tools.ts:468-476`).
- **API behavior:** `POST /v1/do` explicitly rejects solution slugs with HTTP 400 `invalid_request` (`apps/api/src/routes/do.ts:130-147`): `"'<slug>' is a solution (a bundle of checks), not a single capability. POST /v1/do runs capabilities only. Run it with POST /v1/solutions/<slug>/execute."`
- **Additional friction:** Even if routed correctly, the default `STRALE_MAX_PRICE_CENTS` is `200` (`packages/mcp-server/src/server.ts:29-32`, `apps/api/src/routes/mcp.ts:64-67`), which is below the €2.50 (`250` cents) price of KYB Complete and Invoice Verify (`packages/mcp-server/README.md:181-182`).

### Rank 2 — Critical: Neither TypeScript nor Python SDK supports Solutions
- **Who is affected:** Every TS/Python SDK user who wants to discover or run bundled workflows (`GET /v1/solutions`, `GET /v1/solutions/:slug`, `POST /v1/solutions/:slug/execute`).
- **References:** Absent from `packages/sdk-typescript/src/client.ts` and `packages/sdk-python/straleio/client.py` (acknowledged as raw `fetch`/`httpx` workarounds in `packages/sdk-typescript/README.md:68-79` and `packages/sdk-python/README.md:69-83`).
- **Downstream breakage:** `GET /v1/transactions/:id` returns `type: "solution"`, `capability_slug: null`, `solution_slug: "<slug>"` for solution runs (`apps/api/src/routes/transactions.ts:100-104`). Both SDKs type `capability_slug` as non-null `string` / `str` and omit `type` and `solution_slug` (`packages/sdk-typescript/src/types.ts:189-209`, `packages/sdk-python/straleio/types.py:109-122`).

### Rank 3 — High: Both SDKs require an API key, blocking free-tier, public discovery, self-signup, and x402
- **Who is affected:** Every new developer evaluating free tools, every agent using x402 pay-per-call, and any caller browsing public catalog/verification endpoints via the SDK.
- **References:**
  - `packages/sdk-typescript/src/client.ts:54-56` throws `Error("apiKey is required")` if `options.apiKey` is falsy.
  - `packages/sdk-python/straleio/client.py:60-61` raises `ValueError("api_key is required")` if `api_key` is falsy.
- **What is blocked:**
  - Unauthenticated free-tier calls to `POST /v1/do` (`apps/api/src/routes/do.ts:896-901`).
  - Public read-only endpoints (`GET /v1/capabilities`, `GET /v1/solutions`, `GET /v1/verify/:transactionId`, `GET /v1/platform/facts`, `POST /v1/suggest`, `GET /v1/suggest/typeahead`).
  - Programmatic account creation and key recovery (`POST /v1/auth/register`, `POST /v1/signup`, `POST /v1/auth/recover`, `POST /v1/auth/recover/confirm`).
  - **All x402 pay-per-call flows:** Neither SDK handles `PAYMENT-SIGNATURE` / `X-PAYMENT` headers (`apps/api/src/routes/do.ts:435-474`), parses HTTP 402 payment challenges, or exposes `/x402/catalog`, `/x402/v2/:slug`, `/x402/v2/solutions/:slug`, or `/.well-known/x402.json` (`apps/api/src/routes/x402-gateway-v2.ts:1102, 1184, 1553`; `apps/api/src/app.ts:744-757`).
  - MCP (`packages/mcp-server/src/tools.ts:450-455`) surfaces x402 URLs in error text when no API key is set, but cannot sign or attach x402 payments itself.

### Rank 4 — High: TypeScript SDK misclassifies all client-side HTTP timeouts as `execution_failed` (status 0)
- **Who is affected:** Every TypeScript SDK user whose HTTP request hits the client timeout (default 60s, or 120s for `doBatch`).
- **References:** `packages/sdk-typescript/src/client.ts:294` passes `signal: AbortSignal.timeout(timeoutMs)`. Line `306` checks `if (err instanceof DOMException && err.name === "AbortError")`.
- **Why it breaks:** Per the DOM spec and Node.js 18+, `AbortSignal.timeout()` rejects with a `DOMException` whose `name` is `"TimeoutError"`, not `"AbortError"`. The `if` branch is dead code; timeouts fall through to lines `313-317` and throw `StraleError("execution_failed", "Network error: ...", 0)`.
- **Related typing bug (both SDKs):** Even when timeouts or async failures are caught explicitly, both SDKs construct the base `StraleError` instead of the typed subclass:
  - TS `pollTransaction` failed (`client.ts:250`) -> plain `StraleError("execution_failed", ...)` instead of `ExecutionFailedError`.
  - TS `pollTransaction` timeout (`client.ts:262`) & HTTP timeout (`client.ts:307`) -> plain `StraleError("timeout_exceeded", ...)` instead of `TimeoutExceededError`.
  - Python `_poll_transaction` failed (`client.py:223`), poll timeout (`client.py:232`), HTTP timeout (`client.py:258`) -> plain `StraleError` instead of `ExecutionFailedError` / `TimeoutExceededError`.
  - Callers writing `catch (e) { if (e instanceof TimeoutExceededError) ... }` or `except ExecutionFailedError:` will miss every client-side timeout and every async execution failure.

### Rank 5 — High: Error-code gaps, overwritten HTTP status codes, and zero retry/`Retry-After` support
- **Who is affected:** All TypeScript and Python SDK users writing production error handling or retry logic.
- **Missing error codes:** `apps/api/src/lib/errors.ts:6-50` defines 29 `ErrorCode` values plus `internal_error` from `apps/api/src/app.ts:212` (28 public/non-admin).
  - `packages/sdk-typescript/src/types.ts:236-250` only declares **14** codes in `ErrorCode`. Missing 14 public codes: `budget_exceeded`, `invalid_input`, `internal_error`, `idempotency_key_reused`, `request_in_progress`, `payment_failed`, `payment_already_used`, `transaction_finalization_failed`, `capability_degraded`, `below_quality_threshold`, `freshness_check_failed`, `latency_threshold_exceeded`, `locked`, `token_expired`, `legacy_token_sunset`.
  - Both TS (`packages/sdk-typescript/src/errors.ts:110-131`) and Python (`packages/sdk-python/straleio/errors.py:72-82`) only map **9** codes to subclasses. Frequent runtime codes (`budget_exceeded`, `spend_cap_exceeded`, `key_hourly_cap_exceeded`, `key_total_cap_exceeded`, `primary_key_required`, `active_key_limit_exceeded`, `idempotency_key_reused`, `request_in_progress`, `invalid_input`, `payment_failed`, `payment_already_used`) fall through to base `StraleError`.
- **Subclasses silently overwrite the API's actual HTTP status code:** `createError` (`sdk-typescript/src/errors.ts:104-131`) and `create_error` (`sdk-python/straleio/errors.py:85-95`) discard `statusCode` whenever an error matches one of the 9 subclasses:
  - `TimeoutExceededError` hardcodes `408` (`sdk-typescript/src/errors.ts:70`, `sdk-python/straleio/errors.py:49`), hiding the API's actual `503` on sync execution timeout (`apps/api/src/lib/do/dispatch.ts:1226`) and wallet/batch lock timeout (`dispatch.ts:1116`, `apps/api/src/routes/do-batch.ts:229`).
  - `InvalidRequestError` hardcodes `400` (`sdk-typescript/src/errors.ts:77`, `sdk-python/straleio/errors.py:54`), hiding `409` (`apps/api/src/routes/auth.ts:89, 140, 421, 552, 592`) and `413` (`apps/api/src/app.ts:163, 186`).
  - `UnauthorizedError` hardcodes `401` (`sdk-typescript/src/errors.ts:91`, `sdk-python/straleio/errors.py:64`), hiding `403` (`apps/api/src/routes/auth.ts:537`, `apps/api/src/routes/jobs.ts:33`).
  - `ExecutionFailedError` hardcodes `500` (`sdk-typescript/src/errors.ts:62`, `sdk-python/straleio/errors.py:43`), hiding `503` (`dispatch.ts:566`, `apps/api/src/routes/solution-execute.ts:438`).
  - `RateLimitedError` hardcodes `429` (`sdk-typescript/src/errors.ts:84`, `sdk-python/straleio/errors.py:59`), hiding `503` (`apps/api/src/lib/free-tier-allowance.ts:93`).
- **No retries or header parsing in any package:** Neither TS, Python, nor MCP retries `429 rate_limited`, `409 request_in_progress` (which returns `details.retry_after_seconds: 2` at `apps/api/src/lib/do/idempotency.ts:104`), or `503` transient errors. None expose `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `X-Credits-Remaining`, `X-Cost-Cents`, or `Strale-Version`.
- **Python lacks recovery helpers:** TS `StraleError` exposes `.fix`, `.retryable`, `.nextStep` (`sdk-typescript/src/errors.ts:11-13, 26-28`); Python `StraleError` (`sdk-python/straleio/errors.py:11-21`) does not.

### Rank 6 — High: MCP server agent-facing traps (`next_steps`, pagination loop, missing idempotency/timeouts, dead Web3 tool)
- **Who is affected:** Every autonomous agent connecting over stdio (`npx strale-mcp`) or Streamable HTTP (`/mcp`, `/mcp/connector`, `/mcp/:entry`).
- **Specific defects:**
  1. **Wrong parameter name in `next_steps` (`packages/mcp-server/src/tools.ts:572` vs `1488`):** Every successful `strale_execute` returns `"Call strale_transaction with id \"...\""`, but `strale_transaction`'s Zod schema requires `transaction_id`, not `id`. An agent following the hint fails input validation.
  2. **Infinite empty-page pagination in `strale_search` (`tools.ts:1073, 1141, 1154`):** On the typeahead path, `strale_search` requests `/v1/suggest/typeahead?q=...&limit=10` (the API hard-caps `limit` at `10` in `apps/api/src/routes/suggest.ts:56`), slices locally with `results.slice(skip)`, and computes `has_more` against `data.total`. When `data.total > 10` and the agent requests `offset: 10`, `results` is `[]`, `showing` is `0`, and `has_more` stays `true`.
  3. **No `idempotency_key`, `dry_run`, `timeout_seconds`, `task`, or `callback_url` on `strale_execute` (`tools.ts:945-966`):** Agents retrying uncertain paid executions have no way to attach `Idempotency-Key` (unlike `strale_execute_batch`, which accepts `idempotency_key` and `dry_run` at `tools.ts:1023-1028`, though it omits `timeout_seconds`).
  4. **No HTTP timeout on `straleGet` and `stralePost` (`tools.ts:208, 238`):** Unlike `strale_search` (5s), `strale_trust_profile` (15s), and `strale_transaction` (15s), `straleGet` and `stralePost` pass no `AbortSignal.timeout`. Hung `/v1/do` or `/v1/do/batch` calls block until Node's default timeout (~5 minutes).
  5. **Switched-off `strale_web3_assurance` tool still registered (`tools.ts:1579-1668`, `README.md:167`):** `POST /v1/web3-assurance` has been disabled by default since 2026-12-20 (`apps/api/src/web3-assurance/enabled.ts:8-9`, `apps/api/src/web3-assurance/routes.ts:48-55`) and unconditionally answers HTTP 503 `capability_unavailable`. Yet MCP advertises it as active ("Use before any agent transacts on-chain") and truncates its 503 error to raw JSON (`tools.ts:1643`).
  6. **Audit & free-tier metadata stripped from `strale_execute` output (`tools.ts:554-578`):** `executeCapability` checks retired SQS fields `m.quality` and `m.execution_guidance` (`tools.ts:564-565`) that `/v1/do` no longer emits, while dropping `meta.audit` (including `shareable_url`), `free_tier`, `usage`, `unlocked`, and `upgrade`. On HTTP 202 (`tools.ts:478-494`), it also drops `meta.audit.shareable_url` and `wallet_balance_cents`.
  7. **`strale_ping` claims to check API reachability (`tools.ts:802-803`) but performs zero I/O (`tools.ts:795, 806-823`):** It never calls `GET /health` and returns `status: "ok"` even if the API is unreachable and startup catalog load failed.
  8. **Misleading `401` message in `strale_transaction` (`tools.ts:1526-1537`):** `GET /v1/transactions/:id` returns `404` (not `401`) for anonymous lookups of paid transactions (`apps/api/src/routes/transactions.ts:204-213`); `401` only happens when a provided API key is invalid or revoked, yet MCP tells the caller `"API key required to look up paid transactions"`.
  9. **Missing `X-Strale-Client` header on 3 MCP tools:** `strale_search` (`tools.ts:1074`), `strale_trust_profile` (`tools.ts:1407`), and `strale_transaction` (`tools.ts:1504`) call raw `fetch()` without `X-Strale-Client`, unlike `straleGet`/`stralePost` (`tools.ts:202, 227`).
  10. **Lossy JSON Schema -> Zod conversion for narrow entry points (`tools.ts:250-271`, `entry-points.ts:148`):** `jsonSchemaPropertyToZod` drops array `items` schemas, nested object `properties`/`required`, `anyOf`/`oneOf`, `minimum`/`maximum`, `format`, `default`, and nullable type arrays like `["string", "null"]`.
  11. **Stale/contradictory MCP README:** `packages/mcp-server/README.md:78` states `strale_execute` requires authentication (contradicting line `162`), and lines `261-267` list only 5 free capabilities (while `tools.ts:317-329` has 11).

### Rank 7 — High: Major Python SDK deficit vs TypeScript SDK + Python-specific bugs
- **Who is affected:** Every Python developer and Python agent framework (LangChain, CrewAI, PydanticAI, etc.) using `straleio`.
- **Missing endpoints that TypeScript already implements:**
  - `POST /v1/do/batch` (TS `doBatch` at `packages/sdk-typescript/src/client.ts:124-139`)
  - `POST / GET / PATCH / DELETE /v1/api-keys` (TS `createApiKey`, `apiKeys`, `updateApiKey`, `revokeApiKey` at `client.ts:165-182`)
  - `POST /v1/transactions/:id/audit-token` (TS `reissueAuditToken` at `client.ts:211-222`)
- **No async client:** `packages/sdk-python/straleio/client.py:7` has an unused `import asyncio`, while `Strale` only wraps synchronous `httpx.Client` (`client.py:68`). Conversely, `Web3AssuranceClient` (`packages/sdk-python/straleio/web3_assurance.py:43-102`) is async-only, instantiates a new `httpx.AsyncClient` on every call (`web3_assurance.py:84`), omits `X-Strale-Client`, raises raw `httpx.HTTPStatusError` instead of `StraleError`, and targets a disabled endpoint (503).
- **Falsy `0` bug on `max_price_cents` (`client.py:97-98`):** `"max_price_cents": request.max_price_cents or self._default_max_price_cents` replaces `0` with `self._default_max_price_cents`. Also `DoRequest.max_price_cents: int` is a required positional field (`types.py:13`), so `default_max_price_cents` cannot be relied on cleanly with type checkers.
- **Silent redaction masking on `TransactionDetail` (`client.py:184`, `types.py:109-122`):** `input=data.get("input", {})` turns an omitted redacted `input` into `{}`, and `TransactionDetail` has no `body_redacted`, `body_redacted_reason`, or `details` fields.
- **Missing `DoResponse` fields (`types.py:44-60`, `client.py:298-318`):** Drops `usage`, `upgrade`, `unlocked`, and `_result`.
- **No `client_header` parameter** (TS has `clientHeader` at `sdk-typescript/src/types.ts:7` for wrapper attribution).

### Rank 8 — Medium-High: TypeScript SDK type bugs, missing export, unencoded paths, and browser CORS break
- **Who is affected:** TypeScript SDK users using `dry_run`, `defaultMaxPriceCents`, `reissueAuditToken`, non-trivial path inputs, or browser runtimes.
- **Unreachable `dry_run: true` overload (`packages/sdk-typescript/src/client.ts:72-73`):** `do(request: DoRequest): Promise<DoResponse>` precedes `do(request: DoRequest & { dry_run: true }): Promise<DryRunResponse>`. TypeScript always selects the first overload, forcing callers to cast (documented as a known bug in `packages/sdk-typescript/README.md:45-51`). `doBatch` (`client.ts:124-125`) orders its overloads correctly.
- **`DoRequest.max_price_cents` typed as required (`sdk-typescript/src/types.ts:30`)** even though `StraleOptions.defaultMaxPriceCents` (`types.ts:11`) provides a runtime fallback (`client.ts:79`).
- **`AuditTokenReissueResponse` is not exported** from `packages/sdk-typescript/src/index.ts:4-27`, even though `Strale.reissueAuditToken()` returns `Promise<AuditTokenReissueResponse>` (`client.ts:211-222`).
- **Missing `encodeURIComponent` on path segments:** `capability(slug)` (`client.ts:154`), `transaction(id)` (`client.ts:197`), and `reissueAuditToken(id)` (`client.ts:219`) interpolate directly into URLs (whereas `updateApiKey`/`revokeApiKey` encode at `client.ts:176, 181`). Same in Python (`client.py:145, 178`).
- **Browser CORS failure on `X-Strale-Client`:** `client.ts:287` always sends `X-Strale-Client`, which is absent from `restrictedCors.allowHeaders` (`apps/api/src/app.ts:271`) and `publicCors.allowHeaders` (`apps/api/src/app.ts:277`). Server-side Node calls are unaffected, but browser calls from allowed origins (`strale.dev`/`strale.io`) fail CORS preflight.

### Rank 9 — Medium: Async job features, auto-poll data loss, and idempotency-replay quirks
- **Who is affected:** Developers calling long-running (>10s) async capabilities, file-producing jobs, webhooks, or retrying requests with `Idempotency-Key`.
- **Missing Portfolio 2.11 async job surface in both SDKs:**
  - Request field `callback_url` on `POST /v1/do` (`apps/api/src/routes/do.ts:281-289`, `apps/api/src/openapi.ts:249`).
  - Response fields `files` and `callback` on `GET /v1/transactions/:id` (`apps/api/src/routes/transactions.ts:189-190`, `openapi.ts:1122-1148`).
  - Endpoints `GET /v1/files/:id` and `GET /v1/jobs/webhook-secret` (`apps/api/src/routes/jobs.ts:25-67`).
- **Auto-polling drops completed audit trail & files:** When `pollTransaction` / `_poll_transaction` sees `detail.status === "completed"`:
  - TS (`sdk-typescript/src/client.ts:235-247`) returns `meta: initial.meta ?? {}` (which still contains the 202 response's `{ audit: { status: "pending", ... } }`, not `detail.audit_trail`) and drops `detail.files` and `detail.callback`.
  - Python (`sdk-python/straleio/client.py:209-220`) omits `meta` entirely (`meta=None`) and drops `detail.files` and `detail.callback`.
  - While still executing, `latency_ms` on `GET /v1/transactions/:id` can be `null`, contradicting `latency_ms: number` / `int` in both SDKs.
- **Missing `/v1/do` request parameters in both SDKs:** `require_fresh` (`do.ts:271`), `max_latency_ms` (`do.ts:272-275`), and `category` (`do.ts:489`) cannot be passed via `DoRequest` in TS or Python.
- **Idempotency-replay edge cases (`apps/api/src/lib/do/idempotency.ts:122-138`):**
  - Replays return a flat body rather than `{ result, meta }`. Both SDKs tolerate flat shapes, but TS `unwrapDoResponse` (`client.ts:24-29`) leaks `meta` inside `_result`, and `DoMeta` (`sdk-typescript/src/types.ts:50-55`) omits `idempotency_replay?: boolean`, `replayed?: boolean`, and `callback` while still declaring retired SQS keys (`quality`, `execution_guidance`, `quality_warning`).
  - If the original request used `task` without `capability_slug`, replay returns `capability_used: null` (`idempotency.ts:125`), violating `string` / `str` (in Python `r.get("capability_used", "")` returns `None`).
  - If the original transaction failed (`status: "failed"`), replay returns HTTP 200 with `status: "failed"` and `output: null` (`idempotency.ts:124, 129`); both SDKs treat HTTP 200 as success and return `output: null` (in Python `r.get("output", {})` returns `None`) instead of throwing `ExecutionFailedError`.

### Rank 10 — Medium: Stripped response fields in SDKs + OpenAPI vs actual route drift
- **Who is affected:** Developers inspecting capability/transaction metadata in SDKs, and anyone generating clients or docs from `GET /openapi.json`.
- **SDK types omit live response fields:**
  - `Capability` (`sdk-typescript/src/types.ts:140-148`, `sdk-python/straleio/types.py:75-84` & `client.py:321-330`) omits 10 fields returned by `GET /v1/capabilities` / `GET /v1/capabilities/:slug` (`apps/api/src/routes/capabilities.ts:83-100, 259-263`): `transparency_tag`, `geography`, `data_source`, `is_free_tier`, `search_tags` (list), `freshness_level` (list), `last_tested_at` (list), `cost_class`, `last_customer_call_at`, and `partOfSolutions` (detail — note camelCase key in an otherwise snake_case API). Python's `_parse_capability` discards all of them at runtime.
  - `Transaction` (`sdk-typescript/src/types.ts:159-167`, `sdk-python/straleio/types.py:96-105`) omits `type` and `solution_slug` (`transactions.ts:50-54`).
  - `TransactionDetail` (`sdk-typescript/src/types.ts:189-209`, `sdk-python/straleio/types.py:109-122`) omits `type`, `solution_slug`, `audit_trail`, `transparency_marker`, `data_jurisdiction`, `is_free_tier`, `files`, `callback` (plus Python omits `details`, `body_redacted`, `body_redacted_reason`).
- **OpenAPI (`apps/api/src/openapi.ts` & `openapi-public-paths.ts`) disagrees with actual routes:**
  1. `POST /v1/do` HTTP 202 (`openapi.ts:412, 434-443`) documents flat `{ transaction_id, status: "pending", ... }`, whereas `apps/api/src/lib/do/dispatch.ts:1516-1549` returns `{ result: { status: "executing", ... }, meta: { audit: { status: "pending", ... } } }`.
  2. `GET /v1/suggest/typeahead` (`openapi.ts:1313-1325`) documents `{ matches: [...] }`, whereas `apps/api/src/lib/suggest.ts:484-487, 549` returns `{ results: [...], total: number }`.
  3. `DoRequest` (`openapi.ts:239-251`) omits `category`, `require_fresh`, `max_latency_ms`, omits the `max_price_cents <= 2000` ceiling (`do.ts:190, 317`), and types `timeout_seconds` as `integer` while the description (`openapi.ts:247`) and handler (`do.ts:259`) accept fractional positive finite numbers.
  4. `Error.error_code` enum (`openapi.ts:21`) omits `invalid_input` (`apps/api/src/lib/errors.ts:12`, `input-validation.ts:45`) and `internal_error` (`apps/api/src/app.ts:212`).
  5. `GET /v1/transactions` & `GET /v1/transactions/{id}` (`openapi.ts:994, 1110`) list `status` enum `["completed", "failed", "pending"]`, omitting `"executing"` (`dispatch.ts:954, 1388`), and omit `type`, `solution_slug`, `audit_trail`, `input`, `is_free_tier`, `details`.
  6. `GET /v1/capabilities/{slug}` (`openapi.ts:356`) references `Capability` (which includes list-only `search_tags`/`freshness_level`/`last_tested_at` and omits `partOfSolutions` from `capabilities.ts:262`).
  7. `GET /v1/solutions/{slug}` (`openapi.ts:394`) references `Solution` (omitting `steps`, `input_schema`, `example_input`, `example_output`, `extends_with`, `related_solutions`, `component_sum_cents`, `marketing_name`, `long_description`, `agent_description`, `value_tier`, `target_audience` from `solutions.ts:203-247`).
  8. `GET /v1/demand-signals` is listed in `openapi-public-paths.ts:7` without `security`, yet `apps/api/src/routes/demand-signals.ts:32` requires `adminOnly` auth.
  9. `GET /v1/transactions/{id}/dispute` (`openapi.ts:1012-1016`) omits auth and `token`/`expires_at` query params required by `apps/api/src/routes/dispute.ts:280-316`.
  10. `GET /v1/verify/{transactionId}` (`openapi.ts:1209-1240`) omits `redacted`, `redaction_reason`, `deletion_reason`, `legacy`, `legacy_reason`, `chain.redacted_links`, `chain.redacted_by_reason`, `chain.first_broken_link_id` (`apps/api/src/routes/verify.ts:71-86, 194-244`).
  11. `POST /v1/wallet/topup` (`openapi.ts:856, 870-877`) omits `maximum: 1000000` (`wallet.ts:22, 60`) and the response's `auto_topup` echo (`wallet.ts:146-148`).
  12. `POST /v1/auth/register` (`openapi.ts:660-688`) omits `getting_started` (`auth.ts:203-221`).
  13. 20+ routes in `apps/api/src/openapi-public-paths.ts:3-30` (including `/v1/audit/{transactionId}`, `/v1/transactions/{id}/verify`, `/v1/platform/facts`, `/v1/capabilities/health`, and `/v1/public/ops/*`) have stub OpenAPI entries with no query parameters or response schemas.
  14. `GET /v1/transactions` (`transactions.ts:47`) and `GET /v1/wallet/transactions` (`wallet.ts:253`) hard-limit to 100 rows with no pagination; this cap is undocumented in OpenAPI and SDKs.

---

## 2. Endpoint Coverage Matrix

Public and authenticated caller endpoints (admin `/v1/admin/*`, `/v1/internal/*`, `/v1/ops-read/*`, Stripe `/webhooks/stripe`, OAuth `/oauth/*`, and website redirect routes are excluded as non-SDK surfaces).

| Endpoint | API Route Reference | OpenAPI | TS SDK | Python SDK | MCP Server |
|---|---|---|---|---|---|
| `POST /v1/do` | `routes/do.ts:199` | `openapi.ts:401` (202 shape drift) | `do()` (`client.ts:74`) — partial | `do()` (`client.py:90`) — partial | `strale_execute` (`tools.ts:938`) — partial |
| `POST /v1/do/batch` | `routes/do-batch.ts:92` | `openapi.ts:466` | `doBatch()` (`client.ts:126`) | Missing | `strale_execute_batch` (`tools.ts:1006`, non-connector, no `timeout_seconds`) |
| `GET /v1/capabilities` | `routes/capabilities.ts:15` | `openapi.ts:327` | `capabilities()` (`client.ts:144`) — partial types | `capabilities()` (`client.py:138`) — strips fields | Startup cache + `strale_search` (`tools.ts:651`) |
| `GET /v1/capabilities/:slug` | `routes/capabilities.ts:122` | `openapi.ts:349` (schema drift) | `capability(slug)` (`client.ts:153`) — partial types | `capability(slug)` (`client.py:143`) — strips fields | Missing (reads startup cache) |
| `GET /v1/capabilities/health` | `routes/capabilities.ts:106` | `openapi-public-paths.ts:4` (stub) | Missing | Missing | Missing |
| `GET /v1/solutions` | `routes/solutions.ts:14` | `openapi.ts:363` | Missing | Missing | Startup cache + `strale_search` (`tools.ts:661`) |
| `GET /v1/solutions/:slug` | `routes/solutions.ts:105` | `openapi.ts:387` (schema drift) | Missing | Missing | Missing |
| `POST /v1/solutions/:slug/execute` | `routes/solution-execute.ts:55` | `openapi-public-paths.ts:9,40` | Missing | Missing | **Broken** (`strale_execute` sends solution slugs to `/v1/do`) |
| `GET /v1/wallet/balance` | `routes/wallet.ts:208` | `openapi.ts:817` | `balance()` (`client.ts:160`) | `balance()` (`client.py:150`) | `strale_balance` (`tools.ts:1273`) |
| `POST /v1/wallet/topup` | `routes/wallet.ts:43` | `openapi.ts:841` | Missing | Missing | Missing |
| `GET /v1/wallet/auto-topup` | `routes/wallet.ts:162` | `openapi.ts:885` | Missing | Missing | Missing |
| `PUT /v1/wallet/auto-topup` | `routes/wallet.ts:168` | `openapi.ts:897` | Missing | Missing | Missing |
| `DELETE /v1/wallet/auto-topup` | `routes/wallet.ts:193` | `openapi.ts:923` | Missing | Missing | Missing |
| `GET /v1/wallet/transactions` | `routes/wallet.ts:228` | `openapi.ts:935` | Missing | Missing | Missing |
| `GET /v1/transactions` | `routes/transactions.ts:24` | `openapi.ts:973` | `transactions()` (`client.ts:187`) — partial types | `transactions()` (`client.py:160`) — partial types | Missing |
| `GET /v1/transactions/:id` | `routes/transactions.ts:69` | `openapi.ts:1091` | `transaction(id)` (`client.ts:196`) — partial types | `transaction(id)` (`client.py:176`) — partial types | `strale_transaction` (`tools.ts:1480`) |
| `DELETE /v1/transactions/:id` | `routes/transactions.ts:346` | `openapi.ts:1084` | Missing | Missing | Missing |
| `GET /v1/transactions/:id/verify` | `routes/transactions.ts:229` | `openapi-public-paths.ts:5` (stub) | Missing | Missing | Missing |
| `POST /v1/transactions/:id/audit-token` | `routes/transactions.ts:421` | `openapi.ts:1029` | `reissueAuditToken()` (`client.ts:211`) | Missing | Missing |
| `GET /v1/transactions/:id/dispute` | `routes/dispute.ts:280` | `openapi.ts:1012` (incomplete) | Missing | Missing | Missing |
| `POST /v1/transactions/:id/dispute` | `routes/dispute.ts:87` | `openapi.ts:1017` | Missing | Missing | Missing |
| `GET /v1/files/:id` | `routes/jobs.ts:25` | `openapi.ts:1161` | Missing | Missing | Missing |
| `GET /v1/jobs/webhook-secret` | `routes/jobs.ts:57` | `openapi.ts:1179` | Missing | Missing | Missing |
| `GET /v1/audit/:transactionId` | `routes/audit.ts:411` | `openapi-public-paths.ts:29` (stub) | Missing | Missing | Missing |
| `GET /v1/verify/:transactionId` | `routes/verify.ts:45` | `openapi.ts:1194` (incomplete) | Missing | Missing | Missing |
| `POST /v1/api-keys` | `routes/api-keys.ts:51` | `openapi.ts:293` | `createApiKey()` (`client.ts:165`) | Missing | Missing |
| `GET /v1/api-keys` | `routes/api-keys.ts:75` | `openapi.ts:300` | `apiKeys()` (`client.ts:170`) | Missing | Missing |
| `PATCH /v1/api-keys/:id` | `routes/api-keys.ts:88` | `openapi.ts:308` | `updateApiKey()` (`client.ts:175`) | Missing | Missing |
| `DELETE /v1/api-keys/:id` | `routes/api-keys.ts:107` | `openapi.ts:317` | `revokeApiKey()` (`client.ts:180`) | Missing | Missing |
| `POST /v1/auth/register` | `routes/auth.ts:50` | `openapi.ts:635` | Missing | Missing | Missing |
| `POST /v1/signup` | `app.ts:542`, `routes/auth.ts:457` | `openapi-public-paths.ts:6,49` | Missing | Missing | Missing |
| `POST /v1/auth/recover` | `routes/auth.ts:243` | `openapi.ts:699` | Missing | Missing | Missing |
| `POST /v1/auth/recover/confirm` | `routes/auth.ts:316` | `openapi.ts:739` | Missing | Missing | Missing |
| `POST /v1/auth/api-key` | `routes/auth.ts:430` | `openapi.ts:790` | Missing | Missing | Missing |
| `DELETE /v1/auth/me` | `routes/auth.ts:401` | `openapi.ts:782` | Missing | Missing | Missing |
| `POST /v1/suggest` | `routes/suggest.ts:86` | `openapi.ts:1251` | Missing | Missing | Missing |
| `GET /v1/suggest/typeahead` | `routes/suggest.ts:45` | `openapi.ts:1293` (`matches` vs `results` drift) | Missing | Missing | Internal via `strale_search` (`tools.ts:1073`) |
| `GET /v1/platform/facts` | `routes/platform-facts.ts:60` | `openapi-public-paths.ts:14` (stub) | Missing | Missing | Internal via `strale_getting_started` (`tools.ts:854`) |
| `GET /v1/demand-signals/categories` | `routes/demand-signals.ts:83` | `openapi-public-paths.ts:8` (stub) | Missing | Missing | Missing |
| `POST /v1/web3-assurance` *(off -> 503)* | `web3-assurance/routes.ts:48` | `openapi.ts:566` | Missing | `Web3AssuranceClient` / `strale_web3_guard` (`web3_assurance.py:43,105`) | `strale_web3_assurance` (`tools.ts:1580`, non-connector) |
| `GET /v1/web3-assurance/{methodology,source-quality,bridge-config-index,trust-index}` | `app.ts:553-556` | `openapi-public-paths.ts:10-13` (stubs) | Missing | Missing | Missing |
| `GET /v1/public/ops/trust/{capabilities,solutions}/batch` | `routes/public-trust.ts:139,148` | `openapi-public-paths.ts:27-28,45` | Missing | Missing | Startup cache + `strale_trust_profile` (`tools.ts:691,717,1401`) |
| `GET /v1/public/ops/{tests/*,limitations/*,onboarding/readiness}` (12 routes) | `app.ts:578-601` | `openapi-public-paths.ts:15-26` (stubs) | Missing | Missing | Missing |
| `GET /health` | `app.ts:424` | `openapi.ts:1344` | Missing | Missing | Missing (`strale_ping` does zero I/O) |
| `GET /x402/catalog`, `GET\|POST /x402/v2/:slug`, `GET\|POST /x402/v2/solutions/:slug`, `/.well-known/x402*` | `routes/x402-gateway-v2.ts:1102,1184,1553`, `app.ts:744-757` | Dynamic merge in `app.ts:495-514` | Missing | Missing | Handoff URLs only (`tools.ts:450-455`) |

---

## 3. Parameters, Fields & Error Codes Wrong or Ignored

### Request parameters ignored or mis-typed
- **`POST /v1/do` (`apps/api/src/routes/do.ts:254-289, 489`):**
  - `callback_url` — missing from TS (`sdk-typescript/src/types.ts:22-37`), Python (`sdk-python/straleio/types.py:9-33`), and MCP (`packages/mcp-server/src/tools.ts:945-966`).
  - `require_fresh`, `max_latency_ms`, `category` — missing from TS, Python, MCP, and `openapi.ts:239-251`.
  - `timeout_seconds` — missing from MCP `strale_execute` (`tools.ts:945-966`) and `strale_execute_batch` (`tools.ts:1011-1029`). In TS/Python/OpenAPI it is typed/documented as `int`/`integer`, though the API accepts positive finite numbers clamped to `[5, 60]` (`do.ts:258-266`, `do-batch.ts:125-129`).
  - `idempotency_key`, `dry_run`, `task` — missing from MCP `strale_execute` (`tools.ts:945-966`).
  - `max_price_cents` — typed as required in TS (`types.ts:30`) and Python (`types.py:13`) even when `defaultMaxPriceCents` / `default_max_price_cents` is configured; Python's `or` fallback (`client.py:97-98`) clobbers explicit `0`.
- **`GET /v1/suggest/typeahead` (`apps/api/src/routes/suggest.ts:45-59`):** MCP `strale_search` (`tools.ts:1045-1073`) does not expose `geo` or `type` query filters, and drops to local search when `category` is passed.
- **`Strale-Version` request header (`apps/api/src/lib/versioning.ts:14`):** Not configurable in TS, Python, or MCP.

### Response fields wrong, stale, or ignored
- **`DoResponse` / `DoMeta`:**
  - TS `DoMeta` (`sdk-typescript/src/types.ts:50-55`) lists retired SQS keys (`quality`, `execution_guidance`, `quality_warning`) and omits live keys (`idempotency_replay`, `replayed`, `callback`).
  - TS (`client.ts:23-35`) and Python (`client.py:298-318`) omit `unlocked` (progressive unlock block in `dispatch.ts:553-559`). Python also omits `usage`, `upgrade`, and `_result`.
  - `capability_used` and `output` can be `null` on idempotency replays (`apps/api/src/lib/do/idempotency.ts:125, 129`), breaking non-null SDK typings.
  - Auto-polling in both SDKs discards `detail.audit_trail`, `detail.files`, and `detail.callback` (`sdk-typescript/src/client.ts:235-247`, `sdk-python/straleio/client.py:209-220`).
- **`Capability`:** Both SDKs omit 10 live fields (`capabilities.ts:83-100, 259-263`); Python actively drops them in `_parse_capability` (`client.py:321-330`).
- **`Transaction` / `TransactionDetail`:** Both SDKs omit `type`, `solution_slug`, `audit_trail`, `transparency_marker`, `data_jurisdiction`, `is_free_tier`, `files`, `callback` (`transactions.ts:50-54, 99-128, 187-191`), type `capability_slug` as non-null despite solution rows returning `null`, and type `latency_ms` as non-null despite in-flight rows returning `null`. Python also omits `details`, `body_redacted`, `body_redacted_reason`.
- **Response headers ignored everywhere:** `X-Credits-Remaining`, `X-Cost-Cents`, `X-Credits-Currency`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `Retry-After`, `Strale-Version`, `Link`.

### Error-code parity table
All 29 codes in `apps/api/src/lib/errors.ts:6-50` plus `internal_error` (`apps/api/src/app.ts:212`):

| Error code | HTTP status(es) in API | In `openapi.ts:21` | In TS `ErrorCode` (`types.ts:236`) | Typed class (TS / Py) | Status overwritten by subclass? |
|---|---|---|---|---|---|
| `insufficient_balance` | 402 | Yes | Yes | `InsufficientBalanceError` | No (402) |
| `no_matching_capability` | 404 | Yes | Yes | `NoMatchingCapabilityError` | No (404) |
| `capability_unavailable` | 503 | Yes | Yes | `CapabilityUnavailableError` | No (503) |
| `execution_failed` | 500, 503 | Yes | Yes | `ExecutionFailedError` | **Yes** (503 -> 500) |
| `timeout_exceeded` | 503 | Yes | Yes | `TimeoutExceededError` | **Yes** (503 -> 408) |
| `invalid_request` | 400, 409, 413 | Yes | Yes | `InvalidRequestError` | **Yes** (409/413 -> 400) |
| `rate_limited` | 429, 503 | Yes | Yes | `RateLimitedError` | **Yes** (503 -> 429) |
| `unauthorized` | 401, 403 | Yes | Yes | `UnauthorizedError` | **Yes** (403 -> 401) |
| `not_found` | 404 | Yes | Yes | `NotFoundError` | No (404) |
| `spend_cap_exceeded` | 429 | Yes | Yes | Base `StraleError` | No |
| `key_hourly_cap_exceeded` | 429 | Yes | Yes | Base `StraleError` | No |
| `key_total_cap_exceeded` | 429 | Yes | Yes | Base `StraleError` | No |
| `primary_key_required` | 403 | Yes | Yes | Base `StraleError` | No |
| `active_key_limit_exceeded` | 409 | Yes | Yes | Base `StraleError` | No |
| `budget_exceeded` | 402 | Yes | **No** | Base `StraleError` | No |
| `invalid_input` | 400 (enforce mode) | **No** | **No** | Base `StraleError` | No |
| `internal_error` | 500 | **No** | **No** | Base `StraleError` | No |
| `idempotency_key_reused` | 409 | Yes | **No** | Base `StraleError` | No |
| `request_in_progress` | 409 | Yes | **No** | Base `StraleError` | No |
| `payment_failed` | 402, 502, 503 | Yes | **No** | Base `StraleError` | No |
| `payment_already_used` | 409 | Yes | **No** | Base `StraleError` | No |
| `transaction_finalization_failed` | 500 | Yes | **No** | Base `StraleError` | No |
| `freshness_check_failed` | 422 | Yes | **No** | Base `StraleError` | No |
| `latency_threshold_exceeded` | 422 | Yes | **No** | Base `StraleError` | No |
| `locked` | 423 | Yes | **No** | Base `StraleError` | No |
| `token_expired` | 401, 410 | Yes | **No** | Base `StraleError` | No |
| `legacy_token_sunset` | 401, 410 | Yes | **No** | Base `StraleError` | No |
| `capability_degraded` | — *(unused in current routes)* | Yes | **No** | Base `StraleError` | No |
| `below_quality_threshold` | — *(retired with SQS)* | Yes | **No** | Base `StraleError` | No |
| `migration_failed` | 500 *(admin-only)* | Yes | **No** | Base `StraleError` | No |

*(Note: `packages/mcp-server/src/tools.ts:532, 634` also checks for a non-existent `invalid_api_key` error code.)*

---

## 4. TypeScript SDK vs Python SDK Differences

| Dimension | TypeScript SDK (`packages/sdk-typescript`) | Python SDK (`packages/sdk-python`) |
|---|---|---|
| **Package version** | `0.1.4` (`package.json:3`) | `0.1.5` (`pyproject.toml:7`) |
| **Client attribution header** | `straleio-js/0.1.4` (`package-version.ts:2`), overridable via `clientHeader` (`types.ts:7`) | `straleio-python/0.1.5` (`client.py:74`), **not overridable** |
| **Constructor signature** | `new Strale({ apiKey, baseUrl, defaultMaxPriceCents, timeout, pollInterval, maxPollWait, clientHeader })` (`client.ts:53`) | `Strale(api_key, *, base_url=..., default_max_price_cents=..., timeout=..., poll_interval=..., max_poll_wait=...)` (`client.py:50`) |
| **Time units & defaults** | Milliseconds: `timeout = 60_000`, `pollInterval = 2_000`, `maxPollWait = 120_000`, `MIN_BATCH_TIMEOUT = 120_000` (`client.ts:38-42`) | Seconds (float): `timeout = 60.0`, `poll_interval = 2.0`, `max_poll_wait = 120.0`, no batch timeout (`client.py:26-28`) |
| **Timeout handling** | **Broken**: `AbortSignal.timeout()` throws `TimeoutError`, catch checks `AbortError` (`client.ts:294, 306`) -> becomes `execution_failed` status `0` | Catches `httpx.TimeoutException` (`client.py:257`) -> raises plain `StraleError("timeout_exceeded", ..., 408)` (not `TimeoutExceededError`) |
| **Async / Sync** | Async (`Promise`) via native `fetch` | Sync-only `Strale` via `httpx.Client` (unused `import asyncio` at `client.py:7`); `Web3AssuranceClient` is async-only (`web3_assurance.py:56`) |
| **Resource lifecycle** | Stateless (`fetch`) | Holds `httpx.Client` pool; supports `close()` and `with Strale(...)` (`client.py:78-86`) |
| **Retries** | None | None |
| **Methods only in TS** | `doBatch()`, `createApiKey()`, `apiKeys()`, `updateApiKey()`, `revokeApiKey()`, `reissueAuditToken()` (`client.ts:124-222`) | None of these exist |
| **Modules only in Python** | None | `Web3AssuranceClient`, `Web3AssuranceResult`, `strale_web3_guard` (`web3_assurance.py`, targeting disabled 503 endpoint) |
| **`do()` input style** | Plain object `DoRequest`; `max_price_cents ?? defaultMaxPriceCents` (`client.ts:79`) | Dataclass `DoRequest(max_price_cents=...)`; `request.max_price_cents or default_max_price_cents` (`client.py:97` — falsy `0` bug) |
| **`do()` dry-run typing** | Broken overload order always returns `Promise<DoResponse>` (`client.ts:72-73`) | Returns `Union[DoResponse, DryRunResponse]` (`client.py:90`) |
| **`DoResponse` fields** | Has `_result`, `meta`, `free_tier`, `usage`, `upgrade` (`types.ts:58-66`) | Missing `_result`, `usage`, `upgrade` (`types.py:44-60`) |
| **`TransactionDetail` fields** | Has `details`, `body_redacted`, `body_redacted_reason`; `input` nullable (`types.ts:189-209`) | Missing `details`, `body_redacted`, `body_redacted_reason`; missing `input` coerced to `{}` (`client.py:184`) |
| **`StraleError` properties** | `errorCode`, `statusCode`, `details` (`undefined` if absent), plus `fix`, `retryable`, `nextStep` (`errors.ts:7-29`) | `error_code`, `status_code`, `details` (defaults to `{}`); **no** `fix`, `retryable`, `next_step` (`errors.py:11-21`) |
| **Error subclasses** | Same 9 subclasses (`errors.ts:32-101`); `ErrorCode` union restricts to 14 codes (`types.ts:236-250`) | Same 9 subclasses (`errors.py:24-69`); `error_code` is untyped `str` |
| **Path URL-encoding** | Encoded on `updateApiKey`/`revokeApiKey` (`client.ts:176, 181`), unencoded on `capability`/`transaction`/`reissueAuditToken` (`client.ts:154, 197, 219`) | Unencoded everywhere (`client.py:145, 178`) |
| **Test coverage** | 3 unit test files (`test/actionable-errors.test.mjs`, `api-keys.test.mjs`, `do-batch.test.mjs`) — none test `do()` polling, timeout, or error status codes | 1 unit test file (`tests/test_client_header.py`) — tests header/version only |

---

## 5. Additional Agent Developer Footguns

Consolidated checklist of things an agent developer integrating Strale is likely to trip over (beyond missing endpoints above):

1. **No idempotency key on MCP `strale_execute` (`packages/mcp-server/src/tools.ts:945-966`):** Retrying a paid tool call after a transport drop or timeout risks a double charge; only `strale_execute_batch` accepts `idempotency_key`.
2. **No x402 support in either SDK:** Agents with a funded USDC wallet on Base cannot use `straleio` (TS or Python) at all; they must hand-roll HTTP 402 challenge parsing and `PAYMENT-SIGNATURE` / `X-PAYMENT` retries.
3. **No automatic handling of `409 request_in_progress`:** When retrying with the same `Idempotency-Key` while the first attempt is still running, the API returns HTTP `409` with `error_code: "request_in_progress"` and `details.retry_after_seconds: 2` (`apps/api/src/lib/do/idempotency.ts:101-108`). Both SDKs throw an untyped `StraleError` instead of retrying or exposing a typed error.
4. **Silent success on replayed failed calls:** Replaying an `Idempotency-Key` whose original `/v1/do` failed returns HTTP 200 with `status: "failed"`, `output: null` (`apps/api/src/lib/do/idempotency.ts:122-138`), which both SDKs return without throwing.
5. **Untyped capability `inputs` and `output`:** Both SDKs type `inputs` and `output` as `Record<string, unknown>` / `Dict[str, Any]` with no schema validation or codegen helper, and `Capability` omits `is_free_tier`, `geography`, `freshness_level`, `cost_class`, and `last_tested_at` — forcing developers to guess free vs paid tools or inspect raw JSON.
6. **Silent `max_price_cents` ceiling:** `POST /v1/do` rejects `max_price_cents > 2000` (€20) with HTTP 400 (`apps/api/src/routes/do.ts:190, 317-325`) and `POST /v1/do/batch` rejects `max_total_price_cents > 10000` (€100) (`apps/api/src/routes/do-batch.ts:122-124`). Neither limit is documented in TS/Python SDK types or docstrings (and the `/v1/do` limit is also missing from `openapi.ts:246`).
7. **Inconsistent error details on `InsufficientBalanceError` vs `budget_exceeded`:** `InsufficientBalanceError` extracts `wallet_balance_cents` and `required_cents` (`sdk-typescript/src/errors.ts:39-40`, `sdk-python/straleio/errors.py:27-28`), which works for `insufficient_balance`, but `budget_exceeded` (also HTTP 402, `do.ts:498-507`) arrives as plain `StraleError` with `actual_price_cents` and `max_price_cents` instead — easy to confuse when catching 402s.
8. **Misleading `strale_web3_assurance` / `Web3AssuranceClient`:** Both MCP and Python SDK expose and document Web3 Assurance as a live pre-transaction gate (`strale_web3_guard` in `web3_assurance.py:165-170` even silently fails open with `X-Strale-Verdict: skipped:fetch-error` on every 503!), which means a developer dropping `strale_web3_guard` into FastAPI gets **zero protection** and only sees a response header explaining why if they inspect headers.
9. **No way to inspect spend/rate headers or remaining credits on `do()` without a second call:** `POST /v1/do` returns `X-Credits-Remaining`, `X-Cost-Cents`, and free-tier `X-RateLimit-*` headers (`dispatch.ts:51-57`, `free-tier-allowance.ts:64-66`), and `GET /v1/transactions` is capped at 100 items with no pagination (`transactions.ts:47`), neither of which is surfaced in the SDKs.
10. **Unclear `STRALE_MAX_PRICE_CENTS` validation in `strale-mcp` (`packages/mcp-server/src/server.ts:29-32`):** Invalid env var values parse to `NaN`, serialize as `max_price_cents: null`, and fail every authenticated tool call with a confusing API 400 error.

---

## 6. Verification Notes & Uncertainty

- All findings above were verified directly by reading the source files in a fresh clone of `strale-io/strale` at commit `29ed4c81`.
- **Uncertainties / items not verified at runtime:**
  - `INPUT_VALIDATION_MODE` in production was not checked (no production DB or `.env` access); `invalid_input` (`apps/api/src/lib/input-validation.ts:44-48`) is only emitted when `INPUT_VALIDATION_MODE=enforce` is set in the runtime environment.
  - `WEB3_ASSURANCE_ENABLED` in production was not checked directly, though `apps/api/src/web3-assurance/enabled.ts:1-9` and `apps/api/src/openapi.ts:569-571` both state it has been switched off by default since 2026-12-20.
  - Published npm (`straleio@0.1.4`, `strale-mcp@0.2.13`) and PyPI (`straleio==0.1.5`) package tarballs were not downloaded to check whether they match the current `main` tree; this audit reflects the source in `strale-io/strale@29ed4c81`.
