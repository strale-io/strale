/**
 * STRALE_MONITORS_ENABLED=internal at the route: only Strale's own accounts
 * get past the 404, and nobody else can tell the mode from off. The real gate
 * and the real authMiddleware run; the key lookup and the database are the
 * only seams. The same rule on a real database, and for the scheduler, is in
 * lib/monitors/monitors.integration.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const EMAILS: Record<string, string> = {
  sk_live_staff: "ops@strale.io",
  sk_live_customer: "someone@customer.test",
  sk_live_lookalike: "someone@notstrale.io.test",
};
vi.mock("../lib/api-keys.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/api-keys.js")>()),
  authenticateApiKey: vi.fn(async (key: string) => (EMAILS[key] ? { user: { id: `user-of-${key}`, email: EMAILS[key] }, apiKeyId: null } : null)),
}));
const chain: unknown = new Proxy({}, { get: (_t, prop) => (prop === "limit" ? async () => [] : () => chain) });
vi.mock("../db/index.js", () => ({ getDb: () => chain }));

const { monitorsRoute } = await import("./monitors.js");
const app = new Hono().route("/v1", monitorsRoute);
const ask = (key: string | null, method = "GET", path = "/v1/monitors") =>
  app.request(path, { method, headers: key ? { Authorization: `Bearer ${key}` } : {} });

afterEach(() => { delete process.env.STRALE_MONITORS_ENABLED; });

describe("internal mode", () => {
  it("answers a Strale account", async () => {
    process.env.STRALE_MONITORS_ENABLED = "internal";
    const res = await ask("sk_live_staff");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ monitors: [] });
  });

  it("answers everyone else exactly as when monitors are off, on every route", async () => {
    const off = await ask("sk_live_customer");
    expect(off.status).toBe(404);
    const offBody = await off.text();
    process.env.STRALE_MONITORS_ENABLED = "internal";
    const id = "00000000-0000-4000-8000-000000000001";
    for (const key of ["sk_live_customer", "sk_live_lookalike", "sk_live_unknown", "not-a-key", null]) {
      for (const [method, path] of [
        ["GET", "/v1/monitors"], ["POST", "/v1/monitors"], ["GET", `/v1/monitors/${id}`], ["PATCH", `/v1/monitors/${id}`],
        ["DELETE", `/v1/monitors/${id}`], ["GET", `/v1/monitors/${id}/runs`], ["POST", `/v1/monitors/${id}/pause`], ["POST", `/v1/monitors/${id}/resume`],
      ] as const) {
        const res = await ask(key, method, path);
        expect([key, method, path, res.status]).toEqual([key, method, path, 404]);
        expect(await res.text()).toBe(offBody);
      }
    }
  });

  it("is closed to a Strale account too when off, and open to customers when launched", async () => {
    expect((await ask("sk_live_staff")).status).toBe(404);
    process.env.STRALE_MONITORS_ENABLED = "true";
    expect((await ask("sk_live_customer")).status).toBe(200);
    expect((await ask(null)).status).toBe(401);
  });
});
