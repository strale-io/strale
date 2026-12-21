# x402 Payment Protocol & Coinbase Bazaar Conformance Audit

- **Audit date:** 2026-12-21 (Stockholm / CET)
- **Repository commit audited:** `a53e199` (`main` clone on branch `google/x402-conformance`)
- **Primary sources read (2026-12-21):**
  - Core v2 spec (Coinbase mirror & x402 Foundation canonical repo):
    - https://github.com/coinbase/x402/blob/main/specs/x402-specification-v2.md
    - https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md (canonical upstream; repo moved from `coinbase/x402` to `x402-foundation/x402`)
  - HTTP transport (v2 & v1):
    - https://github.com/coinbase/x402/blob/main/specs/transports-v2/http.md
    - https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/http.md
    - https://github.com/coinbase/x402/blob/main/specs/transports-v1/http.md
  - Bazaar discovery extension & CDP docs:
    - https://github.com/coinbase/x402/blob/main/specs/extensions/bazaar.md
    - https://docs.cdp.coinbase.com/x402/bazaar
    - https://docs.cdp.coinbase.com/x402/seller/get-discovered
    - https://docs.cdp.coinbase.com/x402/seller/facilitator
    - https://docs.cdp.coinbase.com/x402/seller/settlement-pending
    - https://docs.cdp.coinbase.com/x402/support/troubleshooting
  - EVM `exact` scheme & reference TypeScript SDK:
    - https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_evm.md
    - https://github.com/x402-foundation/x402/blob/main/typescript/packages/core/src/schemas/index.ts
    - https://github.com/x402-foundation/x402/blob/main/typescript/packages/core/src/http/x402HTTPClient.ts
    - https://github.com/x402-foundation/x402/blob/main/typescript/packages/core/src/http/x402HTTPResourceServer.ts
    - https://github.com/x402-foundation/x402/blob/main/typescript/packages/mechanisms/evm/src/defaultAssets.ts
    - https://github.com/x402-foundation/x402/blob/main/typescript/packages/extensions/src/bazaar/facilitator.ts

---

## Executive Summary

Strale's `/x402/v2/*` happy path can take a Base mainnet USDC (EIP-3009) payment from Coinbase's TypeScript `@x402/fetch` client, but our implementation differs from the x402 v2 specification and Coinbase Bazaar / Agentic Market requirements in **10 concrete ways**.

**What can stop an agent from paying us right now:**
- **Base Sepolia testnet is broken** for every EIP-3009 client because `extra.name` is hardcoded to `"USD Coin"` instead of `"USDC"`, and setting `X402_NETWORK=eip155:8453` silently falls back to the testnet USDC contract address (Finding 6).
- **Non-TypeScript v2 clients** (Python/Go/Rust) that serialize `"resource": null`, `"description": null`, or `"mimeType": null` are rejected by our pinned `@x402/core@2.10.0` schema (Finding 1).
- **`POST /v1/do` breaks v2 clients after cutover** (`X402_CHALLENGE_VERSION=2`) because it never sends the `PAYMENT-REQUIRED` header, never sends `PAYMENT-RESPONSE`, and blocks browser origins via `restrictedCors` (Findings 3 & 4).
- **Strict v2-only clients** fail on legacy `/x402/:slug` paths (still v1 by default) and fail to parse settlement receipts because we never emit `PAYMENT-RESPONSE`—only the v1 header `X-Payment-Response` with a v1 network name (Findings 3 & 4).
- **`settlement_pending` risks double-charging buyers** because we drop the broadcast transaction hash, mark the intent failed, release the claim, and return a non-spec 402 asking for a fresh payment (Finding 5).

**What keeps us out of (or degrades) Coinbase Bazaar / Agentic Market listings:**
- **Our locked `@x402/core@2.10.0` silently strips `serviceName`, `tags`, and `iconUrl`** from every incoming `PaymentPayload.resource` before sending it to the CDP Facilitator—so none of our provider branding reaches Bazaar even though we emit it in our 402 responses (Finding 1).
- **100% of solutions and ~144+ POST capabilities (including our compliance and personal-data flagships)** emit empty `extensions: {}` and `outputSchema: {}` on 402 responses, making them completely unindexable in Bazaar (Finding 2).
- **Header-budget truncation deletes `extensions.bazaar` before removing non-spec legacy v1 duplicates**, and we never inspect CDP's `EXTENSION-RESPONSES` header to see live Bazaar rejections (Findings 2 & 7).

**Newer spec versions:** x402 is still at **protocol v2** as of 2026-12-21 (no v3 exists yet), but our SDKs are pinned 24 minor versions behind (`2.10.0` from April 2026 vs `2.34.0` from December 2026), and we do not yet support newer v2 transfer methods (`permit2` end-to-end, `erc7710`, `transaction-proof`), schemes (`upto`, `batch-settlement`), non-Base networks (Solana, Polygon, Arbitrum, etc.), MCP/A2A x402 transports, or extensions (`payment-identifier`, `sign-in-with-x`, `builder-code`) (Finding 10).

---

## Findings (Ranked Most Serious First)

### 1. [CRITICAL] `@x402/core@2.10.0` silently strips `serviceName`, `tags`, and `iconUrl` before CDP settlement — and rejects `null` wire fields

- **Impact:** **Degrades Bazaar listings** (every settled payment reaches CDP without `serviceName`, `tags`, or `iconUrl`, so Agentic Market catalogs Strale under its raw domain with no brand, tags, or icon) AND **can stop non-TypeScript v2 agents from paying us** if they serialize explicit `null` on optional fields.
- **Where we differ:**
  - `apps/api/src/routes/x402-gateway-v2.ts:620-628` adds `serviceName: "Strale"`, `tags`, and `iconUrl: "https://strale.io/favicon-32x32.png"` to `PaymentRequired.resource`.
  - When a v2 client echoes `resource` back inside `PAYMENT-SIGNATURE`, `apps/api/src/lib/x402-gateway.ts:455-459` runs `const parsed = parsePaymentPayload(JSON.parse(decoded)); const payload = parsed.data;` and sends `payload` (not the raw decoded object) to `facilitator.verify()` (`apps/api/src/lib/x402-gateway.ts:523`) and `facilitator.settle()` (`apps/api/src/lib/x402-gateway.ts:559`).
  - However, `apps/api/package.json:35-38` and `package-lock.json` pin `@x402/core` to **`2.10.0`** (published 2026-04-13; latest is `2.34.0`, published 2026-12-10). Service metadata fields (`serviceName`, `tags`, `iconUrl`) were only added to `ResourceInfoSchema` in upstream PR `#2200` on 2026-05-06 (`@x402/core@2.12.0`).
  - In `@x402/core@2.10.0`, `ResourceInfoSchema` is `z.object({ url: NonEmptyString, description: z.string().optional(), mimeType: z.string().optional() })`. Zod strips unknown keys by default, so `parsePaymentPayload()` **silently deletes `serviceName`, `tags`, and `iconUrl` before they ever reach the CDP Facilitator**. Offline tests on `build402()` pass because they inspect the outgoing 402 challenge rather than the post-parse payload forwarded to `settle()`.
  - In addition, `@x402/core@2.10.0` rejects explicit `null` values on `resource`, `resource.description`, and `resource.mimeType` (fixed in upstream PR `#2774` on 2026-07-03 with `.nullish()`). Non-TS clients (e.g., Go/Python/Rust structs serializing unset optional fields as `null`) fail verification with HTTP 402 `"Invalid payment payload"`.
  - Root `package-lock.json` also still pins `zod@3.25.76` (upstream PR `#3983` moved `@x402/core` to `zod@^4.6.6` for `GHSA-mrhx-c7xc-m3w5`).
- **Spec / Docs (read 2026-12-21):**
  - https://github.com/coinbase/x402/blob/main/specs/extensions/bazaar.md ("Service Metadata on `resource`": clients echo `serviceName`, `tags`, `iconUrl` from `PaymentRequired.resource` into `PaymentPayload.resource` for facilitator extraction)
  - https://github.com/x402-foundation/x402/blob/main/typescript/packages/core/src/schemas/index.ts (lines 67–96: `ResourceInfoSchema` with `.nullish()` and `serviceName`/`tags`/`iconUrl`)
  - https://docs.cdp.coinbase.com/x402/seller/get-discovered ("My endpoint appears in the Agentic Market catalog, but is missing an iconUrl")

---

### 2. [CRITICAL] All solutions and ~144+ POST capabilities emit empty `extensions: {}` — keeping them out of Coinbase Bazaar

- **Impact:** **Directly keeps endpoints out of Bazaar / Agentic Market listings.** CDP only indexes routes that declare valid `extensions.bazaar` metadata on their 402 challenge and relay it at settlement.
- **Where we differ:**
  - **100% of solutions with required inputs get no Bazaar extension:** `apps/api/src/lib/x402-discovery-metadata.ts:237-248` (`getDiscoveryMetadata`) only reads `manifests/*.yaml` and keys them as `capability:<slug>`. Calling `getDiscoveryMetadata("solution", slug)` from `apps/api/src/routes/x402-gateway-v2.ts:1248` **always returns `undefined`**. Because every solution uses `"POST"` (`apps/api/src/routes/x402-gateway-v2.ts:1246`), `buildBazaarDiscovery()` hits `if (isBodyMethod && example === undefined) return { v2Extensions: {}, v1OutputSchema: {} }` (`apps/api/src/routes/x402-gateway-v2.ts:452`), stripping both `extensions.bazaar` and `outputSchema`.
  - **~144+ capabilities (including compliance & company-data flagships) get no Bazaar extension:** `apps/api/src/lib/x402-discovery-metadata.ts:71-123` (`inputPrivacyFailure`) withholds `inputExample` for every `compliance`/`screening` manifest (23 manifests), every `processes_personal_data: true` manifest (123), person-lookup slugs (10), and manifests without `health_check_input` (16) — **146 of 361 manifests** before field-name and two-word-prose regexes even run, with only 2 allowlisted in `REVIEWED_PUBLIC_INPUT_EXAMPLES` (`apps/api/src/lib/x402-discovery-metadata.ts:173-182`). Whenever a withheld capability uses `POST` (the default at `apps/api/src/routes/x402-gateway-v2.ts:210`) with required fields, line 452 emits `extensions: {}`. Because `apps/api/src/test-helpers/x402-discovery-validator.ts:20` wraps all Bazaar checks in `if (extension)`, Strale's offline validator passes these endpoints even though Bazaar cannot index them.
  - **Header-budget truncation deletes `extensions.bazaar` before non-spec legacy bloat:** In `encodeBudgetedPaymentRequiredHeader()` (`apps/api/src/routes/x402-gateway-v2.ts:532-555`), when a base64 `PAYMENT-REQUIRED` header exceeds 8,192 bytes, step 2 (lines 537–544) deletes `body.extensions.bazaar` completely for POST endpoints with required fields **before** step 3 (lines 545–548) clears the non-spec legacy `outputSchema` copies, and it never strips the non-spec `paymentRequirements` mirror or `details` field at all.
- **Spec / Docs (read 2026-12-21):**
  - https://github.com/coinbase/x402/blob/main/specs/extensions/bazaar.md ("Body Methods", "Client Behavior": omitting `extensions.bazaar` prevents discovery cataloging)
  - https://docs.cdp.coinbase.com/x402/seller/get-discovered ("Only routes that declare discovery metadata are indexed"; "If `bazaar` is missing, discovery was not submitted")

---

### 3. [HIGH] `PAYMENT-RESPONSE` header is never sent; only v1 `X-Payment-Response` is sent (with a v1 network name), and settlement failures & `/v1/do` omit it entirely

- **Impact:** **Can stop or break strict v2 agents** after payment (unable to extract transaction receipts, failing CAIP-2 schema checks on the receipt, or failing to recognize settlement errors on 402). Official `@x402/fetch` falls back to `X-PAYMENT-RESPONSE` on `/x402/*` 200 OKs, so it survives the success path there, **but** fails on `/v1/do` (no header at all) and loses structured settlement errors on 402 settlement failures.
- **Where we differ:**
  - **Wrong header name on `/x402/v2/*`:** `apps/api/src/routes/x402-gateway-v2.ts:1492-1494` (solutions) and `1936-1938` (capabilities) only set `X-Payment-Response`—the v1 header name. `PAYMENT-RESPONSE` is never set anywhere in the codebase, even though `apps/api/src/lib/x402-cors.ts:24` exposes `"PAYMENT-RESPONSE"` in `Access-Control-Expose-Headers`.
  - **Wrong `network` format inside the header payload:** `apps/api/src/lib/x402-gateway.ts:715-718` (`encodePaymentResponseHeader`) encodes `{ success: true, transaction: settlementId, network: NETWORK }`. `NETWORK` is the v1 bare name (`"base"` or `"base-sepolia"`), NOT the CAIP-2 string (`"eip155:8453"` / `"eip155:84532"`) required by v2 `SettlementResponse`. It also omits `payer` (optional in the spec, standard in reference implementations).
  - **No settlement header on `POST /v1/do`:** `apps/api/src/lib/do/dispatch.ts:465-561` settles x402 payments and returns 200 JSON without setting `PAYMENT-RESPONSE` or `X-Payment-Response`.
  - **No settlement header on cached replays:** `apps/api/src/routes/x402-gateway-v2.ts:1323-1337` and `1715-1728` return HTTP 200 for replayed completed payments without re-sending `PAYMENT-RESPONSE` / `X-Payment-Response`.
  - **Non-spec 402 on settlement failure:** `apps/api/src/routes/x402-gateway-v2.ts:1482-1487`, `1926-1931` and `apps/api/src/lib/do/dispatch.ts:457-464` return HTTP `402` with custom JSON `{ details, error: "Payment settlement failed", detail }` and **neither** a `PAYMENT-RESPONSE` header (`{ success: false, errorReason, transaction: "", network, payer }`) **nor** a `PAYMENT-REQUIRED` header.
- **Spec / Docs (read 2026-12-21):**
  - https://github.com/coinbase/x402/blob/main/specs/transports-v2/http.md ("Settlement Response Delivery", lines 111–170: `PAYMENT-RESPONSE` on both 200 success and 402 failure)
  - https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md (§5.3.2 `SettleResponse`: `network` required in CAIP-2 format)
  - https://github.com/x402-foundation/x402/blob/main/typescript/packages/core/src/http/x402HTTPClient.ts (lines 146–160, 184–207)

---

### 4. [HIGH] `POST /v1/do` never sends the `PAYMENT-REQUIRED` header (even in v2 mode) and blocks browser x402 via CORS; legacy `/x402/*` still defaults to v1

- **Impact:** **Directly stops v2 agents from paying `POST /v1/do`** if `X402_CHALLENGE_VERSION=2` is flipped on, **stops browser-based x402 clients on `/v1/do`**, and **stops v2-only clients** (like Coinbase's `CdpX402Client` or `@x402/fetch` with only v2 schemes registered) from paying legacy `/x402/:slug` or `/x402/solutions/:slug` URLs.
- **Where we differ:**
  - **Missing `PAYMENT-REQUIRED` header on `/v1/do`:** `apps/api/src/routes/do.ts:77-84` calls `build402Response(...)` and returns `c.json(resp.body, 402)` without setting `PAYMENT-REQUIRED` even when `x402ChallengeVersion() === 2`. In `@x402/core`'s `x402HTTPClient.getPaymentRequiredResponse()`, the body fallback **only accepts `x402Version === 1`** and throws `"Invalid payment required response"` for a headerless v2 402.
  - **Non-spec 402 on `/v1/do` verify failure:** `apps/api/src/routes/do.ts:459-465` returns HTTP 402 with `{ error_code: "payment_failed", details, message }` — missing `x402Version`, `accepts`, `resource`, and `PAYMENT-REQUIRED`.
  - **Relative `resource.url` on `/v1/do`:** `apps/api/src/lib/x402-gateway.ts:332, 358, 369, 510` emits `"/v1/do"` instead of an absolute HTTPS URL (`https://api.strale.io/v1/do`).
  - **CORS blocks browser x402 on `/v1/do`:** `apps/api/src/app.ts:264-274, 372` applies `restrictedCors` to `/v1/*`—allowing only `strale.dev`/`strale.io` origins, omitting `PAYMENT-SIGNATURE`/`X-PAYMENT` from `allowHeaders`, and omitting `PAYMENT-REQUIRED`/`PAYMENT-RESPONSE`/`X-PAYMENT-RESPONSE` from `exposeHeaders`.
  - **Legacy `/x402/:slug` and `/x402/solutions/:slug` still default to v1:** `apps/api/src/lib/x402-gateway.ts:290-302` defaults `X402_CHALLENGE_VERSION` to `1`, so `apps/api/src/routes/x402-gateway-v2.ts:1181-1182, 1551-1552` emit v1 challenges with bare `network: "base"` and no `PAYMENT-REQUIRED` header on non-`/v2/` paths. The comment at `apps/api/src/routes/x402-gateway-v2.ts:261-263` claiming CAIP-2 is "not yet supported by the reference client as of 2026-04" is stale.
- **Spec / Docs (read 2026-12-21):**
  - https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/http.md ("Payment Required Signaling", lines 7–53; "Browser clients", lines 172–231)
  - https://github.com/x402-foundation/x402/blob/main/typescript/packages/core/src/http/x402HTTPClient.ts (lines 117–138)
  - https://docs.cdp.coinbase.com/x402/support/troubleshooting ("No scheme registered"; "`base` and `eip155:8453` do not match as strings")

---

### 5. [HIGH] Non-terminal `settlement_pending` is treated as a terminal failure, risking double charges

- **Impact:** **Risks double-charging paying agents** when the facilitator broadcasts a settlement transaction whose confirmation times out synchronously (`errorReason: "settlement_pending"`).
- **Where we differ:**
  - `apps/api/src/lib/x402-gateway.ts:567-571`: When `facilitator.settle()` returns `{ success: false, errorReason: "settlement_pending", transaction: "0x...", network: "eip155:8453" }`, Strale does not inspect `errorReason === "settlement_pending"`, discards `settleResult.transaction`, does not set `settlementUnknown: true`, and does not perform the canonical single-retry reconciliation.
  - `apps/api/src/lib/x402-settle.ts:41-56`: Because `settled.settlementUnknown` is falsy, Strale calls `policy.setReleaseClaim(true)` and `settlementIntent.markFailed(...)`, removing the intent from chain reconciliation.
  - `apps/api/src/routes/x402-gateway-v2.ts:1482-1486, 1926-1930` then return HTTP 402 telling the buyer to sign a fresh payment, without returning the broadcast `transaction` hash in `PAYMENT-RESPONSE`.
  - *(Nuance: CDP's docs note `POST /v2/x402/settle` may return `settlement_pending` with HTTP `500`. If `HTTPFacilitatorClient` throws on HTTP 500, Strale enters the `catch` branch at `x402-gateway.ts:573-581` with `settlementUnknown: true`, which does preserve the claim/intent for chain reconciliation—but still skips the single-retry reconciliation, drops the broadcast tx hash from the error body, and returns 402 with no `PAYMENT-RESPONSE`.)*
- **Spec / Docs (read 2026-12-21):**
  - https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md (§5.3.2 & §9 `settlement_pending`)
  - https://docs.cdp.coinbase.com/x402/seller/settlement-pending ("Do not treat `success: false` as proof that the payment failed... Doing so can charge the buyer twice"; "Automatic SDK reconciliation")

---

### 6. [HIGH] Hardcoded `extra.name: "USD Coin"` breaks Base Sepolia signing, and `X402_NETWORK=eip155:8453` silently points mainnet at the testnet USDC contract

- **Impact:** **Stops 100% of agents from paying on Base Sepolia testnet** (our default when `X402_NETWORK` is unset), and **stops 100% of mainnet payments** if an operator configures `X402_NETWORK=eip155:8453` in CAIP-2 format.
- **Where we differ:**
  - `apps/api/src/routes/x402-gateway-v2.ts:614, 661` and `apps/api/src/lib/x402-gateway.ts:338, 355, 504, 516` hardcode `extra: { name: "USD Coin", version: "2" }` for every network. On Base mainnet (`eip155:8453`), USDC's EIP-712 domain name is `"USD Coin"`, so mainnet happens to match. On Base Sepolia (`eip155:84532`, `0x036CbD53842c5426634e7929541eC2318f3dCF7e`), the contract's EIP-712 domain name is **`"USDC"`**—so every EIP-3009 signature produced from our 402 challenge fails verification on testnet.
  - `apps/api/src/lib/x402-gateway.ts:58-63` and `apps/api/src/routes/x402-gateway-v2.ts:268-272` look up `USDC_CONTRACTS[NETWORK]` using only `"base"` and `"base-sepolia"`, with a silent fallback to `USDC_CONTRACTS["base-sepolia"]`. Yet `isMainnetNetwork()` (`apps/api/src/lib/x402-gateway.ts:136-138`) and `networkToCaip2()` (`apps/api/src/lib/x402-gateway.ts:40-43`) explicitly accept `"eip155:8453"`. Setting `X402_NETWORK=eip155:8453` therefore routes to CDP mainnet while quoting the Base Sepolia testnet token address! (`apps/api/src/lib/x402-chain-status.ts:43-46, 88` has the same `"base"`-only map for `PUBLIC_RPC` and `EXPECTED_CHAIN_ID`.)
- **Spec / Docs (read 2026-12-21):**
  - https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_evm.md (§1 `extra.name`: EIP-712 domain name of the token contract)
  - https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/http.md (lines 46–49: `eip155:84532` uses `"name": "USDC"`)
  - https://github.com/x402-foundation/x402/blob/main/typescript/packages/mechanisms/evm/src/defaultAssets.ts (lines 41–58)

---

### 7. [MEDIUM] Non-spec error HTTP status codes (`402` instead of `400`/`500`/`412`), no verify timeout, and no `EXTENSION-RESPONSES` sidechannel visibility

- **Impact:** Can trigger wasteful client retry loops on malformed payloads or facilitator outages, fails Permit2 allowance signaling, and leaves Strale blind to live CDP Bazaar rejections.
- **Where we differ:**
  - **Malformed payment headers return `402` instead of `400`:** `apps/api/src/lib/x402-gateway.ts:453-458` returns `{ valid: false, error: "Invalid payment payload: ..." }`, and `apps/api/src/routes/x402-gateway-v2.ts:1286-1297, 1682-1690` (plus `apps/api/src/routes/do.ts:459-465`) return HTTP `402` for all verify errors instead of HTTP `400` for malformed payloads.
  - **Facilitator outages during verify return `402` instead of `500`/`502` (and verify has no timeout):** `apps/api/src/lib/x402-gateway.ts:523, 529-535` catches facilitator transport/5xx errors and returns `{ valid: false }`, which routes turn into HTTP `402` with fresh payment requirements—causing paying agents to keep re-signing during a facilitator outage. Unlike `settleX402Payment()` (120s `Promise.race` at `x402-gateway.ts:558-566`), `facilitator.verify()` has no timeout because `@x402/core@2.10.0` predates upstream PR `#2974`'s 30s timeout.
  - **No `412 Precondition Failed` for `permit2_allowance_required`:** The EVM Permit2 spec requires HTTP `412` when a payer lacks Permit2 approval; Strale always returns `402`.
  - **No `EXTENSION-RESPONSES` header inspection:** CDP Facilitator reports `{ bazaar: { status: "success" | "processing" | "rejected", rejectedReason? } }` in the `EXTENSION-RESPONSES` HTTP header on `/verify` and `/settle`. Because Strale is pinned to `@x402/core@2.10.0` and does not inspect this sidechannel, live Bazaar indexing rejections are silently lost.
- **Spec / Docs (read 2026-12-21):**
  - https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/http.md ("Error Handling", lines 237–248: `Invalid Payment → 400`, `Payment Failed → 402`, `Server Error → 500`)
  - https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_evm.md (§2 Phase 3 line 184: `412 Precondition Failed`)
  - https://github.com/coinbase/x402/blob/main/specs/x402-specification-v2.md (§7.2.1 `EXTENSION-RESPONSES` sidechannel)
  - https://docs.cdp.coinbase.com/x402/seller/get-discovered ("How do I tell whether my discovery metadata was accepted?")

---

### 8. [MEDIUM] Discovery endpoints `/.well-known/x402.json` and `/x402/catalog` advertise v1 network names for v2 endpoints and diverge from discovery conventions

- **Impact:** **Can break agents/crawlers that select a network scheme from our discovery docs before calling `/x402/v2/*`**, and causes x402 scanners probing `$0` entries in `/.well-known/x402.json` to fail expecting `402`. (Does not directly block Coinbase Bazaar indexing, which uses `extensions.bazaar` on 402 + settled calls, not `/.well-known/x402.json`.)
- **Where we differ:**
  - **`/.well-known/x402.json`** (`apps/api/src/app.ts:767-772`, `apps/api/src/routes/x402-gateway-v2.ts:1994-2050`):
    - This path/schema is **not** defined by the official x402 v2 spec (the code comment at `x402-gateway-v2.ts:2005-2011` claiming the x402 protocol spec defines this manifest is inaccurate). Official v2 discovery is Bazaar (`extensions.bazaar` + facilitator `/discovery/resources`), while x402scan's `DISCOVERY.md` specifies `GET /.well-known/x402` (`{ version: 1, resources: [...] }`) and OpenAPI `x-payment-info`.
    - Advertises v1 bare `network: NETWORK` (`"base"`) at lines `2029` and `2046` while every `endpoints[].path` points to `/x402/v2/...` (which requires CAIP-2 `"eip155:8453"`).
    - Includes **`$0` free capabilities** (`x402-gateway-v2.ts:2019-2020` does not filter `x402PriceUsd > 0`, unlike `getX402WellKnownResources` at line `2062` and `getX402OpenApiPaths` at line `2079`). Scanners probing those entries expect HTTP `402` and fail.
    - Uses relative `path` instead of absolute URLs, and omits `x402Version`, `scheme`, and `asset`.
  - **`/x402/catalog`** (`apps/api/src/routes/x402-gateway-v2.ts:1094-1140`):
    - Custom seller-catalog format (not x402 v2 §8.1 `GET /discovery/resources`).
    - Advertises v1 bare `network: NETWORK` (line `1131`) while pointing every `endpoint` at `${BASE_URL}/x402/v2/...` (`eip155:8453`), and omits `x402Version`, `scheme`, `asset`, and atomic `amount`.
  - **`/.well-known/x402`** (`apps/api/src/app.ts:776-780`, `apps/api/src/routes/x402-gateway-v2.ts:2056-2066`): conforms to x402scan `DISCOVERY.md`'s minimal `{ version: 1, resources: [...] }` shape (paid routes only, absolute URLs), omitting optional `ownershipProofs` and `instructions`.
- **Spec / Docs (read 2026-12-21):**
  - https://github.com/coinbase/x402/blob/main/specs/x402-specification-v2.md (§8 Discovery API, §11.1 CAIP-2 Network Identifiers)
  - https://docs.cdp.coinbase.com/x402/support/troubleshooting ("`base` and `eip155:8453` do not match as strings")

---

### 9. [MEDIUM] Non-spec fields in v2 `PaymentRequired` / `accepts[0]`, missing `Cache-Control` headers, missing CORS `Access-Control-Max-Age`, and unguarded `resource.description` length

- **Impact:** Bloats `PAYMENT-REQUIRED` headers (pushing large capabilities toward the 8,192-byte Bazaar drop threshold in Finding 2), can fail strict non-TS v2 validators that disallow unknown fields, risks proxy/CDN caching of 402 challenges and paid 200 settlement responses, and adds an extra CORS preflight round trip per cross-origin browser request.
- **Where we differ:**
  - **Extra non-spec keys in v2 `PaymentRequired` and `accepts[0]`:** `apps/api/src/routes/x402-gateway-v2.ts:650-678` (and `apps/api/src/lib/x402-gateway.ts:348-374`) emit non-spec top-level `paymentRequirements` and `details`, and merge five v1 keys (`maxAmountRequired`, `resource`, `description`, `mimeType`, `outputSchema`) into `accepts[0]`. Non-strict `@x402/core` Zod schemas ignore them, but strict JSON Schema / Go / Rust implementations may reject them, and they inflate the base64 `PAYMENT-REQUIRED` header.
  - **No `Cache-Control` headers on 402 or paid 200 responses:** Neither `apps/api/src/routes/x402-gateway-v2.ts:1262, 1296, 1525, 1655, 1689, 1976` nor `apps/api/src/routes/do.ts:83` sets `Cache-Control: no-store` on 402 responses or `Cache-Control: private` on paid 200 responses.
  - **CORS gaps on `/x402/*`:** `apps/api/src/lib/x402-cors.ts:26-32` omits `maxAge` (`Access-Control-Max-Age`), which the HTTP transport spec says a server SHOULD set to avoid a preflight on every paid browser call; `x402Cors()` is also mounted redundantly in both `apps/api/src/app.ts:285` and `apps/api/src/routes/x402-gateway-v2.ts:1062`, and `X402_ALLOW_HEADERS` (`apps/api/src/lib/x402-cors.ts:20`) includes the response-only header `"X-PAYMENT-RESPONSE"`.
  - **Unguarded `resource.description` length when manifest metadata is present:** `apps/api/src/routes/x402-gateway-v2.ts:596-600` caps `finalDescription` at 256 chars because CDP Facilitator rejects verify/settle requests with descriptions over 500 chars—but `apps/api/src/routes/x402-gateway-v2.ts:627` puts `${metadata.name}: ${metadata.description}` (untruncated) into `resourceInfo.description`. All 361 current manifests are safely under 500 chars (longest `name + ": " + desc` is 185 chars), so this is latent rather than firing today, but lacks the length guard.
- **Spec / Docs (read 2026-12-21):**
  - https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md (§5.1.2 `PaymentRequired` / `PaymentRequirements`)
  - https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/http.md ("Browser clients", lines 202–206)
  - https://github.com/x402-foundation/x402/blob/main/typescript/packages/core/src/http/x402HTTPResourceServer.ts (lines 964–972, 1087–1095, 1395–1404)
  - https://docs.cdp.coinbase.com/x402/seller/get-discovered ("Keep it to 500 characters or fewer, because the CDP Facilitator rejects verify and settle requests whose description exceeds that limit")

---

### 10. [LOW–MEDIUM] Newer x402 v2 features, transfer methods, schemes, networks, transports, and extensions not yet supported

- **Impact:** Does not stop standard Base mainnet USDC (EIP-3009) HTTP agents from paying us, **but** excludes agents paying via Permit2 (partially broken internally), ERC-7710 smart accounts, `transaction-proof`, Solana/other EVM chains, MCP/A2A x402 transports, or newer extensions.
- **Protocol version status (as of 2026-12-21):** x402 remains at **v2** (no v3 spec exists in `x402-foundation/x402`), but the v2 ecosystem has expanded substantially beyond our April 2026 `@x402/*@2.10.0` pin:
  - **EVM `exact` asset transfer methods (`scheme_exact_evm.md` v1.1–v1.3):**
    - *Permit2 (`v1.1`, Jan 2026):* `apps/api/src/lib/x402-gateway.ts:786-793` hashes Permit2 nonces for replay dedup, **but** `extractPayerAddress()` (`apps/api/src/lib/x402-gateway.ts:658-664`) and `extractChainAuthorization()` (`apps/api/src/lib/x402-gateway.ts:672-688`) only read `payload.authorization` (EIP-3009) and return `null` for `payload.permit2Authorization`—losing payer attribution and automated chain reconciliation for any Permit2 payment. Permit2 gas-sponsoring extensions (`eip2612GasSponsoring`, `erc20ApprovalGasSponsoring`) are not supported.
    - *ERC-7710 smart-account delegation (`v1.2`, Mar 2026)* and *`transaction-proof` (`v1.3`, Dec 2026, requires `extra.paymentFlow: "upfront"`)*: not supported.
  - **Payment schemes & networks (`docs.cdp.coinbase.com/x402/seller/facilitator`):** Only `exact` on Base (`eip155:8453`). Not supported: `upto` (metered/max-authorized charging), `batch-settlement` (\$0.0001/voucher on CDP vs \$0.001/onchain tx above the 1,000/mo free tier), `auth-capture`, `clearing`, or additional CDP-supported networks (Solana `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`, Polygon `eip155:137`, Arbitrum `eip155:42161`, Monad `eip155:143`, World `eip155:480`).
  - **Non-HTTP x402 transports:** `apps/api/src/routes/mcp.ts` and `apps/api/src/routes/a2a.ts` do not implement the x402 v2 MCP transport (`specs/transports-v2/mcp.md`, plus Bazaar `input.type: "mcp"`) or A2A transport (`specs/transports-v2/a2a.md`); `a2a.ts` only advertises HTTP `/x402/v2/*` URLs in the Agent Card.
  - **v2 protocol extensions:** Not supported: `payment-identifier` (client-supplied idempotency key preventing double-charge across re-signed retries), `sign-in-with-x` (SIWX wallet identity / session reuse), `builder-code` (ERC-8021 onchain attribution supported by CDP Facilitator), `offer-and-receipt`, `http-message-signatures`, and `auth-hints`.
- **Spec / Docs (read 2026-12-21):**
  - https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md (§6.1 Payment Flow Models: `authorization`, `upfront`, `escrow`)
  - https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_evm.md
  - https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/mcp.md
  - https://github.com/x402-foundation/x402/blob/main/specs/transports-v2/a2a.md
  - https://github.com/x402-foundation/x402/blob/main/specs/extensions/payment_identifier.md
  - https://github.com/x402-foundation/x402/blob/main/specs/extensions/sign-in-with-x.md
  - https://docs.cdp.coinbase.com/x402/seller/facilitator

---

## Quick Conformance Matrix

| Area | Spec Requirement (x402 v2 / Bazaar) | Strale Status | Risk |
|---|---|---|---|
| `PAYMENT-REQUIRED` header | Required on v2 `402` responses | Sent on `/x402/v2/*`; **missing on `/v1/do` even in v2 mode**; omitted on legacy `/x402/*` (v1) | Stops v2 payers on `/v1/do` (post-cutover) & legacy paths |
| `PAYMENT-SIGNATURE` header | Accepted on v2 paid requests | Accepted (`extractPaymentHeader` checks `payment-signature`, `x-payment`, `payment`) | Conforms |
| `PAYMENT-RESPONSE` header | Base64 v2 `SettleResponse` (CAIP-2 `network`) on `200` and settle-fail `402` | **Never sent**; only `X-Payment-Response` with v1 `network` on `/x402/*` `200`; omitted on `/v1/do`, replays, and `402` settle failures | Breaks strict v2 receipt readers & settle-failure parsing |
| `PaymentRequired` / `accepts[]` body | Strict v2 schema, CAIP-2 `network`, `amount`, exact token `extra.name` | Mixes legacy v1 keys into v2 body & `accepts[0]`; `extra.name` hardcoded `"USD Coin"` (breaks Base Sepolia); `USDC_CONTRACTS` lacks CAIP-2 keys | Breaks Base Sepolia & `X402_NETWORK=eip155:8453`; bloats 402 header |
| `extensions.bazaar` & `resource` metadata | `extensions.bazaar` (`info` + Draft 2020-12 `schema`) + `resource.serviceName`/`tags`/`iconUrl` relayed to facilitator | **`@x402/core@2.10.0` strips `serviceName`/`tags`/`iconUrl` before settle**; 0% of solutions & ~144+ POST capabilities omit `extensions.bazaar`; budgeter drops `bazaar` before legacy bloat | Keeps ~144+ capabilities & all solutions out of Bazaar; strips branding from all listings |
| Error status codes & `settlement_pending` | `400` malformed, `402` payment failed, `412` Permit2 allowance, `500` server error; non-terminal `settlement_pending` retry + preserve tx hash | Returns `402` for all verify errors; no verify timeout; treats `settlement_pending` (`success: false`) as terminal failure, dropping tx hash & releasing claim | Double-charge risk on `settlement_pending`; retry loops on `400`/`500` |
| `EXTENSION-RESPONSES` sidechannel | Inspect facilitator Bazaar indexing outcomes | Not read or logged (`@x402/core@2.10.0`) | Blind to live Bazaar rejections |
| Caching & CORS | `Cache-Control: no-store` (`402`), `private` (`200`); CORS expose/allow headers + `Access-Control-Max-Age` | No `Cache-Control` on `402`/`200`; `/x402/*` CORS omits `maxAge`; `/v1/do` uses `restrictedCors` | Proxy caching risk; browser x402 blocked on `/v1/do` |
| Discovery docs (`/.well-known/x402.json`, `/x402/catalog`, `/.well-known/x402`) | CAIP-2 network identifiers; paid endpoints only for 402 scanners | `/.well-known/x402.json` & `/x402/catalog` advertise v1 `network` for `/x402/v2/*` URLs; `/.well-known/x402.json` includes `$0` capabilities; `/.well-known/x402` matches x402scan minimal spec | Confuses network matchers & `$0` probes |
| Spec / SDK currency | `@x402/*` `2.34.0` (Dec 2026), `zod ^4.6.6`, multi-scheme/transport/extension support | Locked at `@x402/*@2.10.0` (Apr 2026), `zod@3.25.76`; Base EIP-3009 `exact` HTTP only | Missing security/interop fixes & newer payment rails |

---

## Caveats & Scope Notes

- **Static code and specification audit only:** No production database queries, no `.env` inspection, no live paid calls, and no live calls to `POST https://api.cdp.coinbase.com/platform/v2/x402/validate` were executed.
- **Production environment values not verified:** Exact live values of `X402_NETWORK`, `X402_CHALLENGE_VERSION`, `X402_FACILITATOR`, and the subset of the 361 manifests currently marked `x402_enabled = true` / `x402_method = 'POST'` vs `'GET'` in production PostgreSQL were not queried; counts of withheld capabilities (`146 / 361` manifests by top-level metadata flags) come from `manifests/*.yaml` at commit `a53e199`.
- **Upstream repository move:** `github.com/coinbase/x402` now mirrors `github.com/x402-foundation/x402` (last synced 2026-10-15); both repositories and `docs.cdp.coinbase.com` were read on 2026-12-21, and findings reflect the current canonical upstream state.
