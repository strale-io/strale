/**
 * Route-level regression tests for POST /v1/do — the core execution
 * endpoint (Phase 1 / T1.2 of the Codebase Quality Program).
 *
 * Scope: the authenticated, paid-capability sync path (executeSync).
 * do.spend-cap.test.ts already covers the in-tx spend-cap re-check at
 * the unit level (spendCapWouldExceed) — this file does not duplicate
 * that; every fixture user here has maxSpendPerHourCents: null so the
 * spend-cap branch is skipped entirely.
 *
 * Harness: mounts `doRoute` directly on a bare Hono app (not the full
 * app.ts). Only one response in the paths under test is actually a
 * try/catch product — the execution_failed branch, built from the
 * executor's thrown error. The rest (no_matching_capability,
 * insufficient_balance, spend_cap_exceeded, dry_run, the idempotency
 * replay) are ordinary route branches / early returns built the same
 * way regardless of which app the route is mounted on, so app.ts's
 * top-level onError is not load-bearing for what these tests assert;
 * mounting doRoute directly (instead of the whole app.ts route graph)
 * keeps the mock surface to what do.ts itself imports.
 *
 * DB mock fidelity:
 *   - Outer db.select() is a FIFO row queue (each test pushes exactly
 *     the rows each SELECT in the request path will consume, in call
 *     order) that also RECORDS, per call, the `table` passed to
 *     `.from()` and the real Drizzle condition object passed to
 *     `.where()` — `eq`/`and`/`isNull` are the real drizzle-orm
 *     functions, never mocked. `whereReferences()` below walks the
 *     condition's `queryChunks` (the shape do.spend-cap.test.ts's
 *     `findDateChunks` already walks) to answer structurally "does this
 *     where-clause reference table.column [= value | IS NULL]?" — so a
 *     mutation that drops a scoping predicate (e.g. the idempotency
 *     lookup losing its user-id scope, which would replay a DIFFERENT
 *     user's transaction) is caught instead of silently passing through
 *     a mock that answers every query with the same fixture regardless
 *     of what was asked.
 *   - db.transaction() invokes a hand-built mock tx object whose
 *     `select().from().where()` is deliberately NOT awaitable on its
 *     own — it exposes only `.for(mode)`, which is the only shape the
 *     exercised code path (the wallet-lock read) actually calls. This
 *     means a code change that drops `.for("update")` (the DEC-8
 *     double-spend lock) breaks at await-time (destructuring a
 *     non-iterable) rather than silently succeeding against a mock that
 *     is thenable either way. The table passed to `.from()` and the real
 *     Drizzle condition passed to `.where()` are ALSO recorded (on
 *     `tx.__selectCalls`, alongside the `.for()` mode) — not just the
 *     lock mode — so the happy-path and DEC-14 tests can assert the
 *     locked select actually targeted `wallets` with a where-clause
 *     scoped to the authenticated user's id, the same fidelity the outer
 *     db mock has. Recording only the mode (an earlier version of this
 *     file did) left a gap: mutating do.ts's wallet-lock condition from
 *     `eq(wallets.userId, user.id)` to `eq(wallets.id, user.id)` still
 *     returned the canned wallet row and every lock-path test passed.
 *   - db.insert() records every insert (table + values) for assertion
 *     (used for the failed_requests no_match logging path).
 *
 * Module boundaries mocked: ../lib/matching.js (matchCapability),
 * ../capabilities/index.js (getExecutor) — fully controlled per test.
 * ../capabilities/guarded-executor.js — assertGuardedAllow forced to
 * allow (real error classes kept via importOriginal so `instanceof`
 * checks in do.ts still work if ever exercised). ../lib/circuit-
 * breaker.js, quality-capture.js, event-triggers.js, piggyback-
 * monitor.js, quality-aggregation.js, x402-gateway.js, progressive-
 * unlock.js, milestones.js, activation-hook.js — all no-op stubs.
 * These are fire-and-forget telemetry/side-channel concerns in the
 * paths under test; real implementations touch DB tables (capability_
 * health, cost budgets, etc.) this harness does not model.
 *
 * Left real (pure, no DB, no env-gated throw beyond what test-env-
 * setup.ts already satisfies): lib/rate-limit.ts (in-memory; each test
 * uses a fresh random user id so rateLimitByKey's 10 req/sec bucket
 * never collides across tests), lib/middleware.ts (optionalAuth
 * Middleware — exercised for real against the mocked `users` row,
 * scoped-query-checked the same as everything else), lib/attribution.ts,
 * lib/audit-token.ts, lib/audit-helpers.ts, lib/sanitize.ts, lib/
 * provenance-builder.ts, lib/processing-location.ts, lib/trust-grade.ts,
 * lib/errors.ts.
 *
 * Uncovered paths (documented per the task's instruction not to fake
 * coverage): the x402 unauthenticated payment path,
 * free-tier (unauthenticated and authenticated-free-tier) execution, and
 * the low-balance/zero-balance conversion-email fire-and-forget branch.
 * Each depends on triggers not exercised by the core paths this task
 * scoped in. Flagged for a follow-up pass rather than asserted on with a
 * mock that would tautologically pass.
 *
 * The postgres 25P03/55P03 timeout-code catch branch came OFF this list
 * in the PR #510 round-three follow-up — see "wallet-transaction
 * timeout" below, which drives the wallet-lock `.for()` call to reject
 * with a `DrizzleQueryError` (drizzle-orm 0.44+'s real wrapper shape)
 * carrying a 55P03 cause, the same way a live lock_timeout expiry would.
 *
 * executeAsync / executeInBackground came OFF this list in #438: the second
 * DB-shaped mock surface it needed is `do.async.test.ts`, which drives the
 * real route with a slow capability and settles the background work through
 * the trackBackgroundTask seam.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { PgDialect } from "drizzle-orm/pg-core";
import { Hono } from "hono";

import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { users, wallets, transactions, walletTransactions, walletReservations, failedRequests, capabilities, capabilityInvocations, solutions } from "../db/schema.js";

// ─── Hoisted mutable mock state (referenced from vi.mock factories) ───────────

const mocks = vi.hoisted(() => ({
  failFailureWrite: false,
  outerSelectQueue: [] as unknown[][],
  snapshotRows: [] as Array<{ balance: number; held: number }>,
  recordedSelects: [] as Array<{ table: unknown; cond: unknown }>,
  outerInserts: [] as Array<{ table: unknown; vals: unknown }>,
  outerUpdates: [] as Array<{ table: unknown; vals: unknown }>,
  dbTransactionCalls: 0,
  activeTransactions: 0,
  txTail: Promise.resolve() as Promise<unknown>,
  costEvents: [] as string[],
  failCostWrite: false,
  // Set per-test before the request; consumed by db.transaction(cb).
  txRef: { current: null as unknown },
}));

vi.mock("../db/index.js", () => {
  function chainableFromQueue(table: unknown, cond: unknown) {
    mocks.recordedSelects.push({ table, cond });
    const rows = (mocks.outerSelectQueue.shift() as unknown[]) ?? [];
    const p = Promise.resolve(rows) as any;
    p.limit = (n: number) => Promise.resolve(rows.slice(0, n));
    return p;
  }
  return {
    getDb: () => ({
      select: () => ({
        from: (table: unknown) => ({ where: (cond: unknown) => chainableFromQueue(table, cond) }),
      }),
      insert: (table: unknown) => ({
        values: (vals: unknown) => {
          mocks.outerInserts.push({ table, vals });
          const result = Promise.resolve([]) as any;
          result.returning = async () => [{ id: "33333333-3333-3333-3333-333333333333" }];
          return result;
        },
      }),
      update: (table: unknown) => ({ set: (vals: unknown) => ({ where: () => {
        mocks.outerUpdates.push({ table, vals });
        const result = Promise.resolve([]) as any;
        result.returning = async () => [{ id: "44444444-4444-4444-4444-444444444444" }];
        return result;
      } }) }),
      execute: async (query: any) => {
        if (new PgDialect().sqlToQuery(query).sql.includes("wallet_reservations r")) {
          const row = mocks.snapshotRows.shift();
          return row ? [row] : [];
        }
        if (new PgDialect().sqlToQuery(query).sql.includes("SET cost_cents")) {
          mocks.costEvents.push("cost-write");
          if (mocks.failCostWrite) throw new Error("cost db unavailable");
        }
        return [];
      },
      transaction: async (cb: (tx: unknown) => unknown) => {
        mocks.dbTransactionCalls++;
        const previous = mocks.txTail;
        let unlock!: () => void;
        mocks.txTail = new Promise<void>(resolve => { unlock = resolve; });
        await previous;
        mocks.activeTransactions++;
        try {
          const result = await cb(mocks.txRef.current);
          mocks.costEvents.push("debit-commit");
          return result;
        } finally { mocks.activeTransactions--; unlock(); }
      },
    }),
  };
});

vi.mock("../lib/provenance-builder.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/provenance-builder.js")>();
  return { ...real, buildFailureProvenance: (...args: Parameters<typeof real.buildFailureProvenance>) => {
    if (mocks.failFailureWrite) throw new Error("connection to the database was lost");
    return real.buildFailureProvenance(...args);
  } };
});
vi.mock("../lib/matching.js", () => ({ matchCapability: vi.fn() }));
// The free-tier allowance's DB counters are not modelled here; the anonymous
// free-tier tests assert only that the request reached that branch unkeyed.
vi.mock("../lib/free-tier-allowance.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  enforceFreeTierAllowance: vi.fn(async () => undefined),
}));

vi.mock("../capabilities/index.js", () => ({
  getExecutor: vi.fn(),
  registerCapability: vi.fn(),
  getDirectExecutor: vi.fn(),
  getRegisteredCount: vi.fn(() => 0),
}));

vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, assertGuardedAllow: vi.fn().mockResolvedValue(undefined) };
});

vi.mock("../lib/circuit-breaker.js", () => ({
  checkCircuitBreaker: vi.fn().mockResolvedValue({ allowed: true }),
  recordSuccess: vi.fn().mockResolvedValue(undefined),
  recordFailure: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../lib/quality-capture.js", () => ({ recordQuality: vi.fn() }));
vi.mock("../lib/event-triggers.js", () => ({ triggerOnFailure: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../lib/piggyback-monitor.js", () => ({ recordPiggybackResult: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../lib/quality-aggregation.js", () => ({
  getCapabilityQuality: vi.fn().mockResolvedValue({ p95ResponseTimeMs: null }),
}));
vi.mock("../lib/x402-gateway.js", () => ({
  isX402Configured: vi.fn(() => false),
  build402Response: vi.fn(),
  verifyX402PaymentOnly: vi.fn(),
  settleX402Payment: vi.fn(),
  extractPaymentHeader: vi.fn(() => null),
  hashPaymentHeader: vi.fn(() => "payment-hash-test"),
  extractPayerAddress: vi.fn(() => null),
  eurCentsToUsd: vi.fn((cents: number) => cents / 100),
}));
// Only the x402-paid /v1/do test below reaches these; the claim and the
// settlement are the payment plumbing around the executor, not under test.
vi.mock("../lib/x402-payment-claims.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  claimX402Payment: vi.fn(async () => "44444444-4444-4444-4444-444444444444"),
  findCachedX402Response: vi.fn(async () => null),
  beginX402Execution: vi.fn(async () => undefined),
  releaseX402Claim: vi.fn(async () => undefined),
  x402PaymentBoundElsewhere: vi.fn(() => false),
}));
vi.mock("../lib/x402-settle.js", () => ({
  settleX402Execution: vi.fn(async () => ({ valid: false, settlementUnknown: true, error: "not settled in this test" })),
}));
vi.mock("../lib/progressive-unlock.js", () => ({
  recordUnlock: vi.fn(() => []),
  isUnlocked: vi.fn(() => false),
  getUnlockedSlugs: vi.fn(() => []),
}));
vi.mock("../lib/milestones.js", () => ({ recordMilestone: vi.fn() }));
vi.mock("../lib/activation-hook.js", () => ({ onFirstTransaction: vi.fn().mockResolvedValue(undefined) }));

// ─── Drizzle condition introspection ───────────────────────────────────────
// Same technique as wallet.test.ts (kept file-local rather than shared, to
// match the house style of self-contained test files).

function sqlChunksOf(node: unknown): unknown[] | null {
  if (!node || typeof node !== "object") return null;
  const chunks = (node as { queryChunks?: unknown[] }).queryChunks;
  return Array.isArray(chunks) ? chunks : null;
}

function isColumnChunk(c: unknown): c is { name: string; table: unknown } {
  return (
    !!c &&
    typeof c === "object" &&
    typeof (c as any).name === "string" &&
    "table" in (c as any) &&
    (c as any).table !== undefined
  );
}

function isParamChunk(c: unknown): c is { value: unknown } {
  return !!c && typeof c === "object" && (c as any).constructor?.name === "Param";
}

function isStringChunk(c: unknown): c is { value: string[] } {
  return !!c && typeof c === "object" && (c as any).constructor?.name === "StringChunk";
}

/**
 * True if the Drizzle condition tree `cond` contains `table.columnName = value`
 * (pass `{ eq: value }`) or `table.columnName IS NULL` (pass `"is_null"`).
 * `table` must be the actual imported schema table object — Column chunks
 * carry a direct reference to it, so the check is by identity.
 */
function whereReferences(cond: unknown, table: unknown, columnName: string, match: { eq: unknown } | "is_null"): boolean {
  const chunks = sqlChunksOf(cond);
  if (!chunks) return false;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    if (isColumnChunk(c) && c.table === table && c.name === columnName) {
      if (match === "is_null") {
        const next = chunks[i + 1];
        if (isStringChunk(next) && next.value.join("").toLowerCase().includes("is null")) return true;
      } else {
        // MEDIUM (residual): verify the chunk BETWEEN the column and the
        // param is actually the equality operator, not just that a column
        // ref and a matching param happen to be two slots apart. Without
        // this, eq(col, v) → ne(col, v) is invisible: ne() emits the exact
        // same [Column, StringChunk(" <> "), Param] shape at these indices,
        // just with " <> " instead of " = " — an eq→ne swap leaves the
        // column ref and the param VALUE both unchanged, only the operator
        // text differs.
        const opChunk = chunks[i + 1];
        const paramChunk = chunks[i + 2];
        const opText = isStringChunk(opChunk) ? opChunk.value.join("") : "";
        const isEqualityOperator = opText.includes("=") && !opText.includes("<>") && !opText.includes("!=");
        if (isEqualityOperator && isParamChunk(paramChunk) && paramChunk.value === match.eq) return true;
      }
    }
  }
  for (const c of chunks) {
    if (whereReferences(c, table, columnName, match)) return true;
  }
  return false;
}

// ─── Test helpers ──────────────────────────────────────────────────────────

const TEST_API_KEY = "sk_live_" + "b".repeat(56);

function buildUserRow(overrides: Record<string, unknown> = {}) {
  return {
    id: randomUUID(),
    email: "do-core-test@example.com",
    apiKeyHash: hashApiKey(TEST_API_KEY),
    keyPrefix: getKeyPrefix(TEST_API_KEY),
    maxSpendPerHourCents: null,
    // Newer than the limit on free calls, so it holds at once.
    createdAt: new Date("2027-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function authHeaders(extra: Record<string, string> = {}) {
  return {
    Authorization: `Bearer ${TEST_API_KEY}`,
    "content-type": "application/json",
    ...extra,
  };
}

/**
 * Builds the tx object handed to db.transaction(cb) inside executeSync.
 *
 * The wallet-lock select is deliberately shaped so `.where()` alone is
 * NOT awaitable — only `.for(mode)` resolves to rows. Production code
 * always calls `.for("update")` immediately after `.where()`; if that
 * call were ever dropped, `await tx.select()...where(...)` would await a
 * plain `{ for }` object (a no-op — non-Promise objects pass through
 * `await` unchanged) and the subsequent `const [wallet] = ...`
 * destructure would throw (plain objects aren't iterable), surfacing as
 * a 500 in the tests below. The `table`/`cond`/`mode` triple is recorded
 * on `__selectCalls` at the point `.for()` fires, so the happy-path/
 * DEC-14 tests can assert both that `.for("update")` fired exactly once
 * AND that the locked select actually targeted `wallets` with a
 * where-clause scoped to `wallets.userId = <the authenticated user>` —
 * independent of the crash-based signal above, which only catches a
 * *dropped* lock, not a *mistargeted* one.
 */
function buildMockTx(opts: { walletRow: Record<string, unknown> | null; transactionId: string }) {
  const insertCalls: Array<{ table: unknown; vals: unknown }> = [];
  const updateCalls: Array<{ table: unknown; vals: unknown }> = [];
  // MAJOR (residual): previously only `.for(mode)` was recorded — the
  // table passed to `.from()` and the condition passed to `.where()` were
  // both discarded, so a mutation on do.ts ~1668 that swapped
  // eq(wallets.userId, user.id) for eq(wallets.id, user.id) still handed
  // back the canned wallet row and every lock-path test passed. Recorded
  // exactly like the outer db mock now: table + cond + mode, all captured
  // at the point `.for()` actually fires (the only call shape the
  // exercised code path uses — see the file-header note on the FOR-UPDATE
  // gating this select provides).
  const selectCalls: Array<{ table: unknown; cond: unknown; mode: string }> = [];
  let balance = Number(opts.walletRow?.balanceCents ?? 0);
  const reservationRows: any[] = [];
  const transactionRows: any[] = [];
  return {
    __insertCalls: insertCalls,
    __updateCalls: updateCalls,
    __selectCalls: selectCalls,
    __reservationRows: reservationRows,
    __transactionRows: transactionRows,
    execute: vi.fn(async (query: any) => {
      const compiled = new PgDialect().sqlToQuery(query);
      expect(compiled.params.every(p => !(p instanceof Date) && !Buffer.isBuffer(p))).toBe(true);
      if (compiled.sql.includes("pg_try_advisory_xact_lock")) return [{ acquired: true }];
      if (compiled.sql.includes("rate_limit_counters")) return [{ count: 1 }]; // an account's free calls
      if (compiled.sql.includes("SUM(amount_cents)")) return [{ cents: reservationRows.filter(r => r.mode === "hold" && ["reserved", "executing"].includes(r.state)).reduce((n, r) => n + r.amountCents, 0) }];
      return [];
    }),
    select: vi.fn(() => ({
      from: vi.fn((table: unknown) => ({
        where: vi.fn((cond: unknown) => ({
          then: table === transactions ? (resolve: any) => Promise.resolve([{ total: transactionRows.filter(r => ["executing", "completed"].includes(r.status)).reduce((sum, r) => sum + r.priceCents, 0) }]).then(resolve)
            // spendCapWouldExceed's second read: open holds with no transaction row (batch items not yet started).
            : table === walletReservations ? (resolve: any) => Promise.resolve([{ total: reservationRows.filter(r => r.mode === "hold" && ["reserved", "executing"].includes(r.state) && r.transactionId == null).reduce((sum, r) => sum + r.amountCents, 0) }]).then(resolve)
            : undefined,
          orderBy: () => ({ limit: async (n: number) => reservationRows.filter(r => ["reserved", "executing"].includes(r.state) && r.deadlineAt < new Date()).slice(0, n) }),
          limit: async () => table === transactions
            ? transactionRows.filter(r => whereReferences(cond, transactions, "idempotency_key", { eq: r.idempotencyKey }))
            : opts.walletRow ? [{ balanceCents: balance }] : [],
          for: vi.fn((mode: string) => {
            selectCalls.push({ table, cond, mode });
            return Promise.resolve(opts.walletRow ? [{ ...opts.walletRow, balanceCents: balance }] : []);
          }),
        })),
      })),
    })),
    insert: vi.fn((table: unknown) => ({
      values: vi.fn((vals: unknown) => {
        insertCalls.push({ table, vals });
        const p = Promise.resolve([]) as any;
        const row = { ...(vals as object), id: table === walletReservations ? `hold-${reservationRows.length}` : opts.transactionId };
        if (table === walletReservations) reservationRows.push(row);
        if (table === transactions) transactionRows.push(row);
        p.returning = () => Promise.resolve([{ id: row.id }]);
        return p;
      }),
    })),
    update: vi.fn((table: unknown) => ({
      set: vi.fn((vals: unknown) => ({
        where: vi.fn((cond: unknown) => {
          updateCalls.push({ table, vals });
          if (table === walletReservations) {
            const matched = reservationRows.filter(r => whereReferences(cond, walletReservations, "id", { eq: r.id }) && ["reserved", "executing"].includes(r.state));
            matched.forEach(r => Object.assign(r, vals));
            return Object.assign(Promise.resolve(matched), { returning: async () => matched });
          }
          if (table === transactions) transactionRows.forEach(r => Object.assign(r, vals));
          // WP2: the wallet debit is now a conditional UPDATE ... RETURNING,
          // so the result has to be awaitable AND expose .returning(). An
          // empty returning() would read as "the balance predicate did not
          // hold", which the service treats as insufficient funds — so the
          // mock hands back one row.
          //
          // The row echoes the seeded balance rather than simulating the
          // arithmetic: this test asserts the SQL shape, the lock, and the
          // ledger pairing. What the balance actually settles to is asserted
          // against a real database in the wallet-service and concurrency
          // integration suites.
          // Settle the arithmetic the database would do, by reading the
          // bound amount out of the SQL delta. The route returns this value
          // as wallet_balance_cents, so echoing the pre-debit balance would
          // make the response assertion vacuous.
          const before = balance;
          const chunks = (vals as any)?.balanceCents?.queryChunks ?? [];
          const amount = chunks.find((c: unknown) => typeof c === "number");
          if (table === wallets && typeof amount === "number") balance -= amount;
          const settled: any = Promise.resolve([]);
          settled.returning = vi.fn(async () => [
            { balanceCents: typeof amount === "number" ? before - amount : before },
          ]);
          return settled;
        }),
      })),
    })),
  };
}

const CAPABILITY_FIXTURE = {
  id: "11111111-1111-1111-1111-111111111111",
  slug: "test-capability",
  name: "Test Capability",
  priceCents: 5,
  isActive: true,
  isFreeTier: false,
  lifecycleState: "active",
      visible: true,
  capabilityType: "deterministic",
  transparencyTag: "algorithmic",
  dataSource: "Test Source",
  dataClassification: null,
  freshnessCategory: "live-fetch",
  dataUpdateCycleDays: null,
  datasetLastUpdated: null,
  processesPersonalData: false,
  personalDataCategories: [],
  avgLatencyMs: 200, // well under ASYNC_THRESHOLD_MS (10_000) — forces executeSync
  outputSchema: { type: "object", properties: {} },
  inputSchema: { type: "object", properties: { value: { type: "string" } }, required: [] },
};

async function flushMicrotasks() {
  await new Promise((r) => setTimeout(r, 0));
}

/** One answer check and one breaker success, for exactly this call. */
async function expectServedAnswerRecorded(slug: string, output: unknown) {
  const { recordSuccess } = await import("../lib/circuit-breaker.js");
  const { recordPiggybackResult } = await import("../lib/piggyback-monitor.js");
  await vi.waitFor(() => expect(recordPiggybackResult).toHaveBeenCalledTimes(1));
  expect(recordPiggybackResult).toHaveBeenCalledWith(slug, output, expect.any(Object), expect.any(Number));
  expect(vi.mocked(recordSuccess).mock.calls).toEqual([[slug]]);
}

function makeApp() {
  const app = new Hono();
  app.route("/v1", doRoute);
  app.onError((_err, c) =>
    c.json({ error_code: "internal_error", message: "An unexpected error occurred. Please try again." }, 500),
  );
  return app;
}

// Imports after the mocks/helpers above so vi.mock hoisting applies cleanly.
import { doRoute } from "./do.js";
import { matchCapability } from "../lib/matching.js";
import { isX402Configured, build402Response, extractPaymentHeader, verifyX402PaymentOnly } from "../lib/x402-gateway.js";
import { resetFreeTierCache } from "../lib/free-tier.js";
import { enforceFreeTierAllowance } from "../lib/free-tier-allowance.js";
import { getExecutor } from "../capabilities/index.js";

const mockMatchCapability = matchCapability as unknown as ReturnType<typeof vi.fn>;
const mockGetExecutor = getExecutor as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  mocks.outerSelectQueue = [];
  mocks.snapshotRows = [];
  mocks.recordedSelects = [];
  mocks.outerInserts = [];
  mocks.outerUpdates = [];
  mocks.dbTransactionCalls = 0;
  mocks.activeTransactions = 0;
  mocks.txTail = Promise.resolve();
  mocks.costEvents = [];
  mocks.failCostWrite = false;
  mocks.txRef.current = null;
  mockMatchCapability.mockReset();
  mockGetExecutor.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("POST /v1/do — required NTA credential", () => {
  it("returns capability_unavailable before execution or transaction when the ID is unset", async () => {
    vi.stubEnv("NTA_HOUJIN_APP_ID", "");
    try {
      mocks.outerSelectQueue.push([buildUserRow()]);
      const executor = vi.fn();
      mockGetExecutor.mockReturnValue(executor);
      mockMatchCapability.mockResolvedValue({ capability: { ...CAPABILITY_FIXTURE, slug: "japanese-company-data" } });
      const res = await makeApp().request("/v1/do", {
        method: "POST", headers: authHeaders(),
        body: JSON.stringify({ capability_slug: "japanese-company-data", inputs: { corporate_number: "1180301018771" }, max_price_cents: 100 }),
      });
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error_code: "capability_unavailable" });
      expect(executor).not.toHaveBeenCalled();
      expect(mocks.dbTransactionCalls).toBe(0);
      expect(mocks.outerInserts.filter(x => x.table === transactions)).toEqual([]);
    } finally { vi.unstubAllEnvs(); }
  });
});

describe("POST /v1/do — happy path (authenticated, paid capability, sync)", () => {
  it("records query src on the paid transaction while executing and debiting the wallet", async () => {
    const user = buildUserRow();
    const startingBalance = 10_000; // €100.00 — well above LOW_BALANCE_THRESHOLD after debit
    mocks.outerSelectQueue.push([user]); // optionalAuthMiddleware lookup

    const executorFn = vi.fn(async (input: Record<string, unknown>) => ({
      output: { echoed: input.value, ok: true },
      provenance: { source: "test-source", fetched_at: new Date().toISOString() },
    }));
    mockGetExecutor.mockReturnValue(executorFn);
    mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });

    const walletId = randomUUID();
    const txnId = randomUUID();
    mocks.txRef.current = buildMockTx({
      walletRow: { id: walletId, userId: user.id, balanceCents: startingBalance },
      transactionId: txnId,
    });

    const app = makeApp();
    const res = await app.request("/v1/do?src=context7", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        capability_slug: "test-capability",
        inputs: { value: "hello" },
        max_price_cents: 100,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.result).toBeDefined();
    expect(body.result.status).toBe("completed");
    expect(body.result.capability_used).toBe("test-capability");
    expect(body.result.price_cents).toBe(CAPABILITY_FIXTURE.priceCents);
    expect(body.result.wallet_balance_cents).toBe(startingBalance - CAPABILITY_FIXTURE.priceCents);
    expect(body.result.output).toEqual({ echoed: "hello", ok: true });
    expect(body.meta.audit).toBeTruthy();
    // Money is integer cents, not a formatted string (wire-shape rule).
    expect(typeof body.result.wallet_balance_cents).toBe("number");
    expect(typeof body.result.price_cents).toBe("number");

    expect(executorFn).toHaveBeenCalledTimes(1);
    expect(executorFn).toHaveBeenCalledWith({ value: "hello" });

    // MAJOR 2/3: the auth lookup itself is scoped by key_prefix — not
    // "the mock answers with whichever user row it's holding".
    const authSelect = mocks.recordedSelects[0];
    expect(authSelect.table).toBe(users);
    expect(whereReferences(authSelect.cond, users, "key_prefix", { eq: getKeyPrefix(TEST_API_KEY) })).toBe(true);

    const tx = mocks.txRef.current as ReturnType<typeof buildMockTx>;
    // MAJOR 4 (DEC-8), residual fix: the wallet row was read under FOR
    // UPDATE, exactly once, AND the lock targeted the `wallets` table
    // scoped to THIS user's id — not just "some FOR UPDATE call happened".
    expect(tx.__selectCalls).toHaveLength(body.error_code ? 1 : 2);
    expect(tx.__selectCalls[0].mode).toBe("update");
    expect(tx.__selectCalls[0].table).toBe(wallets);
    expect(whereReferences(tx.__selectCalls[0].cond, wallets, "user_id", { eq: user.id })).toBe(true);
    const transactionInsert = tx.__insertCalls.find(call => call.table === transactions);
    expect((transactionInsert!.vals as any).clientMeta.src).toBe("context7");
    // Wallet debited by exactly the capability price.
    //
    // WP2 changed the shape here deliberately: the debit is now an in-database
    // delta (`balance_cents + -5`) rather than an absolute value computed in
    // JavaScript. A read-modify-write is only correct while holding the row
    // lock, and the one site that did it without a lock — the solutions refund
    // — is exactly where the money bug was. So the assertion checks the delta
    // rather than a precomputed total; the resulting balance is asserted
    // against a real database in do.wallet-concurrency.integration.test.ts.
    const walletUpdate = tx.__updateCalls.find((c) => c.table === wallets);
    expect(walletUpdate).toBeTruthy();
    const balanceExpr = (walletUpdate!.vals as any).balanceCents;
    // A SQL expression, not a precomputed number — that is the point of the
    // change. queryChunks is drizzle's parameter list for the template.
    expect(Array.isArray(balanceExpr?.queryChunks)).toBe(true);
    // Bound values appear in queryChunks as raw primitives, and the operator
    // as a string chunk. Assert both: the amount alone would not distinguish a
    // debit from a credit.
    const params = balanceExpr.queryChunks.filter(
      (chunk: unknown) => typeof chunk === "number",
    );
    expect(params).toContain(CAPABILITY_FIXTURE.priceCents);
    const operators = balanceExpr.queryChunks
      .filter((chunk: any) => Array.isArray(chunk?.value))
      .map((chunk: any) => chunk.value.join(""))
      .join("");
    expect(operators).toContain("-");
    // Wallet transaction ledger entry logged.
    const walletTxInsert = tx.__insertCalls.find((c) => c.table === walletTransactions);
    expect(walletTxInsert).toBeTruthy();
    expect((walletTxInsert!.vals as any).amountCents).toBe(-CAPABILITY_FIXTURE.priceCents);
    // Transaction row marked completed.
    const txnUpdate = tx.__updateCalls.find((c) => c.table === transactions);
    expect((txnUpdate!.vals as any).status).toBe("completed");
  });
});

describe("POST /v1/do — no matching capability", () => {
  it("returns a structured no_matching_capability error and logs to failed_requests", async () => {
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user]);
    mockMatchCapability.mockResolvedValue(null);

    const app = makeApp();
    const res = await app.request("/v1/do", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        task: "do something nobody offers",
        max_price_cents: 100,
      }),
    });

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error_code).toBe("no_matching_capability");
    expect(body.details.fix).toContain("GET /v1/capabilities");
    expect(typeof body.message).toBe("string");
    expect(body.details).toMatchObject({ task: "do something nobody offers", max_price_cents: 100 });
    // Pin the documented failure shape: no top-level `error` key.
    expect(body.error).toBeUndefined();

    await flushMicrotasks();
    expect(mocks.outerInserts.length).toBe(1);
    // MINOR 6: the insert actually targets failed_requests, not just "some
    // insert with the right-looking values".
    expect(mocks.outerInserts[0].table).toBe(failedRequests);
    expect((mocks.outerInserts[0].vals as any).failureType).toBe("no_match");
    expect((mocks.outerInserts[0].vals as any).userId).toBe(user.id);

    expect(mocks.dbTransactionCalls).toBe(0);
  });
});

describe("POST /v1/do — unknown capability_slug", () => {
  // The outside-agent probe of 2026-12-19: `email-validator` (for
  // `email-validate`) was answered 401 "No free capability matched your
  // request" with sign-up advice. An unknown slug is a 404 that says so and
  // names the nearest live slugs, before anything about keys or payment.
  const LIVE = [{ slug: "email-validate" }, { slug: "email-find" }, { slug: "dns-lookup" }, { slug: "iban-validate" }];

  async function anonymous(body: Record<string, unknown>) {
    const res = await makeApp().request("/v1/do", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  it("answers an anonymous unknown slug with 404 not_found and the closest live slugs, not a 401", async () => {
    resetFreeTierCache();
    mockMatchCapability.mockResolvedValue(null);
    // early auth gate lookup, existence lookup, solution lookup, live slugs
    mocks.outerSelectQueue.push([], [], [], LIVE);

    const res = await anonymous({ capability_slug: "email-validator", inputs: { email: "a@b.com" } });

    expect(res.status).toBe(404);
    expect(res.body.error_code).toBe("not_found");
    expect(res.body.message).toContain("'email-validator' does not exist");
    expect(res.body.details.did_you_mean[0]).toBe("email-validate");
    expect(res.body.details.did_you_mean.length).toBeLessThanOrEqual(3);
    expect(res.body.details.fix).toContain("'email-validate'");
    expect(res.body.free_capabilities).toBeUndefined();
    // Suggestions come only from live, published capabilities.
    const liveQuery = mocks.recordedSelects[3];
    expect(liveQuery.table).toBe(capabilities);
    expect(whereReferences(liveQuery.cond, capabilities, "is_active", { eq: true })).toBe(true);
    expect(whereReferences(liveQuery.cond, capabilities, "visible", { eq: true })).toBe(true);
    // Suggestions are public discovery: a tool kept out of the marketplace is never named.
    expect(whereReferences(liveQuery.cond, capabilities, "marketplace_eligible", { eq: true })).toBe(true);
    expect(mocks.dbTransactionCalls).toBe(0);
  });

  it("answers a hidden paid slug exactly like one that does not exist, never with a payment answer", async () => {
    resetFreeTierCache();
    vi.mocked(isX402Configured).mockReturnValue(true);
    mockMatchCapability.mockResolvedValue(null);
    mocks.outerSelectQueue.push(
      [{ isFreeTier: false, isActive: true, priceCents: 20, name: "Withdrawn", x402Enabled: true, marketplaceEligible: true, visible: false, lifecycleState: "active" }],
      [{ isActive: true, visible: false }],
      [],
      LIVE,
    );

    const res = await anonymous({ capability_slug: "withdrawn-tool", inputs: {} });

    expect(res.status).toBe(404);
    expect(res.body.error_code).toBe("not_found");
    expect(vi.mocked(build402Response)).not.toHaveBeenCalled();
  });

  it("names a live solution slug as a solution and points at its execute route", async () => {
    resetFreeTierCache();
    mockMatchCapability.mockResolvedValue(null);
    mocks.outerSelectQueue.push([], [], [{ slug: "kyb-essentials-se" }]);

    const res = await anonymous({ capability_slug: "kyb-essentials-se", inputs: {} });

    expect(res.status).toBe(400);
    expect(res.body.error_code).toBe("invalid_request");
    expect(res.body.details.fix).toContain("POST /v1/solutions/kyb-essentials-se/execute");
    expect(mocks.recordedSelects[2].table).toBe(solutions);
    expect(whereReferences(mocks.recordedSelects[2].cond, solutions, "is_active", { eq: true })).toBe(true);
  });

  it("answers an authenticated unknown slug with not_found too", async () => {
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user], [], [], LIVE);
    mockMatchCapability.mockResolvedValue(null);

    const res = await makeApp().request("/v1/do", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ capability_slug: "email-validator", inputs: {}, max_price_cents: 100 }),
    });

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error_code).toBe("not_found");
    expect(body.details.did_you_mean).toContain("email-validate");
  });

  it("keeps the usual answer for a live slug the request could not use", async () => {
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user], [{ isActive: true, visible: true }]);
    mockMatchCapability.mockResolvedValue(null);

    const res = await makeApp().request("/v1/do", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ capability_slug: "email-validate", inputs: {}, max_price_cents: 100 }),
    });

    expect(res.status).toBe(404);
    expect((await res.json()).error_code).toBe("no_matching_capability");
  });
});

describe("POST /v1/do — insufficient balance", () => {
  it("returns 402 insufficient_balance without ever invoking the executor, creating a transaction record, or debiting", async () => {
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user]);
    mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE }); // price 5 cents
    // MAJOR 5: capture the spy so we can assert it. Codex's scenario: the
    // executor running before the balance check gives away a free external
    // call even though the customer gets a 402.
    const executorSpy = vi.fn(async () => ({ output: {}, provenance: { source: "x", fetched_at: "now" } }));
    mockGetExecutor.mockReturnValue(executorSpy);

    mocks.txRef.current = buildMockTx({
      walletRow: { id: randomUUID(), userId: user.id, balanceCents: 2 }, // less than priceCents (5)
      transactionId: randomUUID(),
    });

    const app = makeApp();
    const res = await app.request("/v1/do", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        capability_slug: "test-capability",
        inputs: { value: "x" },
        max_price_cents: 100,
      }),
    });

    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.error_code).toBe("insufficient_balance");
    expect(body.details.fix).toContain("https://strale.io/topup");
    expect(body.details.wallet_balance_cents).toBe(2);
    expect(body.details.required_cents).toBe(CAPABILITY_FIXTURE.priceCents);
    expect(body.error).toBeUndefined();

    expect(executorSpy).not.toHaveBeenCalled();

    const tx = mocks.txRef.current as ReturnType<typeof buildMockTx>;
    // The lock is still taken to read the balance, and targets THIS
    // user's wallet row — not just "a FOR UPDATE call happened".
    expect(tx.__selectCalls).toHaveLength(body.error_code ? 1 : 2);
    expect(tx.__selectCalls[0].mode).toBe("update");
    expect(tx.__selectCalls[0].table).toBe(wallets);
    expect(whereReferences(tx.__selectCalls[0].cond, wallets, "user_id", { eq: user.id })).toBe(true);
    expect(tx.__insertCalls.length).toBe(0); // no transaction row created
    expect(tx.__updateCalls.length).toBe(0); // no debit
  });
});

describe("POST /v1/do — idempotency replay", () => {
  it("returns the stored result for a repeated Idempotency-Key without re-executing or re-matching, scoped to the requesting user", async () => {
    const user = buildUserRow();
    const existingTxn = {
      id: randomUUID(),
      status: "completed",
      priceCents: CAPABILITY_FIXTURE.priceCents,
      latencyMs: 42,
      output: { echoed: "original", ok: true },
      provenance: { source: "test-source", fetched_at: "2026-08-01T00:00:00Z" },
      auditTrail: { transaction_id: "stored-audit" },
    };
    mocks.outerSelectQueue.push([user]); // auth
    mocks.outerSelectQueue.push([existingTxn]); // idempotency lookup
    mocks.outerSelectQueue.push([{ balanceCents: 9_995 }]); // balance for response

    const app = makeApp();
    const res = await app.request("/v1/do", {
      method: "POST",
      headers: authHeaders({ "Idempotency-Key": "replay-key-1" }),
      body: JSON.stringify({
        capability_slug: "test-capability",
        inputs: { value: "hello-again" },
        max_price_cents: 100,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.transaction_id).toBe(existingTxn.id);
    expect(body.status).toBe("completed");
    expect(body.price_cents).toBe(existingTxn.priceCents);
    expect(body.output).toEqual(existingTxn.output);
    expect(body.wallet_balance_cents).toBe(9_995);
    expect(body.meta.idempotency_replay).toBe(true);
    expect(body.meta.audit).toEqual(existingTxn.auditTrail);

    // No re-execution: matching/execution never ran, no new charge attempted.
    expect(mockMatchCapability).not.toHaveBeenCalled();
    expect(mockGetExecutor).not.toHaveBeenCalled();
    expect(mocks.dbTransactionCalls).toBe(0);

    // MAJOR 2/3: the idempotency lookup's where-clause must scope by BOTH
    // the idempotency key AND the requesting user's id, AND exclude
    // soft-deleted rows. Codex's scenario: a lookup that drops the
    // user-id scope would replay a DIFFERENT user's transaction for
    // anyone who guesses/reuses their Idempotency-Key value.
    const idempotencySelect = mocks.recordedSelects[1];
    expect(idempotencySelect.table).toBe(transactions);
    expect(whereReferences(idempotencySelect.cond, transactions, "idempotency_key", { eq: "replay-key-1" })).toBe(true);
    expect(whereReferences(idempotencySelect.cond, transactions, "user_id", { eq: user.id })).toBe(true);
    expect(whereReferences(idempotencySelect.cond, transactions, "deleted_at", "is_null")).toBe(true);
  });
});

describe("POST /v1/do — dry_run", () => {
  it("reports what would execute without charging or invoking the executor", async () => {
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user]); // auth
    mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });
    const executorFn = vi.fn();
    mockGetExecutor.mockReturnValue(executorFn);
    mocks.snapshotRows.push({ balance: 10_000, held: 0 }); // dry-run wallet snapshot

    const app = makeApp();
    const res = await app.request("/v1/do", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        capability_slug: "test-capability",
        inputs: { value: "x" },
        max_price_cents: 100,
        dry_run: true,
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      dry_run: true,
      would_execute: "test-capability",
      price_cents: CAPABILITY_FIXTURE.priceCents,
      wallet_balance_cents: 10_000,
      available_cents: 10_000,
      held_cents: 0,
      wallet_sufficient: true,
    });

    expect(executorFn).not.toHaveBeenCalled();
    expect(mocks.dbTransactionCalls).toBe(0);
  });

  it("dry_run judges sufficiency on what is spendable, not the raw balance", async () => {
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user]);
    mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });
    mockGetExecutor.mockReturnValue(vi.fn());
    // Plenty on the ledger, all of it promised to calls still running.
    mocks.snapshotRows.push({ balance: 10_000, held: 10_000 });

    const app = makeApp();
    const res = await app.request("/v1/do", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ capability_slug: "test-capability", inputs: { value: "x" }, max_price_cents: 100, dry_run: true }),
    });
    const body = await res.json();
    expect(body).toMatchObject({ wallet_balance_cents: 10_000, available_cents: 0, held_cents: 10_000, wallet_sufficient: false });
  });
});

describe("POST /v1/do — execution failure shape + DEC-14 ordering", () => {
  it("returns execution_failed with details.error (no top-level error key) and leaves the wallet untouched", async () => {
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user]);
    mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });
    const executorFn = vi.fn(async () => {
      throw new Error("mock executor rejected the request");
    });
    mockGetExecutor.mockReturnValue(executorFn);

    const startingBalance = 10_000;
    mocks.txRef.current = buildMockTx({
      walletRow: { id: randomUUID(), userId: user.id, balanceCents: startingBalance },
      transactionId: randomUUID(),
    });

    const app = makeApp();
    const res = await app.request("/v1/do", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        capability_slug: "test-capability",
        inputs: { value: "x" },
        max_price_cents: 100,
      }),
    });

    expect(res.status).toBe(500);
    const body = await res.json();

    // Pin the exact documented shape (MEMORY.md: three false alarms on
    // 2026-08-14 traced to assuming a top-level `error` key on failure).
    expect(body.error_code).toBe("execution_failed");
    expect(body.details.retryable).toBe(true);
    expect(body.details.next_step).toContain("Retry");
    expect(typeof body.message).toBe("string");
    expect(body.error).toBeUndefined();
    expect(body.details.error).toBe("mock executor rejected the request");
    expect(body.details.wallet_balance_cents).toBe(startingBalance);

    // DEC-8: the wallet was still read under FOR UPDATE before anything
    // else happened, scoped to THIS user's wallet row.
    const tx = mocks.txRef.current as ReturnType<typeof buildMockTx>;
    expect(tx.__selectCalls).toHaveLength(body.error_code ? 1 : 2);
    expect(tx.__selectCalls[0].mode).toBe("update");
    expect(tx.__selectCalls[0].table).toBe(wallets);
    expect(whereReferences(tx.__selectCalls[0].cond, wallets, "user_id", { eq: user.id })).toBe(true);

    // DEC-14: lock → execute → deduct on success. Execution failed, so no
    // debit and no wallet_transactions ledger entry.
    const walletUpdate = tx.__updateCalls.find((c) => c.table === wallets);
    expect(walletUpdate).toBeUndefined();
    const walletTxInsert = tx.__insertCalls.find((c) => c.table === walletTransactions);
    expect(walletTxInsert).toBeUndefined();
    // The transaction row is still marked failed for the audit trail.
    const txnUpdate = tx.__updateCalls.find((c) => c.table === transactions);
    expect((txnUpdate!.vals as any).status).toBe("failed");
  });
});

// ─── Wallet-transaction timeout (cert-audit Y-5, PR #510 round-three) ────────
//
// db.transaction(cb) in do.ts propagates whatever cb throws. Since
// drizzle-orm 0.44+, a real Postgres 25P03/55P03 error surfaces wrapped in
// `DrizzleQueryError` — no `code` of its own, the real SQLSTATE is on
// `.cause`. This drives the wallet-lock `.for("update")` call to reject
// with exactly that wrapper shape, so the test exercises the same object
// shape a live lock_timeout/idle_in_transaction_session_timeout expiry
// would produce. Fails against the pre-fix `(err as { code?: string
// }).code` read (which finds `undefined` on the wrapper and rethrows as a
// 500) and passes against `pgErrorCode(err)`.
describe("POST /v1/do — wallet-transaction timeout (postgres 25P03/55P03 via DrizzleQueryError)", () => {
  it("returns 503 timeout_exceeded, not 500, when the wallet-lock select rejects with a wrapped 55P03", async () => {
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user]);
    mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });
    const executorFn = vi.fn(async () => ({
      output: { ok: true },
      provenance: { source: "test-source", fetched_at: new Date().toISOString() },
    }));
    mockGetExecutor.mockReturnValue(executorFn);

    const pgCause = Object.assign(
      new Error("canceling statement due to lock timeout"),
      { name: "PostgresError", code: "55P03", severity: "ERROR", routine: "ProcessInterrupts" },
    );
    const wrapped = new DrizzleQueryError("select ... for update", [], pgCause);

    mocks.txRef.current = {
      execute: vi.fn(async () => []),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            for: vi.fn(() => Promise.reject(wrapped)),
          })),
        })),
      })),
      insert: vi.fn(),
      update: vi.fn(),
    };

    const app = makeApp();
    const res = await app.request("/v1/do", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        capability_slug: "test-capability",
        inputs: { value: "x" },
        max_price_cents: 100,
      }),
    });

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error_code).toBe("timeout_exceeded");
    expect(body.details?.postgres_code).toBe("55P03");
    // The executor never ran — the tx rejected at the wallet-lock step,
    // before executeSync reaches the executor call.
    expect(executorFn).not.toHaveBeenCalled();
  });
});

// ─── Anonymous caller, paid capability, no slug named ────────────────────────
//
// The gap these close: `/v1/do`'s early auth gate is entered only when the
// request NAMES a capability slug. `task` is the documented way in, so an
// anonymous caller who described what they wanted matched a paid capability
// and then fell through every anonymous branch into executeSync with `user`
// undefined — where the wallet read threw and app.ts answered HTTP 500.
//
// Both tests below fail against the un-fixed route (500, and the executor is
// reached) and pass against it. The 402 case is the one that matters
// commercially: x402 IS configured in production, so an arriving agent should
// be quoted a price, not handed an error.

describe("POST /v1/do — anonymous, task-based, paid capability", () => {
  it("quotes a price over x402 instead of 500-ing, and never reaches the executor or the wallet", async () => {
    resetFreeTierCache();
    const payable = {
      ...CAPABILITY_FIXTURE,
      x402Enabled: true,
      marketplaceEligible: true,
    };
    mockMatchCapability.mockResolvedValue({ capability: payable });
    const executorSpy = vi.fn(async () => ({ output: {}, provenance: { source: "x", fetched_at: "now" } }));
    mockGetExecutor.mockReturnValue(executorSpy);

    vi.mocked(isX402Configured).mockReturnValue(true);
    vi.mocked(build402Response).mockReturnValue({
      body: { x402Version: 1, error: "Payment required. Test Capability costs $0.005 USDC per call." },
    } as any);

    const app = makeApp();
    const res = await app.request("/v1/do", {
      method: "POST",
      // No Authorization header. This is the arriving-agent shape.
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task: "do the paid thing", inputs: { value: "x" }, max_price_cents: 100 }),
    });

    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.x402Version).toBe(1);
    // The quote is for the capability that actually matched, at its price —
    // not a generic 402 that tells the caller nothing.
    expect(vi.mocked(build402Response)).toHaveBeenCalledWith({
      slug: payable.slug,
      name: payable.name,
      priceCents: payable.priceCents,
    });

    expect(executorSpy).not.toHaveBeenCalled();
    expect(mocks.dbTransactionCalls).toBe(0);
  });

  it("falls back to a 401 that names the free capabilities when the x402 rail is not configured", async () => {
    resetFreeTierCache();
    mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });
    const executorSpy = vi.fn(async () => ({ output: {}, provenance: { source: "x", fetched_at: "now" } }));
    mockGetExecutor.mockReturnValue(executorSpy);

    vi.mocked(isX402Configured).mockReturnValue(false);
    // The free-tier advertisement is read from the database through
    // isServableCapability — never from a literal here, which is the defect
    // lib/free-tier.ts exists to prevent.
    mocks.outerSelectQueue.push([
      { slug: "dns-lookup", priceCents: 0, description: "d", isActive: true, visible: true, lifecycleState: "active" },
      { slug: "email-validate", priceCents: 0, description: "e", isActive: true, visible: true, lifecycleState: "active" },
    ]);

    const app = makeApp();
    const res = await app.request("/v1/do", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task: "do the paid thing", inputs: { value: "x" }, max_price_cents: 100 }),
    });

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error_code).toBe("unauthorized");
    expect(body.free_capabilities).toEqual(["dns-lookup", "email-validate"]);
    expect(body.hint).toContain("2 capabilities are free");
    expect(body.self_signup.url).toBe("https://api.strale.io/v1/signup");

    expect(executorSpy).not.toHaveBeenCalled();
    expect(mocks.dbTransactionCalls).toBe(0);
  });
});

// ─── Unexpanded placeholder Authorization header ───────────────────────────
//
// Directory and integration configs ship `Authorization: Bearer
// ${STRALE_API_KEY}`. A caller without a key sent the template as written and
// was refused with "Invalid API key format" before the route could serve a free
// tool or quote an x402 price. Each case below compares the placeholder request
// with the same request carrying no Authorization header.

const PLACEHOLDER_HEADERS = ["Bearer ${STRALE_API_KEY}", "Bearer <your-key>", "Bearer YOUR_API_KEY"];

describe("POST /v1/do — placeholder Authorization reads as no key", () => {
  async function anonymousCall(header: string | undefined, body: Record<string, unknown>) {
    const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" };
    if (header !== undefined) headers.Authorization = header;
    const res = await makeApp().request("/v1/do", { method: "POST", headers, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  }

  it.each(PLACEHOLDER_HEADERS)("serves a free-tier capability anonymously with %j", async (header) => {
    resetFreeTierCache();
    const free = { ...CAPABILITY_FIXTURE, slug: "iban-validate", priceCents: 0, isFreeTier: true };
    mocks.outerSelectQueue.push([{ isFreeTier: true, isActive: true, priceCents: 0, name: free.name, x402Enabled: false, marketplaceEligible: true, visible: true, lifecycleState: "active" }]);
    mockMatchCapability.mockResolvedValue({ capability: free });
    const executorFn = vi.fn(async () => ({ output: { valid: true }, provenance: { source: "test", fetched_at: new Date().toISOString() } }));
    mockGetExecutor.mockReturnValue(executorFn);

    const res = await anonymousCall(header, { capability_slug: "iban-validate", inputs: { iban: "x" } });

    expect(res.status).toBe(200);
    expect(res.body.result.output).toEqual({ valid: true });
    expect(executorFn).toHaveBeenCalledTimes(1);
    expect(vi.mocked(enforceFreeTierAllowance)).toHaveBeenCalled();
    // No key lookup: the users table was never read.
    expect(mocks.recordedSelects.some((r) => r.table === users)).toBe(false);
    expect(mocks.dbTransactionCalls).toBe(0);
    await expectServedAnswerRecorded("iban-validate", { valid: true });
  });

  it.each(PLACEHOLDER_HEADERS)("quotes the same x402 402 as no header for a paid capability with %j", async (header) => {
    const payable = { ...CAPABILITY_FIXTURE, x402Enabled: true, marketplaceEligible: true };
    const body = { task: "do the paid thing", inputs: { value: "x" }, max_price_cents: 100 };
    const run = async (h: string | undefined) => {
      resetFreeTierCache();
      mockMatchCapability.mockResolvedValue({ capability: payable });
      mockGetExecutor.mockReturnValue(vi.fn());
      vi.mocked(isX402Configured).mockReturnValue(true);
      vi.mocked(build402Response).mockReturnValue({ body: { x402Version: 1, error: "Payment required." } } as any);
      return anonymousCall(h, body);
    };
    const none = await run(undefined);
    const placeholder = await run(header);
    expect(none.status).toBe(402);
    expect(placeholder).toEqual(none);
    expect(mocks.dbTransactionCalls).toBe(0);
  });

  it.each(PLACEHOLDER_HEADERS)("answers the same 401 as no header when x402 is off, with %j", async (header) => {
    const body = { task: "do the paid thing", inputs: { value: "x" }, max_price_cents: 100 };
    const freeRows = [{ slug: "dns-lookup", priceCents: 0, description: "d", isActive: true, visible: true, lifecycleState: "active" }];
    const run = async (h: string | undefined) => {
      resetFreeTierCache();
      mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });
      mockGetExecutor.mockReturnValue(vi.fn());
      vi.mocked(isX402Configured).mockReturnValue(false);
      mocks.outerSelectQueue.push(freeRows);
      return anonymousCall(h, body);
    };
    const none = await run(undefined);
    const placeholder = await run(header);
    expect(none.status).toBe(401);
    expect(placeholder).toEqual(none);
  });

  it("still refuses a malformed non-placeholder key", async () => {
    const res = await anonymousCall("Bearer not-a-key", { capability_slug: "iban-validate", inputs: { iban: "x" } });
    expect(res.status).toBe(401);
    expect(res.body.message).toBe("Invalid API key format.");
  });
});

// ─── Never-persisted inputs (password-strength) ─────────────────────────────
//
// password-strength's public description says the password is not stored.
// Before lib/never-persist-inputs.ts that was false three ways: the raw value
// went into transactions.input, an unsalted sha256 of it into the audit
// trail's input_hash, and another into the idempotency fingerprint column.
// These tests drive the real executeSync insert path and search EVERY value
// the route hands the database for the password, while asserting the executor
// still received it.

import { createHash } from "node:crypto";
import { computeIdempotencyFingerprint } from "../lib/idempotency-fingerprint.js";
import { NOT_STORED_MARKER } from "../lib/never-persist-inputs.js";

/** JSON.stringify that survives drizzle's cyclic column/table references. */
function stringifyForSearch(value: unknown): string {
  const seen = new WeakSet<object>();
  return (
    JSON.stringify(value, (_k, v) => {
      if (v && typeof v === "object") {
        if (seen.has(v)) return "[cycle]";
        seen.add(v);
      }
      return v;
    }) ?? ""
  );
}

/** Every Date / Buffer reachable from a bound value (postgres-js bind-shape rule). */
function findUnbindable(value: unknown, path = "$", seen = new WeakSet<object>()): string[] {
  if (value instanceof Date) return [path];
  if (Buffer.isBuffer(value)) return [path];
  if (!value || typeof value !== "object" || seen.has(value)) return [];
  seen.add(value);
  return Object.entries(value).flatMap(([k, v]) => findUnbindable(v, `${path}.${k}`, seen));
}

const PASSWORD_FIXTURE = {
  ...CAPABILITY_FIXTURE,
  id: "22222222-2222-2222-2222-222222222222",
  slug: "password-strength",
  name: "Password Strength",
  priceCents: 2,
  inputSchema: { type: "object", properties: { password: { type: "string" } }, required: ["password"] },
};

// Distinctive so a substring hit is unambiguous.
const SECRET = "Tr0ub4dor&3-never-store-me";

function rawInputHash(input: Record<string, unknown>): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(input)).digest("hex")}`;
}

async function runPasswordStrength(executorFn: ReturnType<typeof vi.fn>) {
  const user = buildUserRow();
  mocks.outerSelectQueue.push([user]); // auth
  mocks.outerSelectQueue.push([]); // idempotency lookup: no prior row
  mockGetExecutor.mockReturnValue(executorFn);
  mockMatchCapability.mockResolvedValue({ capability: PASSWORD_FIXTURE });
  mocks.txRef.current = buildMockTx({
    walletRow: { id: randomUUID(), userId: user.id, balanceCents: 10_000 },
    transactionId: randomUUID(),
  });
  const res = await makeApp().request("/v1/do", {
    method: "POST",
    headers: authHeaders({ "Idempotency-Key": `pw-${randomUUID()}` }),
    body: JSON.stringify({
      capability_slug: "password-strength",
      inputs: { password: SECRET },
      max_price_cents: 100,
    }),
  });
  await flushMicrotasks();
  const tx = mocks.txRef.current as ReturnType<typeof buildMockTx>;
  return { res, tx };
}

function assertNothingPersistedTheSecret(tx: ReturnType<typeof buildMockTx>) {
  const txnInsert = tx.__insertCalls.find((c) => c.table === transactions);
  expect(txnInsert).toBeTruthy();
  const vals = txnInsert!.vals as Record<string, unknown>;

  // The row's input carries the marker, not the password.
  expect(vals.input).toEqual({ password: NOT_STORED_MARKER });

  // The fingerprint is the marker-form fingerprint, not one of the raw value.
  const fingerprintOf = (password: string) =>
    computeIdempotencyFingerprint({
      rail: "capability",
      capabilitySlug: "password-strength",
      inputs: { password },
      dryRun: false,
      requireFresh: false,
    });
  expect(vals.idempotencyFingerprint).toBeTruthy();
  expect(vals.idempotencyFingerprint).not.toBe(fingerprintOf(SECRET));
  expect(vals.idempotencyFingerprint).toBe(fingerprintOf(NOT_STORED_MARKER));

  // Bind-shape rule: nothing in the insert is a Date or Buffer.
  expect(findUnbindable(vals)).toEqual([]);

  // Every write the route made, outer db and tx alike: no password anywhere.
  const everyWrite = [...tx.__insertCalls, ...tx.__updateCalls, ...mocks.outerInserts]
    .map((c) => stringifyForSearch(c.vals))
    .join("\n");
  expect(everyWrite).not.toContain(SECRET);

  // The audit trail's input_hash is of the marker form, never of the raw input.
  const audits = tx.__updateCalls
    .filter((c) => c.table === transactions)
    .map((c) => (c.vals as { auditTrail?: { input_hash?: string } }).auditTrail)
    .filter((a): a is { input_hash?: string } => !!a);
  expect(audits.length).toBeGreaterThan(0);
  for (const audit of audits) {
    expect(audit.input_hash).toBeTruthy();
    expect(audit.input_hash).not.toBe(rawInputHash({ password: SECRET }));
    expect(audit.input_hash).toBe(rawInputHash({ password: NOT_STORED_MARKER }));
  }
}

describe("POST /v1/do — password-strength never persists the password", () => {
  it("success path: executor gets the real password; row, audit hash and fingerprint never do", async () => {
    const executorFn = vi.fn(async () => ({
      output: { score: 80, strength: "strong" },
      provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
    }));
    const { res, tx } = await runPasswordStrength(executorFn);

    expect(res.status).toBe(200);
    expect(executorFn).toHaveBeenCalledWith({ password: SECRET });
    assertNothingPersistedTheSecret(tx);

    // The response's audit block is built from the same helper.
    const body = await res.json();
    expect(stringifyForSearch(body)).not.toContain(SECRET);

    await expectServedAnswerRecorded("password-strength", { score: 80, strength: "strong" });
  });

  it("failure path: the failure audit's input_hash is of the marker form too", async () => {
    const executorFn = vi.fn(async () => {
      throw new Error("mock executor rejected the request");
    });
    const { res, tx } = await runPasswordStrength(executorFn);

    expect(res.status).toBe(500);
    expect(executorFn).toHaveBeenCalledWith({ password: SECRET });
    assertNothingPersistedTheSecret(tx);
  });
});

it("returns exact field advice from a paid executor refusal without billing or changing the code", async () => {
  const { inputRefusal } = await import("../lib/capability-refusal.js");
  const user = buildUserRow();
  mocks.outerSelectQueue.push([user]);
  mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });
  mockGetExecutor.mockReturnValue(async () => { throw inputRefusal("'value' must be 13 digits.", "value", "Send 'value' as 13 digits."); });
  mocks.txRef.current = buildMockTx({ walletRow: { id: randomUUID(), userId: user.id, balanceCents: 10_000 }, transactionId: randomUUID() });
  const response = await makeApp().request("/v1/do", { method: "POST", headers: authHeaders(), body: JSON.stringify({ capability_slug: "test-capability", inputs: { value: "x" }, max_price_cents: 100 }) });
  expect(response.status).toBe(500);
  expect(await response.json()).toMatchObject({ error_code: "execution_failed", details: { field: "value", fix: "Send 'value' as 13 digits.", retryable: false, wallet_balance_cents: 10_000 } });
  const tx = mocks.txRef.current as ReturnType<typeof buildMockTx>;
  expect(tx.__updateCalls.filter(c => c.table === wallets)).toHaveLength(0);
  expect(tx.__insertCalls.filter(c => c.table === walletTransactions)).toHaveLength(0);
});

describe("POST /v1/do — cost bookkeeping cannot affect settlement", () => {
  it.each([false, true])("writes cost only after debit commit; failing cost=%s preserves the paid response", async (failCost) => {
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user]);
    mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });
    mockGetExecutor.mockReturnValue(vi.fn(async () => ({ output: { ok: true }, provenance: { source: "test", fetched_at: "2026-10-27T00:00:00Z" } })));
    const tx = buildMockTx({ walletRow: { id: randomUUID(), userId: user.id, balanceCents: 10_000 }, transactionId: randomUUID() });
    mocks.txRef.current = tx;
    mocks.failCostWrite = failCost;
    const res = await makeApp().request("/v1/do", {
      method: "POST", headers: authHeaders(),
      body: JSON.stringify({ capability_slug: "test-capability", inputs: { value: "hello" }, max_price_cents: 100 }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result).toMatchObject({ price_cents: 5, wallet_balance_cents: 9995 });
    await flushMicrotasks();
    expect(mocks.costEvents).toEqual(["debit-commit", "debit-commit", "cost-write"]);
    expect(tx.__insertCalls.filter((entry: any) => entry.table === walletTransactions)).toHaveLength(1);
  });
});


it.each([false, true])("free-tier: cost failure=%s preserves the response without a wallet debit", async (failCost) => {
  const user = buildUserRow();
  mocks.outerSelectQueue.push([user], [{ balanceCents: 10_000 }]);
  mockMatchCapability.mockResolvedValue({ capability: { ...CAPABILITY_FIXTURE, isFreeTier: true } });
  mockGetExecutor.mockReturnValue(vi.fn(async () => ({ output: { ok: true }, provenance: { source: "test" } })));
  const tx = buildMockTx({ walletRow: null, transactionId: "33333333-3333-3333-3333-333333333333" });
  mocks.txRef.current = tx;
  mocks.failCostWrite = failCost;
  const response = await makeApp().request("/v1/do", {
    method: "POST", headers: authHeaders(),
    body: JSON.stringify({ capability_slug: "test-capability", inputs: { value: "hello" }, max_price_cents: 100 }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    result: { transaction_id: "33333333-3333-3333-3333-333333333333", status: "completed", price_cents: 0, output: { ok: true } },
  });
  await flushMicrotasks();
  // The one transaction takes the free call and records it; the wallet is not touched.
  expect(mocks.costEvents).toEqual(["debit-commit", "cost-write"]);
  expect(mocks.dbTransactionCalls).toBe(1);
  expect(tx.__insertCalls.map((i: { table: unknown }) => i.table)).toEqual([transactions]);
  expect(tx.__updateCalls).toEqual([]);
  await expectServedAnswerRecorded("test-capability", { ok: true });
});

it.each([[true, 0], [false, 5]])("an account without a creation date still gets its answer (free tool %s, price %s)", async (isFreeTier, price) => {
  const user = buildUserRow({ createdAt: undefined });
  mocks.outerSelectQueue.push([user], [{ balanceCents: 10_000 }]);
  mockMatchCapability.mockResolvedValue({ capability: { ...CAPABILITY_FIXTURE, isFreeTier } });
  mockGetExecutor.mockReturnValue(vi.fn(async () => ({ output: { ok: true }, provenance: { source: "test", fetched_at: "2026-10-27T00:00:00Z" } })));
  mocks.txRef.current = buildMockTx({ walletRow: isFreeTier ? null : { id: randomUUID(), userId: user.id, balanceCents: 10_000 }, transactionId: randomUUID() });
  const response = await makeApp().request("/v1/do", {
    method: "POST", headers: authHeaders(),
    body: JSON.stringify({ capability_slug: "test-capability", inputs: { value: "hello" }, max_price_cents: 100 }),
  });
  expect(response.status).toBe(200);
  expect((await response.json()).result).toMatchObject({ status: "completed", price_cents: price });
  await flushMicrotasks();
});

describe("POST /v1/do: inputs that do not match the tool's schema say nothing about the tool", () => {
  const TAX_ID = {
    ...CAPABILITY_FIXTURE, slug: "tax-id-validate", name: "Tax ID Validation",
    inputSchema: { type: "object", required: ["tax_id"], properties: { tax_id: { type: "string" }, country_code: { type: "string" } } },
  };
  /** The real tool: pure pattern matching, so nothing leaves the process. */
  let taxIdValidate: (input: Record<string, unknown>) => Promise<unknown>;
  beforeAll(async () => {
    const { registerCapability } = await import("../capabilities/index.js");
    await import("../capabilities/tax-id-validate.js");
    taxIdValidate = vi.mocked(registerCapability).mock.calls.find(([name]) => name === "tax-id-validate")![1] as typeof taxIdValidate;
  });

  let lastAnswer: unknown;
  let storedFailures: Array<Record<string, unknown>> = [];
  async function callOn(rail: string, taxId: unknown) {
    const anonymous = rail === "free, no key";
    resetFreeTierCache();
    const capability = { ...TAX_ID, isFreeTier: rail !== "wallet", priceCents: anonymous ? 0 : 5 };
    mockMatchCapability.mockResolvedValue({ capability });
    if (anonymous) {
      mocks.outerSelectQueue.push([{ isFreeTier: true, isActive: true, priceCents: 0, name: capability.name, x402Enabled: false, marketplaceEligible: true, visible: true, lifecycleState: "active" }]);
    } else {
      const user = buildUserRow();
      mocks.outerSelectQueue.push([user], [{ balanceCents: 10_000 }]);
      mocks.txRef.current = buildMockTx({ walletRow: { id: randomUUID(), userId: user.id, balanceCents: 10_000 }, transactionId: randomUUID() });
    }
    const res = await makeApp().request("/v1/do", {
      method: "POST",
      headers: anonymous ? { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" } : authHeaders(),
      body: JSON.stringify({ capability_slug: "tax-id-validate", inputs: { tax_id: taxId }, ...(anonymous ? {} : { max_price_cents: 100 }) }),
    });
    lastAnswer = await res.clone().json();
    storedFailures = [...mocks.outerUpdates, ...(anonymous ? [] : (mocks.txRef.current as ReturnType<typeof buildMockTx>).__updateCalls)]
      .filter((w) => w.table === transactions).map((w) => w.vals as Record<string, unknown>).filter((v) => v.status === "failed");
    await flushMicrotasks();
    const { recordFailure } = await import("../lib/circuit-breaker.js");
    const { triggerOnFailure } = await import("../lib/event-triggers.js");
    return {
      status: res.status,
      breakerFailures: vi.mocked(recordFailure).mock.calls.length,
      testRuns: vi.mocked(triggerOnFailure).mock.calls.length,
      facts: mocks.outerInserts.filter((i) => i.table === capabilityInvocations).map((i) => (i.vals as { countsAgainstCapability: boolean }).countsAgainstCapability),
    };
  }

  describe.each(["wallet", "free, with a key", "free, no key"])("%s", (rail) => {
    it("the call runs and fails, and nothing counts against the tool", async () => {
      const executor = vi.fn(taxIdValidate);
      mockGetExecutor.mockReturnValue(executor as never);
      expect(await callOn(rail, 123)).toEqual({ status: 500, breakerFailures: 0, testRuns: 0, facts: [false] });
      expect(executor).toHaveBeenCalledTimes(1); // attribution only: not refused
    });

    it("an internal failure on inputs that match the schema still counts", async () => {
      mockGetExecutor.mockReturnValue(async () => { throw new TypeError("Cannot read properties of undefined (reading 'rows')"); });
      expect(await callOn(rail, "SE556703748501")).toEqual({ status: 500, breakerFailures: 1, testRuns: 1, facts: [true] });
    });

    it("the failed call is one log line: the tool and a category, not the input or the error text", async () => {
      const { log } = await import("../lib/log.js");
      const warn = vi.spyOn(log, "warn");
      try {
        mockGetExecutor.mockReturnValue(async () => { throw new Error("The register timed out for SE556703748501."); });
        expect((await callOn(rail, "SE556703748501")).status).toBe(500);
        const lines = warn.mock.calls.filter(([line]) => (line as { label?: string }).label === "execution-failed");
        expect(lines).toEqual([[{
          label: "execution-failed", slug: "tax-id-validate", category: "timeout", http_status: 500, duration_ms: expect.any(Number), charged: false,
          rail: { wallet: "do_wallet", "free, with a key": "do_free_account", "free, no key": "do_free_tier" }[rail],
        }, "a tool execution failed"]]);
        expect(JSON.stringify(lines)).not.toMatch(/SE556703748501|register/);
      } finally { warn.mockRestore(); }
    });

    it("is logged also when the failure cannot be written to the database", async () => {
      const { log } = await import("../lib/log.js");
      const warn = vi.spyOn(log, "warn");
      mocks.failFailureWrite = true;
      try {
        mockGetExecutor.mockReturnValue(async () => { throw new Error("The register timed out."); });
        expect((await callOn(rail, "SE556703748501")).status).toBe(500);
        expect(warn.mock.calls.filter(([line]) => (line as { label?: string }).label === "execution-failed")).toHaveLength(1);
      } finally { warn.mockRestore(); mocks.failFailureWrite = false; }
    });

    it.each([[true, false], [false, true]])("the answer says whether a new attempt can work (final %s)", async (final, retryable) => {
      const { UpstreamUnavailableError } = await import("../lib/upstream-result.js");
      mockGetExecutor.mockReturnValue(async () => { throw new UpstreamUnavailableError("the register", "HTTP 503", { retryable: false, final }); });
      expect((await callOn(rail, "SE556703748501")).status).toBe(500);
      expect(lastAnswer).toMatchObject({ error_code: "execution_failed", details: { retryable, next_step: expect.any(String) } });
      // The row keeps the no, so a call read back later says the same.
      expect(storedFailures).toHaveLength(1);
      const kept = storedFailures[0]!.auditTrail as { retryable?: boolean; next_step?: string };
      const { next_step } = (lastAnswer as { details: { next_step: string } }).details;
      expect([kept.retryable, kept.next_step]).toEqual(final ? [false, next_step] : [undefined, undefined]);
    });

    it.each([
      ["a page that answers 400", "website example.com", "URL returned HTTP 400, a client error status, so there was no page to read.", false],
      ["silent nameservers", "DNS lookup", "the domain's own nameservers gave no answer (ETIMEOUT). This says nothing about which records the domain has; retry later.", true],
    ])("the caller's own site, with no word on whether it is final: %s", async (_name, source, detail, retryable) => {
      const { UpstreamUnavailableError } = await import("../lib/upstream-result.js");
      mockGetExecutor.mockReturnValue(async () => { throw new UpstreamUnavailableError(source, detail, { retryable, targetFault: true }); });
      expect((await callOn(rail, "SE556703748501")).status).toBe(500);
      expect(lastAnswer).toMatchObject({ details: { retryable } });
    });
  });
});

// H4: exercise the real route + wallet/reservation primitives. The DB boundary
// serializes transaction callbacks and evaluates the persisted open holds.
// This does not substitute for the Postgres integration lane's row-lock proof.
describe("H4 sync money path", () => {
  function setup(balance = 5, cap: number | null = null) {
    const user = buildUserRow({ maxSpendPerHourCents: cap });
    const tx = buildMockTx({ walletRow: { id: randomUUID(), userId: user.id, balanceCents: balance }, transactionId: randomUUID() });
    mocks.txRef.current = tx;
    mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });
    const app = makeApp();
    const call = (extra: Record<string, unknown> = {}, key?: string) => {
      mocks.outerSelectQueue.push([user]);
      if (key) mocks.outerSelectQueue.push([]);
      if (cap) mocks.outerSelectQueue.push([{ total: "0" }]);
      return app.request("/v1/do", { method: "POST", headers: authHeaders(key ? { "Idempotency-Key": key } : {}),
        body: JSON.stringify({ capability_slug: "test-capability", inputs: { value: "hello" }, max_price_cents: 100, ...extra }) });
    };
    return { tx, call };
  }
  const output = () => ({ output: { ok: true }, provenance: { source: "test", fetched_at: new Date().toISOString() } });
  it("commits a hold before running the executor with no transaction/connection held; captures once with scalar raw binds", async () => {
    const { tx, call } = setup();
    let activeAtExecutor: number | undefined;
    mockGetExecutor.mockReturnValue(async () => {
      activeAtExecutor = mocks.activeTransactions;
      expect(mocks.activeTransactions).toBe(0);
      expect(mocks.costEvents).toEqual(["debit-commit"]);
      expect(tx.__reservationRows).toMatchObject([{ state: "reserved", mode: "hold", amountCents: 5 }]);
      expect(tx.__insertCalls.filter(c => c.table === walletTransactions)).toHaveLength(0);
      return output();
    });
    const response = await call();
    expect(activeAtExecutor).toBe(0);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ result: { wallet_balance_cents: 0 } });
    expect(tx.__reservationRows[0].state).toBe("captured");
    expect(tx.__insertCalls.filter(c => c.table === walletTransactions)).toHaveLength(1);
    expect(tx.execute).toHaveBeenCalled(); // every raw query was checked in execute
  });
  it("records one answer check and one breaker success for a served call", async () => {
    const { call } = setup();
    mockGetExecutor.mockReturnValue(async () => output());
    expect((await call()).status).toBe(200);
    await expectServedAnswerRecorded("test-capability", { ok: true });
  });
  it("rejects a concurrent over-commit while the first executor is still running", async () => {
    const { tx, call } = setup();
    let finish!: () => void;
    const gate = new Promise<void>(r => { finish = r; });
    const executor = vi.fn(async () => { await gate; return output(); });
    mockGetExecutor.mockReturnValue(executor);
    const first = call();
    try {
      await vi.waitFor(() => expect(executor).toHaveBeenCalledTimes(1));
      const second = await Promise.race([call(), new Promise<Response>((_, reject) => setTimeout(() => reject(new Error("second request blocked behind vendor")), 250))]);
      expect(second.status).toBe(402);
      expect(await second.json()).toMatchObject({ error_code: "insufficient_balance" });
      expect(tx.__reservationRows).toHaveLength(1);
    } finally { finish(); await first; }
    expect(executor).toHaveBeenCalledTimes(1);
  });
  it("counts an open sync reservation against the user hourly cap", async () => {
    const { call } = setup(10, 5);
    let finish!: () => void;
    const gate = new Promise<void>(r => { finish = r; });
    const executor = vi.fn(async () => { await gate; return output(); });
    mockGetExecutor.mockReturnValue(executor);
    const first = call();
    try {
      await vi.waitFor(() => expect(executor).toHaveBeenCalledTimes(1));
      const second = await Promise.race([call(), new Promise<Response>((_, reject) => setTimeout(() => reject(new Error("cap request blocked behind vendor")), 250))]);
      expect(second.status).toBe(429);
      expect(await second.json()).toMatchObject({ error_code: "spend_cap_exceeded", details: { spent_cents: 5 } });
    } finally { finish(); await first; }
    expect(executor).toHaveBeenCalledTimes(1);
  });
  it("releases a failed hold without a debit or refund", async () => {
    const { tx, call } = setup();
    mockGetExecutor.mockReturnValue(async () => { throw new Error("executor failed"); });
    expect((await call()).status).toBe(500);
    expect(tx.__reservationRows).toMatchObject([{ state: "released" }]);
    expect(tx.__insertCalls.filter(c => c.table === walletTransactions)).toHaveLength(0);
  });
  it("clamps timeout_seconds 0.01 to 5 seconds at the same H5 deadline and ignores late success", async () => {
    vi.useFakeTimers();
    const { withCallCost, currentCallCost } = await import("../lib/call-cost.js");
    const { log } = await import("../lib/log.js");
    const warn = vi.spyOn(log, "warn");
    const { tx, call } = setup();
    let finish!: (value: any) => void;
    const executor = vi.fn(() => {
      expect(currentCallCost()?.deadline).toBe(Date.now() + 5000);
      return new Promise(r => { finish = r; });
    });
    mockGetExecutor.mockReturnValue(executor);
    try {
      let settled = false;
      const pending = withCallCost(() => call({ timeout_seconds: 0.01 }), 1).then(response => { settled = true; return response; });
      for (let i = 0; i < 200 && executor.mock.calls.length === 0; i++) await Promise.resolve();
      expect(executor).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(4999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(settled, "the HTTP timeout response must settle at its deadline").toBe(true);
      const response = await pending;
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ error_code: "timeout_exceeded", details: { retryable: true, fix: expect.any(String), wallet_balance_cents: 5 } });
      expect(tx.__reservationRows[0].state).toBe("released");
      expect(warn.mock.calls.map(([line]) => line)).toContainEqual({ label: "execution-failed", rail: "do_wallet", slug: "test-capability", category: "timeout", http_status: 503, duration_ms: 5000, charged: false });
      const { recordFailure } = await import("../lib/circuit-breaker.js");
      const { triggerOnFailure } = await import("../lib/event-triggers.js");
      expect(recordFailure).not.toHaveBeenCalled();
      expect(triggerOnFailure).not.toHaveBeenCalled();
      const writes = tx.__updateCalls.length;
      finish(output());
      await vi.advanceTimersByTimeAsync(1);
      expect(tx.__updateCalls).toHaveLength(writes);
      expect(tx.__transactionRows).toHaveLength(1);
      expect(tx.__transactionRows[0].status).toBe("failed");
      expect(tx.__insertCalls.filter(c => c.table === walletTransactions)).toHaveLength(0);
    } finally { finish?.(output()); vi.useRealTimers(); warn.mockRestore(); }
  });
  it("normalizes an executor rejection at the deadline before the watchdog fires, without penalizing health", async () => {
    vi.useFakeTimers();
    const { tx, call } = setup();
    const executor = vi.fn(() => new Promise((_resolve, reject) => {
      setTimeout(() => reject(new Error("SDK request timeout")), 5000);
    }));
    mockGetExecutor.mockReturnValue(executor);
    try {
      let settled = false;
      const pending = call({ timeout_seconds: 0.01 }).then(response => { settled = true; return response; });
      for (let i = 0; i < 200 && executor.mock.calls.length === 0; i++) await Promise.resolve();
      expect(executor).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5000);
      expect(settled, "deadline rejection must settle the HTTP response immediately").toBe(true);
      const response = await pending;
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ error_code: "timeout_exceeded" });
      expect(tx.__reservationRows[0].state).toBe("released");
      expect(tx.__insertCalls.filter(c => c.table === walletTransactions)).toHaveLength(0);
      const { recordFailure } = await import("../lib/circuit-breaker.js");
      const { triggerOnFailure } = await import("../lib/event-triggers.js");
      expect(recordFailure).not.toHaveBeenCalled();
      expect(triggerOnFailure).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it.each([{ solutionSlug: "legacy-solution" }, { deletedAt: new Date() }])("rejects an excluded legacy idempotency row without replaying its output (%j)", async excluded => {
    const { tx, call } = setup();
    tx.__transactionRows.push({ id: "excluded-row", idempotencyKey: "old-key", idempotencyFingerprint: null,
      status: "completed", output: { secret: "old output" }, ...excluded });
    const executor = vi.fn(async () => output()); mockGetExecutor.mockReturnValue(executor);
    const response = await call({}, "old-key");
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error_code: "idempotency_key_reused" });
    expect(executor).not.toHaveBeenCalled();
    expect(tx.__reservationRows).toHaveLength(0);
  });
  it("a concurrent same-key retry returns retryable 409 without a second executor, before checking available funds", async () => {
    const { call } = setup();
    let finish!: () => void;
    const gate = new Promise<void>(r => { finish = r; });
    const executor = vi.fn(async () => { await gate; return output(); });
    mockGetExecutor.mockReturnValue(executor);
    const first = call({}, "one-work-item");
    try {
      await vi.waitFor(() => expect(executor).toHaveBeenCalledTimes(1));
      const second = await Promise.race([call({}, "one-work-item"), new Promise<Response>((_, reject) => setTimeout(() => reject(new Error("retry blocked behind vendor")), 250))]);
      expect(second.status).toBe(409);
      expect(await second.json()).toMatchObject({ error_code: "request_in_progress", details: { retryable: true, retry_after_seconds: 2, transaction_id: expect.any(String), fix: expect.stringContaining("same Idempotency-Key") } });
    } finally { finish(); await first; }
    expect(executor).toHaveBeenCalledTimes(1);
  });
  it("rejects mismatched concurrent key reuse", async () => {
    const { call } = setup(10);
    mockGetExecutor.mockReturnValue(async () => output());
    expect((await call({}, "one-key")).status).toBe(200);
    const response = await call({ inputs: { value: "different" } }, "one-key");
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error_code: "idempotency_key_reused" });
  });
});

it.each(["hold", "debit"])("H4 reconciler releases a stale %s reservation with accurate money wording", async mode => {
  const { DEFAULT_RESERVATION_TTL_MS } = await import("../lib/wallet-reservations.js");
  expect(DEFAULT_RESERVATION_TTL_MS).toBeGreaterThan(60_000);
  const tx = buildMockTx({ walletRow: { id: "wallet", balanceCents: 5 }, transactionId: "transaction" });
  mocks.txRef.current = tx;
  tx.__reservationRows.push({ id: "hold", walletId: "wallet", userId: "user", amountCents: 5, mode, state: "reserved", transactionId: "transaction", deadlineAt: new Date(Date.now() - 1) });
  tx.__transactionRows.push({ id: "transaction", status: "executing", complianceHashState: "deferred" });
  const { runReservationReconcilerOnce } = await import("../jobs/reservation-reconciler.js");
  const summary = await runReservationReconcilerOnce();
  expect(summary).toMatchObject({ examined: 1, released: 1, failed: 0 });
  expect(tx.__reservationRows[0].state).toBe("released");
  expect(tx.__transactionRows[0]).toMatchObject({ status: "failed", complianceHashState: "pending" });
  expect(tx.__transactionRows[0].error).toContain(mode === "hold" ? "released automatically" : "refunded automatically");
  expect(tx.__insertCalls.filter(c => c.table === walletTransactions)).toHaveLength(mode === "hold" ? 0 : 1);
});


describe("H6 dispatch schema validation before reservation", () => {
  it.each(["enforce", "report"])("%s handles a type mismatch before any wallet hold", async mode => {
    vi.stubEnv("INPUT_VALIDATION_MODE", mode);
    const { log } = await import("../lib/log.js");
    const warn = vi.spyOn(log, "warn");
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user]);
    const executor = vi.fn(async () => ({ output: { ok: true }, provenance: { source: "test", fetched_at: new Date().toISOString() } }));
    mockGetExecutor.mockReturnValue(executor);
    mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });
    const tx = buildMockTx({ walletRow: { id: randomUUID(), userId: user.id, balanceCents: 10000 }, transactionId: randomUUID() });
    mocks.txRef.current = tx;
    try {
      const res = await makeApp().request("/v1/do", { method: "POST", headers: authHeaders(),
        body: JSON.stringify({ capability_slug: "test-capability", inputs: { value: 81726354 }, max_price_cents: 100 }) });
      expect(res.status).toBe(mode === "enforce" ? 400 : 200);
      if (mode === "enforce") {
        expect(await res.json()).toMatchObject({ error_code: "invalid_input", details: { fix: expect.any(String), paths: ["/value"] } });
        expect(executor).not.toHaveBeenCalled();
        expect(mocks.dbTransactionCalls).toBe(0);
        expect(tx.__reservationRows).toEqual([]);
      } else expect(executor).toHaveBeenCalledWith({ value: 81726354 });
      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ label: "input-schema-mismatch", slug: "test-capability", rail: "wallet", paths: ["/value"] }), expect.any(String));
      expect(JSON.stringify(warn.mock.calls)).not.toContain("81726354");
    } finally { warn.mockRestore(); vi.unstubAllEnvs(); }
  });
});

it.each([{ type: "foo" }, { $ref: "round2-do-missing" }, { type: "string", pattern: "[" }, { type: "object", properties: { a: { type: "string" } }, required: "a" }, []])("Round 2 malformed schema %j executes twice in report and refuses before hold in enforce", async schema => {
  const { log } = await import("../lib/log.js");
  const warn = vi.spyOn(log, "warn");
  const executor = vi.fn(async () => ({ output: { ok: true }, provenance: { source: "test", fetched_at: new Date().toISOString() } }));
  mockGetExecutor.mockReturnValue(executor);
  mockMatchCapability.mockResolvedValue({ capability: { ...CAPABILITY_FIXTURE, inputSchema: schema } });
  try {
    for (const mode of ["report", "report", "enforce"]) {
      vi.stubEnv("INPUT_VALIDATION_MODE", mode);
      const user = buildUserRow();
      mocks.outerSelectQueue.push([user]);
      const tx = buildMockTx({ walletRow: { id: randomUUID(), userId: user.id, balanceCents: 10000 }, transactionId: randomUUID() });
      mocks.txRef.current = tx;
      const before = mocks.dbTransactionCalls;
      const res = await makeApp().request("/v1/do", { method: "POST", headers: authHeaders(), body: JSON.stringify({ capability_slug: "test-capability", inputs: { value: "ok" }, max_price_cents: 100 }) });
      expect(res.status).toBe(mode === "enforce" ? 503 : 200);
      if (mode === "enforce") {
        expect(await res.json()).toMatchObject({ error_code: "capability_unavailable", details: { fix: expect.any(String) } });
        expect(mocks.dbTransactionCalls).toBe(before);
        expect(tx.__reservationRows).toEqual([]);
      }
    }
    expect(executor).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls.filter(([ctx]) => ctx.label === "input-schema-compile-failed")).toHaveLength(1);
  } finally { warn.mockRestore(); vi.unstubAllEnvs(); }
});

it("Round 2 a 10000-item bad array executes in report with bounded logged paths", async () => {
  vi.stubEnv("INPUT_VALIDATION_MODE", "report");
  const { log } = await import("../lib/log.js");
  const warn = vi.spyOn(log, "warn");
  const user = buildUserRow();
  mocks.outerSelectQueue.push([user]);
  const executor = vi.fn(async () => ({ output: { ok: true }, provenance: { source: "test", fetched_at: new Date().toISOString() } }));
  mockGetExecutor.mockReturnValue(executor);
  mockMatchCapability.mockResolvedValue({ capability: { ...CAPABILITY_FIXTURE, inputSchema: { type: "object", properties: { value: { type: "array", items: { type: "integer" } } } } } });
  mocks.txRef.current = buildMockTx({ walletRow: { id: randomUUID(), userId: user.id, balanceCents: 10000 }, transactionId: randomUUID() });
  try {
    const res = await makeApp().request("/v1/do", { method: "POST", headers: authHeaders(), body: JSON.stringify({ capability_slug: "test-capability", inputs: { value: Array(10000).fill("bad") }, max_price_cents: 100 }) });
    expect(res.status).toBe(200);
    expect(executor).toHaveBeenCalledOnce();
    const warning = warn.mock.calls.find(([ctx]) => ctx.label === "input-schema-mismatch");
    expect(warning).toBeDefined();
    const paths = warning![0].paths as string[];
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.length).toBeLessThanOrEqual(20);
  } finally { warn.mockRestore(); vi.unstubAllEnvs(); }
});

describe("POST /v1/do — a declared `task` input (Google round-2 report 01)", () => {
  it("executes when the capability's schema declares `task`", async () => {
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user]);
    const executor = vi.fn(async () => ({ output: { ok: true }, provenance: { source: "test", fetched_at: new Date().toISOString() } }));
    mockGetExecutor.mockReturnValue(executor);
    mockMatchCapability.mockResolvedValue({ capability: { ...CAPABILITY_FIXTURE, inputSchema: { type: "object", properties: { task: { type: "string" }, cvr: { type: "string" } }, anyOf: [{ required: ["cvr"] }, { required: ["task"] }] } } });
    mocks.txRef.current = buildMockTx({ walletRow: { id: randomUUID(), userId: user.id, balanceCents: 10000 }, transactionId: randomUUID() });
    const res = await makeApp().request("/v1/do", { method: "POST", headers: authHeaders(), body: JSON.stringify({ capability_slug: "test-capability", inputs: { task: "Novo Nordisk" }, max_price_cents: 100 }) });
    expect(res.status).toBe(200);
    expect(executor).toHaveBeenCalledWith({ task: "Novo Nordisk" });
  });

  it("still refuses an undeclared envelope key without executing", async () => {
    const user = buildUserRow();
    mocks.outerSelectQueue.push([user]);
    const executor = vi.fn();
    mockGetExecutor.mockReturnValue(executor);
    mockMatchCapability.mockResolvedValue({ capability: CAPABILITY_FIXTURE });
    const res = await makeApp().request("/v1/do", { method: "POST", headers: authHeaders(), body: JSON.stringify({ capability_slug: "test-capability", inputs: { task: "test-capability" }, max_price_cents: 100 }) });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error_code: "invalid_request", details: { confused_keys: ["task"] } });
    expect(executor).not.toHaveBeenCalled();
  });
});

// Review 2026-12-22 (finding B): every MCP entry point posts /v1/do without
// timeout_seconds, so a tool that needs longer than 30 s gets its own default.
describe("POST /v1/do — per-tool default timeout_seconds", () => {
  async function budgetFor(slug: string, extra: Record<string, unknown>): Promise<number | undefined> {
    vi.useFakeTimers();
    vi.stubEnv("COBALT_API_KEY", "offline-test-placeholder");
    try {
      const { withCallCost, currentCallCost } = await import("../lib/call-cost.js");
      const user = buildUserRow();
      mocks.txRef.current = buildMockTx({ walletRow: { id: randomUUID(), userId: user.id, balanceCents: 10000 }, transactionId: randomUUID() });
      mockMatchCapability.mockResolvedValue({ capability: { ...CAPABILITY_FIXTURE, slug } });
      let budget: number | undefined;
      mockGetExecutor.mockReturnValue(async () => {
        const deadline = currentCallCost()?.deadline;
        budget = deadline === undefined ? undefined : deadline - Date.now();
        return { output: { ok: true }, provenance: { source: "test", fetched_at: new Date().toISOString() } };
      });
      mocks.outerSelectQueue.push([user]);
      const response = await withCallCost(() => makeApp().request("/v1/do", {
        method: "POST", headers: authHeaders(),
        body: JSON.stringify({ inputs: { value: "hello" }, max_price_cents: 1000, ...extra }),
      }), 1);
      expect(response.status).toBe(200);
      return budget;
    } finally { vi.unstubAllEnvs(); vi.useRealTimers(); }
  }

  it("gives us-company-data-cobalt 60 s when the caller sends no timeout_seconds", async () => {
    expect(await budgetFor("us-company-data-cobalt", { capability_slug: "us-company-data-cobalt" })).toBe(60_000);
  });

  it("applies the tool's default to a task-routed call once the capability is known", async () => {
    expect(await budgetFor("us-company-data-cobalt", { task: "look up a US company" })).toBe(60_000);
  });

  it("keeps the 30 s default for every other tool", async () => {
    expect(await budgetFor("test-capability", { capability_slug: "test-capability" })).toBe(30_000);
  });

  it("lets an explicit timeout_seconds win, clamped as before", async () => {
    expect(await budgetFor("us-company-data-cobalt", { capability_slug: "us-company-data-cobalt", timeout_seconds: 20 })).toBe(20_000);
    expect(await budgetFor("us-company-data-cobalt", { capability_slug: "us-company-data-cobalt", timeout_seconds: 300 })).toBe(60_000);
    expect(await budgetFor("test-capability", { capability_slug: "test-capability", timeout_seconds: 45 })).toBe(45_000);
  });
});

// Fourth review 2026-12-22 (N2): on an x402-paid POST /v1/do the deadline was
// set when the request was parsed, so payment verification ate into it, and
// executeFreeTier never restarted it. A caller sending timeout_seconds 40 to
// us-company-data-cobalt (minimum 40) could then be refused. The budget now
// restarts right before the executor, as the wallet path's does.
describe("POST /v1/do — x402-paid: payment verification does not eat the call budget", () => {
  async function budgetAfterSlowVerification(verifyMs: number, extra: Record<string, unknown>): Promise<{ status: number; budget: number | undefined }> {
    vi.useFakeTimers();
    vi.stubEnv("COBALT_API_KEY", "offline-test-placeholder");
    try {
      resetFreeTierCache();
      const { withCallCost, currentCallCost } = await import("../lib/call-cost.js");
      const slug = "us-company-data-cobalt";
      const payable = { ...CAPABILITY_FIXTURE, slug, priceCents: 250, x402Enabled: true, marketplaceEligible: true };
      // The early auth gate's lookup by slug.
      mocks.outerSelectQueue.push([{ isFreeTier: false, isActive: true, priceCents: 250, name: "US company data", x402Enabled: true, marketplaceEligible: true, visible: true, lifecycleState: "active" }]);
      mockMatchCapability.mockResolvedValue({ capability: payable });
      vi.mocked(isX402Configured).mockReturnValue(true);
      vi.mocked(extractPaymentHeader).mockReturnValue("signed-payment-placeholder");
      vi.mocked(verifyX402PaymentOnly).mockImplementation(async () => {
        vi.advanceTimersByTime(verifyMs); // the facilitator round trip
        return { valid: true, verified: { payload: {}, requirements: {} } } as any;
      });
      let budget: number | undefined;
      const executor = vi.fn(async () => {
        const deadline = currentCallCost()?.deadline;
        budget = deadline === undefined ? undefined : deadline - Date.now();
        return { output: { found: false }, provenance: { source: "test", fetched_at: new Date().toISOString() } };
      });
      mockGetExecutor.mockReturnValue(executor);
      const response = await withCallCost(() => makeApp().request("/v1/do", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ capability_slug: slug, inputs: { company_name: "Acme Roofing LLC", state: "TX" }, max_price_cents: 1000, ...extra }),
      }), 1);
      expect(executor).toHaveBeenCalledTimes(1);
      return { status: response.status, budget };
    } finally { vi.unstubAllEnvs(); vi.useRealTimers(); }
  }

  it("timeout_seconds 40 gives the executor its 40 s after a 5 s payment verification", async () => {
    expect((await budgetAfterSlowVerification(5_000, { timeout_seconds: 40 })).budget).toBe(40_000);
  });

  it("with no timeout_seconds, the tool's own 60 s default restarts too", async () => {
    expect((await budgetAfterSlowVerification(5_000, {})).budget).toBe(60_000);
  });

  it("verification is bounded at 10 s, and a timed-out verification is answered as a failed one: 402, nothing run", async () => {
    vi.stubEnv("COBALT_API_KEY", "offline-test-placeholder");
    try {
      resetFreeTierCache();
      const slug = "us-company-data-cobalt";
      mocks.outerSelectQueue.push([{ isFreeTier: false, isActive: true, priceCents: 250, name: "US company data", x402Enabled: true, marketplaceEligible: true, visible: true, lifecycleState: "active" }]);
      mockMatchCapability.mockResolvedValue({ capability: { ...CAPABILITY_FIXTURE, slug, priceCents: 250, x402Enabled: true, marketplaceEligible: true } });
      vi.mocked(isX402Configured).mockReturnValue(true);
      vi.mocked(extractPaymentHeader).mockReturnValue("signed-payment-placeholder");
      // What verifyX402PaymentOnly returns when the bound fires (x402-verify-timeout.test.ts).
      vi.mocked(verifyX402PaymentOnly).mockResolvedValue({ valid: false, timedOut: true, error: "facilitator verify timed out after 10000ms" });
      const executor = vi.fn();
      mockGetExecutor.mockReturnValue(executor);
      const response = await makeApp().request("/v1/do", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ capability_slug: slug, inputs: { company_name: "Acme Roofing LLC", state: "TX" }, max_price_cents: 1000 }),
      });
      expect(vi.mocked(verifyX402PaymentOnly)).toHaveBeenCalledWith("signed-payment-placeholder", 250, undefined, undefined, { timeoutMs: 10_000 });
      expect(response.status).toBe(402);
      expect(await response.json()).toMatchObject({
        error_code: "payment_failed",
        message: "facilitator verify timed out after 10000ms",
        // Nothing was consumed, so the same request can be sent again (round three F5).
        details: { retryable: true },
      });
      expect(executor).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });

  it("control: a facilitator decline stays retryable: false", async () => {
    vi.stubEnv("COBALT_API_KEY", "offline-test-placeholder");
    try {
      resetFreeTierCache();
      const slug = "us-company-data-cobalt";
      mocks.outerSelectQueue.push([{ isFreeTier: false, isActive: true, priceCents: 250, name: "US company data", x402Enabled: true, marketplaceEligible: true, visible: true, lifecycleState: "active" }]);
      mockMatchCapability.mockResolvedValue({ capability: { ...CAPABILITY_FIXTURE, slug, priceCents: 250, x402Enabled: true, marketplaceEligible: true } });
      vi.mocked(isX402Configured).mockReturnValue(true);
      vi.mocked(extractPaymentHeader).mockReturnValue("signed-payment-placeholder");
      vi.mocked(verifyX402PaymentOnly).mockResolvedValue({ valid: false, error: "insufficient_funds" });
      const executor = vi.fn();
      mockGetExecutor.mockReturnValue(executor);
      const response = await makeApp().request("/v1/do", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ capability_slug: slug, inputs: { company_name: "Acme Roofing LLC", state: "TX" }, max_price_cents: 1000 }),
      });
      expect(response.status).toBe(402);
      expect(await response.json()).toMatchObject({ error_code: "payment_failed", message: "insufficient_funds", details: { retryable: false } });
      expect(executor).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });
});
