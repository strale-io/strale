/** company-enrich: a Browserless failure is an unbilled upstream error, not "bad domain" (audit 2026-12-21). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ bl: vi.fn() }));
vi.mock("../lib/metered-vendor-fetch.js", async (orig) => ({ ...(await orig<typeof import("../lib/metered-vendor-fetch.js")>()), browserlessFetch: h.bl }));
vi.mock("../lib/url-validator.js", async (orig) => ({ ...(await orig<typeof import("../lib/url-validator.js")>()), validateUrl: vi.fn() }));
vi.mock("../lib/robots-txt.js", async (orig) => ({ ...(await orig<typeof import("../lib/robots-txt.js")>()), assertRobotsAllowed: vi.fn() }));
vi.mock("./lib/web-provider.js", async (orig) => ({ ...(await orig<typeof import("./lib/web-provider.js")>()), assertPlainPreflightAllowed: vi.fn() }));

import { getDirectExecutor } from "./index.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import "./company-enrich.js";

describe("company-enrich renderer failures", () => {
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "k";
    process.env.BROWSERLESS_URL = "https://bl.example";
    process.env.BROWSERLESS_API_KEY = "k";
    h.bl.mockReset();
  });
  const run = () => getDirectExecutor("company-enrich")!({ domain: "example.com" });

  it("throws an upstream error on a Browserless 502, not 'Verify the domain is correct'", async () => {
    h.bl.mockResolvedValue(new Response("bad gateway", { status: 502 }));
    const err = await run().then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as Error).message).not.toMatch(/domain is correct/);
  });

  it("throws an upstream error when Browserless cannot be reached", async () => {
    h.bl.mockRejectedValue(new TypeError("fetch failed"));
    await expect(run()).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });
});
