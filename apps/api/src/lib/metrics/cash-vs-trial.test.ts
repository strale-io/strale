import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("../../db/index.js", () => ({ getDb: () => ({ execute }) }));

import {
  cashShareSegments, cashVsTrialBreakdown, segmentAt, summarizeCashVsTrial, type LedgerStep,
} from "./commercial.js";

const WK = "2026-12-07";
const us = (isoTime: string) => Date.parse(isoTime) * 1000;

it("binds ISO timestamps, enforces externalCustomers, and keeps null actors out of payer counts", async () => {
  // Promise.all order in cashedCalls: non-wallet calls, wallet calls, ledger.
  execute
    .mockResolvedValueOnce([
      { actor_key: "x402:v1:aaa", wk: WK, funding: "x402", cents: "7000" },
      { actor_key: null, wk: WK, funding: "x402", cents: "2000" },
    ])
    .mockResolvedValueOnce([
      { user_id: "bbb", actor_key: "user:v1:bbb", wk: WK, at_us: String(us("2026-12-09T10:00:00Z")), cents: "5000" },
      { user_id: "ccc", actor_key: "user:v1:ccc", wk: WK, at_us: String(us("2026-12-09T10:00:00Z")), cents: "200" },
    ])
    .mockResolvedValueOnce([
      { user_id: "bbb", kind: "cash", at_us: String(us("2026-12-08T00:00:00Z")), cents: "5000" },
      { user_id: "ccc", kind: "given", at_us: String(us("2026-12-01T00:00:00Z")), cents: "200" },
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

  expect(execute).toHaveBeenCalledTimes(3);
  const queries = execute.mock.calls.map((c) => new PgDialect().sqlToQuery(c[0]));
  for (const q of queries) {
    expect(q.params.every((p) => !(p instanceof Date) && !Buffer.isBuffer(p))).toBe(true);
    expect(q.params).toContain("2026-12-14T00:00:00.000Z");
    expect(q.sql).toContain("t.status = 'completed'");
    expect(q.sql).toContain("NOT IN (SELECT id FROM users WHERE");
  }
  expect(queries[0]!.params).toContain("2026-12-07T00:00:00.000Z");
  expect(queries[0]!.sql).toContain("t.payment_method = 'x402'");
  expect(queries[2]!.sql).toContain("WHEN wt.type IN ('top_up') THEN 'cash'");
  expect(queries[2]!.sql).toContain("WHEN wt.type IN ('top_up_bonus', 'trial_credit', 'operator_credit') THEN 'given'");
  expect(queries[2]!.sql).toContain("WHEN wt.type IN ('bonus_reversal') THEN 'given_reversal'");
});

describe("cash share follows what is left in the wallet", () => {
  const share = (steps: LedgerStep[]) => segmentAt(cashShareSegments(steps), Number.MAX_SAFE_INTEGER)!.share;

  it("does not discount a top-up for welcome credit already spent", () => {
    // €2 welcome credit, spent, then a €10 top-up: every later call is cash.
    expect(share([
      { atUs: 1, kind: "given", cents: 200 },
      { atUs: 2, kind: "movement", cents: -200 },
      { atUs: 3, kind: "cash", cents: 1000 },
    ])).toBe(1);
  });

  it("counts the top-up bonus as given credit", () => {
    expect(share([
      { atUs: 1, kind: "cash", cents: 50000 },
      { atUs: 1, kind: "given", cents: 7500 },
    ])).toBeCloseTo(50000 / 57500, 10);
  });

  it("keeps unspent welcome credit in the mix", () => {
    expect(share([
      { atUs: 1, kind: "given", cents: 200 },
      { atUs: 2, kind: "cash", cents: 1000 },
    ])).toBeCloseTo(1000 / 1200, 10);
  });

  it("drops a bonus reversed by a dispute and never goes below zero", () => {
    expect(share([
      { atUs: 1, kind: "cash", cents: 10000 },
      { atUs: 1, kind: "given", cents: 1000 },
      { atUs: 2, kind: "given_reversal", cents: -1500 },
    ])).toBe(1);
  });

  it("spends both kinds in proportion, so later credit mixes with what is left", () => {
    // €10 + €1 bonus, €5.50 spent (leaves €5.00 cash, €0.50 given), then €4.50 operator credit.
    expect(share([
      { atUs: 1, kind: "cash", cents: 1000 },
      { atUs: 1, kind: "given", cents: 100 },
      { atUs: 2, kind: "movement", cents: -550 },
      { atUs: 3, kind: "given", cents: 450 },
    ])).toBeCloseTo(0.5, 10);
  });

  it("marks calls before the first top-up as trial-funded", () => {
    const segs = cashShareSegments([
      { atUs: 10, kind: "given", cents: 200 },
      { atUs: 20, kind: "cash", cents: 1000 },
    ]);
    expect(segmentAt(segs, 5)).toBeNull();
    expect(segmentAt(segs, 15)).toMatchObject({ funded: false, share: 0 });
    expect(segmentAt(segs, 20)).toMatchObject({ funded: true });
  });
});

it("counts a funded account's bonus-paid calls as billed, not as cash", () => {
  const summary = summarizeCashVsTrial([
    { actorKey: "user:v1:big", funding: "funded_account", cents: 57500, cashCents: 50000 },
    { actorKey: "x402:v1:small", funding: "x402", cents: 1000, cashCents: 1000 },
  ]);
  expect(summary.totalBilledCents).toBe(58500);
  expect(summary.realCashCents).toBe(51000);
  expect(summary.givenCreditSpentByFundedCents).toBe(7500);
  expect(summary.realCashTopShare).toBeCloseTo(50000 / 51000, 4);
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

it("counts an account that paid by x402 and from its wallet as one payer", () => {
  const summary = summarizeCashVsTrial([
    { actorKey: "user:v1:e", funding: "x402", cents: 300, cashCents: 300 },
    { actorKey: "user:v1:e", funding: "funded_account", cents: 700, cashCents: 700 },
    { actorKey: "x402:v1:f", funding: "x402", cents: 1000, cashCents: 1000 },
  ]);
  expect(summary.realCashPayers).toBe(2);
  expect(summary.x402Payers).toBe(2);
  expect(summary.fundedAccountPayers).toBe(1);
  expect(summary.realCashTopShare).toBeCloseTo(0.5, 4);
  expect(summary.realCashTopTwoShare).toBeCloseTo(1, 4);
});
