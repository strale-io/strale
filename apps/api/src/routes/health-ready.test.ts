/**
 * GET /health/ready is the path Railway's deploy healthcheck polls
 * (apps/api/railway-config.md). It must (1) answer 200 when the database answers, (2) answer
 * 503 when it does not, (3) never write to the audit table, and (4) not 429 a
 * healthy boot: the platform polls from one address, and /health/deep's
 * 6-per-minute limit would reject a poll cadence of one every few seconds.
 */
import { describe, it, expect, beforeAll, vi } from "vitest";

let executeImpl: (...args: unknown[]) => Promise<unknown> = () => Promise.resolve([{ "?column?": 1 }]);
let executeCalls = 0;
let transactionCalls = 0;

vi.mock("../db/index.js", () => ({
  getDb: () => ({
    execute: (...args: unknown[]) => { executeCalls += 1; return executeImpl(...args); },
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => { transactionCalls += 1; return fn({ execute: executeImpl }); },
    select: () => ({
      from: () => ({
        where: () => ({ limit: () => Promise.resolve([]) }),
        innerJoin: () => ({ where: () => ({ orderBy: () => Promise.resolve([]) }) }),
      }),
    }),
  }),
}));

vi.mock("./mcp.js", () => {
  const { Hono } = require("hono");
  return { mcpRoute: new Hono() };
});

beforeAll(async () => {
  process.env.ADMIN_SECRET = "unit-test-admin-secret-plenty-of-entropy-0123456789";
  process.env.AUDIT_HMAC_SECRET = "unit-test-audit-secret-plenty-of-entropy-0123456789";
  await import("../app.js");
}, 120_000);

describe("GET /health/ready", () => {
  it("returns 200 with one read-only statement and no transaction", async () => {
    executeImpl = () => Promise.resolve([{ "?column?": 1 }]);
    executeCalls = 0;
    transactionCalls = 0;
    const { app } = await import("../app.js");
    const res = await app.request("/health/ready");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ status: "ok", db: "ok" });
    expect(typeof body.latency_ms).toBe("number");
    // The audit-table write probe lives at /health/deep. This one is a SELECT 1.
    expect(transactionCalls).toBe(0);
    expect(executeCalls).toBe(1);
  });

  it("returns 503 when the database does not answer, without leaking the error", async () => {
    executeImpl = () => Promise.reject(new Error("connect ECONNREFUSED 10.0.0.1:5432"));
    const { app } = await import("../app.js");
    const res = await app.request("/health/ready");
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toMatchObject({ status: "degraded", db: "failed" });
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
  });

  it("does not 429 a healthy boot polled every few seconds (/health/deep would)", async () => {
    executeImpl = () => Promise.resolve([{ "?column?": 1 }]);
    const { app } = await import("../app.js");
    const statuses: number[] = [];
    // 30 polls inside one minute is a 2 s cadence; /health/deep allows 6.
    for (let i = 0; i < 30; i++) statuses.push((await app.request("/health/ready")).status);
    expect(statuses.every((s) => s === 200)).toBe(true);
  });

  it("the deploy healthcheck written down for Railway is a route the app serves", async () => {
    // The values live in the service's settings on Railway, which no test can read. This holds the
    // app to the list we keep of them.
    const { existsSync, readFileSync } = await import("node:fs");
    const root = new URL("../../../../", import.meta.url);
    const settings = readFileSync(new URL("apps/api/railway-config.md", root), "utf8");
    const check = /^- Health check: `GET (\/\S+)`.*?(\d+) s window\./m.exec(settings);
    expect(check, "the Health check line in railway-config.md").not.toBeNull();
    const [, path, seconds] = check!;
    executeImpl = () => Promise.resolve([{ "?column?": 1 }]);
    const { app } = await import("../app.js");
    const res = await app.request(path);
    expect(res.status).toBe(200); // a 404 here would fail every deploy
    expect(Number(seconds)).toBeGreaterThanOrEqual(120);
    const dockerfile = /The builder is Dockerfile, path `([^`]+)`/.exec(settings)?.[1];
    expect(dockerfile && existsSync(new URL(dockerfile, root))).toBe(true);
  });
});
