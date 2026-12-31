/**
 * POST /x402/:slug gives a tool with a per-call budget ONE deadline for the
 * whole paid call, retries included (lib/do/timeout.ts x402CallBudgetMs).
 *
 * Fourth review 2026-12-22 (N3): the wiring, `setCostDeadline(x402CallBudgetMs(slug))`
 * once before `runAsCaller(executeWithTransientRetry(...))`, was only checked
 * by source order (us-company-data-cobalt.test.ts). This drives the real
 * route with a mocked payment, database and executor, and reads the deadline
 * each attempt sees: the retry must see the same deadline as the first
 * attempt, so it gets only what that attempt left, never a fresh 55 s.
 *
 * No paid API is called: the executor is a stub, and payment verification,
 * the claim and the settlement are mocks.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SLUG = "us-company-data-cobalt";

const state = vi.hoisted(() => ({
  capRows: [] as Record<string, unknown>[],
  liveRows: [] as Record<string, unknown>[],
}));

function chain(rows: unknown[]) {
  const thenable = Promise.resolve(rows) as unknown as Record<string, unknown>;
  for (const k of ["where", "from", "limit", "orderBy", "innerJoin", "leftJoin"]) thenable[k] = () => chain(rows);
  return thenable;
}

vi.mock("../db/index.js", () => ({
  getDb: () => ({
    execute: () => Promise.resolve([]),
    // The catalogue refresh selects outputSchema; the per-call eligibility
    // read selects lifecycleState without it; solutions select neither.
    select: (shape?: Record<string, unknown>) => {
      const has = (k: string) => !!shape && Object.prototype.hasOwnProperty.call(shape, k);
      return chain(has("outputSchema") ? state.capRows : has("lifecycleState") ? state.liveRows : []);
    },
    insert: () => ({
      values: () => {
        const p: any = Promise.resolve([]);
        p.returning = async () => [{ id: "33333333-3333-3333-3333-333333333333" }];
        p.onConflictDoNothing = () => p;
        return p;
      },
    }),
    update: () => ({
      set: () => ({
        where: () => {
          const p: any = Promise.resolve([]);
          p.returning = async () => [{ id: "44444444-4444-4444-4444-444444444444" }];
          return p;
        },
      }),
    }),
  }),
}));

vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isX402Configured: vi.fn(() => true),
  extractPaymentHeader: vi.fn(() => "signed-payment-placeholder"),
  verifyX402PaymentOnly: vi.fn(async () => ({ valid: true, verified: { payload: {}, requirements: {} } })),
  extractPayerAddress: vi.fn(() => null),
}));
vi.mock("../lib/x402-payment-claims.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  claimX402Payment: vi.fn(async () => "44444444-4444-4444-4444-444444444444"),
  findCachedX402Response: vi.fn(async () => null),
  beginX402Execution: vi.fn(async () => undefined),
  releaseX402Claim: vi.fn(async () => undefined),
  x402PaymentBoundElsewhere: vi.fn(() => false),
}));
vi.mock("../lib/x402-settle.js", () => ({
  settleX402Execution: vi.fn(async () => ({ valid: true, settlementId: "0xsettlement-placeholder" })),
}));
vi.mock("../capabilities/index.js", () => ({
  getExecutor: vi.fn(),
  registerCapability: vi.fn(),
  getDirectExecutor: vi.fn(),
  getRegisteredCount: vi.fn(() => 0),
}));
vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assertGuardedAllow: vi.fn(async () => undefined),
}));
vi.mock("../lib/invocation-facts.js", () => ({ recordPaidInvocation: vi.fn(async () => undefined) }));
vi.mock("../lib/receipt/settle.js", () => ({ settleExecutionReceipt: vi.fn(async () => undefined) }));
vi.mock("../lib/persist-call-cost.js", () => ({ persistCallCost: vi.fn(async () => undefined) }));

const { withCallCost, currentCallCost } = await import("../lib/call-cost.js");
const { getExecutor } = await import("../capabilities/index.js");
const { __resetX402CacheForTests, x402GatewayV2 } = await import("./x402-gateway-v2.js");

const INPUT_SCHEMA = {
  type: "object",
  required: ["state"],
  properties: { company_name: { type: "string" }, company_id: { type: "string" }, state: { type: "string" } },
};

beforeEach(() => {
  __resetX402CacheForTests();
  vi.stubEnv("COBALT_API_KEY", "offline-test-placeholder");
  state.capRows = [{
    id: "cap-cobalt", slug: SLUG, name: "US company data", description: "US Secretary of State lookup.",
    x402Method: "POST", inputSchema: INPUT_SCHEMA, outputSchema: { type: "object", properties: {} },
    priceCents: 250, transparencyTag: "algorithmic", capabilityType: "live", dataSource: "Cobalt Intelligence",
    dataClassification: null, processesPersonalData: false, personalDataCategories: [], isFreeTier: false,
  }];
  state.liveRows = [{ isActive: true, x402Enabled: true, marketplaceEligible: true, visible: true, lifecycleState: "active" }];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Each attempt's view of the call deadline: the deadline itself, and what was left of it. */
type Seen = { deadline: number | undefined; remaining: number | undefined };

async function paidCall(firstAttemptMs: number, slug = SLUG) {
  let clock = Date.now();
  const start = clock;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  const seen: Seen[] = [];
  let attempt = 0;
  vi.mocked(getExecutor).mockReturnValue((async () => {
    const deadline = currentCallCost()?.deadline;
    seen.push({ deadline, remaining: deadline === undefined ? undefined : deadline - clock });
    if (attempt++ === 0) {
      clock += firstAttemptMs;
      throw new Error("Cobalt is rate-limiting requests (HTTP 429); retry shortly. You were not charged.");
    }
    return {
      output: { found: false, company_name: "Acme Roofing LLC", state: "TX", alternatives: [] },
      provenance: { source: "cobaltintelligence.com", fetched_at: new Date(clock).toISOString() },
    };
  }) as never);
  const res = await withCallCost(
    () => x402GatewayV2.request(`/${slug}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ company_name: "Acme Roofing LLC", state: "TX" }),
    }),
    1.08,
  );
  return { res, seen, start };
}

describe("POST /x402/:slug — one deadline per paid call, not per attempt (fourth review N3)", () => {
  it("the retry sees the first attempt's deadline: 55 s from the start, minus what the first attempt used", async () => {
    const { res, seen, start } = await paidCall(2_000);
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(2);
    expect(seen[0].deadline).toBe(start + 55_000);
    expect(seen[0].remaining).toBe(55_000);
    // The same deadline, not a fresh one set for the retry.
    expect(seen[1].deadline).toBe(seen[0].deadline);
    expect(seen[1].remaining).toBe(55_000 - 2_000);
  });

  it("hong-kong-company-data: the retry stays within the same 30 s", async () => {
    state.capRows = [{ ...state.capRows[0], id: "cap-hk", slug: "hong-kong-company-data", inputSchema: { type: "object", properties: { company_name: { type: "string" } } } }];
    const { res, seen, start } = await paidCall(2_000, "hong-kong-company-data");
    expect(res.status).toBe(200);
    expect(seen.map((s) => s.deadline)).toEqual([start + 30_000, start + 30_000]);
  });

  it("a slug with no per-call budget gets no deadline on this rail", async () => {
    state.capRows = [{ ...state.capRows[0], id: "cap-other", slug: "email-validate" }];
    let deadline: number | undefined | null = null;
    vi.mocked(getExecutor).mockReturnValue((async () => {
      deadline = currentCallCost()?.deadline;
      return { output: { valid: true }, provenance: { source: "test", fetched_at: new Date().toISOString() } };
    }) as never);
    const res = await withCallCost(
      () => x402GatewayV2.request("/email-validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ state: "x" }),
      }),
      1.08,
    );
    expect(res.status).toBe(200);
    expect(deadline).toBeUndefined();
  });
});
