/**
 * /a2a reads an unexpanded placeholder bearer (`Bearer ${STRALE_API_KEY}`) as
 * no key: message/send forwards no Authorization to /v1/do, and tasks/get
 * answers it as a missing header without a key lookup.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../db/index.js", () => ({
  getDb: () => ({
    // message/send with a key asks one thing: is the tool free? (its price)
    select: (fields: Record<string, unknown> = {}) => {
      if (Object.keys(fields).join() !== "isFreeTier") throw new Error("no test should reach the database on these paths");
      return { from: () => ({ where: () => ({ limit: async () => [{ isFreeTier: true }] }) }) };
    },
  }),
}));

const { a2aRoute } = await import("./a2a.js");

const rpc = (body: unknown, auth?: string) =>
  a2aRoute.request(new Request("http://localhost/", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.40", ...(auth ? { Authorization: auth } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...(body as object) }),
  }));

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

describe("/a2a with a placeholder Authorization header", () => {
  it.each([
    ["Bearer ${STRALE_API_KEY}", null],
    ["Bearer <your-key>", null],
    ["Bearer sk_live_real", "Bearer sk_live_real"],
  ])("message/send with %j forwards Authorization %j to /v1/do", async (header, forwarded) => {
    const sent: Array<string | null> = [];
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      sent.push(new Headers(init?.headers).get("Authorization"));
      return new Response(JSON.stringify({ status: "completed", output: { valid: true } }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    const res = await rpc({
      method: "message/send",
      params: { skillId: "iban-validate", message: { parts: [{ kind: "data", data: { iban: "x" } }] } },
    }, header);
    expect(res.status).toBe(200);
    expect(sent).toEqual([forwarded]);
  });

  it("names the rail on the call it forwards", async () => {
    let client: string | null = null;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      client = new Headers(init?.headers).get("X-Strale-Client");
      return Response.json({ result: { status: "completed", output: { valid: true } } });
    }) as typeof fetch;
    await rpc({ method: "message/send", params: { skillId: "iban-validate", message: { parts: [{ kind: "data", data: { iban: "x" } }] } } });
    expect(client).toBe("strale-a2a/1");
  });

  it("a free tool called with a key is never paid for without the caller's own maximum", async () => {
    const maxima: unknown[] = [];
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      maxima.push(JSON.parse(String(init?.body)).max_price_cents);
      return Response.json({ result: { status: "completed", output: { valid: true } } });
    }) as typeof fetch;
    for (const extra of [{}, { max_price_cents: null }, { max_price_cents: 5 }]) {
      await rpc({
        method: "message/send",
        params: { skillId: "iban-validate", message: { parts: [{ kind: "data", data: { iban: "x" } }] }, ...extra },
      }, "Bearer sk_live_real");
    }
    expect(maxima).toEqual([1, 1, 5]);
  });

  it("message/send refuses an option it would not pass on, instead of running and charging", async () => {
    const fetched = vi.fn();
    globalThis.fetch = fetched as unknown as typeof fetch;
    for (const option of [{ dry_run: true }, { dry_run: "true" }, { dryRun: true }, { require_fresh: true }, { max_latency_ms: 2000 }, { max_total_price_cents: 5 }]) {
      const res = await rpc({
        method: "message/send",
        params: { skillId: "vat-validate", message: { parts: [{ kind: "data", data: { vat_number: "x" } }] }, ...option },
      }, "Bearer sk_live_real");
      const { error } = await res.json();
      expect(error).toMatchObject({ code: -32602, message: expect.stringContaining("This request did not run and was not charged. An earlier request with the same Idempotency-Key is not affected."), data: { details: { charged: false } } });
    }
    expect(fetched).not.toHaveBeenCalled();
  });

  it("tasks/get answers a placeholder exactly like a missing header", async () => {
    const body = { method: "tasks/get", params: { id: "00000000-0000-0000-0000-000000000000" } };
    const missing = await (await rpc(body)).json();
    const placeholder = await (await rpc(body, "Bearer ${STRALE_API_KEY}")).json();
    expect(missing.error.message).toContain("Authentication required");
    expect(placeholder).toEqual(missing);
  });
});
