/** uk-filing-events: only a 404 on the name search means "not found" (audit 2026-12-21). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import "./uk-filing-events.js";

describe("uk-filing-events name search", () => {
  beforeEach(() => { process.env.COMPANIES_HOUSE_API_KEY = "k"; });
  afterEach(() => vi.unstubAllGlobals());
  const run = () => getDirectExecutor("uk-filing-events")!({ company_name: "Rolls-Royce" });

  it.each([500, 503, 429, 401])("throws an unbilled upstream error on HTTP %i, not 'no company found'", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x", { status })));
    const err = await run().then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as Error).message).not.toMatch(/No UK company found/);
  });

  it("still reports a 404 search as no company found", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 404 })));
    await expect(run()).rejects.toThrow(/No UK company found/);
  });
});
