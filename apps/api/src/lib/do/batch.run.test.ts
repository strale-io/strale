/**
 * How a batch runs its items: how many at once, and when it stops starting
 * more. The database, the breaker and the receipt are stand-ins; the money side
 * is covered against real Postgres in routes/do.batch.integration.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db/index.js", () => ({ getDb: () => ({}) }));
vi.mock("../circuit-breaker.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../circuit-breaker.js")>()),
  checkCircuitBreaker: async () => ({ allowed: true }),
}));
vi.mock("../wallet-reservations.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../wallet-reservations.js")>()),
  linkTransaction: async () => true, capture: async () => true, release: async () => true,
}));
vi.mock("../wallet-service.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../wallet-service.js")>()), lockWalletForUser: async () => {},
}));
vi.mock("../receipt/settle.js", () => ({ settleExecutionReceipt: async () => {} }));
vi.mock("../persist-call-cost.js", () => ({ persistCallCost: () => {} }));
vi.mock("../invocation-facts.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../invocation-facts.js")>()), recordAnonymousInvocation: async () => {},
}));
vi.mock("../answer-health.js", () => ({ recordServedAnswer: () => {}, recordFailedCall: () => false }));
vi.mock("../quality-capture.js", () => ({ recordQuality: () => {} }));

import { MAX_PER_CALLER } from "../../capabilities/lib/lighthouse/engine.js";
import { BATCH_CONCURRENCY, BATCH_MAX_ITEMS, BATCH_TIME_BUDGET_MS, batchLimits, runBatch } from "./batch.js";

const chain: any = { set: () => chain, values: () => chain, where: () => chain, then: (resolve: any) => Promise.resolve([]).then(resolve) };
const tx = { execute: async () => [], insert: () => chain, update: () => chain };
const db = { ...tx, transaction: (run: (t: typeof tx) => unknown) => run(tx) };

let atOnce = 0;
let most = 0;
const run = (slug: string, items: number, over: { itemMs?: number; timeBudgetMs?: number } = {}) =>
  runBatch({
    c: { get: () => undefined }, db, user: { id: "u" },
    capability: { id: "c", slug, name: slug, priceCents: 5, transparencyTag: "algorithmic", capabilityType: "deterministic", dataSource: null },
    executor: async () => {
      most = Math.max(most, ++atOnce);
      await new Promise((resolve) => setTimeout(resolve, over.itemMs ?? 20));
      atOnce--;
      return { output: { ok: true }, provenance: { source: "test", fetched_at: "" } };
    },
    outputSchema: {}, itemTimeoutMs: 50_000, batchId: "b",
    inputs: Array.from({ length: items }, () => ({})), reservationIds: Array.from({ length: items }, (_, i) => `r${i}`),
    timeBudgetMs: over.timeBudgetMs,
  } as unknown as Parameters<typeof runBatch>[0]);

beforeEach(() => { atOnce = 0; most = 0; });

describe("page-speed-test in a batch", () => {
  it("never has more running than one caller may, so none is refused as busy for that", async () => {
    const results = await run("page-speed-test", 6);
    expect(results.map((r) => r.status)).toEqual(Array(6).fill("completed"));
    expect(most).toBe(MAX_PER_CALLER);
  });

  it("an item that can no longer have its whole time is not started, instead of failing", async () => {
    const results = await run("page-speed-test", 4, { itemMs: 200, timeBudgetMs: 40_100 });
    expect(results.map((r) => r.status)).toEqual(["completed", "completed", "completed", "not_run"]);
    expect(results[3]!.price_cents).toBe(0);
  });

  it.each([[50, 6], [40, 6], [60, 3], [39, 0]])("with %i seconds an item, a batch takes %i", (seconds, items) => {
    const limits = batchLimits("page-speed-test", seconds * 1000);
    expect(limits.maxItems).toBe(items);
    // Every one of them still has the tool's least time when its turn comes, however slow the ones before.
    const rounds = items / limits.concurrency;
    if (items > 0) expect(BATCH_TIME_BUDGET_MS - (rounds - 1) * seconds * 1000).toBeGreaterThanOrEqual(limits.minStartMs);
  });
});

it("any other tool runs as before", async () => {
  expect(batchLimits("vat-validate", 30_000)).toEqual({ concurrency: BATCH_CONCURRENCY, minStartMs: 5_000, maxItems: BATCH_MAX_ITEMS });
  await run("vat-validate", 12);
  expect(most).toBe(BATCH_CONCURRENCY);
});
