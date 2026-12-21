/**
 * startup-domain-check must probe a registered domain, and the handle sites,
 * through safeFetch (every redirect hop address-checked), never a raw
 * fetch(redirect: "follow") (executor safety audit, 2026-12-21).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ safeFetch: vi.fn(), resolve4: vi.fn() }));
vi.mock("../lib/safe-fetch.js", async (orig) => ({ ...(await orig<typeof import("../lib/safe-fetch.js")>()), safeFetch: h.safeFetch }));
vi.mock("node:dns/promises", () => ({ resolve4: h.resolve4, default: { resolve4: h.resolve4 } }));

import { getDirectExecutor } from "./index.js";
import "./startup-domain-check.js";

describe("startup-domain-check outbound probes", () => {
  beforeEach(() => {
    h.safeFetch.mockReset();
    h.resolve4.mockReset();
    h.resolve4.mockResolvedValue(["203.0.113.5"]); // every domain "taken"
    h.safeFetch.mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("raw fetch must not be used"); }));
  });

  it("sends the owner probe and the handle probes through safeFetch", async () => {
    const out = (await getDirectExecutor("startup-domain-check")!({ company_name: "acmetest" })).output as Record<string, unknown>;
    const urls = h.safeFetch.mock.calls.map((c) => String(c[0]));
    expect(urls).toContain("https://acmetest.com");
    expect(urls.some((u) => u.startsWith("https://github.com/"))).toBe(true);
    expect(out.keyword).toBe("acmetest");
  });

  it("never passes redirect: follow to the network", async () => {
    await getDirectExecutor("startup-domain-check")!({ company_name: "acmetest" });
    for (const call of h.safeFetch.mock.calls) {
      expect((call[1] as RequestInit | undefined)?.redirect).toBeUndefined();
    }
  });
});
