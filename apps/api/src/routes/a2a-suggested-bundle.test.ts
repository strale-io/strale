/**
 * /a2a picks a skill from the words of a message when none is named, and that
 * pick can be a bundle. POST /v1/do now runs a bundle for a caller with a key
 * who names its slug, so a bundle nobody named must stop here: words in a
 * message never buy one. A named one goes on as named.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

async function send(params: Record<string, unknown>) {
  const res = await a2aRoute.request(new Request("http://localhost/", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.41", Authorization: "Bearer sk_live_real" },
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
    expect(result.status.message.parts[0].text).toContain("Run it with POST /v1/solutions/kyb-essentials-se/execute");
  });

  it("a suggested tool still runs, and so does a named skill", async () => {
    suggest.mockResolvedValue({ recommendation: { type: "capability", slug: "vat-validate" } });
    await send(words);
    await send({ ...words, skillId: "kyb-essentials-se" });
    expect(sent.map((b) => b.capability_slug)).toEqual(["vat-validate", "kyb-essentials-se"]);
  });
});
