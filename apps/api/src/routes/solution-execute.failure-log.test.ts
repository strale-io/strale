/**
 * POST /v1/solutions/:slug/execute writes the same `execution-failed` line as
 * the other ways to run a tool: once per run that gave the caller nothing, with
 * the tool and a category, and never the input or the error text.
 */
import { Hono } from "hono";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ execute: vi.fn(), logWarn: vi.fn(), failUpdate: false, updates: [] as any[] }));

vi.mock("../db/index.js", () => {
  const update = () => ({ set: (values: unknown) => ({ where: async () => { state.updates.push(values); if (state.failUpdate) throw new Error("connection to the database was lost"); } }) });
  const tx = {
    execute: async () => [], update,
    select: () => ({ from: () => ({ where: () => ({ for: async () => [{ id: "wallet", balanceCents: 1000 }] }) }) }),
    insert: () => ({ values: () => Object.assign(Promise.resolve([]), { returning: async () => [{ id: "33333333-3333-3333-3333-333333333333" }] }) }),
  };
  return { getDb: () => ({
    ...tx, transaction: async (run: (t: typeof tx) => unknown) => run(tx),
    select: () => ({ from: () => ({ where: () => {
      const rows = [{ id: "solution", slug: "test-solution", name: "Test", priceCents: 50, isActive: true, transparencyTag: "algorithmic", inputSchema: null }];
      return Object.assign(Promise.resolve(rows), { limit: async () => rows });
    } }) }),
  }) };
});
vi.mock("../lib/middleware.js", () => ({
  authMiddleware: async (c: any, next: () => Promise<void>) => {
    c.set("user", { id: "user", maxSpendPerHourCents: null });
    c.set("log", { info: vi.fn(), error: vi.fn() });
    await next();
  },
}));
vi.mock("../lib/rate-limit.js", () => ({ rateLimitByKey: () => async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock("./do.js", () => ({ spendCapWouldExceed: vi.fn() }));
vi.mock("../lib/api-keys.js", () => ({ keyCapError: vi.fn().mockResolvedValue(null) }));
vi.mock("../lib/wallet-reservations.js", () => ({
  reserve: async () => ({ id: "reservation", balanceAfter: 950 }), capture: vi.fn(async () => true), release: vi.fn(async () => true),
}));
vi.mock("../lib/receipt/settle.js", () => ({ settleExecutionReceipt: vi.fn() }));
vi.mock("../lib/solution-executor.js", () => ({ executeSolution: state.execute, stepsThatRan: () => [] }));
vi.mock("../lib/log.js", () => ({ logError: vi.fn(), logWarn: state.logWarn }));

import { stepFailure } from "../lib/solution-step-failure.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { solutionExecuteRoute } from "./solution-execute.js";

const run = async () => {
  const response = await new Hono().route("/v1/solutions", solutionExecuteRoute).request("/v1/solutions/test-solution/execute", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ inputs: { org_number: "SE556703748501" } }),
  });
  return { status: response.status, body: await response.json() };
};
const lines = () => state.logWarn.mock.calls.filter(([label]) => label === "execution-failed").map(([, , fields]) => fields);
const line = (over: Record<string, unknown>) => ({ rail: "solution_execute", slug: "test-solution", duration_ms: expect.any(Number), charged: false, ...over });
const reason = "The register timed out for SE556703748501.";

beforeEach(() => { vi.clearAllMocks(); state.failUpdate = false; state.updates = []; });

it.each([false, true])("a bundle that breaks: one line, also when the database refuses the failure (%s)", async (failUpdate) => {
  state.failUpdate = failUpdate;
  state.execute.mockRejectedValue(new Error(reason));
  expect((await run()).status).toBe(500);
  expect(lines()).toEqual([line({ category: "timeout", http_status: 500 })]);
  expect(JSON.stringify(state.logWarn.mock.calls)).not.toMatch(/SE556703748501|register timed/);
});

it("a run in which no step answered names the failed steps", async () => {
  state.execute.mockResolvedValue({ steps: { "vat-validate": { error: reason } }, errors: [`vat-validate: ${reason}`], failures: [stepFailure("vat-validate", new Error(reason))], step_count: 1, stepTimings: [], basis: {} });
  const { status, body } = await run();
  expect(body.result).toMatchObject({ status: "failed", price_cents: 0 });
  expect(lines()).toEqual([line({ category: "timeout", http_status: status, failed_steps: ["vat-validate"] })]);
});

it("a run in which no step answered and that could not be stored is one line, not two", async () => {
  state.failUpdate = true;
  state.execute.mockResolvedValue({ steps: { "vat-validate": { error: reason } }, errors: [`vat-validate: ${reason}`], failures: [stepFailure("vat-validate", new Error(reason))], step_count: 1, stepTimings: [], basis: {} });
  expect((await run()).body.error_code).toBe("transaction_finalization_failed");
  expect(lines()).toEqual([line({ category: "timeout", http_status: expect.any(Number), failed_steps: ["vat-validate"] })]);
});

it("a bundle without steps is a failed run", async () => {
  state.execute.mockResolvedValue(null);
  expect((await run()).status).toBe(503);
  expect(lines()).toEqual([line({ category: expect.any(String), http_status: 503 })]);
});

it("a run that answered writes no line", async () => {
  state.execute.mockResolvedValue({ steps: { "vat-validate": { valid: true } }, errors: [], failures: [], step_count: 1, stepTimings: [], basis: {} });
  expect((await run()).body.result).toMatchObject({ status: "completed", price_cents: 50 });
  expect(lines()).toEqual([]);
});

it("a run that answered but could not be stored is a failed run", async () => {
  state.failUpdate = true;
  state.execute.mockResolvedValue({ steps: { "vat-validate": { valid: true } }, errors: [], failures: [], step_count: 1, stepTimings: [], basis: {} });
  const { status, body } = await run();
  expect([status, body.error_code]).toEqual([500, "transaction_finalization_failed"]);
  expect(lines()).toEqual([line({ category: expect.any(String), http_status: 500 })]);
});

const gated = (failed?: string) => ({
  steps: { "vat-validate": { valid: false }, "company-data": { skipped: true, reason: "Not run" } }, errors: [], failures: [], step_count: 2, stepTimings: [], basis: {},
  gated: { capabilitySlug: "vat-validate", field: "valid", observed: false, reason: "The VAT number is not valid.", ...(failed ? { failed } : {}) },
});

it("a gate that answered and stopped the run is no failure; a gate that failed is", async () => {
  state.execute.mockResolvedValue(gated());
  expect((await run()).body.result).toMatchObject({ price_cents: 0, gated: { stopped_at: "vat-validate" } });
  expect(lines()).toEqual([]);
  state.execute.mockResolvedValue(gated("timeout"));
  await run();
  expect(lines()).toHaveLength(1);
});

it("a stopped run that could not be stored is one line", async () => {
  state.failUpdate = true;
  state.execute.mockResolvedValue(gated());
  expect((await run()).status).toBe(500);
  expect(lines()).toEqual([line({ category: expect.any(String), http_status: 500 })]);
});

it("the answer and the stored run both say that a new attempt will not work when the tool said so", async () => {
  state.execute.mockRejectedValue(new UpstreamUnavailableError("the register", "HTTP 401.", { final: true }));
  const { body } = await run();
  expect(body).toMatchObject({ error_code: "execution_failed", details: { retryable: false, next_step: expect.stringMatching(/not caused by your input/) } });
  expect(state.updates.at(-1).auditTrail).toMatchObject({ retryable: false, next_step: body.details.next_step });
});
