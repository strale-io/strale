/**
 * Monthly vendor cap (DEC-20261221-C): Strale's Cobalt spend is capped at 25
 * lookups a UTC calendar month, counted in Postgres across every instance.
 *
 * The fake database below applies each statement atomically, as Postgres
 * does under its row lock, but yields to the event loop before every
 * statement. A cap enforced in JavaScript (read the count, then write it)
 * would interleave across those yields and overrun; only a cap enforced
 * inside one SQL statement holds under the concurrency test.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const state = vi.hoisted(() => ({
  counts: new Map<string, number>(),
  texts: [] as string[],
  params: [] as unknown[][],
  fail: false,
  log: vi.fn(),
}));
vi.mock("./log.js", () => ({ logError: state.log, logWarn: vi.fn(), logInfo: vi.fn() }));
vi.mock("../db/index.js", () => ({ getDb: () => ({ execute }) }));

async function execute(q: any) {
  const { sql: text, params } = new PgDialect().sqlToQuery(q);
  state.texts.push(text);
  state.params.push(params);
  await new Promise((r) => setTimeout(r, 0)); // let other callers interleave
  if (state.fail) throw new Error("connection terminated");
  if (/^\s*INSERT INTO rate_limit_counters/.test(text)) {
    const [bucket, start, max] = params as [string, string, string];
    const key = `${bucket}|${start}`;
    const count = state.counts.get(key) ?? 0;
    if (count >= Number(max)) return [];
    state.counts.set(key, count + 1);
    return [{ count: count + 1 }];
  }
  if (/^\s*UPDATE rate_limit_counters/.test(text)) {
    const [bucket, start] = params as [string, string];
    const key = `${bucket}|${start}`;
    const count = state.counts.get(key) ?? 0;
    if (count > 0) state.counts.set(key, count - 1);
    return [];
  }
  throw new Error(`unexpected statement: ${text}`);
}

import {
  COBALT_MONTHLY_CAP,
  monthlyCapBucketKey,
  reserveMonthlyVendorCall,
  utcMonthStartIso,
} from "./vendor-monthly-cap.js";
import { UpstreamUnavailableError } from "./upstream-result.js";
import { outcomeFromError } from "./execution-outcome.js";

const DEC_21 = new Date("2026-12-21T13:00:00Z");
const used = (now = DEC_21) =>
  state.counts.get(`${monthlyCapBucketKey("cobalt")}|${utcMonthStartIso(now)}`) ?? 0;

async function refusal(now = DEC_21): Promise<UpstreamUnavailableError> {
  try {
    await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, now);
  } catch (err) {
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    return err as UpstreamUnavailableError;
  }
  throw new Error("expected the reservation to be refused");
}

beforeEach(() => {
  state.counts.clear();
  state.texts = [];
  state.params = [];
  state.fail = false;
  state.log.mockClear();
});

describe("COBALT_MONTHLY_CAP", () => {
  it("is 25 lookups, which at USD 2.00 each is Petter's USD 50 a month", () => {
    expect(COBALT_MONTHLY_CAP.maxCallsPerMonth).toBe(25);
    expect(COBALT_MONTHLY_CAP.maxCallsPerMonth * 200).toBeLessThanOrEqual(5000);
    expect(monthlyCapBucketKey(COBALT_MONTHLY_CAP.vendor)).toBe("upstream-month:cobalt");
  });
});

describe("reserveMonthlyVendorCall", () => {
  it("grants 25 calls in a month and refuses the 26th", async () => {
    for (let i = 1; i <= 25; i++) {
      const slot = await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, DEC_21);
      expect(slot.count).toBe(i);
    }
    const err = await refusal();
    expect(err.code).toBe("monthly_budget_spent");
    expect(err.retryable).toBe(false);
    expect(err.ownBudget).toBe(true);
    expect(used()).toBe(25);
  });

  it("refuses unbilled, at Strale's fault, and not against the capability", async () => {
    for (let i = 0; i < 25; i++) await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, DEC_21);
    const outcome = outcomeFromError(await refusal());
    expect(outcome).toMatchObject({
      failure_class: "provider_unavailable",
      billable: false,
      retryable: false,
      fault: "strale",
      counts_against_capability: false,
    });
  });

  it("tells the caller in plain words that nothing was sent or charged, and when it resets", async () => {
    for (let i = 0; i < 25; i++) await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, DEC_21);
    const { message } = await refusal();
    expect(message).toContain("25 calls a month");
    expect(message).toContain("not sent");
    expect(message).toContain("not charged");
    expect(message).toContain("2027-01-01");
    // Words the input-error taxonomy would read as the caller's mistake.
    expect(message).not.toMatch(/not found|invalid|missing|required/i);
  });

  it("holds the cap under 40 concurrent reservations: exactly 25 granted", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, () => reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, DEC_21)),
    );
    const granted = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r) => r.status === "rejected");
    expect(granted).toHaveLength(25);
    expect(refused).toHaveLength(15);
    for (const r of refused) expect((r as PromiseRejectedResult).reason.code).toBe("monthly_budget_spent");
    expect(used()).toBe(25);
    // Every reservation is the single capped statement; no read-then-write.
    expect(state.texts.every((t) => /^\s*INSERT INTO rate_limit_counters/.test(t))).toBe(true);
  });

  it("resets on the first of the next month (UTC), not before", async () => {
    for (let i = 0; i < 25; i++) await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, DEC_21);
    // 23:59:59 UTC on 31 December is still December (00:59 on 1 January in Stockholm).
    expect((await refusal(new Date("2026-12-31T23:59:59Z"))).code).toBe("monthly_budget_spent");
    const jan = await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, new Date("2027-01-01T00:00:00Z"));
    expect(jan.count).toBe(1);
    expect(jan.windowStart).toBe("2027-01-01T00:00:00.000Z");
  });

  it("release gives back the slot in the month it was taken", async () => {
    for (let i = 0; i < 24; i++) await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, DEC_21);
    const last = await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, DEC_21);
    expect(last.count).toBe(25);
    await last.release();
    expect(used()).toBe(24);
    expect((await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, DEC_21)).count).toBe(25);
    expect((await refusal()).code).toBe("monthly_budget_spent");
  });

  it("fails closed when the counter cannot be read: refused, unbilled, retryable, logged", async () => {
    state.fail = true;
    const err = await refusal();
    expect(err.code).toBe("monthly_budget_unreadable");
    expect(err.retryable).toBe(true);
    expect(err.ownBudget).toBe(true);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "strale", counts_against_capability: false });
    expect(state.log).toHaveBeenCalledWith("vendor-monthly-cap-unreadable", expect.any(Error), { vendor: "cobalt" });
  });

  it("a failed release is logged and swallowed (the slot stays taken)", async () => {
    const slot = await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, DEC_21);
    state.fail = true;
    await expect(slot.release()).resolves.toBeUndefined();
    expect(state.log).toHaveBeenCalledWith("vendor-monthly-cap-release-failed", expect.any(Error), { vendor: "cobalt" });
    state.fail = false;
    expect(used()).toBe(1);
  });

  it("binds only strings: no Date or Buffer reaches a sql template (DEC-20260504-A)", async () => {
    const slot = await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP, DEC_21);
    await slot.release();
    expect(state.params.length).toBe(2);
    for (const params of state.params) {
      for (const p of params) {
        expect(p).not.toBeInstanceOf(Date);
        expect(Buffer.isBuffer(p)).toBe(false);
        expect(typeof p).toBe("string");
      }
    }
    const [reserve, release] = state.texts;
    expect(reserve).toMatch(/ON CONFLICT \(bucket_key, window_start\)/);
    expect(reserve).toContain("SET count = rate_limit_counters.count + 1");
    expect(reserve).toMatch(/WHERE rate_limit_counters\.count < \$3::int/);
    expect(reserve).toContain("RETURNING count");
    expect(state.params[0]).toEqual(["upstream-month:cobalt", "2026-12-01T00:00:00.000Z", "25"]);
    expect(release).toMatch(/AND count > 0/);
    expect(state.params[1]).toEqual(["upstream-month:cobalt", "2026-12-01T00:00:00.000Z"]);
  });
});
