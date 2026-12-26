/** A World Bank outage must not be blamed on the caller's ISO code (audit 2026-12-21). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import "./country-economic-indicators.js";

describe("country-economic-indicators upstream failures", () => {
  afterEach(() => vi.unstubAllGlobals());
  const run = () => getDirectExecutor("country-economic-indicators")!({ country_code: "SE" });

  it("throws an upstream error on a World Bank 503", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    const err = await run().then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as Error).message).not.toMatch(/ISO country code/);
  });

  it("throws an upstream error when the network fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(run()).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it("still blames the country code when the World Bank answers that it has no data", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([{ message: [{ id: "120", key: "Invalid value", value: "The provided parameter value is not valid" }] }]), { status: 200 })));
    await expect(run()).rejects.toThrow(/ISO country code/);
  });
});
