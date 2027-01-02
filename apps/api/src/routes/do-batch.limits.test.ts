/**
 * What POST /v1/do/batch decides before it holds any money: each item's time,
 * and whether the batch can fit. Everything after that is a stand-in here; the
 * money side runs against real Postgres in do.batch.integration.test.ts.
 */
import { beforeEach, expect, it, vi } from "vitest";
import { Hono } from "hono";

const { reserveMock, runMock, unitsMock } = vi.hoisted(() => ({ reserveMock: vi.fn(), runMock: vi.fn(), unitsMock: vi.fn() }));
vi.mock("../lib/middleware.js", () => ({
  authMiddleware: async (c: any, next: () => Promise<void>) => { c.set("user", { id: "u" }); await next(); },
}));
vi.mock("../db/index.js", () => ({ getDb: () => ({}) }));
vi.mock("../lib/matching.js", () => ({
  matchCapability: async ({ capabilitySlug: slug }: { capabilitySlug: string }) => ({
    capability: { id: "c", slug, priceCents: 5, isFreeTier: false, avgLatencyMs: 8_000, inputSchema: {}, outputSchema: {}, lifecycleState: "active" },
  }),
}));
vi.mock("../capabilities/index.js", () => ({ getExecutor: () => async () => ({}) }));
vi.mock("../capabilities/guarded-executor.js", () => ({ assertGuardedAllow: async () => {} }));
vi.mock("../lib/dependency-manifest.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/dependency-manifest.js")>()), hasMissingRequiredCredential: () => false,
}));
vi.mock("../lib/circuit-breaker.js", () => ({ checkCircuitBreaker: async () => ({ allowed: true }) }));
vi.mock("../lib/rate-limit.js", () => ({ consumeKeyUnits: unitsMock }));
vi.mock("../lib/do/dispatch.js", () => ({ setCreditsHeaders: () => {} }));
vi.mock("../lib/wallet-service.js", () => ({ readBalance: async () => 100, readWalletSnapshot: async () => null }));
vi.mock("../lib/do/batch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/do/batch.js")>()),
  validateBatchItem: () => null, reserveBatch: reserveMock, runBatch: runMock,
}));

import { doBatchRoute } from "./do-batch.js";
import type { AppEnv } from "../types.js";

const app = new Hono<AppEnv>().route("/v1", doBatchRoute);
async function post(slug: string, items: number, more: Record<string, unknown> = {}) {
  const inputs = Array.from({ length: items }, () => ({ url: "https://example.com" }));
  const response = await app.request("/v1/do/batch", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ capability_slug: slug, inputs, max_total_price_cents: 10_000, ...more }),
  });
  return { status: response.status, body: await response.json() as any };
}
const itemSeconds = () => (runMock.mock.calls.at(-1)![0] as { itemTimeoutMs: number }).itemTimeoutMs / 1000;

beforeEach(() => {
  unitsMock.mockReset();
  reserveMock.mockReset().mockResolvedValue({ kind: "reserved", batchId: "b", reservationIds: [] });
  runMock.mockReset().mockResolvedValue([]);
});

it("an item without timeout_seconds gets the tool's own default, as on POST /v1/do", async () => {
  // The three tools with a longer default.
  for (const [slug, seconds] of [["vat-validate", 30], ["page-speed-test", 50], ["translate", 50], ["us-company-data-cobalt", 60]] as const) {
    expect((await post(slug, 1)).status).toBe(200);
    expect(itemSeconds(), slug).toBe(seconds);
  }
  await post("vat-validate", 1, { timeout_seconds: 12 });
  expect(itemSeconds()).toBe(12);
  await post("vat-validate", 1, { timeout_seconds: 600 });
  expect(itemSeconds()).toBe(60);
});

it("page-speed-test: a batch that fits runs, a longer one is refused before anything is held", async () => {
  expect((await post("page-speed-test", 6)).status).toBe(200);
  expect(reserveMock).toHaveBeenCalledTimes(1);
  for (const dry_run of [false, true]) {
    const long = await post("page-speed-test", 7, { dry_run });
    expect(long.status).toBe(400);
    expect(long.body).toMatchObject({ error_code: "invalid_request", details: { max_items: 6 } });
    expect(JSON.stringify(long.body)).toMatch(/at most 6 .*Nothing was run or charged.*Split the inputs/);
  }
  expect((await post("page-speed-test", 4, { timeout_seconds: 60 })).body.details.max_items).toBe(3);
  const short = await post("page-speed-test", 1, { timeout_seconds: 20 });
  expect(short.status).toBe(400);
  expect(short.body.message).toMatch(/at least 40 seconds/);
  expect(short.body.details.fix).toBe("Send 'timeout_seconds' 50 to 60, or leave it out.");
  expect(reserveMock).toHaveBeenCalledTimes(1);
  expect(unitsMock).toHaveBeenCalledTimes(1);
  expect((await post("vat-validate", 100)).status).toBe(200);
});

it("an option a batch cannot read or honour is refused before anything is held", async () => {
  const unclear = [{ dry_run: "true" }, { dry_run: 1 }, { dryRun: true }, { require_fresh: "true" }, { max_latency_ms: "2000" }];
  const unsupported = [{ require_fresh: true }, { max_latency_ms: 2000 }, { max_price_cents: 1 }];
  for (const option of [...unclear, ...unsupported]) {
    const { status, body } = await post("vat-validate", 2, option);
    expect([status, body.error_code, body.details.charged], JSON.stringify(option)).toEqual([400, "invalid_request", false]);
    expect(body.message).toContain("This request did not run and was not charged. An earlier request with the same Idempotency-Key is not affected.");
  }
  expect(reserveMock).not.toHaveBeenCalled();
  expect((await post("vat-validate", 2, { dry_run: true })).body).toMatchObject({ dry_run: true, quoted_total_cents: 10 });
  expect(reserveMock).not.toHaveBeenCalled();
  expect((await post("vat-validate", 2, { dry_run: false, require_fresh: false, max_latency_ms: null })).status).toBe(200);
  expect(reserveMock).toHaveBeenCalledTimes(1);
});
