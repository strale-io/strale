import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  LOW_BALANCE_CEILING_CENTS,
  LOW_BALANCE_FLOOR_CENTS,
  _resetLowBalanceStateForTests,
  crossedLowBalance,
  daysLeftAtRecentRate,
  lowBalanceThresholdCents,
  shouldSendLowBalance,
} from "./low-balance.js";

function fakeDb(spentCents: number) {
  const execute = vi.fn(async (_q: unknown) => [{ cents: spentCents }]);
  return { db: { execute } as never, execute };
}

beforeEach(() => _resetLowBalanceStateForTests());

describe("low-balance threshold", () => {
  it("is two days of last week's average spend", () => {
    expect(lowBalanceThresholdCents(7_000)).toBe(2_000); // €10/day -> €20
  });
  it("never drops below the old €0.50 or rises above €100", () => {
    expect(lowBalanceThresholdCents(0)).toBe(LOW_BALANCE_FLOOR_CENTS);
    expect(lowBalanceThresholdCents(-5)).toBe(LOW_BALANCE_FLOOR_CENTS);
    expect(lowBalanceThresholdCents(10_000_000)).toBe(LOW_BALANCE_CEILING_CENTS);
  });
  it("fires only on the crossing call, and not at zero", () => {
    expect(crossedLowBalance(2_100, 1_990, 2_000)).toBe(true);
    expect(crossedLowBalance(1_990, 1_900, 2_000)).toBe(false);
    expect(crossedLowBalance(2_100, 0, 2_000)).toBe(false);
  });
  it("estimates days left at the recent rate", () => {
    expect(daysLeftAtRecentRate(2_000, 7_000)).toBe(2);
    expect(daysLeftAtRecentRate(500, 0)).toBeNull();
  });
});

describe("shouldSendLowBalance", () => {
  it("warns a €10/day caller at about €20, which the fixed €0.50 line never did", async () => {
    const { db } = fakeDb(7_000);
    expect(await shouldSendLowBalance(db, "u1", 2_050, 1_990)).toEqual({ send: true, spentLastWeekCents: 7_000 });
  });

  it("keeps the €0.50 behaviour for an account with no recent spend", async () => {
    const { db } = fakeDb(0);
    expect((await shouldSendLowBalance(db, "u2", 60, 45)).send).toBe(true);
    _resetLowBalanceStateForTests();
    expect((await shouldSendLowBalance(db, "u2", 2_050, 1_990)).send).toBe(false);
  });

  it("does not query at all above the ceiling", async () => {
    const { db, execute } = fakeDb(7_000);
    expect((await shouldSendLowBalance(db, "u3", 20_100, 20_000)).send).toBe(false);
    expect(execute).not.toHaveBeenCalled();
  });

  it("emails a user at most once a day", async () => {
    const { db } = fakeDb(7_000);
    const t0 = 1_800_000_000_000;
    expect((await shouldSendLowBalance(db, "u4", 2_050, 1_990, t0)).send).toBe(true);
    expect((await shouldSendLowBalance(db, "u4", 2_050, 1_990, t0 + 60_000)).send).toBe(false);
    expect((await shouldSendLowBalance(db, "u4", 2_050, 1_990, t0 + 25 * 3_600_000)).send).toBe(true);
  });

  it("still gives the €0.50 warning when the balance was already under the spend line", async () => {
    // A €280/week caller has an €80 line; topping up to €50 leaves no crossing of it.
    const { db } = fakeDb(28_000);
    expect((await shouldSendLowBalance(db, "u5", 5_000, 4_000)).send).toBe(false);
    expect((await shouldSendLowBalance(db, "u5", 60, 40)).send).toBe(true);
  });

  it("does not let an earlier warning that day suppress the €0.50 one", async () => {
    const { db } = fakeDb(7_000);
    const t0 = 1_800_000_000_000;
    expect((await shouldSendLowBalance(db, "u6", 2_050, 1_990, t0)).send).toBe(true);
    expect((await shouldSendLowBalance(db, "u6", 55, 45, t0 + 3_600_000)).send).toBe(true);
  });

  it("binds no Date or Buffer into the spend query (DEC-20260504-A)", async () => {
    const { db, execute } = fakeDb(7_000);
    await shouldSendLowBalance(db, "u5", 2_050, 1_990);
    const { sql, params } = new PgDialect().sqlToQuery(execute.mock.calls[0][0] as never);
    expect(sql).toMatch(/now\(\) - make_interval/);
    for (const p of params) {
      expect(p instanceof Date).toBe(false);
      expect(Buffer.isBuffer(p)).toBe(false);
    }
  });
});
