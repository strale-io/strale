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
import { log } from "../log.js";
import { UpstreamUnavailableError, targetUnavailable } from "../upstream-result.js";
import { BATCH_CONCURRENCY, BATCH_MAX_ITEMS, BATCH_TIME_BUDGET_MS, batchLimits, loadBatchResults, runBatch } from "./batch.js";

const chain: any = { set: () => chain, values: () => chain, where: () => chain, then: (resolve: any) => Promise.resolve([]).then(resolve) };
const tx = { execute: async () => [], insert: () => chain, update: () => chain };
const db = { ...tx, transaction: (run: (t: typeof tx) => unknown) => run(tx) };

let atOnce = 0;
let most = 0;
const run = (slug: string, items: number, over: { itemMs?: number; timeBudgetMs?: number; failure?: Error; database?: unknown } = {}) =>
  runBatch({
    c: { get: () => undefined }, db: over.database ?? db, user: { id: "u" },
    capability: { id: "c", slug, name: slug, priceCents: 5, transparencyTag: "algorithmic", capabilityType: "deterministic", dataSource: null },
    executor: async () => {
      most = Math.max(most, ++atOnce);
      await new Promise((resolve) => setTimeout(resolve, over.itemMs ?? 20));
      atOnce--;
      if (over.failure) throw over.failure;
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

it("a failed item is one log line: the tool and a category, without the error text", async () => {
  const warn = vi.spyOn(log, "warn");
  try {
    const [item] = await run("vat-validate", 1, { failure: new Error("The register timed out for SE556703748501.") });
    expect(item).toMatchObject({ status: "failed", price_cents: 0 });
    const lines = warn.mock.calls.filter(([line]) => (line as { label?: string }).label === "execution-failed");
    expect(lines).toEqual([[{ label: "execution-failed", rail: "do_batch", slug: "vat-validate", category: "timeout", http_status: null, duration_ms: expect.any(Number), charged: false }, "a tool execution failed"]]);
  } finally { warn.mockRestore(); }
});

it("a failed item is logged also when the failure cannot be written to the database", async () => {
  const warn = vi.spyOn(log, "warn");
  let failed = false;
  const database = { ...db, transaction: (go: (t: typeof tx) => unknown) => { if (failed) throw new Error("connection to the database was lost"); return db.transaction(go); } };
  try {
    await run("vat-validate", 1, { database, failure: Object.defineProperty(new Error(), "message", { get: () => { failed = true; return "The register timed out."; } }) });
    expect(failed).toBe(true);
    expect(warn.mock.calls.filter(([line]) => (line as { label?: string }).label === "execution-failed")).toHaveLength(1);
  } finally { warn.mockRestore(); }
});

it.each([
  ["the register timed out", new UpstreamUnavailableError("the register", "timeout; retry shortly."), { retryable: true }],
  ["our key is refused", new UpstreamUnavailableError("the register", "HTTP 401.", { final: true }), { retryable: false, next_step: expect.stringMatching(/not caused by your input/) }],
  ["the input is wrong", new Error("'iban' is required."), { retryable: false }],
  ["the caller's page answers 400", targetUnavailable("website example.com", 400), { retryable: false }],
  ["the caller's nameservers are silent", new UpstreamUnavailableError("DNS lookup", "the domain's own nameservers gave no answer (ETIMEOUT). This says nothing about which records the domain has; retry later.", { targetFault: true }), { retryable: true }],
])("an item says whether it can work later, and so does the same batch asked for again: %s", async (_name, failure, error) => {
  const writes: any[] = [];
  const keeping = { ...tx, update: () => ({ set: (values: unknown) => { writes.push(values); return chain; } }) };
  const database = { ...keeping, transaction: (go: (t: typeof tx) => unknown) => go(keeping) };
  const [item] = await run("vat-validate", 1, { failure, database });
  expect(item).toMatchObject({ status: "failed", price_cents: 0, error });

  // The row as it was written, read back the way a replay does.
  const row = { ...writes.find((w) => w.status === "failed"), id: "t", input: {}, inputSchema: null };
  const hold = { id: "r0", state: "released", transactionId: "t", terminalReason: "batch item execution failed" };
  const answers = [[hold], [row]];
  const from: any = { leftJoin: () => from, where: async () => answers.shift() };
  const replayed = await loadBatchResults({ select: () => ({ from: () => from }) } as never, { itemReservationIds: ["r0"], unitPriceCents: 5 } as never);
  expect(replayed![0]!.error!.retryable).toBe(error.retryable);
});
