import { expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("../../db/index.js", () => ({ getDb: () => ({ execute }) }));

import { cashVsTrialBreakdown } from "./commercial.js";

it("binds ISO timestamps, enforces externalCustomers, and keeps null actors out of payer counts", async () => {
  execute.mockResolvedValueOnce([
    { actor_key: "x402:v1:aaa", funding: "x402", cents: "7000" },
    { actor_key: "user:v1:bbb", funding: "funded_account", cents: "5000" },
    { actor_key: null, funding: "x402", cents: "2000" },
    { actor_key: "user:v1:ccc", funding: "trial_only", cents: "200" },
  ]);

  const summary = await cashVsTrialBreakdown({
    from: new Date("2026-12-07T00:00:00.000Z"),
    to: new Date("2026-12-14T00:00:00.000Z"),
    label: "last completed week",
  });

  expect(summary.realCashPayers).toBe(2);
  expect(summary.x402Payers).toBe(1);
  expect(summary.fundedAccountPayers).toBe(1);
  expect(summary.realCashCents).toBe(14000);
  expect(summary.unattributedRealCashCents).toBe(2000);
  expect(summary.realCashTopShare).toBeCloseTo(7000 / 14000, 4);
  expect(summary.realCashTopTwoShare).toBeCloseTo(12000 / 14000, 4);
  expect(summary.trialOnlyPayers).toBe(1);
  expect(summary.trialOnlyCents).toBe(200);

  const query = new PgDialect().sqlToQuery(execute.mock.calls[0]![0]);
  expect(query.params.every((p) => !(p instanceof Date) && !Buffer.isBuffer(p))).toBe(true);
  expect(query.params).toContain("2026-12-07T00:00:00.000Z");
  expect(query.params).toContain("2026-12-14T00:00:00.000Z");
  expect(query.sql).toContain("wt.type = 'top_up'");
  expect(query.sql).toContain("t.payment_method = 'x402'");
  expect(query.sql).toContain("t.status <>");
  expect(query.sql).toContain("NOT IN (SELECT id FROM users WHERE");
});
