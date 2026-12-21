# Hollow and Weak Tests Audit (`apps/api/src`)

- **Date:** 2026-12-22 (audited at commit `aadc673`, 2026-12-21 14:37 CET)
- **Scope:** All **648** `*.test.ts` files under `apps/api/src` (1,483 `describe` blocks, 7,391 tests), benchmarked against `docs/company/LESSONS.md` family **F5** ("Hollow or non-discriminating test").
- **Method:** Full structural scan across all 648 files followed by direct source reading of every flagged test and its production target. Static audit only — `vitest` was not executed in the fresh `--depth 1` clone (no `node_modules` installed). Every file path and line number below was read directly from commit `aadc673`.

## Executive Summary

Most of the 648 test files in `apps/api/src` are disciplined behavioral tests (and CI now runs the 65 `*.integration.test.ts` files against real Postgres via `DATABASE_URL_TEST` in `.github/workflows/ci.yml:234,302`, closing F5 Incident 1 for CI). However, pockets of **completely hollow tests** remain on money, compliance, security, and operational paths — tests that pass even if the production code they claim to guard is broken or deleted:

- **3 entire test files (34 tests) import zero production code and test inline copies** — and one of them (`routes/solution-execute.test.ts`, 23 tests) has **already drifted** from production `routes/solution-execute.ts` while remaining green.
- **2 worker suites (`jobs/integrity-hash-retry.test.ts`, `jobs/reindex-transactions.test.ts`)** build 60–70 lines of unused DB/Postgres mocks, then assert only `typeof fn === "function"` and `not.toThrow()`.
- **1 compliance test (`lib/provenance-builder-validation.test.ts:146`)** sets up a spy, never checks it, and ends with literal `expect(true).toBe(true)`.
- **4 permanently skipped `it.skip` tests** (`lib/solution-executor.test.ts`) plus **5 CI-skipped OCR tests** (`capabilities/document-ocr.test.ts`, of which 4 are not covered by `scripts/ci/ocr-probe.mjs`).
- **3 tests run zero assertions** due to optional chaining (`capabilities/bounded-fetch-residuals.test.ts:240-262` for `landing-page-roast`), and **2 `try/catch` blocks silently pass if the function stops throwing** (`lib/daily-digest/analyze.test.ts:65`, `capabilities/lib/html-parse-bound.test.ts:278-282`).
- **Systemic F5 debt remains large:** **54** test files grep `.ts`/`.mjs` source text with `readFileSync` **without stripping comments** (F5 Incident 13), **3** repo-wide bypass guards lack fail-on-empty checks (F5 Step 2), and **61** test files verify SQL via `PgDialect`/`.toSQL()` mock rendering rather than Postgres execution (up from 15 noted in F5 Incident 10 — **38** of them verify DML writes `INSERT`/`UPDATE`/`DELETE`, many with no real-Postgres `.integration.test.ts` twin).

---

## Top 15 Worst Hollow Tests (Ranked Most Serious First)

### 1. `apps/api/src/routes/solution-execute.test.ts:1-288` — Entire 23-test money/refund suite tests inline copies that have already drifted from production (plus asserts on a literal object)

- **Class:** Zero production imports / local re-implementation / hardcoded literal tautology.
- **Evidence:** Imports only `vitest` (`line 12`). Defines local copies of `computeSolutionStatus` (`lines 16-24`), `shouldRefund` (`lines 26-28`), `computeFinalBalance` (`lines 30-37`), `computeChargedPrice` (`lines 39-44`), `priceExceedsBudget` (`lines 123-129`), `buildResponse` (`lines 149-178`), and `shouldRefundOnPhase2Failure` (`lines 261-265`). Worse, `lines 276-287` (`"finalization-failed response carries wallet_balance_cents for retry guidance"`) construct a hardcoded object literal `const errorResponse = { error_code: "transaction_finalization_failed", details: { ..., wallet_balance_cents: 200 } }` and assert `expect(errorResponse.error_code).toBe("transaction_finalization_failed")` and `expect(errorResponse.details.wallet_balance_cents).toBe(200)`.
- **Why it is hollow:** Deleting `apps/api/src/routes/solution-execute.ts` leaves all 23 tests green. Drift has **already occurred**: production `routes/solution-execute.ts` (`lines 10, 495, 507-513`) retired both `"partial"` status (now `"completed" | "failed"`) and `step_count - errors.length` (explicitly outlawed by `lib/execution-outcome.guard.test.ts:155` in favor of `aggregateSolutionOutcome`), yet all 23 tests still pass against the retired local copy.
- **What a real assertion would be:** Delete the local helper copies and drive the real `solutionExecuteRoute.request(...)` (or consolidate into `routes/solution-reservations.integration.test.ts` / `routes/billing-parity.integration.test.ts`). Assert real handler responses and DB state for: (a) all-succeed → `"completed"`, full charge; (b) partial-succeed → `"completed"`, full charge; (c) all-failed / starved → `"failed"`, refunded (`price_cents: 0`, balance restored); (d) phase-2 transaction UPDATE failure on a billable run → returns `transaction_finalization_failed` with real restored `wallet_balance_cents` and refunds exactly once (zero double-refund when `refundRequired` was already true).

### 2. `apps/api/src/jobs/integrity-hash-retry.test.ts:1-118` — 70 lines of unused DB mocks; tests only `typeof === "function"` and `not.toThrow()` on the compliance audit-chain worker

- **Class:** Weak-only assertions (`typeof === "function"`, `not.toThrow()`) / dead mock harness.
- **Evidence:** Header (`lines 4-16`) claims to test the 4-point compliance-hash retry contract (`pending` → `complete`, per-row error isolation, stale → `failed`, DB-error non-crash) via mocked `getDb`. Lines `26-97` build a 70-line mock DB (`state.rows`, `state.advisoryLockAcquired`, `state.updates`). Yet lines `102-117` contain only two tests:
  - `line 104`: `expect(typeof mod.startIntegrityHashRetry).toBe("function");`
  - `lines 115-116`: `expect(() => startIntegrityHashRetry()).not.toThrow();` twice.
- **Why it is hollow:** `state.rows` is never populated, `state.updates` is never asserted, `state.advisoryLockAcquired` is never toggled, and the retry loop never executes. Replacing `startIntegrityHashRetry` with `export function startIntegrityHashRetry() {}` — or breaking every hash computation and letting it register duplicate intervals — passes 100%.
- **What a real assertion would be:** Export `runIntegrityHashRetryOnce` (or drive `startIntegrityHashRetry` with `vi.useFakeTimers()`), seed `state.rows` (or ephemeral Postgres) with a pending row past `GRACE_MS`, a row that throws during hashing, and a row past `STALE_WARN_MS * MAX_HASH_ATTEMPTS`. Assert: (a) valid row is updated to `complianceHashState: "complete"` with a valid recomputed HMAC hash, (b) failing row does not block sibling rows, (c) stale row transitions to `"failed"`, (d) calling `startIntegrityHashRetry()` twice registers only one `setInterval` (spying on `globalThis.setInterval`).

### 3. `apps/api/src/jobs/reindex-transactions.test.ts:1-99` — 60 lines of unused Postgres/log mocks; never exercises the promised lock-busy path

- **Class:** Weak-only assertions (`typeof === "function"`, `not.toThrow()`) / dead mock harness.
- **Evidence:** Header (`lines 4-7`) promises: *"2. The lock-busy path is exercised when `pg_try_advisory_lock` returns `{ acquired: false }`."* Lines `23-84` mock `postgres`, `../lib/log.js`, `../db/index.js`, and `../lib/health-monitor.js` with `state.advisoryLockAcquired` and `state.logs`. Lines `87-98` contain only `expect(typeof mod.startReindexTransactions).toBe("function")` (`line 89`) and two `not.toThrow()` calls (`lines 96-97`).
- **Why it is hollow:** `state.advisoryLockAcquired` is never set to `false`, `state.logs` is never inspected, `client.unsafe` (`REINDEX CONCURRENTLY`) is never spied on, and idempotency is never verified (two calls could schedule two intervals). An empty `export function startReindexTransactions() {}` passes every test.
- **What a real assertion would be:** Export and call `runReindexTransactionsOnce()` (or advance fake timers). Assert: (a) with `advisoryLockAcquired = false`, `client.unsafe` is called 0 times and `state.logs` records the lock-busy warning; (b) with `advisoryLockAcquired = true`, `client.unsafe` receives the expected `REINDEX CONCURRENTLY` statement and `pg_advisory_unlock` runs even if `client.unsafe` throws; (c) calling `startReindexTransactions()` twice calls `setInterval` / `setTimeout` only once.

### 4. `apps/api/src/jobs/paid-vendor-suite-cost.test.ts:1-159` — Zero production imports; DEC-20260504-A "audit-followup" test renders locally-authored SQL strings via `PgDialect`

- **Class:** Zero production imports / local re-implementation / F5 Incident 10 (`PgDialect` mock SQL).
- **Evidence:** Imports only `vitest`, `drizzle-orm`, and `drizzle-orm/pg-core` (`lines 31-33`). Defines local functions `buildDilisenseUpdate()` (`lines 42-52`) and `buildRiskNarrativeUpdate()` (`lines 54-64`) inside the test file, compiles them with `PgDialect`, and asserts those local strings contain the exact slugs and `WHERE` clauses written 15 lines above (`lines 67-158`).
- **Why it is hollow:** Completely disconnected from `apps/api/src/startup-migrations/blocks/0062-paid-vendor-costs.ts`. Deleting, editing, or breaking block `0062` (even adding 80 extra slugs or removing `external_cost_cents = 0`) leaves all 3 tests green.
- **What a real assertion would be:** Import block `0062` directly and execute it against ephemeral Postgres (`DATABASE_URL_TEST`) with seeded `test_suites` rows covering target slugs, bystander slugs, `live` vs `fixture`, `known_answer` vs `schema_check`/`piggyback`, and `external_cost_cents = 0` vs pre-set `5`. Query `test_suites` after running twice and assert exact updated and untouched `external_cost_cents` values.

### 5. `apps/api/src/lib/provenance-builder-validation.test.ts:137-148` — Unasserted spy ending with literal `expect(true).toBe(true)`

- **Class:** Tautological assertion / zero-signal compliance test.
- **Evidence:** Test `"only warns once per slug for repeated invalid provenance"` (`lines 137-148`) creates `const errSpy = vi.spyOn(console, "error").mockImplementation(() => {})` (`line 138`), calls `validateProvenanceAtBoundary(null, { slug: "noisy-cap", dataSourceType: null })` three times (`lines 139-141`), never reads `errSpy`, and ends with `expect(true).toBe(true);` (`line 146`).
- **Why it is hollow:** Passes unconditionally even if deduplication is removed (warning emitted 3 times) or logging is broken (warning emitted 0 times).
- **What a real assertion would be:** Mock or spy on the actual logger called by `provenance-builder.ts` (`logError` from `./log.js`), assert `expect(logErrorSpy).toHaveBeenCalledTimes(1)` after 3 invalid calls for `"noisy-cap"`, assert a call for `"other-cap"` increments it to `2`, and assert `__resetProvenanceWarningsForTests()` allows `"noisy-cap"` to warn once more (`3`).

### 6. `apps/api/src/lib/solution-executor.test.ts:32-36, 181-196` — Four permanently skipped `it.skip` tests on paid multi-step solution path resolution

- **Class:** Permanently skipped tests (`it.skip`).
- **Evidence:** Four `it.skip(...)` tests tagged `FIXME: F-0-004`:
  - `line 32`: `throws when $input references a missing field`
  - `line 181`: `throws on missing key at depth 2: $steps[0].foo.bar when foo is null`
  - `line 187`: `throws on array index out of bounds: $steps[0].items[99]`
  - `line 193`: `throws on type mismatch: $steps[0].items.name when items is array`
- **Why it is hollow:** Vitest passes the suite while all four error-path tests are dead code. Any regression in how `resolveInputRef` handles null dereferences, out-of-bounds indices, or array-vs-object mismatches goes undetected.
- **What a real assertion would be:** Settle the F-0-004 contract (if optional `$input` fields intentionally return `null` while depth-2 null derefs / out-of-bounds / type mismatches should either throw or return `null` and starve the step cleanly), unskip all four tests, and assert the exact chosen behavior (either `.toThrow(...)` or `expect(resolveInputRef(...)).toBeNull()` plus downstream step-skip behavior).

### 7. `apps/api/src/routes/x402-gateway-v2.settlement-order.test.ts:1-304` & `apps/api/src/routes/x402-gateway-v2.payer-hash.test.ts:1-57` — Unstripped source-grep guards on money settlement and payer privacy, with a broken `catch {` regex and a 0-iteration loop

- **Class:** Unstripped source-text regex guards (F5 Incident 13) + silent zero-assertion loop + stale harness exemption.
- **Evidence:** Both files claim *"No HTTP harness exists for x402-gateway-v2.ts"* (`settlement-order.test.ts:11`, `payer-hash.test.ts:5`), even though `routes/x402-money-path.test.ts`, `routes/x402-settlement-characterization.test.ts`, and `routes/do.x402-concurrency.integration.test.ts` all now invoke `x402GatewayV2.request(...)` directly. Neither file strips comments. Specific holes:
  - `settlement-order.test.ts:117`: `const re = /catch\s*\([^)]*\)\s*\{/g;` requires parentheses — any bare ES2019 `catch { await settleX402Execution(...); }` block is **completely invisible** to `allCatchBlocks()`.
  - `settlement-order.test.ts:294-302`: `for (const catchBody of allCatchBlocks(body))` executes **0 assertions** when the solutions handler has no matching `catch (...)` block (as `line 295` itself notes).
  - `settlement-order.test.ts:262-274`: relies on raw `body.indexOf(...)` offsets without stripping comments; commenting out the `if (!live?.isActive || !live.x402Enabled) return` guard keeps every marker in order and stays green.
  - `payer-hash.test.ts:45-56`: matches `/x402PayerHash:\s*hashX402Payer\(args\.payerAddress\)/` anywhere in raw source — passes even if it is inside a comment, if `hashX402Payer` returns the raw address unchanged, or if `values.x402PayerHash` is overwritten two lines later.
- **What a real assertion would be:** Replace both files with behavioral HTTP tests driving `x402GatewayV2.request(...)`: (a) verify `settleX402Execution`/`settleX402Payment` is called **0 times** on invalid input, malformed JSON, inactive solution, throwing executor, and all-steps-failed solution; (b) on a settled request, inspect the captured `transactions` INSERT row and assert `x402PayerHash === hashX402Payer(payer)` (64-char hex) and `!JSON.stringify(row).includes(payer)`.

### 8. `apps/api/src/lib/parse-skip-gates.test.ts:1-68` — Entire 8-test file imports zero production code and tests a local mirror despite the real function being exported and importable

- **Class:** Zero production imports / local re-implementation.
- **Evidence:** Imports only `vitest` (`line 10`). Re-declares `parseSkipGates` locally on `lines 13-24` and runs 8 tests against the local copy. The comment (`lines 4-7`) claims `scripts/onboard.ts` cannot be imported due to tsconfig scope, yet `apps/api/scripts/onboard.ts:20` already exports `export function parseSkipGates` and `apps/api/src/lib/onboarding-cli.test.ts:23` already imports directly from `../../scripts/onboard.js` under Vitest.
- **Why it is hollow:** Breaking or deleting `parseSkipGates` in `scripts/onboard.ts` leaves all 8 tests green.
- **What a real assertion would be:** Delete lines `12-24` and import `{ parseSkipGates } from "../../scripts/onboard.js"` (or move `parseSkipGates` into `src/lib/` and import it from both `scripts/onboard.ts` and the test).

### 9. `apps/api/src/lib/public-ops-allowlist.test.ts:15-30` — Security regression test for anonymous PII/account-ID leak checks only one regex literal spelling in `app.ts`

- **Class:** Narrow unstripped source-text grep (F5 Incident 13) on a security boundary.
- **Evidence:** Created after the 2026-12-20 incident where `/v1/public/ops/events` exposed internal account IDs anonymously. Lines `15-19` slice `PUBLIC_OPS_ALLOWLIST` from raw `app.ts` text, and `line 27` asserts only `expect(allowlist).not.toMatch(/ops\\\/events/)`.
- **Why it is hollow:** Re-exposing `/v1/public/ops/events` via `new RegExp("/v1/public/ops/events")` (un-escaped slash), a string literal, a broader wildcard pattern (`^\/v1\/public\/ops\/.*$`), or mounting the route outside `PUBLIC_OPS_ALLOWLIST` leaves every assertion green while re-opening the leak.
- **What a real assertion would be:** Import `app` from `../app.js` and send `await app.request("/v1/public/ops/events")` (and with query parameters / trailing slash) with no `Authorization` header; assert `res.status === 401` or `404` and that no event records are returned.

### 10. `apps/api/src/lib/data-retention-coverage.test.ts:24-96` — Raw source grep on GDPR 90-day redaction sweep whose slicer can silently return `""`, passing all negative guards vacuously

- **Class:** Unstripped source-text grep (F5 Incident 13) + fragile `indexOf` slicing.
- **Evidence:** Zero production behavior executed. `customerContentPurge()` (`lines 30-35`) computes `const end = SOURCE.indexOf("\n}", SOURCE.indexOf("return redacted", start)); return SOURCE.slice(start, end);` without asserting `indexOf("return redacted", start) > -1` or `end > start`. Comments are never stripped. Line `94` only matches `/PII_RETENTION_DAYS\s*=\s*90/` anywhere in the file without checking that the SQL query references it.
- **Why it is hollow:** (a) If `return redacted` is renamed (e.g. `return count`), `indexOf("return redacted", start)` returns `-1`, `end` finds the first `\n}` earlier in the file (`end < start`), `SOURCE.slice(start, end)` returns `""`, and all negative guards (`lines 41, 47, 78, 81`) pass vacuously on empty string. (b) Even without renaming, leaving `// legal_hold = false`, `// deleted_at IS NULL`, `// LIMIT ${BATCH_SIZE}` in comments satisfies `lines 67, 73, 88` if the SQL clauses are deleted.
- **What a real assertion would be:** Test against real Postgres in `lib/data-retention.integration.test.ts`: seed 91-day-old rows for (a) non-PII capability, (b) solution row (`capability_id = NULL`), (c) `legal_hold = true` row, (d) already-redacted row, and (e) 89-day-old row; invoke `purgeCustomerContent()`; assert rows (a) and (b) have all 5 `CUSTOMER_CONTENT_COLUMN_NAMES` nulled while `integrity_hash`/`previous_hash`/`price_cents` survive, and rows (c)–(e) are untouched.

### 11. `apps/api/src/lib/alert-audience-classification.test.ts:36-53` — File-wide unstripped source grep lets one alert's `audience: "founder"` pass a second alert in the same file

- **Class:** File-wide unstripped source-text grep (F5 Incident 13).
- **Evidence:** Lines `37-45` check 7 founder alerts via `expect(src).toMatch(/audience: "founder"/)` across the **entire file** (only 2 of the 7 even check within `+1200` chars). `routes/webhook.ts` has two entries (`"closed account"` at `line 24` and `"Card payment disputed"` at `line 25`). Worse, for `routes/dispute.ts` (`line 23`), `line 39` evaluates `marker.startsWith("disputeRoute") ? 'audience: "founder"' : marker`, checking the exact same substring twice (`lines 39` and `40`) without locating the call site at all. Comments are not stripped.
- **Why it is hollow:** Removing `audience: "founder"` from `"Card payment disputed"` in `routes/webhook.ts` — or putting `// audience: "founder"` in a comment in `anthropic-client.ts`, `vendor-control-tower.ts`, or `dispute.ts` — keeps every test green while silently misrouting founder-only pages.
- **What a real assertion would be:** Assert alert routing behaviorally per trigger (passing a mock `alertOnce`/`sendAlert` and asserting the exact `{ audience: "founder" }` or `{ busOnly: true }` option on each call), or parse call expressions with the TypeScript compiler API so each specific alert call's options object is inspected directly.

### 12. `apps/api/src/capabilities/bounded-fetch-residuals.test.ts:217-262` — Optional chaining (`site.acceptedBytes?.(...)`) executes ZERO assertions in 3 tests for `landing-page-roast`

- **Class:** Zero-assertion tests (silent optional-chained assertion).
- **Evidence:** The `SITES` entry for `landing-page-roast` (`lines 217-233`) omits `acceptedBytes`. Inside `describe.each(SITES)`, three tests — `accepts a small body` (`line 240`), `accepts a realistically LARGE body` (`line 248`), and `accepts a body of exactly the limit` (`line 256`) — end with `site.acceptedBytes?.(result.output, ...)`.
- **Why it is hollow:** For `landing-page-roast`, all three tests execute **0 `expect(...)` calls**. If `landing-page-roast` silently returned `{}` or dropped the fetched screenshot before calling Anthropic, all three tests pass.
- **What a real assertion would be:** Make `acceptedBytes` a required property on `SITES` (remove `?.`) and implement it for `landing-page-roast` to assert `result.output` contains the parsed roast fields (`first_impression`, `score`) and that `messagesCreate` received an image block whose decoded byte length matches the streamed screenshot (`3 * CHUNK`, `site.bigOk`, `site.limit`).

### 13. `apps/api/src/lib/daily-digest/analyze.test.ts:47-53, 63-66` — `try/catch` without `expect.fail()` + `resolves.toBeDefined()` on double-fallback error path

- **Class:** Swallowing non-throw in `try/catch` + weak-only assertion (`toBeDefined()`).
- **Evidence:**
  - `line 65`: `try { parseDigestAnalysis("LEAK not json"); } catch (e) { expect((e as Error).message).not.toContain("LEAK"); }` — no `expect.unreachable()` / `expect.fail()` after `parseDigestAnalysis(...)`.
  - `lines 47-53`: `"still returns the fallback when the double-fallback alert itself throws"` asserts only `await expect(analyzeDigest(data)).resolves.toBeDefined();` (`line 52`).
- **Why it is hollow:** On `line 65`, if `parseDigestAnalysis("LEAK not json")` stops throwing and returns garbage instead, the `catch` block never runs and the test passes with zero assertions on that input. On `line 52`, any non-`undefined` value (even `null`, `{}`, or a non-fallback error stub) passes without verifying `alertOnce` was actually called and rejected or that the returned value is the fallback digest object.
- **What a real assertion would be:** On `line 65`, add `expect.unreachable("expected parseDigestAnalysis to throw")` inside `try` (or assert `expect(() => parseDigestAnalysis("LEAK not json")).toThrow(...)` and inspect the caught error). On `lines 47-53`, capture `const res = await analyzeDigest(data)`, assert `expect(alertOnce).toHaveBeenCalledTimes(1)`, and assert `res` matches the fallback structure (`situationAssessment`, `anomalies`, `recommendedActions`).

### 14. `apps/api/src/lib/url-validator.cidr.test.ts:90-97` & `apps/api/src/lib/wallet-reservations.integration.test.ts:348-354` — Bare `.rejects.toThrow()` with no error type or message check on SSRF and double-reservation guards

- **Class:** Bare `.rejects.toThrow()` (passes on wrong error / broken guard).
- **Evidence:**
  - `url-validator.cidr.test.ts:90-97`: `"refuses a port with no host"` (`line 91`: `await expect(validateHost(":443")).rejects.toThrow()`) and `"refuses a malformed host with stray colons instead of resolving it"` (`lines 95-96`: `await expect(validateHost("fd00:")).rejects.toThrow(); await expect(validateHost("a:b:c")).rejects.toThrow();`). Unlike lines `78, 83, 87` right above them, these specify no error pattern and never verify DNS was not queried.
  - `wallet-reservations.integration.test.ts:348-354`: `"refuses a second reservation against the same execution"` (`line 353`: `await expect(openReservation()).rejects.toThrow()`).
- **Why it is hollow:** In `url-validator.cidr.test.ts:94-97`, if the pre-resolution check is broken and `validateHost("fd00:")` actually performs a DNS lookup (the exact bug the test claims to prevent!) that rejects with `ENOTFOUND`, `.rejects.toThrow()` still passes. In `wallet-reservations.integration.test.ts:353`, any rejection (`InsufficientFundsError`, SQL syntax error, connection drop) passes even if the unique index on `transaction_id` were dropped.
- **What a real assertion would be:** In `url-validator.cidr.test.ts:90-97`, assert the exact validation message (e.g. `.rejects.toThrow(/not a valid hostname|host is required/)`) and spy on `dns.promises.lookup`/`resolve4` to assert 0 DNS calls. In `wallet-reservations.integration.test.ts:348-354`, assert the caught error carries Postgres SQLSTATE `23505` (unique violation on the reservation transaction index) and verify `wallet_reservations` still has exactly 1 row and balance was debited only once.

### 15. `apps/api/src/jobs/test-scheduler.test.ts:47-63, 77-120` & `apps/api/src/routes/distribution-attribution.test.ts:90-95` — Asserting on the mock's own return value

- **Class:** Asserting on mock's own return value (+ unstripped source grep).
- **Evidence:**
  - `distribution-attribution.test.ts:6, 11-15, 90-95`: mocks `extractClientMeta` with inline stub `vi.fn((_req, meta) => meta.src ? { src: meta.src } : null)` (`line 6`), then asserts on `line 94`: `expect(mocks.extract.mock.results[0].value).toEqual({src:"context7"})` — literally asserting the return value of its own 1-line mock (while `line 93` checks the real route passed `{ src: "context7" }`).
  - `test-scheduler.test.ts:36-63`: mocks `isBudgetExhausted` (`lines 36-39`) to resolve `true` (`line 49`) and `false` (`line 55`), then asserts `shouldSkipForBudget(...)` returns `true` (`line 50`) and `false` (`line 56`) — testing a 1-line pass-through against its own mock's return value without ever verifying `pollCycle` invokes `shouldSkipForBudget`. The rest of the file (`lines 77-120`) consists of four unstripped `readFileSync` substring assertions on `test-scheduler.ts` (`lines 79, 96, 102, 111`).
- **Why it is hollow:** In `distribution-attribution.test.ts:94`, the real `extractClientMeta` could be completely broken and `line 94` still passes because it only reads the inline stub's return value. In `test-scheduler.test.ts:48-57`, deleting the `shouldSkipForBudget` call inside `pollCycle` leaves lines `48-63` green, and leaving the matched text in comments leaves lines `77-120` green.
- **What a real assertion would be:** In `distribution-attribution.test.ts:90-95`, wrap the real `original.extractClientMeta` in `vi.fn(original.extractClientMeta)` (rather than replacing it with a stub) and assert the persisted transaction's `clientMeta` or real return value. In `test-scheduler.test.ts`, drive `pollCycle` (or an extracted step-loop helper) with a mock `runTests` and `isBudgetExhausted` returning `[false, true]` across two suites for the same slug, asserting `runTests` is called once for the first suite and skipped for the second with the exact `suiteId`.

---

## Complete Catalog of Every Other Hollow, Skipped, or Weak Test in `apps/api/src`

### A. Skipped and Conditionally Skipped Tests

| File & Line(s) | Pattern | Details & Risk |
|---|---|---|
| `apps/api/src/capabilities/document-ocr.test.ts:111-184` | `describe.skipIf(!hasBinaries())` | **5 real-OCR tests skipped on every CI unit run** (CI unit job has neither `tesseract` nor `poppler`). The comment (`lines 108-110`) cites `scripts/ci/ocr-probe.mjs` as backup, but `ocr-probe.mjs` only exercises 1 of the 5 cases (2-page happy-path PDF). The other **4 tests** — pagination window (`lines 127-135`), deadline truncation (`lines 137-146`), multi-image partial failure (`lines 148-167`), and single-PNG + invalid-bytes rejection (`lines 169-183`) — never run in CI. |
| 65 `apps/api/src/**/*.integration.test.ts` files (enforced by `apps/api/src/test-support/integration-lane.test.ts:123`) | `DATABASE_URL_TEST ? describe : describe.skip` | **CI-safe, locally silent:** `.github/workflows/ci.yml:234,302` sets `DATABASE_URL_TEST` and runs `npx vitest run --no-file-parallelism integration.test.ts` (so these DO run on PRs). However, running `npm test` locally without `DATABASE_URL_TEST` silently skips all 65 suites with exit code 0. |

### B. Error-Swallowing and Non-Fail `try/catch` / `.catch()` Tests

| File & Line(s) | Pattern | Details & Risk |
|---|---|---|
| `apps/api/src/lib/charter-authorization-binding.test.ts:215-227` | `try { ... } catch { built = null; } expect(built).toBeNull();` | Catches **every** error (including `TypeError` or missing-export crash) and still passes `expect(built).toBeNull()`. Should assert `.toThrow(authority.ProductionAuthorityError)`. |
| `apps/api/src/capabilities/lib/html-parse-bound.test.ts:269-285` | `try { boundHtmlForParse(html); } catch (error) { expect(error).toBeInstanceOf(HtmlTooComplexError); }` | No `expect.fail()` in `try`. If `boundHtmlForParse` stops throwing on unterminated constructs, the `catch` assertion is skipped and only `cpuMs < 1000` runs. |
| `apps/api/src/capabilities/fetch-target-forms.test.ts:56-74` | `await getDirectExecutor(...)!({ ... }).catch(() => undefined)` | Swallows any error thrown by the capability after the first `safeFetch`/`fetch` call — a crash or `TypeError` during response parsing still passes. |
| `apps/api/src/capabilities/canadian-company-data.name-path.test.ts:116-119` | `await run(...).catch(() => undefined); expect(extractCompanyName).toHaveBeenCalledTimes(1);` | Swallows any error from `run(...)` and only asserts `extractCompanyName` was called once — does not verify whether `run` returned the right output or refused properly. |
| `apps/api/src/capabilities/caller-url-read-limits.test.ts:277-300, 568-574` | `await getDirectExecutor(...)!(...).catch(() => undefined)` | Swallows the rejection in 3 tests instead of asserting `rejects.toThrow(ResourceLimitError)` / expected HTTP refusal; masks unexpected `TypeError` crashes before/after the fetch. |
| `apps/api/src/capabilities/company-fundamentals-rate.test.ts:75-83` | `await exec({ cik: "320193" }).catch(() => undefined)` | Line `77` swallows the first error without asserting it actually rejected with `"network reset"` before testing recovery. |
| `apps/api/src/capabilities/japanese-company-data.test.ts:267-275` | `await execute(...).catch(() => undefined)` | Line `269` swallows the initial 403/429 rejection instead of asserting it rejected with the expected source-block error before checking 60s suppression. |
| `apps/api/src/capabilities/lib/web-provider-text-check.test.ts:47` | `await work().catch(() => undefined)` | Swallows error from `work()` instead of asserting the specific rejection. |
| `apps/api/src/capabilities/lib/overture-places/client.test.ts:72` | `const running = queryPlaces(q).catch(() => undefined)` | Swallows rejection of in-flight query during concurrency test rather than asserting expected abort/result. |
| `apps/api/src/lib/vendor-control-tower-state.test.ts:455` | `await runVendorControlTower().catch(() => undefined)` | Swallows any crash in `runVendorControlTower()` (comment expects OpenRegister key missing, but an unrelated crash inside the Browserless branch before fetch would also satisfy `requested.some(...) === false` on `line 465`!). |
| `apps/api/src/capabilities/whois-response-cap.test.ts:98` | `const result = await call().catch(() => null)` | Helper catches all errors (mitigated because callers dereference `(result as ...).output` on `lines 115, 127`, which throws `TypeError` if `null`, though clearer to let `call()` reject directly). |
| `apps/api/src/routes/do.async.test.ts:106, 291, 516` | `promise.catch(() => undefined)` | Background task drain swallows background rejections in test harness; tests must independently assert DB/reservation side effects rather than relying on unhandled rejection detection. |

### C. Weak-Only, Permissive-Status, Bare-`toThrow()`, and Tautological Assertions

| File & Line(s) | Pattern | Details & Risk |
|---|---|---|
| `apps/api/src/capabilities/guarded-executor.test.ts:107-111, 135-139, 171-175` | `resolves.toBeDefined()` only | 3 allow-matrix tests (`paid_prepaid × customer_paid`, `paid_subscription × health_probe`, `null × customer_paid`) assert only `resolves.toBeDefined()` — unlike sibling tests (`lines 97, 104, 164`), they do NOT assert `expect(mockExecutor).toHaveBeenCalledTimes(1)` or inspect the returned output. |
| `apps/api/src/routes/internal-tests.convert-fixtures.test.ts:43-65` | Tautological regex + source grep | `extractUpdateSql()` (`line 44`) matches only `/sql\`\s*UPDATE test_suites SET test_mode = 'fixture'[\s\S]*?\`/` and then test 2 (`line 59`) asserts `expect(updateSql).toContain("test_mode = 'fixture'")` — guaranteed true by regex construction. Also misses any second `UPDATE` writing `fixture_last_refreshed`, or an `UPDATE` putting `fixture_last_refreshed` before `test_mode`. |
| `apps/api/src/lib/post-deploy-regressions.test.ts:16-87` | Comment-prose test + raw source grep | Lines `77-86` literally assert that prose comments (`173,000` and `MAX_BATCHES_PER_RUN is what made the miss survivable`) exist in `data-retention.ts`. Lines `22-74` regex-match `routes/x402-gateway-v2.ts` and `routes/verify.ts` instead of executing `isKnownSlug` or `redactionReasonText`. |
| `apps/api/src/capabilities/budget-alert-fatigue.test.ts:25-73` | Unstripped source grep + unchecked `indexOf` | Zero production imports. Slices `guarded-executor.ts` using a comment anchor (`"// Mark fired"`, `line 35`) without checking `indexOf > -1` or stripping comments; `lines 53-58` check `ALERT_COOLDOWN_DAYS > 1` exists anywhere in the file without checking `alertOnce` uses it. |
| `apps/api/src/routes/solution-reservations.integration.test.ts:255-268` | `expect([200, 500]).toContain(res.status)` | Line `259` accepts either HTTP `200` or HTTP `500` on all-steps-failed — masks an unhandled 500 regression vs the documented response contract (though it does verify `reservation.state === "released"` and balance restoration). |
| `apps/api/src/routes/solution-idempotency.integration.test.ts:191-203` | `expect(first.status).toBeLessThan(500)` / `retry.status < 500` | Lines `195, 200` accept any status `200–499` (including `400`, `401`, `404`) without asserting the exact status or error payload on first failure and replay. |
| `apps/api/src/routes/do.async.test.ts:484-523` | `expect(res.status).toBeLessThan(500)` | Line `522` accepts any status `< 500` (e.g. `400`/`404`) on idempotency replay and never asserts the response body returns `existingId`. |
| `apps/api/src/lib/x402-cors.test.ts:10-24` | `expect(res.status).toBeLessThan(300)` | Line `20` accepts any `1xx`/`2xx` rather than `204`/`200` (minor; headers are verified). |
| `apps/api/src/capabilities/eurostat-data.test.ts:254-256` | Bare `.toThrow()` | Line `255`: `expect(() => checkEurostatMetadata(...)).toThrow()` with no regex/class — any `TypeError` on the partial `as never` fixture passes even if the trade-title refusal check is deleted! |
| `apps/api/src/lib/x402-discovery-metadata.test.ts:48-53, 67-74` | `.toBeDefined()` only | Lines `49, 52, 73` assert only `.toBeDefined()` on `inputPrivacyFailure`/`exampleFailure` without asserting the specific omission reason string. |
| `apps/api/src/capabilities/llm-cost-calculate.test.ts:29-33, 51-65, 69-79` | `.toBeDefined()` / `.toBeTruthy()` / tautology | Lines `31, 55, 71, 77` check only presence (not positive finite `inputPer1K`/`outputPer1K` or valid `https://` source URL). Lines `62-64` filter `p.unverified` truthy and then assert `expect(p.unverified).toBe(true)` on the filtered rows (checks strict boolean `true` vs truthy, but doesn't verify expected unverified model names). |
| `apps/api/src/capabilities/lib/tech-detect.test.ts:95, 157` | `.toBeDefined()` only | Checks only key presence (`byName(...).Stripe`, `viaMx["Microsoft 365"]`) without asserting category/confidence/evidence fields. |
| `apps/api/src/routes/audit.test.ts:126-132` | `.not.toThrow()` only | `extract(undefined, null)` and `extract("not-an-object", null)` never assert `expect(extract(...).size).toBe(0)` (unlike `lines 108-123` above). |
| `apps/api/src/lib/suggest-ranking.test.ts:142-145` | `.not.toThrow()` only | `applyConditionalSolutionBonus([])` never asserts `expect(rows).toEqual([])`. |
| `apps/api/src/lib/test-runner.fixture-lifecycle.test.ts:313-325` | `resolves.not.toThrow()` + `toBeTruthy()` | Line `322` (`resolves.not.toThrow()`) is redundant in Vitest; `line 324` (`expect(quarantineWrite).toBeTruthy()`) does not check `quarantineReason` or counter increment (unlike `lines 295-296`). |
| `apps/api/src/lib/startup-migration-0144.test.ts:58-62` | `expect(typeof p).toBe("string")` inside loop | Doesn't assert `params.length > 0` before looping over `params` — if `params` were empty, the loop runs 0 assertions. |
| `apps/api/src/routes/a2a-limits.test.ts:62-74` | `toBeInstanceOf(Error)` + `not.toBeInstanceOf(...)` | Relies on `getDb()` throwing `"no test should reach the database"`, but asserts only `Error` and not the sentinel message — any unrelated crash before `loadCatalog` passes. |

### D. Fail-on-Empty and File-Granular Holes in Static Architectural Guards (F5 Step 2 & Incident 13)

| File & Line(s) | Hole |
|---|---|
| `apps/api/src/lib/wallet-service.guard.test.ts:75-130` | `filesUnder()` (`lines 78-81`) catches `ENOENT` and returns `[]`. Neither test (`lines 94-118`, `120-130`) asserts a minimum file count scanned — if `DOCS` or `CODE_ROOTS` drifts, `expect([]).toEqual([])` passes vacuously. |
| `apps/api/src/lib/x402-eligibility.guard.test.ts:108-173` | `readdirRecursive()` catches `ENOENT` and returns `[]` (`lines 111-115`), with no scanned-file count assertion; also file-level exemption (`lines 154-159`) means a file that calls `isServableCapability` once can open-code a second lifecycle check unchecked. |
| `apps/api/src/lib/execution-outcome.guard.test.ts:110-146` | `readdirRecursive()` catches `ENOENT` and returns `[]` (`lines 113-117`); `handlerRegions` regex (`line 89`) misses methods/nested handlers that don't start at column 0. |
| `apps/api/src/lib/receipt/rail-coverage.test.ts:81` | File-granular `source.includes("settleExecutionReceipt")` **without stripping comments**. A comment or unused import satisfies it, and a second handler in the same file inserting into `transactions` without settling passes unchecked. |
| `apps/api/src/jobs/daily-digest.order.test.ts:11-20` | Unstripped `source.indexOf("await saveSnapshot(") < source.indexOf("await sendDigestEmail(")`. A comment naming `await saveSnapshot(` above the send call satisfies it even if the calls are reversed. |
| `apps/api/src/lib/dependency-health.cadence.test.ts:83-88` | Unstripped `src.slice(src.indexOf("Check provider health"), src.indexOf("const skippedUnhealthy"))` with unchecked `indexOf` (relies on a comment string as start anchor). |
| `apps/api/src/lib/middleware.ip-limit.test.ts:149-155` | Unstripped `readFileSync` of `../routes/do.ts` using literal `\n` (`'doRoute.post(\n  "/do"'`) — brittle across line-ending/formatting changes and does not strip comments. |
| `apps/api/src/lib/call-cost-settlement.test.ts:5-25` | Slices `lib/do/dispatch.ts` and `routes/solution-execute.ts` using **comment strings** as anchors (`"// The wallet transaction has committed."`, `"// Build usage summary"`, `"// ── 7. Update transaction row"`) without stripping comments. |
| `apps/api/src/lib/x402-facilitator.test.ts:210-228` | Lines `214-227` read `routes/x402-gateway-v2.ts` via `readFileSync` claiming no HTTP harness exists; `line 223` does NOT strip comments before matching `facilitator: getFacilitatorUrl()`. |
| `apps/api/src/lib/x402-rail-limit.test.ts:136-149` | Unstripped `readFileSync` regex assertions against `app.ts`, `x402-gateway-v2.ts`, and `do.ts` (including literal `\n` regex on `line 145`). |
| `apps/api/src/routes/verify.test.ts:100-109, 408-412` | Lines `100-109` stub `computeIntegrityHash` to echo `row.integrityHash` (fine for depth-clamp tests, but means HTTP verify tests never test hash recomputation); lines `408-412` grep unstripped `transactions.ts` source for `const targetRedacted = isRowRedacted(txn);`. |
| `apps/api/src/routes/admin-close-account.test.ts:159-171` | Unstripped `readFileSync` check `expect(src).toMatch(/closeAccount\(/)` on `auth.ts` and `admin.ts` (a comment satisfies it). |
| `apps/api/src/jobs/capability-promotion.test.ts:35-65` | Pure source-text grep (0 production imports) checking SQL substrings in `capability-promotion.ts` (does strip comments, `lines 30-33`, unlike most below, but never runs the query or transaction). |
| `apps/api/src/jobs/test-scheduler-cadence.test.ts:21-62` | Pure source-text grep (0 production imports) parsing `const RETENTION_INTERVAL_MS` with `Function(...)` and regex-matching `shouldRun("retention", RETENTION_INTERVAL_MS)` without stripping comments. |

### E. Systemic Inventory — All 54 Unstripped Source-Text Grep Test Files (F5 Incident 13)

Every file below reads `.ts` or `.mjs` source files with `readFileSync` and asserts via `.toContain` / `.toMatch` / `.indexOf` **without stripping comments and without using the TypeScript AST** (exact `readFileSync` line numbers in parentheses; files already detailed above are marked `*`):

1. `apps/api/src/capabilities/budget-alert-fatigue.test.ts` (25)*
2. `apps/api/src/capabilities/guarded-executor.budget.test.ts` (97)
3. `apps/api/src/capabilities/lib/llm-extract.test.ts` (99)
4. `apps/api/src/capabilities/lib/vat-providers/rate-limit.test.ts` (153, 160)
5. `apps/api/src/capabilities/lib/web-provider-limits.test.ts` (593)
6. `apps/api/src/capabilities/llm-json-adoption.test.ts` (68, 96, 114, 123, 132, 144, 149, 153)
7. `apps/api/src/capabilities/secure-random.test.ts` (135, 139, 151)
8. `apps/api/src/db/seed-solutions.test.ts` (188)
9. `apps/api/src/jobs/daily-digest.order.test.ts` (11)*
10. `apps/api/src/jobs/test-scheduler-cadence.test.ts` (21)*
11. `apps/api/src/jobs/test-scheduler-canary-cadence.test.ts` (72, 82, 90, 103, 147, 158)
12. `apps/api/src/jobs/test-scheduler.test.ts` (79, 96, 102, 111)*
13. `apps/api/src/lib/alert-audience-classification.test.ts` (9)*
14. `apps/api/src/lib/api-keys.test.ts` (247, 256)
15. `apps/api/src/lib/call-cost-settlement.test.ts` (4, 6)*
16. `apps/api/src/lib/charter-authorization-binding.test.ts` (139 — type-export regex; intentional per F5 Incident 6 comment)
17. `apps/api/src/lib/data-retention-coverage.test.ts` (24)*
18. `apps/api/src/lib/dependency-health.cadence.test.ts` (84)*
19. `apps/api/src/lib/dependency-manifest-probes.test.ts` (25, 56)
20. `apps/api/src/lib/do/upgrade.test.ts` (44)
21. `apps/api/src/lib/execution-routing.test.ts` (63, 69)
22. `apps/api/src/lib/free-tier-rate-limit.test.ts` (139)
23. `apps/api/src/lib/invocation-facts.test.ts` (216, 257, 263, 265, 272, 353, 367, 409, 424, 431, 441, 468, 493, 525, 527, 562, 606)
24. `apps/api/src/lib/latency-estimate.test.ts` (120)
25. `apps/api/src/lib/manifest-text-sync.test.ts` (97)
26. `apps/api/src/lib/mcp-trust-contract.test.ts` (25, 27)
27. `apps/api/src/lib/middleware.ip-limit.test.ts` (150)*
28. `apps/api/src/lib/nested-value.test.ts` (14, 18, 19, 21)
29. `apps/api/src/lib/post-deploy-regressions.test.ts` (83; note `line 17` strips comments for lines `22-74`, `line 83` does not)*
30. `apps/api/src/lib/public-descriptions.test.ts` (7, 20)
31. `apps/api/src/lib/public-ops-allowlist.test.ts` (15)*
32. `apps/api/src/lib/receipt/execution-receipt.integration.test.ts` (271)
33. `apps/api/src/lib/receipt/rail-coverage.test.ts` (91, 126)*
34. `apps/api/src/lib/retry.executor-parity.test.ts` (84, 88)
35. `apps/api/src/lib/solution-gate.test.ts` (144, 156)
36. `apps/api/src/lib/source-block-advice.test.ts` (72, 82)
37. `apps/api/src/lib/startup-migration-0146.test.ts` (52, 66, 71, 75)
38. `apps/api/src/lib/startup-migration-0148.test.ts` (78, 80)
39. `apps/api/src/lib/startup-migration-0151.test.ts` (35, 36)
40. `apps/api/src/lib/startup-migration-0155.test.ts` (183)
41. `apps/api/src/lib/startup-migration-0159.test.ts` (43, 44)
42. `apps/api/src/lib/startup-migration-0167.test.ts` (18, 20)
43. `apps/api/src/lib/startup-migrations.test.ts` (1800, 2602, 3336, 3525, 3592, 3657)
44. `apps/api/src/lib/sync-script-field-parity.test.ts` (27)
45. `apps/api/src/lib/sync-script-scope-wiring.test.ts` (28)
46. `apps/api/src/lib/x402-rail-limit.test.ts` (137)*
47. `apps/api/src/routes/admin-close-account.test.ts` (164)*
48. `apps/api/src/routes/agent-surfaces.test.ts` (61, 123)
49. `apps/api/src/routes/health-jobs.test.ts` (215, 218, 221)
50. `apps/api/src/routes/internal-onboarding-run.test.ts` (387)
51. `apps/api/src/routes/internal-tests.convert-fixtures.test.ts` (32)*
52. `apps/api/src/routes/verify.test.ts` (371, 409)*
53. `apps/api/src/routes/x402-gateway-v2.payer-hash.test.ts` (35)*
54. `apps/api/src/routes/x402-gateway-v2.settlement-order.test.ts` (45)*

*(Note: `capabilities/risk-narrative-generate.registry-status.test.ts` was excluded from this list after inspection because its `readFileSync` calls read JSON/YAML fixtures rather than grepping `.ts` code; `lib/data-retention-coverage.test.ts`, `capabilities/budget-alert-fatigue.test.ts`, and `lib/receipt/rail-coverage.test.ts` were added after direct reading, yielding 54 total files.)*

### F. Systemic Inventory — All 61 `PgDialect` / `.toSQL()` Mock-Rendered SQL Test Files (F5 Incident 10)

F5 Incident 10 (`LESSONS.md:620-643`) warned that *"a mocked render verifies the text of a statement, never that a server will run it"* (e.g., unbound parameter types or `ANY(($1, $2))` pass `PgDialect` and fail on real Postgres). That population has grown from 15 files (2026-09-11) to **61 files** today.

#### F1. Mock-Rendered DML Writes (`INSERT` / `UPDATE` / `DELETE`) with NO matching real-Postgres `.integration.test.ts` twin (27 files — highest F5 Incident 10 risk)

- **Operational / Money / Billing paths (10 files):**
  - `apps/api/src/jobs/paid-vendor-suite-cost.test.ts:19` (also Top #4 — tests local SQL copy)
  - `apps/api/src/jobs/settlement-reconciler.test.ts:33` *(note: `settlement-recovery.integration.test.ts` & `settlement-chain-recovery.integration.test.ts` cover parts of settlement recovery, not all reconciler writes)*
  - `apps/api/src/jobs/test-scheduler-skip-bumper.test.ts:32`
  - `apps/api/src/lib/call-cost-settlement.test.ts:31`
  - `apps/api/src/lib/free-tier-rate-limit.test.ts:3`
  - `apps/api/src/lib/limitations-sync.test.ts:3`
  - `apps/api/src/lib/persist-call-cost.test.ts:2`
  - `apps/api/src/routes/health-jobs.test.ts:61`
  - `apps/api/src/routes/x402-money-path.test.ts:3` *(partially supplemented by `do.x402-concurrency.integration.test.ts`)*
  - `apps/api/src/routes/x402-settlement-characterization.test.ts:3`
- **Startup-migration blocks tested only via `PgDialect` (17 files — note CI's `image-boot-smoke` and `startup-migrations-applied.integration.test.ts` execute startup migrations as a whole against Postgres, though per-block data effects are only mock-checked here):**
  - `apps/api/src/lib/startup-migration-0143.test.ts:4`
  - `apps/api/src/lib/startup-migration-0144.test.ts:4`
  - `apps/api/src/lib/startup-migration-0145.test.ts:2`
  - `apps/api/src/lib/startup-migration-0146.test.ts:4`
  - `apps/api/src/lib/startup-migration-0147.test.ts:2`
  - `apps/api/src/lib/startup-migration-0148.test.ts:4`
  - `apps/api/src/lib/startup-migration-0149.test.ts:5`
  - `apps/api/src/lib/startup-migration-0150.test.ts:5`
  - `apps/api/src/lib/startup-migration-0153.test.ts:4`
  - `apps/api/src/lib/startup-migration-0154.test.ts:2`
  - `apps/api/src/lib/startup-migration-0155.test.ts:4`
  - `apps/api/src/lib/startup-migration-0156.test.ts:2`
  - `apps/api/src/lib/startup-migration-0157.test.ts:2`
  - `apps/api/src/lib/startup-migration-0160.test.ts:2`
  - `apps/api/src/lib/startup-migration-0163.test.ts:5`
  - `apps/api/src/lib/startup-migration-0167.test.ts:5`
  - `apps/api/src/lib/vendor-control-tower-migration.test.ts:2`

#### F2. Mock-Rendered DML Writes WITH a sibling `.integration.test.ts` (11 files — lower risk, real-Postgres coverage exists alongside)

- `apps/api/src/jobs/db-retention.test.ts:42` (`db-retention-durable.integration.test.ts`)
- `apps/api/src/lib/api-keys.test.ts:3` (`routes/api-keys.integration.test.ts`)
- `apps/api/src/lib/auto-topup.test.ts:7` (`auto-topup.integration.test.ts`)
- `apps/api/src/lib/business-summary.test.ts:2` (`business-summary.integration.test.ts`)
- `apps/api/src/lib/manifest-text-sync.test.ts:2` (`manifest-text-sync.integration.test.ts`)
- `apps/api/src/lib/ops-read.integration.test.ts:3` (runs real Postgres too)
- `apps/api/src/lib/startup-migrations.test.ts:31` (`startup-migrations-applied.integration.test.ts`)
- `apps/api/src/lib/vendor-control-tower-state.test.ts:2` (`vendor-control-tower.integration.test.ts`)
- `apps/api/src/routes/api-keys.test.ts:3` (`routes/api-keys.integration.test.ts`)
- `apps/api/src/routes/do.async.test.ts:32` (`routes/async-jobs.integration.test.ts`, `routes/do.crash-recovery.integration.test.ts`)
- `apps/api/src/routes/do.core.test.ts:102` (`routes/do.*.integration.test.ts`)

#### F3. Mock-Rendered Read / `SELECT` / SQL-Fragment Tests (23 files)

- `apps/api/src/lib/go-review-regressions.test.ts:18`
- `apps/api/src/lib/internal-accounts.test.ts:18`
- `apps/api/src/lib/low-balance.test.ts:2`
- `apps/api/src/lib/meta-monitoring.free-tier.test.ts:10`
- `apps/api/src/lib/metrics/cash-vs-trial.test.ts:2`
- `apps/api/src/lib/metrics/margin.test.ts:5`
- `apps/api/src/lib/metrics/mcp-funnel-entry-points.test.ts:4`
- `apps/api/src/lib/metrics/monthly-free-funnel.test.ts:2`
- `apps/api/src/lib/metrics/populations.test.ts:21`
- `apps/api/src/lib/migration-artifact-audit.test.ts:37`
- `apps/api/src/lib/ops-read.test.ts:2`
- `apps/api/src/lib/platform-facts-live.test.ts:2`
- `apps/api/src/lib/quality-aggregation.test.ts:44`
- `apps/api/src/lib/schema-validator.test.ts:27`
- `apps/api/src/lib/signup-source.test.ts:5`
- `apps/api/src/lib/startup-integrity-index.test.ts:2`
- `apps/api/src/lib/startup-migration-0142.test.ts:2`
- `apps/api/src/lib/startup-migration-0151.test.ts:5`
- `apps/api/src/lib/startup-migration-0159.test.ts:5`
- `apps/api/src/lib/startup-migration-0161.integration.test.ts:162` (also runs against real Postgres)
- `apps/api/src/lib/startup-migrations-lock.test.ts:2`
- `apps/api/src/routes/public-surface-visibility.test.ts:36`
- `apps/api/src/routes/wallet.test.ts:44`

---

## Caveats

1. **Static audit only:** `vitest` was not run against the fresh `--depth 1` clone (no `node_modules` installed, and no files were mutated to empirically run mutation testing). Every claim above was verified by direct line-by-line inspection of the test file and its corresponding production source.
2. **Scoped strictly to `apps/api/src/**/*.test.ts`:** Tests under `apps/api/test/`, `apps/web/`, `packages/*`, and `scripts/` were outside the requested directory scope.
3. **Intentional static linters distinguished from hollow behavioral tests:** Repo-wide static linters that genuinely cannot be expressed as a single-function unit test (such as `lib/no-drizzle-any-array.test.ts`, `lib/unbounded-body-reads.test.ts` which uses the TypeScript compiler API, `lib/withdrawn-integrity-claims.test.ts`, `lib/audit-serve-coverage.test.ts`, and `lib/email-templates.test.ts`) were **not** ranked as hollow unless they contained concrete bypasses (such as missing fail-on-empty checks or comment-matching holes, noted in Section D).
