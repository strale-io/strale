/**
 * STRALE_MONITORS_ENABLED=internal:<account ids> at the route: only the listed
 * accounts get past the 404, and nobody else can tell the mode from off. The
 * account's email decides nothing: signup does not verify it. The real gate
 * and the real authMiddleware run; the key lookup and the database are the
 * only seams. The same rule on a real database, and for the scheduler, is in
 * lib/monitors/monitors.integration.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const LISTED = "00000000-0000-4000-8000-00000000000a";
const INTERNAL = `internal:00000000-0000-4000-8000-0000000000ff,${LISTED}`;
const USERS: Record<string, { id: string; email: string }> = {
  sk_live_listed: { id: LISTED, email: "someone@customer.test" },
  sk_live_customer: { id: "00000000-0000-4000-8000-00000000000b", email: "someone@customer.test" },
  sk_live_strale_address: { id: "00000000-0000-4000-8000-00000000000c", email: "anyone@strale.io" },
  sk_live_example_address: { id: "00000000-0000-4000-8000-00000000000d", email: "anyone@example.com" },
};
vi.mock("../lib/api-keys.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/api-keys.js")>()),
  authenticateApiKey: vi.fn(async (key: string) => {
    if (key === "sk_live_db_down") throw new Error("connection terminated");
    return USERS[key] ? { user: USERS[key], apiKeyId: null } : null;
  }),
}));
const chain: unknown = new Proxy({}, { get: (_t, prop) => (prop === "limit" ? async () => [] : () => chain) });
vi.mock("../db/index.js", () => ({ getDb: () => chain }));

const { monitorsRoute } = await import("./monitors.js");
const app = new Hono().route("/v1", monitorsRoute);
const ask = (key: string | null, method = "GET", path = "/v1/monitors") =>
  app.request(path, { method, headers: key ? { Authorization: `Bearer ${key}` } : {} });

afterEach(() => { delete process.env.STRALE_MONITORS_ENABLED; });

describe("internal mode", () => {
  it("answers a listed account", async () => {
    process.env.STRALE_MONITORS_ENABLED = INTERNAL;
    const res = await ask("sk_live_listed");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ monitors: [] });
  });

  it("answers everyone else exactly as when monitors are off, on every route", async () => {
    const off = await ask("sk_live_customer");
    expect(off.status).toBe(404);
    const offBody = await off.text();
    process.env.STRALE_MONITORS_ENABLED = INTERNAL;
    const id = "00000000-0000-4000-8000-000000000001";
    for (const key of ["sk_live_customer", "sk_live_strale_address", "sk_live_example_address", "sk_live_unknown", "not-a-key", null]) {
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

  it("answers 404, not 500, when the key lookup fails", async () => {
    const offBody = await (await ask("sk_live_db_down")).text();
    process.env.STRALE_MONITORS_ENABLED = INTERNAL;
    const res = await ask("sk_live_db_down");
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(offBody);
  });

  it.each(["internal", "internal:", `internal:${LISTED},nonsense`, `internal:${LISTED},`])("lets nobody in when the value is %s", async (value) => {
    process.env.STRALE_MONITORS_ENABLED = value;
    for (const key of Object.keys(USERS)) expect((await ask(key)).status).toBe(404);
  });

  it("is closed to a listed account too when off, and open to customers when launched", async () => {
    expect((await ask("sk_live_listed")).status).toBe(404);
    process.env.STRALE_MONITORS_ENABLED = "true";
    expect((await ask("sk_live_customer")).status).toBe(200);
    expect((await ask(null)).status).toBe(401);
  });
});
