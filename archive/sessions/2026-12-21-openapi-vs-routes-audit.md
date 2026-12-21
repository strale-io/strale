# OpenAPI vs. Route Handlers Audit

- **Date:** 2026-12-21 (CET, Europe/Stockholm)
- **Repository:** `strale-io/strale`
- **Audited commit:** `29ed4c81ce34e8568199ca4f00f1a988ea0c79ce`
- **Scope:** Static comparison of the OpenAPI 3.1.0 specification served at `GET /openapi.json` (`apps/api/src/openapi.ts`, `apps/api/src/openapi-public-paths.ts`, `apps/api/src/openapi-internal-routes.ts`, and the runtime x402 merger `getX402OpenApiPaths()` in `apps/api/src/routes/x402-gateway-v2.ts` / `apps/api/src/app.ts:495-514`) against every mounted route handler in `apps/api/src/routes/`, `apps/api/src/web3-assurance/`, `apps/api/src/app.ts`, and their directly called dispatch/validation/error helpers.
- **Note:** Report only — no code was modified, and no `.env` files, production databases, or external APIs were accessed.

---

## Executive Summary

The repository enforces route-existence coverage via `apps/api/src/openapi-routes.test.ts` (`routeCoverage()`), so **no documented path points to a non-existent Hono route**. However, the **contracts inside those paths have drifted significantly** across schemas, required parameters, auth rules, status enums, error codes, and response wrappers:

- **11 P0 (Critical / Integration-Breaking)** mismatches where a developer following `/openapi.json` hits immediate runtime crashes, `undefined` fields, broken polling loops, or unexpected `400`/`401`/`403`/`503` failures.
- **10 P1 (High Impact)** mismatches including missing core catalog fields (`GET /v1/solutions/{slug}` omits `input_schema` and `steps` while listing 6 absent fields), global `Error` enum drift (`invalid_input` and `internal_error` missing), 26 stubbed public endpoints in `openapi-public-paths.ts` (one with an undocumented required query parameter and three violating the claimed standard error envelope), x402 response-wrapper drift, and 27 invalid OpenAPI 3.1 `nullable: true` declarations.
- **8 P2 (Medium Impact)** mismatches covering undocumented limits, headers (`Strale-Version`, `X-RateLimit-*`, `X-Credits-Currency`), optional request bodies, error status codes (`401`/`413`/`429`/`500`/`503`), and `GET /v1/pricing`.
- **4 P3 (Low Impact)** mismatches covering minor examples, unreachable `400` declarations, and missing metadata fields (`GET /health` `commit`, `ETag`/`304` on Agent Card).

---

## P0 — Critical / Integration-Breaking

### 1. `POST /v1/do` HTTP 202 async response: wrong top-level shape and wrong `status` value (`"pending"` vs `"executing"`)
- **OpenAPI:** `apps/api/src/openapi.ts:412`, `430-446`
  - Description and `202` schema declare a flat object: `{ transaction_id, status: "pending", capability_used, price_cents, poll_url }`.
- **Route / Handler:** `apps/api/src/lib/do/dispatch.ts:1515-1551` (called from `apps/api/src/routes/do.ts:922`)
  - Returns a wrapped object:
    ```json
    {
      "result": {
        "transaction_id": "...",
        "status": "executing",
        "capability_used": "...",
        "price_cents": 15,
        "wallet_balance_cents": 185,
        "poll_url": "/v1/transactions/..."
      },
      "meta": {
        "callback": { "registered": true, "signature_header": "Strale-Signature", "secret_url": "/v1/jobs/webhook-secret" },
        "audit": { "status": "pending", "shareable_url": "...", "shareable_url_expires_at": "...", "poll_url": "/v1/transactions/..." }
      }
    }
    ```
  - `meta.callback` is included when `callback_url` was passed (`dispatch.ts:1526-1534`).
- **What a developer hits:** Reading `body.transaction_id` or `body.poll_url` returns `undefined`. Checking `body.status === "pending"` (or `body.result.status === "pending"`) evaluates to `false`, breaking async job handoff on the first long-running capability.

### 2. `POST /v1/do` idempotency replay: returns a flat object with NO `result` wrapper
- **OpenAPI:** `apps/api/src/openapi.ts:247`, `252-287`, `421-429`
  - `DoResponse` wraps execution fields under `result: { transaction_id, status, capability_used, price_cents, latency_ms, wallet_balance_cents, output, provenance }` and `meta: { audit }`.
  - Line 247 states: *"a completed key replays HTTP 200 with `meta.idempotency_replay=true`"*, implying the same `DoResponse` shape; `meta.idempotency_replay` is also missing from `DoResponse.properties.meta`.
- **Route / Handler:** `apps/api/src/lib/do/idempotency.ts:122-138` (called from `apps/api/src/routes/do.ts:381` and `apps/api/src/lib/do/dispatch.ts:973`)
  - Returns `{ transaction_id, status, capability_used, price_cents, latency_ms, wallet_balance_cents, output, provenance, meta: { idempotency_replay: true, audit } }` at top level — **no `result` wrapper**, and **no `X-Credits-Remaining` / `X-Cost-Cents` / `X-Credits-Currency` headers**.
  - Note: an x402 replay in `apps/api/src/lib/do/dispatch.ts:322-331` *does* keep the `result` wrapper and sets `meta.replayed: true` (also undocumented).
- **What a developer hits:** Any client retrying a `POST /v1/do` call with `Idempotency-Key` and accessing `response.result.output` crashes with a `TypeError` / null dereference on the replayed `200`.

### 3. `GET /v1/transactions/{id}` and `GET /v1/transactions`: wrong `status` enum (`"pending"` vs `"executing"`) and missing core fields (`audit_trail`, `input`, `type`, `solution_slug`, `is_free_tier`, `details`)
- **OpenAPI:**
  - `GET /v1/transactions` (`apps/api/src/openapi.ts:973-1010`): item `status` enum is `["completed", "failed", "pending"]` (`994`); `latency_ms` is non-nullable integer (`997`); omits `solution_slug` and `type`.
  - `GET /v1/transactions/{id}` (`apps/api/src/openapi.ts:1091-1158`): `status` enum is `["completed", "failed", "pending"]` (`1110`); `capability_slug` (`1111`) and `latency_ms` (`1115`) are non-nullable; omits `input`, `audit_trail`, `type`, `solution_slug`, `is_free_tier`, and `details` (even though line 1095 explicitly says authenticated callers receive `audit trail`).
- **Route / Handler:** `apps/api/src/routes/transactions.ts:32-55`, `97-153`, `172-192`; `apps/api/src/lib/do/dispatch.ts:356, 663, 954, 1388`; `apps/api/src/routes/solution-execute.ts:218`
  - Running transactions are inserted and polled with **`status: "executing"`**, never `"pending"`.
  - `GET /v1/transactions` returns `solution_slug` (`string | null`), `type` (`"solution" | "capability"`), and `capability_slug: r.capability_slug ?? r.solution_slug`, with nullable `latency_ms` (`transactions.ts:37, 50-54`).
  - `GET /v1/transactions/{id}` returns `type`, `solution_slug`, `is_free_tier`, plus (authenticated only) `input`, `audit_trail`, and `details` (when `error` is non-null). For solution transactions, `capability_slug` is `null` (`transactions.ts:103, 136`). Also missing `401` (invalid bearer via `optionalAuthMiddleware`), `429` (`rateLimitByKey(10, 1000)` on detail, `5, 1000` on list), and `x-ratelimit` on detail.
- **What a developer hits:** An async polling loop written as `while (tx.status === "pending")` exits immediately on the first poll while the job is still `"executing"` and treats `output: null` as final. Typed SDKs drop `audit_trail` / `input` / `solution_slug` or fail schema validation on `null` `capability_slug` or `latency_ms`.

### 4. `GET /v1/suggest/typeahead`: wrong top-level key (`matches` vs `results`) and missing `total` and item fields
- **OpenAPI:** `apps/api/src/openapi.ts:1306-1330`
  - Declares `200` body as `{ matches: [{ slug, name, type, price_cents, category }] }`.
- **Route / Handler:** `apps/api/src/routes/suggest.ts:62-75` + `apps/api/src/lib/suggest.ts:470-487, 520-549`
  - Returns `{ results: TypeaheadResult[], total: number }`, where each item has `{ type, slug, name, description, category, price_cents, geography, is_free_tier?, step_count?, match_snippet?, also_available_for? }`.
  - Also note: `type` query filter silently falls back to unfiltered results if zero items match (`lib/suggest.ts:544-547`).
- **What a developer hits:** Reading `data.matches` always yields `undefined`; autocomplete UIs or agent discovery code built from the spec return zero matches on every query.

### 5. `POST /v1/do`: `max_price_cents` is required for ALL authenticated calls (including free-tier) and capped at `2000` (€20)
- **OpenAPI:** `apps/api/src/openapi.ts:246`
  - `max_price_cents`: `"Maximum price willing to pay (EUR cents). Required for authenticated requests to paid capabilities."` No `minimum` or `maximum` constraint.
- **Route / Handler:** `apps/api/src/routes/do.ts:190, 302-327`
  - When `user` is authenticated, `max_price_cents` is checked **before** capability lookup: missing, `null`, non-number, `<= 0` (`do.ts:303-315`), or `> 2000` (`MAX_PRICE_CAP_CENTS`, `do.ts:317-326`) immediately returns `400 invalid_request`.
  - (Contrast `apps/api/src/routes/auth.ts:207`, whose own `try_free` curl example passes `"max_price_cents": 100` for `iban-validate`.)
- **What a developer hits:** An authenticated developer calling a free capability without `max_price_cents` (or passing `0`) gets `400 invalid_request`. A developer setting a high safety ceiling like `5000` also gets `400 invalid_request`.

### 6. `POST /v1/signup`: undocumented `403` free-tier prerequisite, ignored `name` field, missing response schema (`balance_cents`), and undocumented 1/day IP rate limit
- **OpenAPI:** `apps/api/src/openapi-public-paths.ts:6, 49-53`
  - Request body lists `{ email, name? }`; `201` has description only (no schema); errors use `default` only; no rate limit or prerequisite is mentioned.
- **Route / Handler:** `apps/api/src/routes/auth.ts:457-656` + `apps/api/src/app.ts:542-546`
  - **`body.name` is completely ignored** (never read or passed to `createAccount` at `auth.ts:578-587`).
  - **Prior free-tier call gate (`auth.ts:501-540`):** when client IP is known, requires at least 1 completed anonymous free-tier call from that IP in the past 7 days; otherwise returns **`403` with `error_code: "unauthorized"`** and `details.free_capabilities`.
  - **Rate limit (`app.ts:544`):** 1 request per 24 hours per IP (`rateLimitByIpDb`, returns `429 rate_limited`).
  - **Response body (`auth.ts:630-655`):** `{ api_key, balance_cents, message, trial_credits?, next_step, top_up }` — uses `balance_cents` (not `wallet_balance_cents` as on `/v1/auth/register`) and does not return `user_id` or `email`.
  - **Other errors:** `400 invalid_request` (bad/disposable/no-MX email), `409 invalid_request` (already registered).
- **What a developer hits:** Calling `POST /v1/signup` directly fails with an unexpected `403 unauthorized`. Once past the gate, parsing `wallet_balance_cents` or `user_id` returns `undefined`, and `name` is silently discarded.

### 7. `GET /v1/audit/{transactionId}`: required `token` query parameter, `202` pending-hash state, `410` expiry, and full response schema are missing
- **OpenAPI:** `apps/api/src/openapi-public-paths.ts:29, 32-37`
  - Stub declares only `{transactionId}` (plain string, no `uuid` format) and `responses: { default }`.
- **Route / Handler:** `apps/api/src/routes/audit.ts:51, 72-150, 411-628`
  - Requires `?token=<hmac>` query parameter (`401 unauthorized` if absent or invalid, `audit.ts:419-421, 458`) and accepts optional `?expires_at=<unix_seconds>` (`400 invalid_request` if non-integer, `426-433`).
  - Rejects non-UUID `transactionId` with `400 invalid_request` (`415-417`).
  - Returns **`202`** (`{ status: "pending", message, transaction_id }` + `Retry-After: 30`) while `compliance_hash_state === "pending"` (`494-504`).
  - Returns **`410`** with `token_expired` or `legacy_token_sunset` (`437-454`), `404 not_found` (`485-487, 567-572`), `429 rate_limited` (10 req/min per IP, `51`), and `503 capability_unavailable` (`505-514`).
  - Returns **`200`** `{ audit: AuditRecord, transaction_status, generated_at, note, audit_chain_state, excluded_disclaimer?, unhashed_legacy_disclaimer? }` (`597-627`).
- **What a developer hits:** Calling `GET /v1/audit/{transactionId}` as documented always returns `401 unauthorized`. Even with a shareable URL, clients not expecting `202` + `Retry-After` or `410` fail on freshly created or expired audit links.

### 8. `GET /v1/demand-signals`: documented as a public endpoint, but actually requires `ADMIN_SECRET` (`adminOnly`)
- **OpenAPI:** `apps/api/src/openapi-public-paths.ts:7, 32-37` (while `apps/api/src/openapi.ts:15` states *"Internal admin, test management, and onboarding endpoints are excluded"*).
  - Listed in public paths with no `security` and no query parameters (`days`, `limit`, `category`).
- **Route / Handler:** `apps/api/src/routes/demand-signals.ts:30-80`
  - Protected by `adminOnly` middleware (`32`), which rejects unauthenticated callers and regular customer `sk_live_*` API keys with `401` (or `503` if `ADMIN_SECRET` is unset).
- **What a developer hits:** Every external developer or agent calling `GET /v1/demand-signals` receives `401 unauthorized` with no way to authenticate using their Strale API key.

### 9. `GET /v1/capabilities/health`: requires `BearerAuth`, but spec declares no `security` or schema
- **OpenAPI:** `apps/api/src/openapi-public-paths.ts:4, 32-37`
  - Stub has no `security`, no `401`, and no `200` schema.
- **Route / Handler:** `apps/api/src/routes/capabilities.ts:106-119`
  - Enforces `authMiddleware` (`106`), returning `401 unauthorized` without a valid Bearer key; returns `{ total_tracked, open, half_open, closed, capabilities }`.
- **What a developer hits:** Treating `/v1/capabilities/health` as public like `/v1/capabilities` fails with `401 unauthorized`.

### 10. `POST /v1/web3-assurance`: declared as optional auth and missing `503`, while actually requiring `BearerAuth` and currently always returning `503`
- **OpenAPI:** `apps/api/src/openapi.ts:566-632`
  - Declares `security: [{ BearerAuth: [] }, {}]` (`574`), implying unauthenticated calls work.
  - Declares responses `200`, `400`, `401`, `429` (`597-630`) — **omits `503`** even though `summary`/`description` (`569-571`) state it is switched off and answers `503 capability_unavailable`.
  - `200` schema (`603-623`) omits `disagreements` and `explanation_chain`.
  - Uses `tags: ["web3-assurance"]` (`568`), which is not defined in root `openApiSpec.tags` (`169-178`).
- **Route / Handler:** `apps/api/src/web3-assurance/routes.ts:48-56, 109-118`
  - Returns `503 capability_unavailable` before auth when disabled (`48-55`).
  - When enabled, enforces `authMiddleware` (`56`) — Bearer auth is mandatory, never optional — and returns `disagreements` and `explanation_chain` (`109-110`).
- **What a developer hits:** Every call currently returns an undocumented `503` (breaking strict schema validators); if re-enabled, unauthenticated callers following `security: [{}, ...]` get `401`.

### 11. `POST /v1/solutions/{slug}/execute`: undocumented response schema, `Idempotency-Key`, error codes, rate limit, and stripped-down replay payload
- **OpenAPI:** `apps/api/src/openapi-public-paths.ts:9, 32-44`
  - Only documents `security: [{ BearerAuth: [] }]`, `requestBody: { inputs, max_price_cents? }`, and `responses: { default }`. No tag, no `200` schema, no `Idempotency-Key` header, no error codes, no `x-ratelimit`.
- **Route / Handler:** `apps/api/src/routes/solution-execute.ts:55-689`
  - Enforces `rateLimitByKey(10, 1000)` (`58`) and supports `Idempotency-Key` header (`79, 146-183`).
  - `200` fresh response (`641-687`):
    `{ result: { transaction_id, solution_slug, status: "completed" | "partial" | "failed", steps, errors?, details?, step_count, latency_ms, price_cents, wallet_balance_cents, gated? }, meta: { solution_used, price_cents, latency_ms, wallet_balance_cents, audit } }`.
  - `200` idempotency replay response (`298-309`): omits `step_count`, `wallet_balance_cents`, `errors`, `details`, `gated`, and `meta.{solution_used, price_cents, latency_ms, wallet_balance_cents}` (sets `meta: { idempotency_replay: true, audit }`).
  - Error responses: `400 invalid_request`, `401 unauthorized`, `402 budget_exceeded` / `insufficient_balance`, `404 not_found`, `409 idempotency_key_reused`, `429 rate_limited` / `spend_cap_exceeded` / `key_hourly_cap_exceeded` / `key_total_cap_exceeded`, `500 execution_failed` / `transaction_finalization_failed`, `503 execution_failed`.
  - Also note: `max_price_cents` values `<= 0` or non-numeric are silently ignored (`92-95`) rather than returning `400`, unlike `minimum: 1` in `openapi-public-paths.ts:43`.
- **What a developer hits:** No typed schema for the primary bundled-workflow execution endpoint; callers cannot discover `status: "partial" | "failed"`, `gated`, `details`, or `Idempotency-Key` support, and callers expecting `result.wallet_balance_cents` or `meta.solution_used` get `undefined` on replays.

---

## P1 — High Impact

### 12. `GET /v1/solutions/{slug}`: reuses the list `Solution` schema — 6 documented fields are absent and 12 actual fields (including `input_schema` and `steps`) are missing
- **OpenAPI:** `apps/api/src/openapi.ts:220-238, 387-398`
  - References `$ref: "#/components/schemas/Solution"`, which declares `step_count`, `search_tags`, `capabilities`, `data_sources`, `freshness_level`, `last_tested_at` (none of which are returned by the detail route).
- **Route / Handler:** `apps/api/src/routes/solutions.ts:203-247`
  - Returns `{ slug, name, marketing_name, description, long_description, agent_description, category, price_cents, component_sum_cents, value_tier, geography, transparency_tag, target_audience, input_schema, example_input, example_output, compliance_coverage, steps: [{ step_order, capability_slug, capability_name, capability_price_cents, can_parallel, parallel_group, input_map, data_source }], extends_with: [...], related_solutions: [...] }`.
- **What a developer hits:** Generated clients cannot read `input_schema` (required to know what to pass to `POST /v1/solutions/{slug}/execute`), `steps`, `example_input`, or `example_output`, and receive `undefined` when reading `step_count`, `capabilities`, `data_sources`, `freshness_level`, or `last_tested_at`.

### 13. `GET /v1/capabilities/{slug}`: reuses the list `Capability` schema — 3 documented fields are absent and `partOfSolutions` (camelCase) is missing
- **OpenAPI:** `apps/api/src/openapi.ts:189-219, 349-360`
  - References `$ref: "#/components/schemas/Capability"`, which declares `search_tags`, `freshness_level`, and `last_tested_at` (`203-205`), and omits parent solutions from the schema despite mentioning them in the description (`353`).
- **Route / Handler:** `apps/api/src/routes/capabilities.ts:129-144, 245-263`
  - Does **not** select or return `search_tags`, `freshness_level`, or `last_tested_at`.
  - Returns **`partOfSolutions`** (camelCase — every other field is snake_case), an array of `{ slug, name, description, price_cents, category, geography, step_count }`.
- **What a developer hits:** Reading `freshness_level`, `last_tested_at`, or `search_tags` from the detail endpoint returns `undefined`. Guessing snake_case `part_of_solutions` fails to find the camelCase `partOfSolutions` field.

### 14. Global `Error` schema (`errorSchema`): missing live error codes (`invalid_input`, `internal_error`), includes internal/retired codes, and example omits `details`
- **OpenAPI:** `apps/api/src/openapi.ts:18-48`
  - `error_code` enum (`21`) omits `"invalid_input"` and `"internal_error"`.
  - Includes `"migration_failed"` (admin-only per `apps/api/src/lib/errors.ts:46-50` and `apps/api/src/routes/internal-tests.ts:1395`), plus `"below_quality_threshold"` and `"capability_degraded"` (no longer emitted anywhere in `apps/api/src/` outside `errors.ts`).
  - `errorResponse()` example (`47`) is `{ error_code, message }` without `details`.
- **Route / Handler:**
  - `apps/api/src/lib/input-validation.ts:45` emits `error_code: "invalid_input"` (HTTP `400`, with `details.paths`) on `/v1/do`, `/v1/do/batch`, and `/x402/*` when `INPUT_VALIDATION_MODE=enforce`.
  - `apps/api/src/app.ts:210-217` emits `error_code: "internal_error"` (HTTP `500`) on any unhandled exception.
  - `apps/api/src/lib/errors.ts:58-64` always attaches `details` via `recoveryDetails()`.
- **What a developer hits:** Strict enum validators/deserializers generated from OpenAPI throw parsing errors on `500 internal_error` or `400 invalid_input`.

### 15. `POST /v1/do`: undocumented inputs, headers, `dry_run` response shape, and error/status codes (`402` variants, `422`, `429` caps, `500`, `502`, `503` variants)
- **OpenAPI:** `apps/api/src/openapi.ts:239-287, 401-464`
- **Route / Handler:** `apps/api/src/routes/do.ts`, `apps/api/src/lib/do/dispatch.ts`, `apps/api/src/lib/free-tier-allowance.ts`, `apps/api/src/lib/x402-gateway.ts`
  - **Missing request body properties:**
    - `category` (`string`, `do.ts:489`) — filters semantic matching.
    - `require_fresh` (`boolean`, `do.ts:271, 706`) — rejects stale reference-data capabilities with `422 freshness_check_failed`.
    - `max_latency_ms` (`number > 0`, `do.ts:272-275, 726`) — rejects capabilities whose p95 exceeds threshold with `422 latency_threshold_exceeded`.
  - **Wrong request property type:** `timeout_seconds` is declared `type: "integer"` (`openapi.ts:247`) even though the same description notes fractional values are accepted and `do.ts:258-262` accepts any positive finite `number` (matching `/v1/do/batch`).
  - **Missing parameters/headers:** `Idempotency-Key` header (prose-only, max 255 chars at `do.ts:341`), `PAYMENT-SIGNATURE` / `X-PAYMENT` x402 headers (`do.ts:435-474`), `?src=` query param (`do.ts:216`).
  - **Misleading `task` example (`openapi.ts:243`):** `task: "Validate this IBAN: DE89370400440532013000"` without `inputs` does **not** execute `iban-validate`; `do.ts:784-824` returns `400 invalid_request` (`Missing required input fields: iban`) with a recovered-value hint.
  - **Missing `200` shapes/fields:**
    - `dry_run: true` returns `{ dry_run: true, would_execute, price_cents, wallet_balance_cents?, wallet_sufficient? }` (`do.ts:614-637`), not `DoResponse`.
    - Free-tier responses can include top-level `unlocked: { capabilities, message, ttl_hours }` (`dispatch.ts:553-559`).
    - `X-Credits-Remaining`, `X-Cost-Cents`, `X-Credits-Currency` headers (`openapi.ts:423-427`) are **not** returned on unauthenticated free-tier calls (`dispatch.ts:538`), x402 calls, `dry_run`, or idempotency replays (`idempotency.ts:122`).
    - Free-tier `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (`free-tier-allowance.ts:64-66`) are not declared in `responses["200"].headers`.
  - **Missing status codes & error codes:**
    - **`422`**: `freshness_check_failed` (`do.ts:706-722`), `latency_threshold_exceeded` (`do.ts:726-741`).
    - **`500`**: `execution_failed` (`dispatch.ts:609-617, 803-815, 1213-1228`).
    - **`502`**: `payment_failed` on x402 in-progress/failed claim (`dispatch.ts:334-339`).
    - **`402`**: only documents `insufficient_balance`; also returns `budget_exceeded` (`do.ts:495-508`), `payment_failed` (`do.ts:459-463`, `dispatch.ts:457-463`), OR an **x402 payment-requirements challenge object** `{ x402Version, accepts, error, details, ... }` (`do.ts:76-83`, `lib/x402-gateway.ts:310-370`) which does **not** have `error_code` or `message`!
    - **`409`**: also returns `payment_already_used` (`dispatch.ts:315-320`).
    - **`429`**: also returns `spend_cap_exceeded` (`do.ts:598-609`, `dispatch.ts:1195-1211, 1441-1454`), `key_hourly_cap_exceeded`, `key_total_cap_exceeded` (`dispatch.ts:1175-1177, 1437-1439`).
    - **`503`**: also returns `timeout_exceeded` (`dispatch.ts:1114-1117, 1214-1227`), `payment_failed` (`dispatch.ts:437-441`), `execution_failed` (`dispatch.ts:565-566`), and `rate_limited` when free-tier DB counter is unavailable (`free-tier-allowance.ts:93`).
- **What a developer hits:** `dry_run` breaks `DoResponse` deserialization; unauthenticated paid calls on x402-enabled tools return a `402` body without `error_code`/`message`; error handlers miss `422`, `500`, `502`, `budget_exceeded`, and spend/key cap `429`s.

### 16. Dynamic x402 OpenAPI paths (`getX402OpenApiPaths` in `/openapi.json`): wrong `200` schema for solutions, missing `_meta`, missing payment headers, missing error codes, and `/x402/catalog` omitted
- **OpenAPI:** `apps/api/src/app.ts:495-514`, `apps/api/src/openapi.ts:159`, `apps/api/src/routes/x402-gateway-v2.ts:2082-2172`, `apps/api/src/openapi-internal-routes.ts:39-47`
- **Route / Handler:** `apps/api/src/routes/x402-gateway-v2.ts:1102-1998`, `apps/api/src/app.ts:304-308, 407`
  - **Solution `200` schema mismatch:** `getX402OpenApiPaths()` (`2103-2112, 2140`) sets `/x402/v2/solutions/{slug}` `200` schema to `sol.outputSchema`, whereas the handler (`1533-1545`) returns `{ solution, steps, errors?, _meta: { solution, step_count, latency_ms, payment } }`.
  - **Capability `200` missing `_meta`:** `getX402OpenApiPaths()` (`2089-2098, 2140`) returns bare `cap.outputSchema`, omitting the injected `_meta: { capability, latency_ms, provenance, payment }` (`1984-1994`).
  - **Missing headers:** `PAYMENT-SIGNATURE` / `X-PAYMENT` request headers, `PAYMENT-REQUIRED` on `402` (`1660`), and `X-Payment-Response` on `200` (`1501`).
  - **Missing error codes & non-standard error shape:** `buildX402Operation()` (`2135-2143`) declares only `402` (no schema) and `200`. Actual routes also return `400`, `404`, `405` (GET on POST-only capability, `1747-1750`), `409` (`payment_already_used`), `413` (8 MiB limit, `app.ts:407`), `429` (60/min or 300/min for recent payers, `app.ts:304`), `500`, `502`, `503` — and most x402 errors use `{ error, details, hint? }` rather than `{ error_code, message }`.
  - **`/x402/catalog` excluded (`openapi-internal-routes.ts:39`):** despite `openapi.ts:159` (`x-guidance`) and `lib/errors.ts:75` explicitly instructing callers to browse `/x402/catalog`.
- **What a developer hits:** Clients generated from `/openapi.json` for x402 solutions parse the wrong response shape, miss payment headers, and fail on `{ error }` error bodies.

### 17. `GET /v1/transactions/{id}/dispute` and `POST /v1/transactions/{id}/dispute`: missing `security`, missing GET query params, empty/missing response schemas, and missing GET errors
- **OpenAPI:** `apps/api/src/openapi.ts:1011-1028`
  - `GET`: missing `tags: ["transactions"]`, missing `security: [{ BearerAuth: [] }, {}]`, missing `token` and `expires_at` query params, `id` lacks `format: "uuid"`, `200` has no `content`/`schema`, and `400`/`401`/`404` are all missing.
  - `POST`: missing `security: [{ BearerAuth: [] }, {}]` (so code generators omit the `Authorization` header), `202` schema is empty `{ type: "object" }`, omits `reason` `maxLength: 4000` and `affected_field` `maxLength: 255`, and omits `401` `error_code` variants `token_expired` and `legacy_token_sunset`.
- **Route / Handler:** `apps/api/src/routes/dispute.ts:39, 87-342`
  - `POST` returns `202 { dispute_id, transaction_id, submitted_at, status: "received", next_steps, contact }` (`261-274`).
  - `GET` accepts BearerAuth or `?token=` + optional `?expires_at=`, returns `400` on non-UUID or non-integer `expires_at`, `401`, `404`, and `200 { transaction_id, disputes: [{ dispute_id, submitted_at, affected_field, disposition, disposition_at, disposition_notes }] }` (`280-342`).
- **What a developer hits:** Generated clients cannot authenticate to either endpoint or pass `?token=` on `GET`, and receive untyped responses.

### 18. `GET /v1/verify/{transactionId}` and `GET /v1/transactions/{id}/verify`: non-nullable `verified`/`hash_valid`, missing `400`, missing redaction/legacy shapes, and stubbed authenticated twin
- **OpenAPI:** `apps/api/src/openapi.ts:1194-1248` and `apps/api/src/openapi-public-paths.ts:5`
- **Route / Handler:** `apps/api/src/routes/verify.ts:43-245` and `apps/api/src/routes/transactions.ts:229-336`
  - **`GET /v1/verify/{transactionId}`:**
    - Returns `400 invalid_request` on non-UUID `transactionId` (`verify.ts:47-49`) — missing from spec.
    - `verified` and `hash_valid` can be **`null`** (`verify.ts:73-74, 200`) for legacy or redacted transactions — spec declares non-nullable `type: "boolean"` (`openapi.ts:1212-1213`).
    - Omits `redacted`, `redaction_reason`, `deletion_reason`, `chain.redacted_links`, `chain.redacted_by_reason` (`{ user_request, retention_purge, other }`), `chain.first_broken_link_id`, and `transaction_metadata.redacted_at` (`verify.ts:201-242`).
    - Omits two alternate `200` shapes: `unhashed_legacy` (`legacy: true, legacy_reason`, no `chain`, `verify.ts:70-86`) and no-hash-yet (`verified: false, hash_valid: false, reason`, no `chain`/`transaction_metadata`/`methodology_url`, `verify.ts:88-95`).
    - Missing `x-ratelimit` extension (10 req/min per IP, `verify.ts:43`).
  - **`GET /v1/transactions/{id}/verify`:**
    - Only a 1-line stub in `openapi-public-paths.ts:5`; omits `security: [{ BearerAuth: [] }, {}]`, `depth` query param (`1–50`, default `20`), `x-ratelimit` (10 req/min per IP), `200` schema, and `401`/`404`/`429`. (Also note it does not validate UUID format before DB query, unlike `/v1/verify/:transactionId`.)
- **What a developer hits:** Strict clients crash when `hash_valid` or `verified` is `null` on redacted/legacy rows, or when `chain` is absent on unhashed/in-progress rows; callers of `/v1/transactions/{id}/verify` don't know it accepts BearerAuth or `?depth=`.

### 19. `GET /v1/public/ops/tests/dependency-health/history`: missing REQUIRED `dependency` query parameter
- **OpenAPI:** `apps/api/src/openapi-public-paths.ts:22, 32-37`
  - Declares zero query parameters.
- **Route / Handler:** `apps/api/src/routes/internal-tests.ts:857-913`
  - Returns `400 invalid_request` (`"dependency query parameter is required"`) if `?dependency=` is missing (`858-861`). Also accepts optional `?days=` (`1–90`, default `7`, `863`).
- **What a developer hits:** Calling `GET /v1/public/ops/tests/dependency-health/history` as documented always fails with `400 invalid_request`.

### 20. 26 stubbed public operations in `openapi-public-paths.ts`: missing schemas, tags, query params, rate limits, and 3 violations of the promised standard error envelope
- **OpenAPI:** `apps/api/src/openapi-public-paths.ts:1-53`
  - All 26 operations lack `tags` and `200` response schemas, and line 36 claims `"errors use the standard error envelope"` (`{ error_code, message }`).
- **Route / Handler:**
  - **Non-standard error envelopes (violating `openapi-public-paths.ts:36`):**
    1. `GET /v1/platform/facts` (`apps/api/src/routes/platform-facts.ts:79`): `503` returns `{ error: "platform_facts_unavailable" }`.
    2. `GET /v1/web3-assurance/trust-index` (`apps/api/src/web3-assurance/trust-index.ts:175-181`): `503` returns `{ error: "trust_index_refresh_failed", message }`.
    3. All `/v1/public/ops/*` routes (`apps/api/src/app.ts:656`): withdrawal-guard JSON parse fallback returns `503 { error: "not_available" }`.
  - **Undocumented query parameters across stubs:**
    - `GET /v1/public/ops/tests/capabilities/{slug}/runs`: `limit` (default `10`, max `50`), `offset` (default `0`) (`internal-tests.ts:283-284`).
    - `GET /v1/public/ops/tests/solutions/{slug}/runs`: `limit` (default `10`, max `50`), `offset` (default `0`) (`internal-tests.ts:546-547`).
    - `GET /v1/public/ops/tests/situations`: `days` (`1–90`, default `7`) (`internal-tests.ts:1577`).
    - `GET /v1/public/ops/onboarding/readiness`: `slug` (optional; changes response shape from `{ summary, capabilities }` to a single readiness check object, `internal-onboarding.ts:42-63`).
    - `GET /v1/demand-signals/categories`: `days` (`1–365`, default `30`) (`demand-signals.ts:87-90`).
    - `GET /v1/web3-assurance/trust-index`: `force` (`"true"` clears the 6h cache, `trust-index.ts:168-169`).
  - **Undocumented rate limits & errors:**
    - All 14 `/v1/public/ops/*` routes are rate-limited at `120 req/min per IP` (`429 rate_limited`, `app.ts:333`) and return `404` for unknown or withdrawn slugs (`app.ts:629-633`, `internal-tests.ts:110, 402, 564, 754`, `internal-limitations.ts:72`).
    - `GET /v1/public/ops/trust/{capabilities|solutions}/batch` returns `400 invalid_request` when `slugs` is empty (`public-trust.ts:142, 151`) and silently truncates beyond 100 slugs (`public-trust.ts:65`).
    - `GET /v1/demand-signals/categories` is rate-limited at `10 req/min per IP` (`429`, `demand-signals.ts:85`).
- **What a developer hits:** Unusable stubs for SDK generation, broken error parsers on the 3 non-standard `503` shapes, and undiscoverable pagination/filtering params.

### 21. Invalid OpenAPI 3.1.0 syntax: 27 uses of removed `nullable: true` keyword
- **OpenAPI:** `apps/api/src/openapi.ts:156` declares `openapi: "3.1.0"`, yet uses OpenAPI 3.0's `nullable: true` 27 times (`69, 72, 78, 79, 81, 199-201, 205, 208, 215, 230, 236, 266, 999, 1112, 1113, 1116, 1120, 1144-1146, 1221, 1225, 1232, 1280, 1321`) while using valid 3.1 type arrays (`type: ["string", "null"]`) in newer schemas (`87, 98, 122-127, 531, 533`).
- **What a developer hits:** Strict OpenAPI 3.1 / JSON Schema 2020-12 validators and code generators (e.g., `openapi-typescript`, `datamodel-code-generator`, Redocly, Spectral) reject the spec or ignore `nullable: true` and emit non-nullable types that fail at runtime when `null` is returned.

---

## P2 — Medium Impact

### 22. `POST /v1/do/batch`: missing `Idempotency-Key` header parameter, prose-only `dry_run` schema, missing `X-Credits-Currency` header, and incomplete error responses
- **OpenAPI:** `apps/api/src/openapi.ts:466-563`
- **Route / Handler:** `apps/api/src/routes/do-batch.ts:83-86, 132-135, 200-211, 229, 245-254, 268`, `apps/api/src/lib/do/batch.ts:129, 265, 424`, `apps/api/src/lib/do/dispatch.ts:51-57`
  - `Idempotency-Key` header is mentioned in prose (`474`) but missing from `parameters` (and max 255 chars at `do-batch.ts:133` is undocumented).
  - `dry_run: true` response body is described in prose (`502`) rather than modeled in the `200` schema (`oneOf`).
  - `responses["200"].headers` (`503-506`) omits `X-Credits-Currency: "EUR"` (`dispatch.ts:53`), and none of the `X-Credits-*` headers are sent on `dry_run` (`do-batch.ts:200-210`) or idempotency replays (`do-batch.ts:83-86`).
  - `results[].error` (`536-544`) omits `additionalProperties: true` (actual items merge `refusalDetails`/`sourceBlockDetails` fields at `batch.ts:265, 424`).
  - `429` example only shows `rate_limited` while handler also emits `spend_cap_exceeded`, `key_hourly_cap_exceeded`, `key_total_cap_exceeded` (`do-batch.ts:245-254`); `402` also emits `budget_exceeded` (`162`); `503` also emits `timeout_exceeded` (`229`); `400` wraps `invalid_input` inside `details.invalid_items[]` when `INPUT_VALIDATION_MODE=enforce` (`batch.ts:129`).
- **What a developer hits:** `dry_run: true` fails strict `200` schema validation; code generators omit the `Idempotency-Key` parameter; error switch statements miss cap-exceeded `429` codes.

### 23. Wallet endpoints (`/v1/wallet/*`): missing `amount_cents` ceiling (`1000000`), missing `auto_topup` in `POST /topup` response, missing headers, and missing `401`/`429` across all 6 operations
- **OpenAPI:** `apps/api/src/openapi.ts:817-970`
- **Route / Handler:** `apps/api/src/routes/wallet.ts:22, 37-40, 60, 79-91, 146-148, 169-177, 219-220, 253`
  - `POST /v1/wallet/topup`: `amount_cents` schema (`856`) omits `maximum: 1000000` (€10,000, `wallet.ts:22, 60`); `200` schema (`870-876`) omits `auto_topup: { threshold_cents, amount_cents }` returned when `auto_topup` was sent (`wallet.ts:146-148`); `400` also fires when `auto_topup` is invalid or disabled via feature flag (`wallet.ts:79-91`).
  - `GET /v1/wallet/balance`: omits `X-Credits-Remaining` and `X-Credits-Currency` response headers (`wallet.ts:219-220`).
  - `GET /v1/wallet/transactions`: omits the hard 100-row cap (newest first, no pagination, `wallet.ts:253`).
  - **All 6 operations** (`GET /balance`, `POST /topup`, `GET/PUT/DELETE /auto-topup`, `GET /transactions`) omit `401 unauthorized` (`wallet.ts:37`) and `429 rate_limited` (`wallet.ts:40`, 5 req/s per key) from `responses`.
- **What a developer hits:** Top-ups above €10,000 fail with an undocumented `400`; clients miss `auto_topup` confirmation on `POST /topup` and don't generate `401`/`429` handlers.

### 24. Auth & Account Lifecycle (`/v1/auth/*`): missing `DELETE /me` body/schema/`409`, missing `register` `getting_started`/`name` maxLength, and missing `401`/`429` responses
- **OpenAPI:** `apps/api/src/openapi.ts:635-814`
- **Route / Handler:** `apps/api/src/routes/auth.ts:52, 72-79, 203-221, 245, 318, 404-423, 430`, `apps/api/src/lib/close-account.ts:191-228`
  - `DELETE /v1/auth/me` (`openapi.ts:782-789`): omits optional `requestBody: { reason?: string }` (truncated to 500 chars, `auth.ts:404-405`), declares empty `200` `{ type: "object" }` instead of `{ status, user_id, redacted_at, deletion_reason, summary, transactions_content_redacted, transactions_withheld_under_legal_hold, api_key_status, wallet_status, contact }` (`close-account.ts:191-228`), and omits `409 invalid_request` (`"This account is already closed."`, `auth.ts:415-423`).
  - `POST /v1/auth/register` (`openapi.ts:635-698`): omits `name` `maxLength: 255` (`auth.ts:72-79`), omits `getting_started` object in `201` (`auth.ts:203-221`), and omits `429 rate_limited` (`auth.ts:52`).
  - `POST /v1/auth/recover` (`699-738`) and `POST /v1/auth/recover/confirm` (`739-781`): omit `429 rate_limited` (`auth.ts:245, 318`).
  - `POST /v1/auth/api-key` (`790-814`): omits `401 unauthorized` (`auth.ts:430`).
- **What a developer hits:** Sending `name > 255` chars hits an undocumented `400`; concurrent `DELETE /me` hits an undocumented `409`; auth clients miss `429`/`401` handling.

### 25. `POST /v1/suggest` and `GET /v1/suggest/typeahead`: missing error responses (`400`, `429`, `500`, `503`)
- **OpenAPI:** `apps/api/src/openapi.ts:1251-1333`
- **Route / Handler:** `apps/api/src/routes/suggest.ts:45-53, 73-82, 86, 128-145`
  - `POST /v1/suggest` omits `429 rate_limited` (20 req/s per IP, `86`) and `503 capability_unavailable` (when model recommendation engine fails, `138-144`).
  - `GET /v1/suggest/typeahead` omits `400 invalid_request` (`q` missing or `< 2` chars, `48-53`), `429 rate_limited` (30 req/s per IP, `45`), and `500 execution_failed` (`81`).
- **What a developer hits:** Short typeahead queries (`q=a`) or bursts trigger undocumented `400`/`429`/`503` responses.

### 26. `DELETE /v1/transactions/{id}` and `POST /v1/transactions/{id}/audit-token`: empty `DELETE` response schema and missing `429` / `x-ratelimit`
- **OpenAPI:** `apps/api/src/openapi.ts:1029-1090`
- **Route / Handler:** `apps/api/src/routes/transactions.ts:350, 406-411, 425`
  - `DELETE /v1/transactions/{id}` declares empty `200` `{ type: "object" }` (`1089`) instead of `{ id, deleted_at, redacted_at, deletion_reason }` (`transactions.ts:406-411`).
  - Both routes enforce `rateLimitByKey(5, 1000)` (`350, 425`) but omit `429 rate_limited` and `x-ratelimit`.
- **What a developer hits:** Untyped deletion receipts and unhandled `429` on bursts.

### 27. `GET /v1/files/{id}` and `GET /v1/jobs/webhook-secret`: missing `429`, download headers, and `example` field
- **OpenAPI:** `apps/api/src/openapi.ts:1161-1191`
- **Route / Handler:** `apps/api/src/routes/jobs.ts:25, 46-53, 57, 65`
  - `GET /v1/files/{id}` omits `429 rate_limited` (30 req/min per IP, `25`), `x-ratelimit`, and `200` headers (`Content-Disposition`, `Digest`, `Cache-Control: private, no-store`, `46-53`).
  - `GET /v1/jobs/webhook-secret` omits `429 rate_limited` (5 req/s per key, `57`), `x-ratelimit`, and the `example: { body, t, signature }` verification fixture returned in `200` (`65`).
- **What a developer hits:** Callers verifying webhook signatures miss the built-in `example` test vector; file downloaders miss `Digest` integrity header and `429`.

### 28. `GET /v1/pricing` excluded from OpenAPI despite being an advertised public `/v1/*` JSON API endpoint
- **OpenAPI:** `apps/api/src/openapi-internal-routes.ts:20` excludes `GET /v1/pricing` under *"Discovery, website redirect or protocol transport"*.
- **Route / Handler:** `apps/api/src/routes/welcome.ts:38, 55, 387-391` — serves live structured JSON pricing and currently servable `free_capabilities` at `/v1/pricing` and advertises it alongside `/v1/do` and `/v1/capabilities` in `GET /` (`endpoints.pricing`).
- **What a developer hits:** Developers relying on `/openapi.json` cannot discover or generate a client for `GET /v1/pricing`.

### 29. Platform-wide middleware behavior undocumented across `/openapi.json`
- **OpenAPI:** `apps/api/src/openapi.ts:180-185` (only mentions `sk_live_` API keys; no global `413`, `Strale-Version`, or rate-limit headers).
- **Route / Handler:**
  - **Body size limit (`413 invalid_request`):** 1 MiB on `/v1/*` (`apps/api/src/app.ts:149, 159-164, 183-187, 373`).
  - **API versioning header:** `Strale-Version` request/response header (`"2026-02-25" | "2026-02-26"`, `apps/api/src/app.ts:370`, `apps/api/src/lib/versioning.ts:7-22`).
  - **Rate-limit headers:** `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After` on `429` (`apps/api/src/lib/rate-limit.ts:101-108`).
  - **OAuth bearer tokens:** `authMiddleware` accepts OAuth 2.1 access tokens (treated as scoped additional keys) in addition to `sk_live_*` (`apps/api/src/lib/middleware.ts:16-19, 36`).
  - **`Link` header:** `</.well-known/agent-card.json>; rel="agent-card"` is added to every response (`apps/api/src/app.ts:410-416`).
- **What a developer hits:** Oversized `/v1/*` payloads trigger an undocumented `413`; callers don't know `Strale-Version` or standard `X-RateLimit-*` headers exist.

---

## P3 — Low Impact / Minor Drift & Misleading Examples

### 30. `Capability.price_cents` description (`0 = free tier`) and `iban-validate` example (`price_cents: 0`) conflict with manifest definitions
- **OpenAPI:** `apps/api/src/openapi.ts:192, 196` — `slug: "iban-validate"`, `price_cents: { description: "Price in EUR cents (0 = free tier)", example: 0 }`.
- **Route / Handler:** `apps/api/src/routes/capabilities.ts:24, 88, 136` returns the DB `capabilities.priceCents` column verbatim without zeroing free-tier rows. Every `is_free_tier: true` manifest in `manifests/*.yaml` (including `manifests/iban-validate.yaml:10-11`) sets `price_cents: 3` or `5`. Free-tier routing checks `is_free_tier`, not `price_cents === 0` (`apps/api/src/lib/matching.ts:71, 96`), and `price_cents: 0` is only forced on `/v1/do` execution responses (`dispatch.ts:543, 745`).
- **What a developer hits:** Code filtering free tools via `cap.price_cents === 0` instead of `cap.is_free_tier === true` may find zero capabilities (see uncertainty note below regarding production DB values).

### 31. `/v1/api-keys`: unreachable `400` on `GET`, undocumented `Cache-Control: no-store` on `GET`, and missing `x-ratelimit`
- **OpenAPI:** `apps/api/src/openapi.ts:148-153, 292-325`
  - `GET /v1/api-keys` (`304`) spreads `keyErrors`, declaring `400 invalid_request` even though it accepts no parameters/body (`apps/api/src/routes/api-keys.ts:75-86`).
  - `GET /v1/api-keys` sets `Cache-Control: no-store` (`api-keys.ts:80`), only noted on `POST`.
  - None of the four `/v1/api-keys` operations declare `x-ratelimit` (5 req/s per account, `api-keys.ts:36`), though `429` prose mentions it.
- **What a developer hits:** Minor documentation noise in generated SDK error unions and rate-limit tooling.

### 32. `GET /health`: omits `commit` field
- **OpenAPI:** `apps/api/src/openapi.ts:1344-1350` declares `{ status: "ok" }`.
- **Route / Handler:** `apps/api/src/app.ts:424-429` returns `{ status: "ok", commit: string | null }`.
- **What a developer hits:** Strict response validators with `additionalProperties: false` reject `/health`.

### 33. `GET /.well-known/agent-card.json`: omits `If-None-Match` / `304` / `ETag`, `429`, and response schema
- **OpenAPI:** `apps/api/src/openapi.ts:1336-1343` declares only `200` with no schema.
- **Route / Handler:** `apps/api/src/routes/a2a.ts:403-424` + `apps/api/src/app.ts:350-351` — supports conditional `If-None-Match` returning `304 Not Modified` with `ETag` and `Cache-Control: public, max-age=3600`, accepts `?src=`, and is rate-limited at `120 req/min per IP` (`429`).
- **What a developer hits:** Clients miss conditional-GET caching (`ETag` / `304`) and `429` handling.

---

## Endpoint-by-Endpoint Summary Matrix

| Method & Path | OpenAPI Source | Route Handler | Highest Impact | Key Gaps |
|---|---|---|---|---|
| `POST /v1/do` | `openapi.ts:401-464` | `routes/do.ts`, `lib/do/dispatch.ts`, `lib/do/idempotency.ts` | **P0** | 202 wrapper & `"executing"` status (#1); flat idempotency replay (#2); `max_price_cents` auth/2000 rules (#5); missing params/headers/dry_run/errors (#15) |
| `POST /v1/do/batch` | `openapi.ts:466-563` | `routes/do-batch.ts`, `lib/do/batch.ts` | **P2** | Missing `Idempotency-Key` param, `dry_run` schema, `X-Credits-Currency`, cap/timeout error codes (#22) |
| `GET /v1/capabilities` | `openapi.ts:327-348` | `routes/capabilities.ts:15-103` | **P1/P3** | `nullable: true` (#21); `price_cents` free-tier description (#30) |
| `GET /v1/capabilities/health` | `openapi-public-paths.ts:4` | `routes/capabilities.ts:106-119` | **P0** | Missing `BearerAuth` security, `200` schema, `401` (#9) |
| `GET /v1/capabilities/{slug}` | `openapi.ts:349-360` | `routes/capabilities.ts:122-264` | **P1** | 3 documented fields absent; camelCase `partOfSolutions` missing (#13) |
| `GET /v1/solutions` | `openapi.ts:363-386` | `routes/solutions.ts:14-102` | **P1** | `nullable: true` (#21) |
| `GET /v1/solutions/{slug}` | `openapi.ts:387-398` | `routes/solutions.ts:105-248` | **P1** | 6 documented fields absent; 12 actual fields (`input_schema`, `steps`, etc.) missing (#12) |
| `POST /v1/solutions/{slug}/execute` | `openapi-public-paths.ts:9,40-44` | `routes/solution-execute.ts:55-689` | **P0** | Stubbed: missing `200`/replay schemas, `Idempotency-Key`, errors, rate limit (#11) |
| `GET /v1/transactions` | `openapi.ts:973-1010` | `routes/transactions.ts:24-57` | **P0** | Wrong `status` enum (`pending` vs `executing`); missing `type`, `solution_slug`, `401`/`429` (#3) |
| `GET /v1/transactions/{id}` | `openapi.ts:1091-1158` | `routes/transactions.ts:69-217` | **P0** | Wrong `status` enum; missing `audit_trail`, `input`, `type`, `solution_slug`, `is_free_tier`, `details`, `401`/`429` (#3) |
| `DELETE /v1/transactions/{id}` | `openapi.ts:1084-1090` | `routes/transactions.ts:346-414` | **P2** | Empty `200` schema; missing `429`/`x-ratelimit` (#26) |
| `POST /v1/transactions/{id}/audit-token` | `openapi.ts:1029-1082` | `routes/transactions.ts:421-481` | **P2** | Missing `429`/`x-ratelimit` (#26) |
| `GET /v1/transactions/{id}/verify` | `openapi-public-paths.ts:5` | `routes/transactions.ts:229-336` | **P1** | Stubbed: missing `security`, `depth`, rate limit, schema, `401`/`404`/`429` (#18) |
| `GET /v1/transactions/{id}/dispute` | `openapi.ts:1012-1016` | `routes/dispute.ts:280-342` | **P1** | Missing `tags`, `security`, `token`/`expires_at`, schema, `400`/`401`/`404` (#17) |
| `POST /v1/transactions/{id}/dispute` | `openapi.ts:1017-1027` | `routes/dispute.ts:87-275` | **P1** | Missing `security`, empty `202` schema, missing length caps & `401` codes (#17) |
| `GET /v1/files/{id}` | `openapi.ts:1161-1178` | `routes/jobs.ts:25-55` | **P2** | Missing `429`, `x-ratelimit`, download headers (#27) |
| `GET /v1/jobs/webhook-secret` | `openapi.ts:1179-1191` | `routes/jobs.ts:57-67` | **P2** | Missing `example` object, `429`, `x-ratelimit` (#27) |
| `GET /v1/verify/{transactionId}` | `openapi.ts:1194-1248` | `routes/verify.ts:45-245` | **P1** | Non-nullable `verified`/`hash_valid`; missing `400`, redaction & legacy shapes (#18) |
| `GET /v1/audit/{transactionId}` | `openapi-public-paths.ts:29` | `routes/audit.ts:411-628` | **P0** | Missing required `?token=`, `?expires_at=`, `202`, `410`, `400`/`401`/`404`/`429`/`503`, schema (#7) |
| `POST /v1/auth/register` | `openapi.ts:635-698` | `routes/auth.ts:50-225` | **P2** | Missing `getting_started`, `name` maxLength 255, `429` (#24) |
| `POST /v1/auth/recover` | `openapi.ts:699-738` | `routes/auth.ts:243-304` | **P2** | Missing `429` (#24) |
| `POST /v1/auth/recover/confirm` | `openapi.ts:739-781` | `routes/auth.ts:316-366` | **P2** | Missing `429` (#24) |
| `DELETE /v1/auth/me` | `openapi.ts:782-789` | `routes/auth.ts:401-426`, `lib/close-account.ts` | **P2** | Missing optional `reason` body, empty `200` schema, missing `409` (#24) |
| `POST /v1/auth/api-key` | `openapi.ts:790-814` | `routes/auth.ts:430-451` | **P2** | Missing `401` (#24) |
| `POST /v1/signup` | `openapi-public-paths.ts:6,49-53` | `routes/auth.ts:457-656`, `app.ts:542-546` | **P0** | Undocumented `403` free-call gate, ignored `name`, missing schema (`balance_cents`), 1/day rate limit (#6) |
| `GET/POST /v1/api-keys`, `PATCH/DELETE /v1/api-keys/{id}` | `openapi.ts:292-325` | `routes/api-keys.ts:51-121` | **P3** | Unreachable `400` on `GET`, missing `Cache-Control` note on `GET`, missing `x-ratelimit` (#31) |
| `GET /v1/wallet/balance`, `POST /topup`, `GET/PUT/DELETE /auto-topup`, `GET /transactions` | `openapi.ts:817-970` | `routes/wallet.ts:37-256` | **P2** | Missing `amount_cents` max `1000000`, `auto_topup` in `/topup` response, `X-Credits-*` headers, `401`/`429`, 100-row cap (#23) |
| `POST /v1/suggest` | `openapi.ts:1251-1292` | `routes/suggest.ts:86-148` | **P2** | Missing `429` and `503` (#25); `nullable: true` (#21) |
| `GET /v1/suggest/typeahead` | `openapi.ts:1293-1333` | `routes/suggest.ts:45-83`, `lib/suggest.ts:470-550` | **P0** | Wrong top-level key (`matches` vs `results`), missing `total`/item fields (#4), missing `400`/`429`/`500` (#25) |
| `POST /v1/web3-assurance` | `openapi.ts:566-632` | `web3-assurance/routes.ts:48-136` | **P0** | Optional auth vs `authMiddleware`, missing `503`, missing `disagreements`/`explanation_chain`, undeclared tag (#10) |
| `GET /v1/web3-assurance/{methodology,source-quality,bridge-config-index,trust-index}` | `openapi-public-paths.ts:10-13` | `web3-assurance/methodology.ts`, `trust-index.ts` | **P1** | Stubs; `trust-index` has undocumented `?force=true` and non-standard `503` body (#20) |
| `GET /v1/demand-signals` | `openapi-public-paths.ts:7` | `routes/demand-signals.ts:30-80` | **P0** | Admin-only (`adminOnly`) documented as public (#8) |
| `GET /v1/demand-signals/categories` | `openapi-public-paths.ts:8` | `routes/demand-signals.ts:83-117` | **P1** | Stub missing `?days=`, `429` (10/min), schema (#20) |
| `GET /v1/platform/facts` | `openapi-public-paths.ts:14` | `routes/platform-facts.ts:60-81` | **P1** | Stub; non-standard `503 { error }` envelope (#20) |
| `GET /v1/public/ops/tests/dependency-health/history` | `openapi-public-paths.ts:22` | `routes/internal-tests.ts:857-913` | **P1** | Missing required `?dependency=` and optional `?days=` (#19) |
| Other 13 `GET /v1/public/ops/*` routes | `openapi-public-paths.ts:15-21,23-28` | `routes/internal-tests.ts`, `internal-limitations.ts`, `internal-onboarding.ts`, `public-trust.ts` | **P1** | Stubs missing schemas, pagination/filter params (`limit`, `offset`, `days`, `slug`), `400`/`404`/`429`, non-standard `503` fallback (#20) |
| `GET/POST /x402/v2/{slug}`, `POST /x402/v2/solutions/{slug}` (runtime merged) | `app.ts:495-514`, `x402-gateway-v2.ts:2082-2172` | `routes/x402-gateway-v2.ts:1102-1998` | **P1** | Wrong solution `200` schema, missing `_meta`, payment headers, errors, and `/x402/catalog` (#16) |
| `GET /v1/pricing` | Excluded (`openapi-internal-routes.ts:20`) | `routes/welcome.ts:387-391` | **P2** | Public `/v1/*` JSON endpoint advertised in `GET /` but excluded from OpenAPI (#28) |
| `GET /.well-known/agent-card.json` | `openapi.ts:1336-1343` | `routes/a2a.ts:403-424` | **P3** | Missing `If-None-Match`/`304`/`ETag`/`429`/schema (#33) |
| `GET /health` | `openapi.ts:1344-1350` | `app.ts:424-429` | **P3** | Missing `commit` field (#32) |

---

## Uncertainties / Not Verified Against Live Production

Because this audit was strictly static (no `.env`, production DB, or live HTTP calls):

1. **Production DB `price_cents` on free-tier capabilities (#30):** `manifests/*.yaml` lists `price_cents: 3` or `5` for all `is_free_tier: true` capabilities and `routes/capabilities.ts` returns the DB column unchanged. Whether production DB rows currently store `0` or `3`/`5` was not verified.
2. **Runtime feature flags / env vars:**
   - `INPUT_VALIDATION_MODE`: `error_code: "invalid_input"` (#14, #22) is only emitted when `INPUT_VALIDATION_MODE === "enforce"` (`apps/api/src/lib/input-validation.ts:44`). Whether production currently runs in `report` or `enforce` mode was not verified.
   - `X402_CHALLENGE_VERSION` and `X402_WALLET_ADDRESS`: affect whether unauthenticated paid `POST /v1/do` calls return `402` (v1 vs v2 x402 challenge) or `401` (#15).
   - `TOPUP_OFFERS_LIVE` / `topUpOffersLive()`: affects whether `auto_topup` on `POST /v1/wallet/topup` and `PUT /v1/wallet/auto-topup` succeeds or returns `400 "Auto top-up is not available yet."` (#23).
   - `web3AssuranceEnabled()`: determines whether `POST /v1/web3-assurance` returns `503` (#10); code + OpenAPI comment indicate it is currently disabled in production.
3. **Dynamic x402 paths (`getX402OpenApiPaths`):** Generated at runtime from DB rows with `x402_enabled = true` and `x402PriceUsd > 0`, so the exact set of per-slug `/x402/v2/*` paths appearing in live `GET /openapi.json` was not enumerated.
