/**
 * POST /v1/do budget when an x402 payment is attached.
 *
 * Defect (Google x402-conformance report, verified on main 2026-12-22): an
 * anonymous caller with a valid, verified x402 payment who omitted
 * `max_price_cents` was refused with 402 `budget_exceeded`, because the
 * anonymous budget falls back to 0 and the verified payment was never taken
 * as the budget. Every x402 client that follows the 402 challenge and sends
 * only the payment (no Strale-specific body field) hit this.
 *
 * The fix: the verified payment covers the capability's price, so that price
 * is the budget when the caller sent none. An explicit `max_price_cents` still
 * wins and still refuses a higher price. The wallet path is unchanged.
 *
 * Matching is mocked with the real budget rule from lib/matching.ts (a paid
 * capability whose price exceeds the budget is `budgetExceeded`), so the test
 * exercises the route's choice of budget, not matching's SQL.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const state = vi.hoisted(() => ({ selectQueue: [] as unknown[][] }));

vi.mock("../db/index.js", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => {
          const rows = state.selectQueue.shift() ?? [];
          return Object.assign(Promise.resolve(rows), { limit: async (n: number) => rows.slice(0, n) });
        },
      }),
    }),
    insert: () => ({ values: () => Object.assign(Promise.resolve([]), { returning: async () => [] }) }),
  }),
}));

// Auth stand-in: `x-test-user` makes the request authenticated (wallet path).
vi.mock("../lib/middleware.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/middleware.js")>(),
  optionalAuthIpLimitedUnlessKeyed: () => async (c: any, next: () => Promise<void>) => {
    if (c.req.header("x-test-user")) c.set("user", { id: "user-1", maxSpendPerHourCents: null });
    return next();
  },
}));
vi.mock("../lib/rate-limit.js", () => ({
  rateLimitByKey: () => async (_c: unknown, next: () => Promise<void>) => next(),
}));

vi.mock("../lib/matching.js", () => ({
  matchCapability: vi.fn(async (req: { maxPriceCents: number }) => {
    const cap = CAPABILITY;
    if (!cap.isFreeTier && cap.priceCents > req.maxPriceCents) return { capability: cap, budgetExceeded: true };
    return { capability: cap };
  }),
}));

vi.mock("../lib/x402-gateway.js", () => ({
  isX402Configured: vi.fn(() => true),
  extractPaymentHeader: vi.fn((h: Headers) => h.get("x-payment")),
  verifyX402PaymentOnly: vi.fn(async () => ({ valid: true, verified: { handle: "verified" } })),
  hashPaymentHeader: vi.fn(() => "payment-hash"),
  build402Response: vi.fn(() => ({ body: { x402Version: 2 } })),
  settleX402Payment: vi.fn(),
}));

// Execution itself is out of scope: stand-ins that answer which rail ran.
vi.mock("../lib/do/dispatch.js", () => ({
  executeFreeTier: vi.fn(async ({ c }: any) => c.json({ rail: "x402" }, 200)),
  executeSync: vi.fn(async ({ c }: any) => c.json({ rail: "wallet" }, 200)),
  executeAsync: vi.fn(async ({ c }: any) => c.json({ rail: "async" }, 202)),
  executeFreeTierAuthenticated: vi.fn(async ({ c }: any) => c.json({ rail: "free-auth" }, 200)),
}));

vi.mock("../capabilities/index.js", () => ({
  getExecutor: vi.fn(() => async () => ({ output: {}, provenance: { source: "t", fetched_at: "now" } })),
}));
vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../capabilities/guarded-executor.js")>(),
  assertGuardedAllow: vi.fn(async () => undefined),
}));
vi.mock("../lib/circuit-breaker.js", () => ({ checkCircuitBreaker: vi.fn(async () => ({ allowed: true })) }));
vi.mock("../lib/progressive-unlock.js", () => ({ isUnlocked: vi.fn(() => false) }));
vi.mock("../lib/quality-aggregation.js", () => ({ getCapabilityQuality: vi.fn(async () => ({ p95ResponseTimeMs: null })) }));

const CAPABILITY = {
  id: "11111111-1111-1111-1111-111111111111",
  slug: "test-capability",
  name: "Test Capability",
  priceCents: 5,
  isActive: true,
  isFreeTier: false,
  visible: true,
  lifecycleState: "active",
  x402Enabled: true,
  marketplaceEligible: true,
  capabilityType: "deterministic",
  transparencyTag: "algorithmic",
  dataSource: "Test Source",
  freshnessCategory: "live-fetch",
  avgLatencyMs: 200,
  processesPersonalData: false,
  outputSchema: { type: "object", properties: {} },
  inputSchema: { type: "object", properties: { value: { type: "string" } }, required: [] },
};

import { doRoute } from "./do.js";
import { matchCapability } from "../lib/matching.js";
import { executeFreeTier, executeSync } from "../lib/do/dispatch.js";
import { settleX402Payment, verifyX402PaymentOnly } from "../lib/x402-gateway.js";

function call(body: Record<string, unknown>, headers: Record<string, string> = {}) {
  const app = new Hono();
  app.route("/v1", doRoute);
  return app.request("/v1/do", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.selectQueue = [];
});

describe("POST /v1/do — x402 payment without max_price_cents", () => {
  it("runs the call with the verified payment as the budget instead of refusing budget_exceeded", async () => {
    // The anonymous early-gate lookup by slug.
    state.selectQueue.push([CAPABILITY]);
    const res = await call(
      { capability_slug: CAPABILITY.slug, inputs: { value: "x" } },
      { "x-payment": "signed-payment" },
    );
    const body = await res.json();
    expect(body.error_code).not.toBe("budget_exceeded");
    expect(res.status).toBe(200);
    expect(body).toEqual({ rail: "x402" });
    expect(vi.mocked(verifyX402PaymentOnly)).toHaveBeenCalledWith("signed-payment", CAPABILITY.priceCents, undefined, undefined, { timeoutMs: 10_000 });
    expect(vi.mocked(matchCapability)).toHaveBeenCalledWith(expect.objectContaining({ maxPriceCents: CAPABILITY.priceCents }));
    expect(vi.mocked(executeFreeTier)).toHaveBeenCalledTimes(1);
  });

  it("control: an explicit max_price_cents below the price is still refused, and nothing is settled", async () => {
    state.selectQueue.push([CAPABILITY]);
    const res = await call(
      { capability_slug: CAPABILITY.slug, inputs: { value: "x" }, max_price_cents: CAPABILITY.priceCents - 1 },
      { "x-payment": "signed-payment" },
    );
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.error_code).toBe("budget_exceeded");
    expect(body.details.max_price_cents).toBe(CAPABILITY.priceCents - 1);
    expect(vi.mocked(executeFreeTier)).not.toHaveBeenCalled();
    expect(vi.mocked(settleX402Payment)).not.toHaveBeenCalled();
  });

  it("control: an explicit max_price_cents at or above the price runs as before", async () => {
    state.selectQueue.push([CAPABILITY]);
    const res = await call(
      { capability_slug: CAPABILITY.slug, inputs: { value: "x" }, max_price_cents: 50 },
      { "x-payment": "signed-payment" },
    );
    expect(res.status).toBe(200);
    expect(vi.mocked(matchCapability)).toHaveBeenCalledWith(expect.objectContaining({ maxPriceCents: 50 }));
  });

  it("control: an anonymous call with no payment is still quoted a 402 challenge, not run", async () => {
    state.selectQueue.push([CAPABILITY]);
    const res = await call({ capability_slug: CAPABILITY.slug, inputs: { value: "x" } });
    expect(res.status).toBe(402);
    expect(vi.mocked(matchCapability)).not.toHaveBeenCalled();
    expect(vi.mocked(executeFreeTier)).not.toHaveBeenCalled();
  });

  it("control: the wallet path without max_price_cents is unchanged (400, required)", async () => {
    const res = await call({ capability_slug: CAPABILITY.slug, inputs: { value: "x" } }, { "x-test-user": "1" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error_code).toBe("invalid_request");
    expect(body.message).toMatch(/max_price_cents/);
    expect(vi.mocked(executeSync)).not.toHaveBeenCalled();
    expect(vi.mocked(verifyX402PaymentOnly)).not.toHaveBeenCalled();
  });
});
