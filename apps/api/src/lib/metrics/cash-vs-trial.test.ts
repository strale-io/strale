import { expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("../../db/index.js", () => ({ getDb: () => ({ execute }) }));

import { cashShare, cashVsTrialBreakdown, summarizeCashVsTrial } from "./commercial.js";

it("binds ISO timestamps, enforces externalCustomers, and keeps null actors out of payer counts", async () => {
  execute.mockResolvedValueOnce([
    { actor_key: "x402:v1:aaa", funding: "x402", cents: "7000", cash_cents: "7000" },
    { actor_key: "user:v1:bbb", funding: "funded_account", cents: "5000", cash_cents: "5000" },
    { actor_key: null, funding: "x402", cents: "2000", cash_cents: "2000" },
    { actor_key: "user:v1:ccc", funding: "trial_only", cents: "200", cash_cents: "0" },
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
  // Funding is decided from the credit the wallet had at the time of the call,
  // split into paid (top_up) and given (bonus, trial, operator, reversal).
  expect(query.sql).toContain("credit_events AS");
  expect(query.sql).toContain("WHEN wt_ce.type IN ('top_up')");
  expect(query.sql).toContain("'top_up_bonus', 'trial_credit', 'operator_credit', 'bonus_reversal'");
  expect(query.sql).toContain("ce.created_at <= t.created_at");
  expect(query.sql).toContain("t.payment_method = 'x402'");
  expect(query.sql).toContain("t.status <>");
  expect(query.sql).toContain("NOT IN (SELECT id FROM users WHERE");
});

it("counts a funded account's bonus-paid calls as billed, not as cash", () => {
  // €500 top-up with the 15% bonus: €575 of calls is €500 of cash.
  const share = cashShare(50000, 7500);
  expect(share).toBeCloseTo(50000 / 57500, 10);
  const summary = summarizeCashVsTrial([
    { actorKey: "user:v1:big", funding: "funded_account", cents: 57500, cashCents: Math.round(57500 * share) },
    { actorKey: "x402:v1:small", funding: "x402", cents: 1000, cashCents: 1000 },
  ]);
  expect(summary.totalBilledCents).toBe(58500);
  expect(summary.realCashCents).toBe(51000);
  expect(summary.givenCreditSpentByFundedCents).toBe(7500);
  expect(summary.realCashTopShare).toBeCloseTo(50000 / 51000, 4);
});

it("gives a cash share of 0 without a top-up and never lets a reversal push it above 1", () => {
  expect(cashShare(0, 200)).toBe(0);
  expect(cashShare(0, 0)).toBe(0);
  expect(cashShare(10000, 0)).toBe(1);
  // A dispute reversed the bonus: given credit nets to 0 (or below), all cash.
  expect(cashShare(10000, -1000)).toBe(1);
  // Welcome credit plus a top-up: €2 trial and €10 paid.
  expect(cashShare(1000, 200)).toBeCloseTo(1000 / 1200, 10);
});

it("counts an account that topped up mid-window as one paying account, not also as trial-only", () => {
  const summary = summarizeCashVsTrial([
    { actorKey: "user:v1:d", funding: "trial_only", cents: 150, cashCents: 0 },
    { actorKey: "user:v1:d", funding: "funded_account", cents: 1200, cashCents: 1000 },
  ]);
  expect(summary.realCashPayers).toBe(1);
  expect(summary.trialOnlyPayers).toBe(0);
  expect(summary.trialOnlyCents).toBe(150);
  expect(summary.givenCreditSpentByFundedCents).toBe(200);
});
