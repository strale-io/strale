# Paid Call Path Audit — Every Path That Can Charge a Customer

**Date:** 2026-12-22  
**Repo / Commit:** `strale-io/strale` @ `a53e199455461c72b76b540a61d697f9c924b134`  
**Scope:** Static code audit of every HTTP/protocol path that can charge a customer for a tool or solution call. Non-charging paths (`/v1/web3-assurance`, free-tier-only flows) and wallet funding paths (`/v1/wallet`, `/webhooks`) were checked to confirm they do not charge per tool call and are excluded from the billing matrix.

---

## Summary

There are **9 live paths** that can charge a customer for a tool call:
1. `POST /v1/do` — **wallet sync** (`apps/api/src/routes/do.ts` → `apps/api/src/lib/do/dispatch.ts:executeSync`)
2. `POST /v1/do` — **wallet async** (`apps/api/src/routes/do.ts` → `apps/api/src/lib/do/dispatch.ts:executeAsync`)
3. `POST /v1/do` — **x402 USDC** (`apps/api/src/routes/do.ts` → `apps/api/src/lib/do/dispatch.ts:executeFreeTier`)
4. `POST /v1/do/batch` — **wallet batch** (`apps/api/src/routes/do-batch.ts` → `apps/api/src/lib/do/batch.ts`)
5. `POST /v1/solutions/:slug/execute` — **wallet solution** (`apps/api/src/routes/solution-execute.ts` → `apps/api/src/lib/solution-executor.ts`)
6. `GET|POST /x402/:slug` & `/x402/v2/:slug` — **x402 capability** (`apps/api/src/routes/x402-gateway-v2.ts`)
7. `GET|POST /x402/solutions/:slug` & `/x402/v2/solutions/:slug` — **x402 solution** (`apps/api/src/routes/x402-gateway-v2.ts` → `apps/api/src/lib/solution-executor.ts`)
8. `POST /mcp`, `/mcp/connector`, `/mcp/:entry` (and stdio `strale-mcp`) — **MCP proxy** (`apps/api/src/routes/mcp.ts` + `packages/mcp-server/src/tools.ts`, `entry-points.ts`)
9. `POST /a2a` (`message/send`) — **A2A JSON-RPC proxy** (`apps/api/src/routes/a2a.ts`)

**Verdict on "never charge unless the call succeeded":**  
For single-capability wallet calls (`/v1/do` sync, `/v1/do` async, `/v1/do/batch`), the core money model is strong: sync and batch use `mode: "hold"` (no wallet debit until `assertBillableOutput` passes), async uses `mode: "debit"` backed by a 15-minute `wallet_reservations` reconciler, and all four authenticated wallet rails check both account hourly caps and per-key caps inside the `SELECT ... FOR UPDATE` wallet lock.

However, **the "never charge unless the call succeeded" rule can still break in 5 concrete ways**, and the paths diverge significantly in input validation, circuit breaking, timeouts, idempotency, and audit trails:

1. **Solutions bill 100% on partial failure** — including when 13 of 14 steps fail, when Strale failed to deploy a step's executor, or when the dispatcher gate refused a step.
2. **Wallet solutions run zero JSON Schema input validation and silently ignore `max_price_cents <= 0`** — bad input that x402 rejects for $0 can debit, partially execute, and bill full price on the wallet rail.
3. **Batch and solution rails never check `assertNoFilesOffAsyncPath`** — a file-producing capability charges the customer and silently discards the files.
4. **x402 settlement is irreversible with no automated refund** — a facilitator timeout (`SETTLE_TIMEOUT_MS = 120s`), network drop, or crash during/after settlement can take USDC on-chain while returning HTTP 402 (or nothing) with no output.
5. **Wallet solutions have no hard execution timeout, swallow refund DB errors, and overwrite `transactions.status` without a status guard** — a failed refund still reports `price_cents: 0` and pre-debit balance, and a run exceeding the 15-minute reservation TTL can race the reconciler.

---

## Findings (Ranked Most Serious First)

### P0 — Ways "Never Charge Unless the Call Succeeded" Can Break

#### 1. Solutions charge 100% on partial failure — including undeployed executors and dispatcher-gate refusals
- **Where:** `apps/api/src/lib/execution-outcome.ts:559-630`, `apps/api/src/lib/solution-executor.ts:518-566`, `apps/api/src/routes/solution-execute.ts:495-521, 579, 594-598, 668`, `apps/api/src/routes/x402-gateway-v2.ts:1396-1403, 1476-1495`
- **What happens:** `aggregateSolutionOutcome` returns `billable: true` whenever `steps_succeeded >= 1` and no step has `platform_withheld: true` and no gate tripped (`execution-outcome.ts:577-629`). If a 14-step solution completes 1 minor step and the remaining 13 steps fail, both wallet and x402 rails charge **100% of `sol.priceCents`** (wallet returns `status: "partial"` in HTTP response while storing `status: "completed"` in DB; x402 omits `status` entirely and settles full USDC).
- **Worse — Strale-side unavailability still bills:** In `solution-executor.ts:518-537`, if a step is marked servable in DB (`servable === true`) but `getExecutor(slug)` is `undefined` (executor not deployed), it writes `{ unavailable: true }` **without** `platform_withheld: true`. Likewise, if `assertGuardedAllow` refuses a step (`solution-executor.ts:548-566`), it writes `{ unavailable: true }` **without** `platform_withheld: true`. Because `aggregateSolutionOutcome` only unbills on `platform_withheld: true` (`execution-outcome.ts:577-580`), Strale charges full price for a bundle missing an undeployed or gate-refused step whenever any other step succeeds. On single-capability rails (`/v1/do`, `/v1/do/batch`, `/x402/:slug`), either condition returns HTTP 503 with zero charge.

#### 2. Wallet solutions skip JSON Schema input validation and silently drop `max_price_cents <= 0`
- **Where:** `apps/api/src/routes/solution-execute.ts:96-106, 109-139` vs `apps/api/src/routes/x402-gateway-v2.ts:1311-1312, 1368-1371` and `apps/api/src/routes/do.ts:303-328, 564-565, 749-884`
- **What happens:**
  1. `solution-execute.ts:109-120` never even selects `solutions.inputSchema` and never calls `validateDispatchInput` or `validateX402Input`. It only checks that `body.inputs` is a non-array object (`solution-execute.ts:96`). Bad or empty inputs (`{}`) proceed directly to wallet debit and execution. If any step in the bundle runs on optional/literal inputs and succeeds while the core steps fail or skip due to missing required inputs, **`solution-execute.ts` charges 100% of the bundle price**, whereas **`/x402/solutions/:slug` rejects the identical input up front with HTTP 400 and $0 charged** (`x402-gateway-v2.ts:1368-1371`).
  2. `solution-execute.ts:103-106` parses `max_price_cents` as:
     ```ts
     const maxPriceCents =
       typeof body.max_price_cents === "number" && body.max_price_cents > 0
         ? Math.round(body.max_price_cents)
         : undefined;
     ```
     Unlike `/v1/do` (required, capped at 2000 cents, `do.ts:303-328`) and `/v1/do/batch` (required, safe int, capped at 10000 cents, `do-batch.ts:122-124`), `max_price_cents` is optional, has no upper cap, and **silently turns `0`, negative numbers, `NaN`, or non-numbers into `undefined`**, bypassing the budget check at line 130 and charging any solution price. (Also note: `do.ts:305-307` omits `Number.isSafeInteger`, so floats like `10.5` pass despite the error text saying "positive integer".)

#### 3. Batch and solution rails never call `assertNoFilesOffAsyncPath` — file results are charged and discarded
- **Where:** `apps/api/src/lib/do/batch.ts:368`, `apps/api/src/lib/solution-executor.ts:617-646` vs `apps/api/src/lib/jobs/files.ts:112-123`, `apps/api/src/lib/do/dispatch.ts:381, 675, 999`, `apps/api/src/routes/x402-gateway-v2.ts:1843`
- **What happens:** `lib/jobs/files.ts:112-123` explicitly states that only the async `/v1/do` path stores returned `files`, and every other path must call `assertNoFilesOffAsyncPath` so callers are not charged for discarded file outputs. `/v1/do` sync, `/v1/do` free-tier/x402, and `/x402/:slug` all call it. **`lib/do/batch.ts:368` and `lib/solution-executor.ts:617-646` do not.** Any sync capability returning `files` in a batch item or solution step will capture/settle payment and silently drop the files.

#### 4. x402 irreversible settlement window: timeout, disconnect, or crash charges USDC with zero output and no automated refund
- **Where:** `apps/api/src/lib/x402-gateway.ts:539, 558-580`, `apps/api/src/lib/x402-settle.ts:38-57`, `apps/api/src/routes/x402-gateway-v2.ts:1476-1537, 1920-1986`, `apps/api/src/lib/do/dispatch.ts:401-511`, `apps/api/src/jobs/settlement-reconciler.ts:6-8, 164-189, 277-308`
- **What happens:** On all three x402 paths (`/x402/:slug`, `/x402/solutions/:slug`, `/v1/do` x402), on-chain settlement runs after execution and before the completed `transactions` row or HTTP response is sent.
  1. If `facilitator.settle()` times out (`SETTLE_TIMEOUT_MS = 120_000`, `x402-gateway.ts:539`) or throws a network error, `settleX402Payment` returns `{ valid: false, settlementUnknown: true }` (`x402-gateway.ts:576-580`). The route returns **HTTP 402 ("Payment settlement failed")** with no output (`x402-gateway-v2.ts:1482-1487, 1926-1931`; `dispatch.ts:443-464`).
  2. If the facilitator actually broadcast the on-chain USDC transfer before the timeout/crash, **the customer's USDC is gone irreversibly**, they received HTTP 402 (or a dropped connection) with no output, and retrying with the same payment header returns HTTP 502 (never the output, which was never persisted before settlement).
  3. `settlement-reconciler.ts:164-189, 277-308` later verifies on-chain that USDC moved, recreates the row with `status: "failed"`, `output: null`, `priceCents: intent.priceCents`, and emails a warning alert (`settlement-reconciler.ts:352-365`) asking a human to manually refund the customer.

#### 5. Wallet solutions have no hard execution timeout, swallow refund errors, and overwrite `transactions.status` unguarded
- **Where:** `apps/api/src/routes/solution-execute.ts:266, 381-383, 425, 469, 515-521, 573-606, 749-779`; `apps/api/src/lib/do/dispatch.ts:1641-1697`
- **What happens:**
  1. **No execution timeout:** `solution-execute.ts:381` (and `x402-gateway-v2.ts:1378`) calls `executeSolution()` with no `executeWithHardTimeout` and no `setCostDeadline`. Meanwhile, `solution-execute.ts:266` debits the wallet upfront (`mode: "debit"`) with a 15-minute `DEFAULT_RESERVATION_TTL_MS` (`wallet-reservations.ts:50`). Unlike `executeAsync` (which caps execution at `EXEC_HARD_TIMEOUT_MS = 5m` and asserts `TTL > timeout` at boot), a slow/hanging multi-step solution can run past 15 minutes, get refunded and marked `failed` by `reservation-reconciler.ts:124-150`, and then finish late.
  2. **Unguarded status overwrite:** When a late solution finishes, `solution-execute.ts:573-586` runs `UPDATE transactions SET status = 'completed', price_cents = sol.priceCents WHERE id = transactionId` **with no `status IN ('executing', 'deferred')` guard**. `reservations.capture` returns `false` (already released) and only logs a warning (`solution-execute.ts:599-605`). The response tells the customer they paid `sol.priceCents`, and the row now reads `completed` with full `priceCents` — inflating the customer's hourly spend cap (`spendCapWouldExceed`) even though they were refunded. The same unguarded `UPDATE` exists on late-finishing async jobs at `lib/do/dispatch.ts:1642-1672` (lines 1686-1696 log `reservation-capture-missed` but leave `status: "completed"` and full `priceCents`).
  3. **Swallowed refund errors:** On failure or tripped gate, `solution-execute.ts` calls `refundWallet()` in a separate transaction (`solution-execute.ts:425, 469, 516`). `refundWallet` catches and **swallows** any DB error (`solution-execute.ts:776-778`), then the caller still returns `price_cents: 0` and `wallet_balance_cents: walletBalanceBefore` (`solution-execute.ts:433, 475, 523, 703`) — falsely telling the customer their wallet was refunded when the debit is still live (until the reconciler sweeps it 15 minutes later).

---

### P1 — High-Impact Payment, Idempotency & Reliability Bugs

#### 6. `POST /v1/do` with x402 payment fails with 402 `budget_exceeded` unless the caller also sends `max_price_cents`
- **Where:** `apps/api/src/routes/do.ts:302-334, 455-475, 487-509`, `apps/api/src/lib/matching.ts:71`
- **What happens:** For unauthenticated callers, `do.ts:334` sets `const effectiveMaxPrice = maxPriceCents ?? (isPreUnlocked ? 10000 : 0)`. If an anonymous caller sends a valid signed `PAYMENT-SIGNATURE` / `X-PAYMENT` header to `POST /v1/do` without `max_price_cents` in the JSON body (which `do.ts:302` says is only required for authenticated users, and `build402Response` never asks for), `do.ts:458` verifies the x402 payment and sets `x402_paid = true`, then `do.ts:487` calls `matchCapability(..., maxPriceCents: 0)`. `matching.ts:71` returns `budgetExceeded: true`, and `do.ts:497` returns **HTTP 402 `budget_exceeded`** ("exceeds your max_price_cents of 0") — rejecting a valid, verified x402 payment. (The integration test `do.x402-concurrency.integration.test.ts:68` masked this by passing `max_price_cents: 5`.)
- Additionally, anonymous `POST /v1/do` with `task` (no `capability_slug`) + an x402 payment header skips the early auth gate at `do.ts:404` completely and returns 402 again at `do.ts:911-913` without ever verifying the payment.

#### 7. MCP `strale_execute` cannot execute solutions when authenticated and drops idempotency keys
- **Where:** `packages/mcp-server/src/tools.ts:407-476, 945-999`, `packages/mcp-server/src/entry-points.ts:150-155`, `apps/api/src/routes/mcp.ts:64-67, 273-283`, `apps/api/src/routes/do.ts:131-148`, `apps/api/src/routes/a2a.ts:268, 594-612`
- **What happens:**
  1. `strale_execute` checks `isSolution = allSolutions.some(s => s.slug === slug)` (`tools.ts:972`), and `/mcp/connector` explicitly triggers OAuth login for solution slugs (`mcp.ts:281-282`). Yet `executeCapability` (`tools.ts:468-476`) always POSTs to `/v1/do`, never `/v1/solutions/${slug}/execute`. `do.ts:136-148` rejects every solution slug with HTTP 400 (`POST /v1/do runs capabilities only`). Unauthenticated MCP callers get the working x402 URL `/x402/v2/solutions/${slug}` (`tools.ts:419`), while authenticated MCP callers cannot run solutions at all.
  2. `strale_execute` (`tools.ts:945-966`) and narrow MCP entry points (`entry-points.ts:150-155`) expose **no `idempotency_key` parameter** and never forward an `Idempotency-Key` header (only `strale_execute_batch` supports it, `tools.ts:623, 1023`). Any MCP retry on network timeout double-executes and double-charges the wallet.
  3. Narrow MCP entry points (`entry-points.ts:151`) and `POST /a2a` (`a2a.ts:602`) hardcode `max_price_cents: 200` (€2.00) with no way for callers to override it, blocking any capability priced over €2.00. `POST /a2a` also fails to execute authenticated solution skills (`solution-${slug}`) because it forwards everything to `/v1/do` (`a2a.ts:600-626`), and drops `Idempotency-Key` whenever `params.skillId` is omitted (`a2a.ts:594-597`).

#### 8. Async `/v1/do` omits in-lock idempotency re-check, `23505` handling, and Postgres lock/idle timeouts
- **Where:** `apps/api/src/routes/do.ts:367-397`, `apps/api/src/lib/do/dispatch.ts:886-901, 1099-1120, 1339-1435`, `apps/api/src/lib/do/batch.ts:181-200`, `apps/api/src/routes/solution-execute.ts:151-195, 357-367`
- **What happens:**
  1. `executeAsync` (`dispatch.ts:1339-1435`) does **not** re-check `idempotencyKey` inside the `lockWalletForUser` transaction (unlike `executeSync:896-901`, `reserveBatch:188-200`, and `solution-execute.ts:167-195`), and has no `try/catch` for Postgres `23505` (unique violation) or `25P03`/`55P03` (timeouts). Two concurrent async requests with the same `Idempotency-Key` both pass `do.ts:367-397`, serialize on the wallet lock, and the second hits `transactions_user_idempotency_key_unique` → **unhandled HTTP 500** instead of 409 `request_in_progress`. (The rollback prevents a double charge, but breaks idempotency.)
  2. The pre-check in `do.ts:374-380` filters `isNull(transactions.solutionSlug)` and `isNull(transactions.deletedAt)`. Reusing a key previously used on a solution or soft-deleted row passes `do.ts:374`, is caught in-lock by `executeSync` (409), but crashes with **HTTP 500 (`23505`)** on `executeAsync` and `executeFreeTierAuthenticated` (`dispatch.ts:644`).
  3. `executeSync` (`dispatch.ts:896-901`) re-checks `transactions` under the wallet lock but **not `batchOrders`**. A single `/v1/do` call racing a `/v1/do/batch` call with the same `Idempotency-Key` can both succeed and both charge (the unique indexes are on separate tables).
  4. Neither `executeAsync` (`dispatch.ts:1339`) nor `solution-execute.ts:151` sets `SET LOCAL lock_timeout = '5s'` or `SET LOCAL idle_in_transaction_session_timeout = '15s'`, unlike `executeSync:887-888` and `reserveBatch:182-183`.

#### 9. x402 gateway (`/x402/*`) and all solutions bypass the circuit breaker completely
- **Where:** `apps/api/src/routes/x402-gateway-v2.ts:1176-1990`, `apps/api/src/lib/solution-executor.ts:462-705` vs `apps/api/src/routes/do.ts:681`, `apps/api/src/routes/do-batch.ts:194`, `apps/api/src/lib/do/batch.ts:320`
- **What happens:** `checkCircuitBreaker`, `recordSuccess`, and `recordFailure` are called on `/v1/do` (wallet sync, wallet async, and `/v1/do` x402) and `/v1/do/batch` (once up front and before every item), but **nowhere in `x402-gateway-v2.ts` or `solution-executor.ts`**. A capability with an OPEN circuit breaker (suspended due to repeated failures) still executes on `/x402/:slug` and inside both wallet and x402 solutions, and repeated failures on those rails never open the breaker.

---

### P2 — Cross-Rail Divergences in Audit Trail, Pricing, Replay & Error Reporting

#### 10. Audit trail and compliance records differ sharply across rails
- **Where:** `apps/api/src/lib/do/audit.ts:107-349`, `apps/api/src/routes/solution-execute.ts:781-806`, `apps/api/src/routes/x402-gateway-v2.ts:804-902, 938-950, 1482-1487, 1926-1931`, `apps/api/src/lib/do/dispatch.ts:384-396, 444-456, 479-481, 615-616, 759-762, 1057-1060, 1634, 1762-1765`, `apps/api/src/lib/do/batch.ts:406`
- **Divergences:**
  - **Wallet solutions (`solution-execute.ts:781-806`):** `buildInlineAudit` writes only 7 keys (`requestContext`, `solutionSlug`, `steps`, `stepsSucceeded`, `stepsFailed`, `totalLatencyMs`, `refunded`) — no `compliance` block, no `shareable_url`, no `input_hash`, no `regulations_addressed`, no `personal_data_processed`, no `data_jurisdiction`.
  - **x402 solutions (`x402-gateway-v2.ts:938-950`):** writes a different 7-key stub (`payment_method`, `settlement_id`, `payer_address`, `price_usd`, `capability`, `latency_ms`, `timestamp`, optional `error`) — no per-step breakdown, no `compliance` block, no `shareable_url`, no `input_hash`.
  - **`/v1/do` x402 vs `/x402/:slug`:**
    - `/v1/do` x402 (`dispatch.ts:384-396, 479-481`) uses `buildFullAudit` (lacks `payment_method`, `settlement_id`, `payer_address`, `price_usd`; includes `access_endpoint`/`deletion_endpoint` pointing at `GET/DELETE /v1/transactions/:id` which 404 because `userId` is `null`), never populates `transactions.x402_payer_hash` or `transactions.price_usd`, never sets `X-Payment-Response`, and on executor failure (`dispatch.ts:615-616`) returns `free_tier: true` with an `upgrade` block even though it was a paid x402 call.
    - `/x402/:slug` (`x402-gateway-v2.ts:804-902, 981-982, 1493, 1937`) uses `buildX402AuditTrail` (omits unreachable `GET/DELETE` endpoints, populates `x402PayerHash`, `priceUsd`, `X-Payment-Response`, but omits `provenance`, `data_source_url`, `request_context`, `completed_at`), and rebuilds the audit in a second best-effort UPDATE after INSERT (`x402-gateway-v2.ts:998-1018`).
  - **Facilitator settlement decline (`!settled.valid`):** `/v1/do` x402 (`dispatch.ts:445-455`) updates `status: "failed"` with `auditTrail = null` and `provenance = null`; `/x402/:slug` and `/x402/solutions/:slug` (`x402-gateway-v2.ts:1482-1487, 1926-1931`) skip `recordX402Transaction` completely and rely on `finally → releaseX402Claim`, leaving `auditTrail = null`, `input = {}`, `latencyMs = null`, and no `settleExecutionReceipt` call.
  - **`request_context` omitted on failure:** `executeSync` (`dispatch.ts:1057-1060`), `executeFreeTierAuthenticated` (`dispatch.ts:759-762`), and `runBatch` (`batch.ts:406`) omit `requestContext` in `buildFailureAudit` even though it is available on `c`, whereas `executeFreeTier` (`dispatch.ts:574`) passes it.
  - **`transactions.error` sanitization:** `/v1/do` sync, async, batch, free-tier, and x402 unbillable solutions (`x402-gateway-v2.ts:1442`) store raw error text in `transactions.error`; `solution-execute.ts` and `/x402/:slug` store `sanitizeFailureReason(...)`.

#### 11. Inconsistent `price_cents` on failed transaction rows — `/v1/do` idempotency replay shows list price next to `status: "failed"`
- **Where:** `apps/api/src/lib/do/dispatch.ts:958, 1070-1078, 1772-1783`, `apps/api/src/lib/do/idempotency.ts:122-127`, `apps/api/src/routes/solution-execute.ts:331-333, 579`, `apps/api/src/routes/x402-gateway-v2.ts:1437-1438, 1881-1882`
- **What happens:**
  - `solution-execute.ts:579` overwrites `transactions.priceCents` to `0` on failure/refund and returns `price_cents: 0` on idempotency replay (`solution-execute.ts:333`).
  - `executeSync` (`dispatch.ts:1070-1078`), `executeAsync` (`dispatch.ts:1772-1783`), and `runBatch` (`batch.ts:400-408`) leave `transactions.priceCents` set to the non-zero list price on `status: "failed"` rows. On `/v1/do` idempotency replay (`idempotency.ts:126`), **`replaySyncRequest` returns HTTP 200 with `status: "failed"` and `price_cents: existing.priceCents` (non-zero)** even though nothing was charged.
  - On x402 failure, `/x402/solutions/:slug` records `priceCents: 0` alongside non-zero `priceUsd: sol.x402PriceUsd` (`x402-gateway-v2.ts:1437-1438`), while `/x402/:slug` records **both** non-zero `priceCents: cap.priceCents` and non-zero `priceUsd` (`x402-gateway-v2.ts:1881-1882`) on unsettled failures.

#### 12. Failed and gate-tripped x402 runs clear `x402_payment_hash`, allowing 1 free replay of vendor work
- **Where:** `apps/api/src/routes/x402-gateway-v2.ts:975, 1412-1417, 1889-1891`, `apps/api/src/lib/do/dispatch.ts:584`, `apps/api/src/lib/x402-payment-claims.ts:8, 29, 47-56`
- **What happens:** Comments at `x402-gateway-v2.ts:1412-1417` and `1889-1891` claim that failed/gated x402 rows keep `x402_payment_hash` so replays short-circuit instead of re-running vendor calls at Strale's cost. In reality, `x402-gateway-v2.ts:975` sets `x402PaymentHash: args.error ? null : args.paymentHash ?? null` (and `dispatch.ts:584` sets `x402PaymentHash: null`). Because `MAX_EXECUTIONS = 2` (`x402-payment-claims.ts:8`), a deterministic capability failure or a gate-tripped solution (which uses 1 execution attempt) can be replayed **a second time** using the same signed authorization, re-running upstream/pre-gate calls at Strale's expense.

#### 13. Price freshness and free-tier pricing differ between `/v1/do` and `/x402/*`
- **Where:** `apps/api/src/routes/x402-gateway-v2.ts:129-257, 1191-1211, 1575-1600, 1618, 1655`, `apps/api/src/lib/x402-eligibility.ts:54-66, 147-166`, `apps/api/src/lib/x402-gateway.ts:53-55, 244-256`
- **What happens:**
  1. `/v1/do`, `/v1/do/batch`, and `/v1/solutions/:slug/execute` read `priceCents` live from Postgres on every request. `/x402/:slug` and `/x402/solutions/:slug` read `priceCents` from a **60-second in-memory cache** (`_capCache` / `_solCache`); their live DB re-checks (`x402-gateway-v2.ts:1192-1199, 1576-1586`) only re-read eligibility flags, not `priceCents`.
  2. Free-tier capabilities with `priceCents > 0` (e.g. `email-validate`) are **$0 on `/v1/do`** (excluded from x402 via `isX402PayableCapability`, `x402-eligibility.ts:56`) but **charged in USDC on `/x402/:slug`** (`isFree` checks `priceUsd === 0`, `x402-gateway-v2.ts:1618`; 402 body appends `X402_FREE_TIER_NOTE`, line 1655).
  3. x402 converts EUR cents to USDC atomic units via `Math.ceil((eurCents * EUR_USD_RATE_MICRO) / 100)` (`x402-gateway.ts:54`), rounding up to the nearest micro-USD, whereas wallet paths bill integer EUR cents.

---

## Step-by-Step Map of Every Paid Path

### Path 1: `POST /v1/do` — Wallet Sync (`avg_latency_ms <= 10s` or `null`)
*Files: `apps/api/src/routes/do.ts`, `apps/api/src/lib/do/dispatch.ts` (`executeSync`), `apps/api/src/lib/do/idempotency.ts`*
1. **Auth & rate limit:** `optionalAuthIpLimitedUnlessKeyed(60/min)` → `rateLimitByKey(10/s)` (`do.ts:204-205`).
2. **Input & request shape check:** Parse JSON; validate `timeout_seconds` (clamped 5–60s, sets `setCostDeadline`), `callback_url`, `task || capability_slug`, `max_price_cents` required (> 0, <= 2000), `Idempotency-Key` <= 255 chars (`do.ts:247-350`). Unlocked idempotency pre-check on `transactions` (excluding `solutionSlug`/`deletedAt`) + `batchOrders` (`do.ts:367-397`).
3. **Price lookup & matching:** Live Postgres lookup via `matchCapability` (`isActive`, `visible`, `lifecycleState IN ('active','probation')` for slug; `'active'` only for task); enforces `priceCents <= max_price_cents` (`do.ts:487-509`, `matching.ts:38-75`).
4. **Pre-execution gates & input schema check:** `validateDispatchInput` (`do.ts:564`), `hasMissingRequiredCredential` (`do.ts:567`), fast-fail hourly spend cap (`completed` only, `do.ts:586-614`), `dry_run` exit (`do.ts:617-638`), `getExecutor` (`do.ts:641`), `assertGuardedAllow` (`do.ts:658`), `checkCircuitBreaker` (`do.ts:681`), `require_fresh` / `max_latency_ms` (`do.ts:700-742`), `confusedKeys` + classic `required` + `anyOf/oneOf` (`validateX402Input`) (`do.ts:749-884`).
5. **Spend cap & wallet lock (short TX 1):** `SET LOCAL idle_in_transaction_session_timeout='15s'`, `lock_timeout='5s'` → `lockWalletForUser` (`FOR UPDATE`, subtracts open holds) → in-lock `transactions` idempotency re-check (no `batchOrders` check) → `keyCapError` (hourly + total per-key cap) → balance check → `spendCapWouldExceed` (account hourly cap, `completed` + `executing` + unlinked holds) → insert `transactions` (`status: "executing"`, `complianceHashState: "deferred"`, `priceCents`) → `reservations.reserve(..., mode: "hold")` (no debit yet, 15m TTL) → commit (`dispatch.ts:886-970`).
6. **Run the tool (outside TX):** `setCostDeadline(timeoutMs)` → `executeWithHardTimeout` + `executeWithRetry` (1 transient retry if non-deterministic) → `assertBillableOutput` → `assertNoFilesOffAsyncPath` (`dispatch.ts:983-1000`).
7. **Charge & record (short TX 2):** Build `buildFullAudit` → `SET LOCAL lock_timeout='5s'` → `lockWalletForUser` → update `transactions` (`status: "completed"`, `output`, `auditTrail`, `complianceHashState: "pending"`) → `reservations.capture` (flips hold → `captured` and executes `walletService.debit` + `purchase` ledger row; throws `ReservationNotOpenError` if already terminal) → commit (`dispatch.ts:1017-1036`). Post-commit: `settleReceiptFor`, circuit breaker `recordSuccess`, quality/piggyback, `X-Credits-Remaining`/`X-Cost-Cents` headers (`dispatch.ts:1125-1283`).
8. **Refund / failure handling:** Catch block updates `transactions` (`status: "failed"`, keeps `priceCents` = list price, `buildFailureAudit` without `requestContext`) + `reservations.release` (closes hold, no ledger entry needed) in one short TX (`dispatch.ts:1047-1097`). Outer catch maps `25P03`/`55P03` to 503 (`dispatch.ts:1099-1120`). Crash safety: 15m `reservation-reconciler` releases open holds.

---

### Path 2: `POST /v1/do` — Wallet Async (`avg_latency_ms > 10s`)
*Files: `apps/api/src/routes/do.ts`, `apps/api/src/lib/do/dispatch.ts` (`executeAsync`, `executeInBackground`)*
1. **Steps 1–4:** Identical to Path 1 (`do.ts:204-923`), routed when `shouldExecuteAsync(capability.avgLatencyMs)` is true (`avgLatencyMs > 10_000`, `execution-routing.ts:40, 75-77`).
2. **Spend cap, wallet lock & upfront debit (short TX 1):** `lockWalletForUser` (**no `SET LOCAL` timeouts, no in-lock idempotency re-check**) → `keyCapError` → balance check → `spendCapWouldExceed` → insert `transactions` (`status: "executing"`, `complianceHashState: "deferred"`, `priceCents`) → `reservations.reserve(..., mode: "debit")` (**debits wallet immediately** + writes `purchase` ledger row, 15m TTL) → optional `enqueueCallback` → commit (`dispatch.ts:1339-1435`). Returns **HTTP 202** immediately (no `X-Credits-Remaining` header, `dispatch.ts:1514-1523`).
3. **Run the tool (background task, tracked for SIGTERM):** `reservations.markExecuting` → `executeWithHardTimeout(executeWithRetry(...), EXEC_HARD_TIMEOUT_MS)` (default 5 min; no `setCostDeadline`) → `assertBillableOutput` → `prepareFiles` (`dispatch.ts:1595-1619`).
4. **Charge settlement & record (short TX 2):** `buildFullAudit` (no `requestContext`) → update `transactions` (`status: "completed"`, `complianceHashState: "pending"` — **no status guard**) → `insertJobFiles` → `reservations.capture` (closes debit reservation; logs warning and rearms callback if reconciler already released) → commit (`dispatch.ts:1641-1697`). Post-commit: `settleReceiptFor`, callback delivery, `recordSuccess` (`dispatch.ts:1699-1730`).
5. **Refund / failure handling:** Catch runs one TX: `reservations.release` (conditional UPDATE → `walletService.refund` + `refund` ledger row) + conditional `UPDATE transactions SET status='failed'` (`WHERE status IN ('executing','deferred')`, keeps `priceCents` = list price) (`dispatch.ts:1731-1795`). Crash safety: `reservation-reconciler` refunds after 15m.

---

### Path 3: `POST /v1/do` — x402 USDC (unauthenticated with `PAYMENT-SIGNATURE` / `X-PAYMENT`)
*Files: `apps/api/src/routes/do.ts:404-484, 886-889`, `apps/api/src/lib/do/dispatch.ts` (`executeFreeTier`), `apps/api/src/lib/x402-settle.ts`*
1. **Auth & rate limit:** IP rate limit 60/min (`optionalAuthIpLimitedUnlessKeyed`, `do.ts:204`).
2. **Request shape & early x402 verify:** Parse JSON (`do.ts:247-350`); **`effectiveMaxPrice` defaults to `0` if `max_price_cents` omitted** (`do.ts:334`). Only if `!user && capabilitySlug`: DB lookup of slug (`do.ts:405-424`) → checks `isActive && visible && !isFreeTier` → checks `isX402PayableCapability` (`do.ts:443`; 503 if not payable) → calls `verifyX402PaymentOnly(paymentHeader, lookedUp.priceCents)` (`do.ts:458`, non-destructive verify) → stashes `x402_verified`, `x402_payment_hash`, `x402_paid = true` (`do.ts:467-472`).
3. **Price lookup & matching:** Runs `matchCapability(..., maxPriceCents: effectiveMaxPrice)` (`do.ts:487` — **fails with 402 `budget_exceeded` if caller omitted `max_price_cents`**).
4. **Input check & gates:** Same `validateDispatchInput`, `hasMissingRequiredCredential`, `getExecutor`, `assertGuardedAllow`, `checkCircuitBreaker`, `require_fresh`, `max_latency_ms`, `confusedKeys`, `required`, `anyOf/oneOf` (`do.ts:564-884`). **No spend cap** (no account). Forks to `executeFreeTier` (`do.ts:887-889`), bypassing `shouldExecuteAsync`.
5. **Payment claim / dedup:** `findCachedX402Response(paymentHash)` → `claimX402Payment(paymentHash, cap.id, null, "v1_do")` (inserts `executing` row occupying unique `x402_payment_hash` slot, enforces `MAX_EXECUTIONS = 2`; returns 409 if bound to another slug, 200 cached if completed, 502 if in-progress/exhausted) (`dispatch.ts:309-341`). Updates claim row with input/metadata (`dispatch.ts:348-372`).
6. **Run the tool:** Inside `executeWithRetry`: calls `beginX402Execution` (increments `x402_execution_attempts.count` per attempt) → `executor(input)` (**no `executeWithHardTimeout`**) → `assertBillableOutput` → `assertNoFilesOffAsyncPath` (`dispatch.ts:375-382`).
7. **Charge (on-chain settle):** `settleX402Execution` (`dispatch.ts:408-417`, `x402-settle.ts:17-58`): `openClaimedX402Intent` (writes `x402_settlement_intents` state=`settling` BEFORE facilitator call) → clears `releaseClaim` → `settleX402Payment` (120s timeout) → `markSettled` or `markFailed` (re-enables `releaseClaim` only on confirmed non-unknown decline).
8. **Record:** Updates `transactions` (`status: "completed"`, `paymentMethod: "x402"`, `x402SettlementId`, `isFreeTier: false`, `priceCents`, `auditTrail` via `buildFullAudit` — **no `x402PayerHash`, no `priceUsd`, no `X-Payment-Response` header**) → `settleReceiptFor` → `markRecordedBySettlement`. If DB record throws after settlement, `captureX402RecordingFailure` writes `x402_orphan_settlements` (`dispatch.ts:468-511`).
9. **Failure / no-charge handling:** Executor failure never reaches settle; catch sets `status: "failed"`, `x402PaymentHash: null` (`dispatch.ts:584`), `buildFailureAudit`, returns HTTP 500 with erroneous `free_tier: true` (`dispatch.ts:615`). Confirmed settle decline writes `status: "failed"` with `auditTrail: null` (`dispatch.ts:445-456`). `finally` calls `releaseX402Claim` if `releaseClaim` is still true (`dispatch.ts:620`).

---

### Path 4: `POST /v1/do/batch` — Wallet Batch (sync, paid-only, 1–100 items)
*Files: `apps/api/src/routes/do-batch.ts`, `apps/api/src/lib/do/batch.ts`*
1. **Auth & shape check:** `authMiddleware` (`do-batch.ts:92`). Validates `capability_slug`, `inputs` (array of 1–100), `max_total_price_cents` (required safe int 1–10000), `timeout_seconds` (5–60s per item), `Idempotency-Key` <= 255 (`do-batch.ts:109-135`). Pre-check idempotency on `batchOrders` (skipped on `dry_run`, `do-batch.ts:141-145`).
2. **Price lookup & eligibility:** Live `matchCapability` (`do-batch.ts:148`); rejects free-tier/0-cent (`do-batch.ts:153`) and async capabilities (`shouldExecuteAsync`, `do-batch.ts:156`). Quotes `unitPrice * inputs.length <= maxTotal` (402 if exceeded, `do-batch.ts:160-165`).
3. **Input check (all-or-nothing):** Runs `validateBatchItem` (`confusedKeys`, `validateDispatchInput`, classic `required`, `anyOf/oneOf`) on every item; any invalid item rejects the whole batch with 400 at $0 (`do-batch.ts:168-179`, `batch.ts:113-145`).
4. **Servability & rate limit:** `hasMissingRequiredCredential`, `getExecutor`, `assertGuardedAllow`, `checkCircuitBreaker` (`do-batch.ts:182-198`), `dry_run` exit (`do-batch.ts:200-215`), `consumeKeyUnits` (300 items/min per key, `do-batch.ts:219-220`).
5. **Spend cap & wallet lock (short TX 1 — `reserveBatch`):** `SET LOCAL idle_in_transaction_session_timeout='15s'`, `lock_timeout='5s'` → `lockWalletForUser` → in-lock idempotency check on `batchOrders` AND `transactions` → `keyCapError(total)` → balance check (`available >= total`) → `spendCapWouldExceed(total)` → opens N `reservations.reserve(..., mode: "hold", transactionId: null)` (no debit yet, 15m TTL) → inserts `batchOrders` → commit (`batch.ts:181-250`). Catches `25P03`/`55P03` (503) and `23505` (409) (`do-batch.ts:229-240`).
6. **Run items (concurrency 5, 90s batch budget):** Per item (`batch.ts:311-444`): if `< 5s` left or `checkCircuitBreaker` open → `releaseUnstarted` hold and return `not_run` ($0). Else short TX links hold (`reservations.linkTransaction`) + inserts `transactions` (`status: "executing"`, `complianceHashState: "deferred"`). Executes outside TX with `setCostDeadline(itemBudgetMs)` + `executeWithHardTimeout` + `executeWithRetry` + `assertBillableOutput` (**missing `assertNoFilesOffAsyncPath`**, `batch.ts:368`).
7. **Charge & record (per-item short TX):** `buildFullAudit` → `lockWalletForUser` → update `transactions` (`status: "completed"`, `complianceHashState: "pending"`) → `reservations.capture` (debits wallet, throws `ReservationNotOpenError` if not open) → commit (`batch.ts:377-391`). Post-commit: `settleItemReceipt`, `recordSuccess`, quality/piggyback. Response sets `X-Credits-Remaining`/`X-Cost-Cents` (`do-batch.ts:272`).
8. **Refund / failure handling:** Per-item catch updates `transactions` (`status: "failed"`, keeps `priceCents`, `buildFailureAudit` without `requestContext`) + `reservations.release` (closes hold, $0 charged) (`batch.ts:393-427`). If DB settlement throws, `runBatch:470-480` returns `transaction_finalization_failed` and leaves hold for 15m reconciler.

---

### Path 5: `POST /v1/solutions/:slug/execute` — Wallet Solution Bundle
*Files: `apps/api/src/routes/solution-execute.ts`, `apps/api/src/lib/solution-executor.ts`*
1. **Auth & rate limit:** `authMiddleware` → `rateLimitByKey(10/s)` (`solution-execute.ts:58-59`).
2. **Input check (minimal):** Parse JSON, `Idempotency-Key` <= 255, `inputs` is non-array object (`solution-execute.ts:71-101`). **No JSON Schema validation.** `max_price_cents` optional/unbounded, silently ignored if `<= 0` (`solution-execute.ts:103-106`).
3. **Price lookup:** Live Postgres lookup on `solutions` (`isActive`, `priceCents`; omits `inputSchema`, `solution-execute.ts:109-127`); optional `sol.priceCents > maxPriceCents` check (402, `solution-execute.ts:130-139`).
4. **Spend cap, wallet lock & upfront debit (short TX 1):** `lockWalletForUser` (**no `SET LOCAL` timeouts**) → in-lock idempotency check on `transactions` AND `batchOrders` → `keyCapError(sol.priceCents)` → balance check → `spendCapWouldExceed(sol.priceCents)` → insert `transactions` (`status: "executing"`, `solutionSlug`, `capabilityId: null`, `complianceHashState: "deferred"`, `priceCents: sol.priceCents`) → `reservations.reserve(..., mode: "debit")` (**debits wallet upfront**, 15m TTL) → commit (`solution-execute.ts:151-283`). Catches `23505` (409), all other DB errors return 500 (`solution-execute.ts:357-376`).
5. **Run the tool (`executeSolution`):** **No hard timeout, no `setCostDeadline`, no `checkCircuitBreaker`.** Runs step groups sequentially (parallel within `parallelGroup`). Per group: live `isServableCapability` read (`solution-executor.ts:482-515`) → `getExecutor` (if missing: `{ unavailable: true }`, sets `platform_withheld: true` only when `!servable`) → `assertGuardedAllow` (if refused: `{ unavailable: true }`, no `platform_withheld`) → resolve `$input`/`$steps[N]` (skip if all null) → `executeWithTransientRetry` → `enrichCompanyOutput` (**no `assertNoFilesOffAsyncPath`**) → `recordPaidInvocation` → `evaluateGates` (stops remaining steps if tripped, `solution-executor.ts:675-691`).
6. **Billability & refund decision:** Calls `aggregateSolutionOutcome` (`solution-execute.ts:495-507`). `refundRequired = !outcome.billable` (true only if `platform_withheld`, gate tripped, or `steps_succeeded === 0`; **false on partial failure**, charging 100%). If `refundRequired`, calls `refundWallet` in a separate TX BEFORE phase 2 (**swallows errors**, `solution-execute.ts:515-521, 749-779`).
7. **Charge settlement & record (short TX 2):** Builds lean `buildInlineAudit` (`solution-execute.ts:781-806`). Updates `transactions` (`status: allFailed ? "failed" : "completed"`, `priceCents: chargedPrice`, `auditTrail`, `complianceHashState: "pending"` — **no status guard**) + if `!refundRequired`, calls `reservations.capture` (logs warning if already terminal) (`solution-execute.ts:572-607`). Post-commit: `persistCallCost`, `settleExecutionReceipt` (`solution-execute.ts:640, 658-663`). No `X-Credits-Remaining` header.
8. **Failure handling:** Executor throw / `!execResult` / phase-2 DB error each call `refundWallet` (swallows DB errors, returns `walletBalanceBefore`, `solution-execute.ts:384-479, 608-638`). Crash safety: 15m `reservation-reconciler` releases debit reservation.

---

### Path 6: `GET|POST /x402/:slug` & `/x402/v2/:slug` — x402 Capability Gateway
*Files: `apps/api/src/routes/x402-gateway-v2.ts:1545-1990`, `apps/api/src/lib/x402-*.ts`*
1. **Price lookup & eligibility:** `ensureCache()` (60s TTL; derives `x402PriceUsd` via `eurCentsToUsd(priceCents)`, `x402-gateway-v2.ts:148-222`). Checks `hasMissingRequiredCredential` (`line 1559`), live DB re-check of `isX402RailEligible` (**does not re-read `priceCents`; allows `isFreeTier: true` capabilities to be sold**, `lines 1575-1600`).
2. **Payment verify (BEFORE input validation for Bazaar crawling):** If `x402PriceUsd > 0`: missing header → HTTP 402 challenge (`lines 1639-1656`). Header present → `verifyX402PaymentOnly` (non-destructive facilitator verify against cached price, `lines 1672-1691`). **No spend cap.**
3. **Input check & payment claim:** `extractInputs` + `validateDispatchInput` (`lines 1696-1704`) → `findCachedX402Response` / `claimX402Payment(paymentHash, cap.id, null, "x402")` (409 if bound elsewhere, 200 cached if completed, 502 if in-progress/exhausted, `lines 1705-1733`). Then checks GET vs `isSimpleSchema` (`line 1738`), calls `extractInputs` again + `validateX402Input` (`lines 1746-1778`; 400 with `charged: false` if invalid).
4. **Execution gates:** `getExecutor` (`line 1781`), `assertGuardedAllow` (`line 1789`). **No `checkCircuitBreaker`, no `setCostDeadline`, no `executeWithHardTimeout`.**
5. **Run the tool:** `executeWithTransientRetry` calling `beginX402Execution` on each attempt (`MAX_EXECUTIONS = 2`) → `recordPaidInvocation` → `assertBillableOutput` → `assertNoFilesOffAsyncPath` (`lines 1819-1843`).
6. **Charge (on-chain settle):** `settleX402Execution` (`lines 1920-1939`): `openClaimedX402Intent` → `settleX402Payment` (120s timeout) → `markSettled`/`markFailed`. On success sets `X-Payment-Response` header (`line 1937`). On `!settled.valid` returns HTTP 402 (no output; if `settlementUnknown`, USDC may have moved).
7. **Record:** `recordX402Transaction` (`lines 912-1055, 1947-1974`) updates claim row with `status: "completed"`, `x402SettlementId`, `x402PayerHash`, `priceCents`, `priceUsd`, `buildX402AuditTrail` (rebuilt in a second best-effort UPDATE to add `transaction_id`/`shareable_url`, `lines 998-1018`), `persistCallCost`, `markRecordedBySettlement`, `settleExecutionReceipt`. On DB failure after settle, writes `x402_orphan_settlements`.
8. **Failure / no-charge handling:** Executor failure never settles; records `status: "failed"` with non-zero `priceCents`/`priceUsd` and `x402PaymentHash: null` (`lines 975, 1869-1904`), returns HTTP 400 `execution_failed` (`line 1912`). `finally` calls `releaseX402Claim` if `releaseClaim` is true (`line 1988`). No automated refund if settlement already broadcast.

---

### Path 7: `GET|POST /x402/solutions/:slug` & `/x402/v2/solutions/:slug` — x402 Solution Gateway
*Files: `apps/api/src/routes/x402-gateway-v2.ts:1176-1541`, `apps/api/src/lib/solution-executor.ts`*
1. **Price lookup & eligibility:** `ensureCache()` (60s TTL, `lines 225-249`), live DB re-check of `isActive`/`x402Enabled` (**does not re-read `priceCents`**, `lines 1191-1211`).
2. **Payment verify:** Same as Path 6 (`lines 1236-1298`). **No spend cap.**
3. **Input check & payment claim:** `extractInputs` + `validateDispatchInput` (`lines 1304-1312`) → `findCachedX402Response` / `claimX402Payment(paymentHash, null, sol.slug, "x402")` (`lines 1313-1342`) → `extractInputs` again + `validateX402Input(inputs, sol.inputSchema)` (`lines 1347-1371`).
4. **Run the tool:** `beginX402Execution` → `executeSolution(sol.id, inputs, { userId: null })` (`lines 1374-1383`; **no hard timeout, no circuit breaker, no `assertNoFilesOffAsyncPath`**).
5. **Billability check:** `aggregateSolutionOutcome` (`lines 1396-1401`; **charges 100% on partial failure and undeployed/refused steps**). If `!outcome.billable`: records unsettled `failed` row with `priceCents: 0`, `priceUsd: sol.x402PriceUsd`, **`x402PaymentHash: null`** (`lines 975, 1422-1447`), returns HTTP 502 with no settlement.
6. **Charge & record:** Same `settleX402Execution` (`lines 1476-1495`) + `recordX402Transaction` (`lines 1505-1523`, lean 7-key audit stub with no step breakdown or compliance block, `lines 938-950`) + `finally` `releaseX402Claim` (`line 1539`).

---

### Path 8: `POST /mcp`, `/mcp/connector`, `/mcp/:entry` (and stdio `strale-mcp`)
*Files: `apps/api/src/routes/mcp.ts`, `packages/mcp-server/src/tools.ts`, `packages/mcp-server/src/entry-points.ts`*
1. **Transport & auth gate:** Stateless JSON-RPC over Streamable HTTP (`mcp.ts:325-399`), IP rate-limited at 60/min (`/mcp`, `/mcp/:entry`) or 600/min (`/mcp/connector`, `mcp.ts:445-448`). On `/mcp/connector`, `connectorAuthGate` (`mcp.ts:303-321`) validates Bearer API key or OAuth token (`authenticateOAuthAccessToken`, bound to an additional `api_keys` row with its own hourly cap) and returns HTTP 401 `WWW-Authenticate` before MCP SDK runs for `strale_balance` or paid `strale_execute`.
2. **Tool dispatch (proxy layer):**
   - `strale_execute` (`tools.ts:968-999` → `executeCapability`, `tools.ts:407-586`) and narrow entry-point tools (`entry-points.ts:150-155`):
     - If no API key and paid: returns error with x402 hand-off URL (`/x402/v2/{slug}` or `/x402/v2/solutions/{slug}`, `tools.ts:419, 433-465`) or OAuth prompt in connector mode (`tools.ts:429-432`).
     - If API key present: POSTs to **`/v1/do`** with `{ capability_slug: slug, inputs, max_price_cents }` (`tools.ts:468-476`). **No `Idempotency-Key` sent.** Default `max_price_cents: 200` (`mcp.ts:64-67`; overridable on `strale_execute`, hardcoded on `/mcp/:entry`). **Solution slugs fail with HTTP 400** because they are sent to `/v1/do` instead of `/v1/solutions/:slug/execute`.
     - All pricing, spend caps, wallet locking, execution, charging, recording, and refunds are delegated to Path 1 (`/v1/do` sync) or Path 2 (`/v1/do` async; 202 returned with `poll_url`, `tools.ts:478-494`).
   - `strale_execute_batch` (`tools.ts:593-647, 1005-1033`, broad `/mcp` only): requires API key, POSTs to **`/v1/do/batch`** forwarding `max_total_price_cents`, optional `idempotency_key`, and `dry_run`. Delegates all billing/execution to Path 4.

---

### Path 9: `POST /a2a` (`message/send`) — A2A JSON-RPC Proxy
*File: `apps/api/src/routes/a2a.ts:435-737`*
1. **Rate limit & input parsing:** IP rate limit 60/min (`a2a.ts:435`). Parses JSON-RPC 2.0 `message/send`; extracts `params.skillId`, `text` part (`task`), `data` part (`inputs`). If `skillId` omitted, resolves via `suggest()` (`a2a.ts:541-550`).
2. **Proxy to `/v1/do`:** Forwards `Authorization: Bearer ...` if valid (`a2a.ts:576-580`), forwards `Idempotency-Key` **only** when `params.skillId` was explicitly passed (`a2a.ts:594-597`), and POSTs to `/v1/do` with **hardcoded `max_price_cents: 200`** (`a2a.ts:600-626`, 90s fetch timeout). Delegates all billing/execution to Path 1 or Path 2. Cannot execute authenticated solution skills (`solution-${slug}`).

---

## Side-by-Side Comparison Matrix

| Dimension | `/v1/do` Sync | `/v1/do` Async | `/v1/do` x402 | `/v1/do/batch` | `/v1/solutions/:slug/execute` | `/x402/:slug` | `/x402/solutions/:slug` | `/mcp` (`strale_execute`) | `/a2a` (`message/send`) |
|---|---|---|---|---|---|---|---|---|---|
| **Payment rail** | Wallet (`hold`) | Wallet (`debit`) | x402 USDC | Wallet (`hold` × N) | Wallet (`debit`) | x402 USDC | x402 USDC | Proxy → `/v1/do` (or `/v1/do/batch`) | Proxy → `/v1/do` |
| **Input schema check** | Ajv + `confusedKeys` + `required` + `anyOf/oneOf` | Same as sync | Same as sync (after verify) | Same as sync (all items up front) | **None** (object check only) | Ajv + `validateX402Input` (after verify) | Ajv + `validateX402Input` (after verify) | Delegates to `/v1/do` (or batch) | Delegates to `/v1/do` |
| **Price source** | Live DB | Live DB | Live DB | Live DB | Live DB | **60s cache** | **60s cache** | Delegates to `/v1/do` | Delegates to `/v1/do` |
| **Caller price cap** | `max_price_cents` req (1–2000) | Same | Bug: defaults to `0` → 402 if omitted | `max_total_price_cents` req (1–10000) | **Optional**, no upper cap, `<=0` ignored | Signed amount in 402 | Signed amount in 402 | Default `200` (fixed on `/mcp/:entry`) | **Hardcoded `200`** |
| **Account hourly cap** | Pre-check + in-lock | Pre-check + in-lock | N/A (no user) | In-lock (`total`) | In-lock (`sol.priceCents`) | N/A | N/A | Via `/v1/do` | Via `/v1/do` |
| **API key caps (hr/tot)** | In-lock (`keyCapError`) | In-lock | N/A | In-lock (`total`) | In-lock | N/A | N/A | Via `/v1/do` (incl. OAuth key) | Via `/v1/do` |
| **Circuit breaker** | Checked + updated | Checked + updated | Checked + updated | Checked up front + per item + updated | **Not checked, not updated** | **Not checked, not updated** | **Not checked, not updated** | Via `/v1/do` | Via `/v1/do` |
| **Execution timeout** | 5–60s hard timeout + `setCostDeadline` | 300s hard timeout | **None** (no hard timeout) | 5–60s/item + 90s batch budget | **None** (can outrun 15m TTL) | **None** | **None** | Via `/v1/do` | 90s proxy fetch + `/v1/do` |
| **When money moves** | Capture **after** success | **Before** execution (upfront debit) | Settle **after** success | Capture **after** item success | **Before** execution (upfront debit) | Settle **after** success | Settle **after** success | Via `/v1/do` | Via `/v1/do` |
| **Output billability** | `assertBillableOutput` + `assertNoFilesOffAsyncPath` | `assertBillableOutput` + `prepareFiles` | `assertBillableOutput` + `assertNoFilesOffAsyncPath` | `assertBillableOutput` (**no file check**) | `aggregateSolutionOutcome` (**100% on partial; no file check; undeployed/refused steps bill**) | `assertBillableOutput` + `assertNoFilesOffAsyncPath` | `aggregateSolutionOutcome` (**same as wallet solution**) | Via `/v1/do` | Via `/v1/do` |
| **Idempotency / dedup** | `Idempotency-Key` (in-lock `transactions` only, misses `batchOrders` race) | `Idempotency-Key` (**no in-lock check, 500 on race/reuse**) | `x402_payment_hash` claim (`MAX_EXECUTIONS=2`) | `Idempotency-Key` (in-lock `batchOrders` + `transactions`) | `Idempotency-Key` (in-lock `transactions` + `batchOrders`) | `x402_payment_hash` claim (`MAX_EXECUTIONS=2`) | `x402_payment_hash` claim (`MAX_EXECUTIONS=2`) | **None** on `strale_execute` (yes on batch) | Forwarded only if `skillId` explicit |
| **Refund / failure** | Release hold (no debit); 15m reconciler | Release debit → wallet `refund`; 15m reconciler | No settle on exec fail; **irreversible** if settle times out/crashes | Release item hold; 15m reconciler | Release debit → `refund` (**swallows DB error**); 15m reconciler | No settle on exec fail; **irreversible** if settle times out/crashes | No settle on unbillable; **irreversible** if settle times out/crashes | Via `/v1/do` | Via `/v1/do` |
| **Audit trail shape** | `buildFullAudit` / `buildFailureAudit` (no `requestContext` on fail) | `buildFullAudit` / `buildFailureAudit` (no `requestContext`) | `buildFullAudit` (missing x402 fields, dead GET/DELETE links; `null` on settle decline) | `buildFullAudit` / `buildFailureAudit` (no `requestContext` on fail) | **Lean `buildInlineAudit`** (7 keys, no `compliance` or `shareable_url`) | `buildX402AuditTrail` (2-step UPDATE; `null` on settle decline) | **Lean 7-key stub** (no steps, no `compliance`, no `shareable_url`) | Via `/v1/do` (`receiptRail: "v1_do"`) | Via `/v1/do` (`receiptRail: "v1_do"`) |
| **Failed `price_cents`** | Keeps list price (**shown on replay!**) | Keeps list price | `0` | Keeps list price | Overwritten to `0` | Keeps list price (non-zero!) | `0` (but `priceUsd` non-zero) | Via `/v1/do` | Via `/v1/do` |
| **Free-tier caps (`price>0`)** | Free ($0) | Free ($0) | Free ($0) | Rejected (400) | N/A | **Charged in USDC** | N/A | Free ($0) | Free ($0) |
| **Solutions supported?** | No (400) | No (400) | No (400) | No (404) | Yes | No (404) | Yes | **Broken when authed** (400 via `/v1/do`) | **Broken** (400/404 via `/v1/do`) |

---

## Caveats

- **Static audit only:** All findings are from reading the source at `a53e199455461c72b76b540a61d697f9c924b134`. No live database, production transactions, or external facilitator calls were inspected.
- **`INPUT_VALIDATION_MODE` env var:** `validateDispatchInput` (`apps/api/src/lib/input-validation.ts:44, 52`) only rejects requests when `INPUT_VALIDATION_MODE === "enforce"`; otherwise it warns and falls through to route-level `required`/`validateX402Input` checks. Because runtime env vars were not inspected, this report treats `validateDispatchInput` as conditional and notes route-level fallbacks explicitly.
- **Partial solution billing is currently documented as intentional:** `apps/api/src/routes/solution-execute.ts:13` ("Partial success does NOT refund") and `apps/api/src/lib/execution-outcome.ts:555-557` note that bundle pricing currently charges full price on partial delivery. It is flagged at the top because it directly contradicts the stated rule ("never charge unless the call succeeded") and because undeployed/gate-refused steps also fall into this billed bucket.
