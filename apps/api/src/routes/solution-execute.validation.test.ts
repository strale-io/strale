/**
 * Google round-2 report 07: the wallet solution rail must refuse bad inputs
 * and a nonsense max_price_cents with a 400, before any reservation or charge,
 * the way the x402 solution route and /v1/do already do.
 */
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  reserve: vi.fn(), execute: vi.fn(), transactions: 0,
  schema: null as Record<string, unknown> | null,
}));

vi.mock("../db/index.js", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: () => ({
      limit: async () => [{ id: "solution", slug: "test-solution", name: "Test", priceCents: 50, isActive: true, transparencyTag: "algorithmic", inputSchema: state.schema }],
    }) }) }),
    transaction: async () => { state.transactions++; throw new Error("no transaction expected in these tests"); },
  }),
}));
vi.mock("../lib/middleware.js", () => ({
  authMiddleware: async (c: any, next: () => Promise<void>) => {
    c.set("user", { id: "user", maxSpendPerHourCents: null });
    c.set("log", { info: vi.fn(), error: vi.fn() });
    await next();
  },
}));
vi.mock("../lib/rate-limit.js", () => ({ rateLimitByKey: () => async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock("./do.js", () => ({ spendCapWouldExceed: vi.fn() }));
vi.mock("../lib/wallet-service.js", () => ({ readWalletSnapshot: async () => ({ balanceCents: 200, heldCents: 0, availableCents: 200 }) }));
vi.mock("../lib/wallet-reservations.js", () => ({ reserve: state.reserve, capture: vi.fn(), release: vi.fn() }));
vi.mock("../lib/solution-executor.js", () => ({ executeSolution: state.execute, stepsThatRan: () => [] }));
vi.mock("../lib/log.js", () => ({ logError: vi.fn(), logWarn: vi.fn() }));

import { solutionExecuteRoute } from "./solution-execute.js";

const app = () => new Hono().route("/v1/solutions", solutionExecuteRoute);
const post = (body: unknown) =>
  app().request("/v1/solutions/test-solution/execute", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });

beforeEach(() => {
  state.reserve.mockReset(); state.execute.mockReset(); state.transactions = 0;
  state.schema = {
    type: "object",
    properties: { org_number: { type: "string" }, company_name: { type: "string" } },
    anyOf: [{ required: ["org_number"] }, { required: ["company_name"] }],
  };
});

function expectNothingCharged() {
  expect(state.transactions).toBe(0);
  expect(state.reserve).not.toHaveBeenCalled();
  expect(state.execute).not.toHaveBeenCalled();
}

describe("POST /v1/solutions/:slug/execute input validation", () => {
  it("refuses inputs that satisfy none of the schema's alternatives, with no charge", async () => {
    const res = await post({ inputs: { unrelated: "x" } });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error_code: "invalid_request", details: { charged: false, any_of: expect.any(Array) } });
    expectNothingCharged();
  });

  it("refuses a missing required field, with no charge", async () => {
    state.schema = { type: "object", properties: { org_number: { type: "string" } }, required: ["org_number"] };
    const res = await post({ inputs: {} });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error_code: "invalid_request", details: { required_fields: ["org_number"] } });
    expectNothingCharged();
  });

  it("lets valid inputs through to the wallet step", async () => {
    const res = await post({ inputs: { org_number: "5560000000" } });
    // The DB mock refuses to open a transaction: reaching it proves validation passed.
    expect(state.transactions).toBe(1);
    expect(res.status).not.toBe(400);
  });
});

describe("POST /v1/solutions/:slug/execute dry_run and misspelt fields", () => {
  const inputs = { org_number: "5560000000" };

  // Ignored before: the bundle ran and was charged.
  it("dry_run: true gives the price and runs nothing", async () => {
    const res = await post({ inputs, dry_run: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ dry_run: true, would_execute: "test-solution", price_cents: 50 });
    expectNothingCharged();
  });

  it.each([["dry_run", "true"], ["dryRun", true], ["maxPriceCents", 10], ["max_price", 10]])("refuses %s=%j before anything runs", async (field, value) => {
    const res = await post({ inputs, [field]: value });
    expect(res.status).toBe(400);
    expect((await res.json() as any).message).toContain(field.startsWith("max") ? "max_price_cents" : "dry_run");
    expectNothingCharged();
  });

  it("dry_run: false or null, and other unknown fields, run the bundle as before", async () => {
    for (const extra of [{ dry_run: false }, { dry_run: null }, { dryRun: false }, { min_sqs: 50 }]) await post({ inputs, ...extra });
    expect(state.transactions).toBe(4);
  });
});

describe("POST /v1/solutions/:slug/execute max_price_cents", () => {
  it.each([0, -5, "100", true, {}])("refuses max_price_cents=%j with 400 invalid_request", async (value) => {
    const res = await post({ inputs: { org_number: "5560000000" }, max_price_cents: value });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error_code: "invalid_request" });
    expectNothingCharged();
  });

  it("refuses a non-finite max_price_cents (1e999 parses to Infinity)", async () => {
    const res = await app().request("/v1/solutions/test-solution/execute", {
      method: "POST", headers: { "content-type": "application/json" },
      body: '{"inputs":{"org_number":"5560000000"},"max_price_cents":1e999}',
    });
    expect(res.status).toBe(400);
    expectNothingCharged();
  });

  it("an omitted max_price_cents stays optional", async () => {
    await post({ inputs: { org_number: "5560000000" } });
    expect(state.transactions).toBe(1);
  });
});
