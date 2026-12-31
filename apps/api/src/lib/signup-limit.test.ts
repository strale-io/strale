/**
 * What /v1/signup's limits do when the counter store or the client address is
 * missing. Counting, concurrency and rollback need a real database and are in
 * routes/signup-limit.integration.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { Hono } from "hono";

const dialect = new PgDialect();
const queries: { sql: string; params: unknown[] }[] = [];
let answers: Array<unknown[] | Error> = [];

const execute = async (q: SQL) => {
  queries.push(dialect.sqlToQuery(q));
  const next = answers.shift() ?? [];
  if (next instanceof Error) throw next;
  return next;
};
vi.mock("../db/index.js", () => ({ getDb: () => ({ execute }) }));

const { DailySignupUsedError, limitSignupAttempts, SignupLimitUnavailableError, takeDailySignup } = await import("./signup-limit.js");

const handler = vi.fn();
function post(ip?: string) {
  const app = new Hono();
  app.post("/", limitSignupAttempts, (c) => (handler(), c.json({ ok: true })));
  return app.request("/", { method: "POST", headers: ip ? { "x-forwarded-for": ip } : {} });
}

beforeEach(() => {
  queries.length = 0;
  answers = [];
  handler.mockClear();
});

describe("limitSignupAttempts", () => {
  it.each([
    ["the day's account cannot be read", [new Error("down")]],
    ["the attempt cannot be counted", [[], new Error("down")]],
  ])("refuses with 503 and never reaches sign-up when %s", async (_label, given) => {
    answers = given;
    const res = await post("203.0.113.9");
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("30");
    expect(((await res.json()) as { message: string }).message).toContain("No account was created");
    expect(handler).not.toHaveBeenCalled();
  });

  it("refuses a request without a client address, without touching the database", async () => {
    expect((await post()).status).toBe(429);
    expect(queries).toHaveLength(0);
    expect(handler).not.toHaveBeenCalled();
  });

  it("does not count an attempt from an address that already has its account today", async () => {
    answers = [[{ count: 1 }]];
    expect((await post("203.0.113.9")).status).toBe(429);
    expect(queries).toHaveLength(1);
    expect(queries[0]!.sql).toMatch(/^\s*SELECT/);
    expect(handler).not.toHaveBeenCalled();
  });

  it("binds only strings and numbers (DEC-20260504-A)", async () => {
    answers = [[], [{ count: 1 }]];
    expect((await post("203.0.113.9")).status).toBe(200);
    expect(queries).toHaveLength(2);
    for (const p of queries.flatMap((q) => q.params)) expect(["string", "number"]).toContain(typeof p);
  });
});

describe("takeDailySignup", () => {
  it("throws when the address is unknown, the count fails or the day is used", async () => {
    await expect(takeDailySignup({ execute }, null)).rejects.toBeInstanceOf(SignupLimitUnavailableError);
    expect(queries).toHaveLength(0);
    answers = [new Error("down"), []];
    await expect(takeDailySignup({ execute }, "h")).rejects.toBeInstanceOf(SignupLimitUnavailableError);
    await expect(takeDailySignup({ execute }, "h")).rejects.toBeInstanceOf(DailySignupUsedError);
    answers = [[{ count: 1 }]];
    await expect(takeDailySignup({ execute }, "h")).resolves.toBeUndefined();
  });
});
