/**
 * The owner's route for the account's hourly spend limit, and the wording of
 * the request limits. The limits themselves are proved against a real database
 * in account-spend-limit.integration.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import { PgDialect } from "drizzle-orm/pg-core";
import type { AppEnv } from "../types.js";

const state = vi.hoisted(() => ({ db: null as any, user: null as any, callerId: null as string | null, info: vi.fn(), logError: vi.fn() }));
vi.mock("../db/index.js", () => ({ getDb: () => state.db }));
vi.mock("../lib/log.js", async (original) => ({ ...await original<typeof import("../lib/log.js")>(), log: { info: state.info, warn: vi.fn(), error: vi.fn() }, logError: state.logError }));
vi.mock("../lib/middleware.js", async (original) => ({ ...await original<typeof import("../lib/middleware.js")>(), authMiddleware: async (c: any, next: any) => {
  c.set("user", state.user); c.set("apiKeyId", state.callerId); await next();
} }));

const { accountRoute } = await import("./account.js");
const { rateLimitByKey, consumeKeyUnits } = await import("../lib/rate-limit.js");
const { accountCapError, limitRefusal } = await import("../lib/account-spend-limit.js");
const { apiError } = await import("../lib/errors.js");
const { openApiSpec } = await import("../openapi.js");
const dialect = new PgDialect();

let writes: any[], closed: boolean, app: Hono<AppEnv>;
beforeEach(() => {
  state.user = { id: randomUUID(), maxSpendPerHourCents: 10_000 }; state.callerId = null; state.info.mockReset(); state.logError.mockReset();
  writes = []; closed = false;
  const query = (rows: any[]) => {
    const q: any = {
      from: () => q, set: (v: any) => { writes.push(v); return q; },
      where: (condition: any) => {
        const { params } = dialect.sqlToQuery(condition);
        expect(params).toContain(state.user.id); // every query is scoped to the caller
        expect(params.every((p) => !(p instanceof Date) && !Buffer.isBuffer(p))).toBe(true);
        return q;
      },
      for: (mode: string) => { expect(mode).toBe("no key update"); return q; },
      then: (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject),
    };
    return q;
  };
  state.db = {
    transaction: (f: any) => f(state.db),
    select: (fields: any) => query("limitCents" in fields ? (closed ? [] : [{ limitCents: 10_000 }]) : [{ total: "15" }]),
    update: () => query([]),
  };
  app = new Hono<AppEnv>(); app.route("/v1/account", accountRoute);
});
const send = (method: string, body?: unknown) => app.request("/v1/account/spend-limit", { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });

describe("/v1/account/spend-limit", () => {
  it.each([0, 1, 1_000_000])("accepts %i cents and logs the old and the new value", async (cents) => {
    const res = await send("PATCH", { max_spend_per_hour_cents: cents });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ max_spend_per_hour_cents: cents, spent_hour_cents: 30, min_cents: 0, max_cents: 1_000_000 });
    expect(writes).toEqual([{ maxSpendPerHourCents: cents, updatedAt: expect.any(Date) }]);
    expect(state.info).toHaveBeenCalledExactlyOnceWith(
      { label: "account-spend-limit-changed", user_id: state.user.id, previous_cents: 10_000, limit_cents: cents }, "account-spend-limit-changed");
  });

  it.each([
    [{ max_spend_per_hour_cents: -1 }], [{ max_spend_per_hour_cents: 1_000_001 }], [{ max_spend_per_hour_cents: 10.5 }],
    [{ max_spend_per_hour_cents: "500" }], [{ max_spend_per_hour_cents: null }], [{}], [{ max_spend_per_hour_cents: 500, user_id: "x" }], ["not json"],
  ])("refuses %j and changes nothing", async (body) => {
    const res = await send("PATCH", body);
    expect(res.status).toBe(400);
    expect((await res.json()).details.fix).toContain("0 (blocks paid calls) to 1000000");
    expect(writes).toEqual([]); expect(state.info).not.toHaveBeenCalled();
  });

  it("refuses an additional key on both methods", async () => {
    state.callerId = randomUUID();
    for (const res of [await send("GET"), await send("PATCH", { max_spend_per_hour_cents: 500 })]) {
      expect(res.status).toBe(403);
      expect((await res.json()).error_code).toBe("primary_key_required");
    }
    expect(writes).toEqual([]);
  });

  it("changes nothing for an account closed meanwhile", async () => {
    closed = true;
    expect((await send("PATCH", { max_spend_per_hour_cents: 500 })).status).toBe(401);
    expect(writes).toEqual([]); expect(state.info).not.toHaveBeenCalled();
  });

  it("answers the owner while the primary key's own bucket is full", async () => {
    const busy = new Hono<AppEnv>();
    busy.use("*", async (c, next) => { c.set("user", state.user); c.set("apiKeyId", null); await next(); }, rateLimitByKey(1, 1000));
    busy.get("/", (c) => c.text("ok"));
    await busy.request("/");
    expect((await busy.request("/")).status).toBe(429);
    expect((await send("GET")).status).toBe(200);
  });
});

describe("request-limit refusals", () => {
  const limited = (middleware: any) => {
    const probe = new Hono<AppEnv>(); const handler = vi.fn((c: any) => c.text("ok"));
    probe.use("*", async (c, next) => { c.set("user", state.user); c.set("apiKeyId", state.callerId); await next(); }, middleware);
    probe.get("/", handler);
    return { get: () => probe.request("/"), handler };
  };

  it("names the per-key limit, when to retry and how to get more, and never reaches the tool", async () => {
    const { get, handler } = limited(rateLimitByKey(2, 1000));
    await get(); await get();
    const res = await get();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("1");
    const body = await res.json();
    expect(body).toMatchObject({ error_code: "rate_limited", details: { retryable: true, retry_after_seconds: 1, limit_scope: "api_key", limit_requests: 2, window_seconds: 1 } });
    expect(body.message).toBe("Rate limit exceeded: this endpoint allows 2 requests per second per API key, and counts the key's POST /v1/do, bundle, wallet and transaction calls together. This call was not run or charged. Try again in 1 seconds.");
    expect(body.details.fix).toMatch(/^Retry after \d{4}-.*counted per API key.*POST \/v1\/api-keys/);
    expect(handler).toHaveBeenCalledTimes(2);

    state.callerId = randomUUID(); // another key of the same account has its own allowance
    expect((await get()).status).toBe(200);
  });

  it("does not suggest more keys where the limit is per account", async () => {
    const { get } = limited(rateLimitByKey(1, 1000, "account"));
    await get();
    const { message, details } = await (await get()).json();
    expect(message).toContain("this endpoint allows 1 requests per second per account, and counts API key and spend limit management calls together");
    expect(details.limit_scope).toBe("account");
    expect(details.fix).not.toContain("POST /v1/api-keys");
  });

  it("says how many batch items a key may send", async () => {
    const { get } = limited(async (c: any, next: any) => consumeKeyUnits(c, 3, 5, 60_000, `t-${state.user.id}`) ?? next());
    await get();
    const res = await get();
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(50);
    const body = await res.json();
    expect(body.message).toContain("needs 3 of the 5 units one API key may use per 60 seconds");
    expect(body.details).toMatchObject({ limit_scope: "api_key", units_requested: 3, units_per_window: 5 });
  });
});

describe("the wait of a spend-limit refusal", () => {
  it("a wait that cannot be worked out is left out, logged, and never replaces the refusal", async () => {
    const failure = new Error("pool exhausted");
    state.db = { execute: async () => { throw failure; } };
    const probe = new Hono<AppEnv>();
    probe.get("/", (c) => { c.set("user", state.user); return limitRefusal(c, accountCapError(90, 25, 100)); });
    const res = await probe.request("/");
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeNull();
    expect(await res.json()).toMatchObject({ error_code: "spend_cap_exceeded", details: { spent_cents: 90, requested_cents: 25, limit_cents: 100, fix: expect.stringMatching(/^Wait until/) } });
    expect(state.logError).toHaveBeenCalledExactlyOnceWith("spend-limit-wait-failed", failure);
  });
});

describe("texts", () => {
  it("a batch over budget names the batch's own field", () => {
    const { details } = apiError("budget_exceeded", "x", { required_cents: 75, max_total_price_cents: 50 });
    expect(details!.fix).toBe("Raise 'max_total_price_cents' to at least 75, or send fewer inputs.");
    expect(apiError("budget_exceeded", "x", { actual_price_cents: 25, max_price_cents: 5 }).details!.fix).toContain("Raise 'max_price_cents' to at least 25");
  });
  it("the spend-limit route documents its own 400, and none on GET", () => {
    const route = openApiSpec.paths["/v1/account/spend-limit"];
    expect(route.get.responses).not.toHaveProperty("400");
    expect(route.patch.responses["400"].description).toBe("Supply only max_spend_per_hour_cents, a whole number from 0 to 1000000.");
  });
});
