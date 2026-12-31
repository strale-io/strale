/**
 * A passing scheduled test must not clear customers' consecutive failures.
 * recordTestEvidence closes a breaker on trial; on a closed breaker it writes
 * nothing, so the failure count towards opening it survives.
 */
import { beforeEach, expect, it, vi } from "vitest";
import { recordTestEvidence } from "./circuit-breaker.js";

let row: Record<string, unknown>;
const writes: Array<Record<string, unknown>> = [];
vi.mock("../db/index.js", () => ({
  getDb: () => ({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({
      select: () => ({ from: () => ({ where: () => ({ limit: () => ({ for: async () => [row] }) }) }) }),
      update: () => ({ set: (values: Record<string, unknown>) => ({ where: async () => { writes.push(values); } }) }),
    }),
  }),
}));
vi.mock("./health-monitor.js", () => ({ logHealthEvent: vi.fn(async () => undefined) }));

beforeEach(() => { writes.length = 0; });

it("leaves a closed breaker's failure count alone", async () => {
  row = { id: 1, state: "closed", consecutiveFailures: 2, nextRetryAt: null };
  await recordTestEvidence("some-tool");
  expect(writes).toEqual([]);
});

it("closes a breaker that is on trial", async () => {
  row = { id: 1, state: "half_open", consecutiveFailures: 3, nextRetryAt: null };
  await recordTestEvidence("some-tool");
  expect(writes).toEqual([expect.objectContaining({ state: "closed", consecutiveFailures: 0 })]);
});
