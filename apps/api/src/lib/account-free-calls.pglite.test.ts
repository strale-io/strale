/**
 * The counter behind an account's free calls (DEC-20261224-A), against the real
 * schema and with a fixed clock: month boundaries, returns and reclaiming.
 * Concurrency and the money path are in
 * routes/do.account-free-calls.integration.test.ts.
 */
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { log } from "./log.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { EARLIER_ACCOUNTS_LIMITED_FROM, LIMIT_LIVE_AT, LIMIT_START_SENTENCE, limitStartNotice, limitStartSentence, limitStartsAt } from "./free-calls-start.js";
import {
  freeCalls,
  accountFreeCallLimitOn,
  closeInterruptedFreeCalls,
  freeCallsBeforeStart,
  isMeteredFreeTool,
  priceAboveMaximum,
  readAccountFreeCalls,
  reclaimInterruptedFreeCalls,
  reserveAccountFreeCall,
  returnAccountFreeCalls,
  withFreeCalls,
} from "./account-free-calls.js";
import { STATIC_FACTS } from "./platform-facts.js";

const LIMIT = STATIC_FACTS.free_tier_monthly_limit;
const LAST_SECOND = new Date("2026-12-31T23:59:59.000Z");
const JANUARY = new Date("2027-01-01T00:00:00.000Z");

describe("the counter", { timeout: 60_000 }, () => {
  let pg: PGlite;
  let rec: ReturnType<typeof recordingExecutor>;
  let user: string;
  let freeTool: string;
  let paidTool: string;

  beforeEach(async () => {
    pg = await realSchemaDb();
    rec = recordingExecutor(pg);
    user = randomUUID();
    await pg.query(`INSERT INTO users (id, email, api_key_hash, key_prefix) VALUES ($1, 'buyer@example.com', 'h', 'p')`, [user]);
    const tool = async (slug: string, isFree: boolean) => (await pg.query<{ id: string }>(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_free_tier)
       VALUES ($1, $1, 'd', 'validation', '{}', '{}', 5, $2) RETURNING id`, [slug, isFree])).rows[0].id;
    freeTool = await tool("free-tool", true);
    paidTool = await tool("paid-tool", false);
  }, 60_000);

  afterEach(async () => {
    // DEC-20260504-A: a Date or Buffer bound to a sql template fails on postgres-js.
    expect(rec.params.every((p) => typeof p === "string" || typeof p === "number")).toBe(true);
    await pg.close();
  });

  const setUsed = (n: number, month: string) => pg.query(
    `INSERT INTO rate_limit_counters (bucket_key, window_start, count) VALUES ($1, $2, $3)`,
    [`free-tier:month:acct:${user}`, month, n]);

  it("gives out exactly the allowance", async () => {
    await setUsed(LIMIT - 1, "2026-12-01T00:00:00Z");
    expect((await reserveAccountFreeCall(rec.tx, user, LAST_SECOND))?.used).toBe(LIMIT);
    expect(await reserveAccountFreeCall(rec.tx, user, LAST_SECOND)).toBeNull();
    expect(await readAccountFreeCalls(rec.tx, user, LAST_SECOND)).toEqual({
      monthly_limit: LIMIT, used: LIMIT, remaining: 0, resets_at: "2027-01-01T00:00:00.000Z",
    });
  });

  it("starts again with the month, and returns a call to the month it came from", async () => {
    const december = (await reserveAccountFreeCall(rec.tx, user, LAST_SECOND))!;
    await reserveAccountFreeCall(rec.tx, user, JANUARY);
    expect(await returnAccountFreeCalls(rec.tx, user, december.month)).toBe(0);
    expect((await readAccountFreeCalls(rec.tx, user, LAST_SECOND)).used).toBe(0);
    expect((await readAccountFreeCalls(rec.tx, user, JANUARY)).used).toBe(1);
  });

  it("keeps accounts apart, and never goes below zero", async () => {
    await reserveAccountFreeCall(rec.tx, user, JANUARY);
    expect((await readAccountFreeCalls(rec.tx, randomUUID(), JANUARY)).used).toBe(0);
    expect(await returnAccountFreeCalls(rec.tx, user, JANUARY, 5)).toBe(0);
  });

  it("reclaims only this month's old, unfinished, free calls of this account", async () => {
    const now = new Date("2026-12-20T12:00:00Z");
    await setUsed(LIMIT, "2026-12-01T00:00:00Z");
    const row = async (at: string, o: { tool?: string; status?: string; price?: number; solution?: string } = {}) =>
      (await pg.query<{ id: string }>(
        `INSERT INTO transactions (user_id, capability_id, status, input, price_cents, solution_slug, created_at)
         VALUES ($1, $2, $3, '{}', $4, $5, $6) RETURNING id`,
        [user, o.tool ?? freeTool, o.status ?? "executing", o.price ?? 0, o.solution ?? null, at])).rows[0].id;
    const dead = [await row("2026-12-20T11:00:00Z"), await row("2026-12-02T11:00:00Z")];
    await row("2026-12-20T11:55:00Z"); // may still be running
    await row("2026-11-30T11:00:00Z"); // counted last month
    await row("2026-12-20T11:00:00Z", { status: "completed" });
    await row("2026-12-20T11:00:00Z", { price: 5 }); // a charged call
    await row("2026-12-20T11:00:00Z", { tool: paidTool });
    await row("2026-12-20T11:00:00Z", { solution: "some-bundle" });

    expect(await reclaimInterruptedFreeCalls(rec.tx, user, now)).toBe(2);
    expect((await readAccountFreeCalls(rec.tx, user, now)).used).toBe(LIMIT - 2);
    const { rows } = await pg.query<{ id: string }>(`SELECT id FROM transactions WHERE status = 'failed'`);
    expect(rows.map((r) => r.id).sort()).toEqual(dead.sort());
    expect(await reclaimInterruptedFreeCalls(rec.tx, user, now)).toBe(0);
  });

  it("closes every account's interrupted free calls, oldest first, and returns each to the month it was made in", async () => {
    const now = new Date("2027-02-01T00:10:00Z");
    const other = randomUUID();
    await pg.query(`INSERT INTO users (id, email, api_key_hash, key_prefix) VALUES ($1, 'other@example.com', 'h2', 'p2')`, [other]);
    await setUsed(5, "2027-01-01T00:00:00Z");
    await setUsed(5, "2026-12-01T00:00:00Z");
    const row = async (at: string, o: { user?: string | null; tool?: string; status?: string; price?: number; solution?: string; held?: boolean; x402?: boolean } = {}) => {
      const { id } = (await pg.query<{ id: string }>(
        `INSERT INTO transactions (user_id, capability_id, status, input, price_cents, solution_slug, is_free_tier, created_at)
         VALUES ($1, $2, $3, '{}', $4, $5, $6, $7) RETURNING id`,
        [o.user === undefined ? user : o.user, o.tool ?? freeTool, o.status ?? "executing", o.price ?? 0, o.solution ?? null, o.x402 ?? false, at])).rows[0];
      if (o.held) {
        const wallet = (await pg.query<{ id: string }>(`INSERT INTO wallets (user_id, balance_cents) VALUES ($1, 0) RETURNING id`, [user])).rows[0].id;
        await pg.query(`INSERT INTO wallet_reservations (wallet_id, user_id, transaction_id, amount_cents, mode, deadline_at) VALUES ($1, $2, $3, 5, 'hold', now())`, [wallet, user, id]);
      }
      return id;
    };
    const unlimited = await row("2026-12-31T23:00:00Z"); // before the limit started: never counted
    const january = await row("2027-01-31T23:50:00Z");
    const someoneElse = await row("2027-01-31T23:51:00Z", { user: other });
    const notCounted = await row("2027-01-31T23:52:00Z", { tool: paidTool });
    await row("2027-02-01T00:00:00Z"); // may still be running
    await row("2027-01-02T00:00:00Z", { status: "completed" });
    await row("2027-01-02T00:00:00Z", { price: 5 });
    await row("2027-01-02T00:00:00Z", { solution: "some-bundle" });
    await row("2027-01-02T00:00:00Z", { held: true }); // the wallet hold's own clean-up closes it
    await row("2027-01-02T00:00:00Z", { user: null, x402: true });

    expect(await closeInterruptedFreeCalls(rec.tx, 2, now)).toBe(2);
    const failed = async () => (await pg.query<{ id: string }>(`SELECT id FROM transactions WHERE status = 'failed' AND completed_at IS NOT NULL AND error = 'The call was interrupted before it finished.'`)).rows.map((r) => r.id).sort();
    expect(await failed()).toEqual([unlimited, january].sort());
    expect(await closeInterruptedFreeCalls(rec.tx, 25, now)).toBe(2);
    expect(await failed()).toEqual([unlimited, january, someoneElse, notCounted].sort());
    expect(await closeInterruptedFreeCalls(rec.tx, 25, now)).toBe(0);
    expect((await readAccountFreeCalls(rec.tx, user, new Date("2027-01-15T00:00:00Z"))).used).toBe(4);
    expect((await readAccountFreeCalls(rec.tx, user, new Date("2026-12-15T00:00:00Z"))).used).toBe(5);
  });
});

describe("when the limit starts", () => {
  const JANUARY = "2027-01-01T00:00:00.000Z";
  const FEBRUARY = "2027-02-01T00:00:00.000Z";
  const at = (iso: string, ms = 0) => new Date(Date.parse(iso) + ms);

  it("is 1 January 2027 for every account", () => {
    expect([LIMIT_LIVE_AT, EARLIER_ACCOUNTS_LIMITED_FROM]).toEqual([JANUARY, JANUARY]);
    for (const createdAt of [at("2026-01-01T00:00:00Z"), at(JANUARY, -1), at(JANUARY)]) {
      expect(freeCallsBeforeStart({ id: "a", createdAt }, at(JANUARY, -1))).toMatchObject({
        limit_starts_at: JANUARY,
        note: "The monthly limit on free calls starts on 1 January 2027 (UTC) for this account. Until then calls to free tools are not counted or charged.",
      });
      expect(freeCallsBeforeStart({ id: "a", createdAt }, at(JANUARY))).toBeNull();
    }
    expect(LIMIT_START_SENTENCE).toBe("The monthly limit for accounts starts on 1 January 2027 (UTC). Until then calls to free tools with an API key are not counted or charged.");
  });

  it("can be later for the accounts that existed before it", () => {
    const dates = { live: JANUARY, earlierAccounts: FEBRUARY };
    expect(limitStartsAt(at(JANUARY, -1).getTime(), dates)).toBe(FEBRUARY);
    expect(limitStartsAt(NaN, dates)).toBe(FEBRUARY);
    expect(limitStartsAt(at(JANUARY).getTime(), dates)).toBe(JANUARY);
    expect(limitStartSentence(dates)).toBe("For accounts created before 1 January 2027 (UTC), the limit starts on 1 February 2027 (UTC); until then their calls to free tools are not counted or charged.");
    expect(limitStartNotice(at(FEBRUARY, -1), dates)).toBe(limitStartSentence(dates));
    expect(limitStartNotice(at(FEBRUARY), dates)).toBe("");
  });

  it("is a midnight UTC, because the texts give only the day, and never earlier for earlier accounts", () => {
    for (const iso of [LIMIT_LIVE_AT, EARLIER_ACCOUNTS_LIMITED_FROM]) expect(iso).toMatch(/^\d{4}-\d\d-\d\dT00:00:00\.000Z$/);
    expect(EARLIER_ACCOUNTS_LIMITED_FROM >= LIMIT_LIVE_AT).toBe(true);
  });
});

it.each([undefined, null, new Date("nonsense")])("an account whose creation date is %s is not limited before the start date, and that is logged", (createdAt) => {
  const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
  const account = { id: "a", createdAt } as unknown as { id: string; createdAt: Date };
  expect(freeCallsBeforeStart(account, new Date(Date.parse(EARLIER_ACCOUNTS_LIMITED_FROM) - 1))).toMatchObject({ limit_starts_at: EARLIER_ACCOUNTS_LIMITED_FROM });
  expect(warn).toHaveBeenCalledWith(expect.objectContaining({ label: "free-calls-account-without-creation-date", user_id: "a" }), expect.any(String));
  expect(freeCallsBeforeStart(account, new Date(EARLIER_ACCOUNTS_LIMITED_FROM))).toBeNull();
  warn.mockRestore();
});

describe("what a caller is told", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  const tool = { slug: "free-tool", priceCents: 5, isFreeTier: true };
  const usedUp = freeCalls(LIMIT, LAST_SECOND);

  it("counts free tools with a price, unless the switch is off", () => {
    expect(isMeteredFreeTool(tool)).toBe(true);
    expect(isMeteredFreeTool({ ...tool, isFreeTier: false })).toBe(false);
    expect(isMeteredFreeTool({ ...tool, priceCents: 0 })).toBe(false);
    vi.stubEnv("STRALE_ACCOUNT_FREE_CALL_LIMIT", "off");
    expect(isMeteredFreeTool(tool)).toBe(false);
  });

  it.each(["off", "OFF", " Off ", "false", "False", "0"])("the switch reads %j as off", (value) => {
    vi.stubEnv("STRALE_ACCOUNT_FREE_CALL_LIMIT", value);
    expect(accountFreeCallLimitOn()).toBe(false);
  });

  it.each([undefined, "", "on", "true", "1", "offline"])("the switch leaves the limit on for %j", (value) => {
    vi.stubEnv("STRALE_ACCOUNT_FREE_CALL_LIMIT", value);
    expect(accountFreeCallLimitOn()).toBe(true);
  });

  it("refuses only when the maximum is below the price", () => {
    expect(priceAboveMaximum(tool, 5, usedUp)).toBeNull();
    const refusal = priceAboveMaximum(tool, 4, usedUp)!;
    expect(refusal.error_code).toBe("budget_exceeded");
    expect(refusal.message).toContain("2027-01-01T00:00:00.000Z");
    expect(refusal.details).toMatchObject({ actual_price_cents: 5, max_price_cents: 4, free_calls: usedUp });
  });

  const wrap = async (body: unknown, status: number) => {
    const app = new Hono().get("/", (c) => {
      c.header("Retry-After", "7");
      return withFreeCalls(c, c.json(body as object, status as 200), tool, usedUp);
    });
    const res = await app.request("/");
    expect([res.status, res.headers.get("Retry-After")]).toEqual([status, "7"]);
    return (await res.json()) as any;
  };

  it("adds free_calls beside a result and in the details of a refusal", async () => {
    expect(await wrap({ result: { price_cents: 5 } }, 200)).toEqual({ result: { price_cents: 5 }, free_calls: usedUp });
    const refusal = await wrap({ error_code: "insufficient_balance", message: "Too little.", details: { a: 1 } }, 402);
    expect(refusal.message).toContain("Too little. Your account's");
    expect(refusal.details).toEqual({ a: 1, free_calls: usedUp });
    const failure = await wrap({ error_code: "execution_failed", message: "It broke.", details: {} }, 500);
    expect(failure.message).toBe("It broke.");
  });

  it("leaves a replay as it was recorded", async () => {
    const replay = { transaction_id: "t", price_cents: 5, meta: { idempotency_replay: true } };
    expect(await wrap(replay, 200)).toEqual(replay);
    const running = { error_code: "request_in_progress", message: "Still running.", details: {} };
    expect(await wrap(running, 409)).toEqual(running);
  });
});
