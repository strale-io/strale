/**
 * /a2a picks a skill from the words of a message when none is named, and that
 * pick can be a bundle. POST /v1/do now runs a bundle for a caller with a key
 * who names its slug, so a bundle nobody named must stop here: words in a
 * message never buy one. A named one goes on as named.
 */
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../types.js";

const suggest = vi.hoisted(() => vi.fn());
// No database here: a lookup of the named skill finds no row.
vi.mock("../db/index.js", () => ({
  getDb: () => ({ select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }) }),
}));
vi.mock("../lib/suggest.js", async (original) => ({ ...(await original<typeof import("../lib/suggest.js")>()), suggest }));

const { a2aRoute } = await import("./a2a.js");
const realFetch = globalThis.fetch;
let sent: Array<Record<string, unknown>> = [];
beforeEach(() => {
  sent = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ result: { transaction_id: "t-1", status: "completed", output: {} } });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

async function send(params: Record<string, unknown>, as: string | null = "Bearer sk_live_real") {
  const res = await a2aRoute.request(new Request("http://localhost/", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.41", ...(as ? { Authorization: as } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "message/send", params }),
  }));
  return (await res.json()).result;
}
const words = { message: { parts: [{ kind: "text", text: "check this company" }] } };

describe("/a2a and bundles", () => {
  it("a bundle suggested from a message's words is described, never run", async () => {
    suggest.mockResolvedValue({ recommendation: { type: "solution", slug: "kyb-essentials-se" } });
    const result = await send(words);
    expect(sent).toEqual([]);
    expect(result.status.state).toBe("failed");
    expect(result.status.details.solution_slug).toBe("kyb-essentials-se");
    const { text } = result.status.message.parts[0];
    expect(text).toContain("Nothing ran and you were not charged.");
    expect(text).toContain("Send params.skillId 'kyb-essentials-se' with an Idempotency-Key header");
    expect(text).toContain("POST /v1/solutions/kyb-essentials-se/execute");
    // Not true for a caller with a key.
    expect(text).not.toContain("runs capabilities only");
  });

  it("without an API key the suggested bundle gets the answer it had", async () => {
    suggest.mockResolvedValue({ recommendation: { type: "solution", slug: "kyb-essentials-se" } });
    const result = await send(words, null);
    expect(sent).toEqual([]);
    expect(result.status.message.parts[0].text).toContain("POST /v1/do runs capabilities only. Run it with POST /v1/solutions/kyb-essentials-se/execute");
  });

  it("a suggested tool still runs, and so does a named skill", async () => {
    suggest.mockResolvedValue({ recommendation: { type: "capability", slug: "vat-validate" } });
    await send(words);
    await send({ ...words, skillId: "kyb-essentials-se" });
    expect(sent.map((b) => b.capability_slug)).toEqual(["vat-validate", "kyb-essentials-se"]);
  });

  describe("when no answer arrived for a call with a key", () => {
    // The app gives every request a logger, and this error is logged.
    const app = new Hono<AppEnv>();
    app.use(async (c, next) => { c.set("log", { error: () => {} } as unknown as AppEnv["Variables"]["log"]); await next(); });
    app.route("/", a2aRoute);
    const nextStep = async (skillId: string) => {
      globalThis.fetch = (async () => { throw new DOMException("timed out", "TimeoutError"); }) as typeof fetch;
      const res = await app.request(new Request("http://localhost/", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.41", Authorization: "Bearer sk_live_real", "Idempotency-Key": "order-7" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "message/send", params: { ...words, skillId } }),
      }));
      return (await res.json()).error.data.details.next_step as string;
    };

    it("says that a repeat returns no posts, for a tool whose posts are not kept", async () => {
      expect(await nextStep("hacker-news-search")).toContain("it never runs or charges twice. Exception: the posts this tool returns are sent once and not kept, so a repeat returns only a record of the call. A different key");
    });

    it.each(["vat-validate", "kyb-essentials-se"])("promises the result without an exception for %s", async (skillId) => {
      const text = await nextStep(skillId);
      expect(text).toContain("it never runs or charges twice. A different key is a new purchase.");
      expect(text).not.toContain("posts");
    });
  });
});
