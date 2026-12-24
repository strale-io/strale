/** uk-filing-events: a failed name search is the register's failure, not "no company" (audit 2026-12-21). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import "./uk-filing-events.js";

describe("uk-filing-events name search", () => {
  beforeEach(() => { process.env.COMPANIES_HOUSE_API_KEY = "k"; });
  afterEach(() => vi.unstubAllGlobals());
  const run = () => getDirectExecutor("uk-filing-events")!({ company_name: "Rolls-Royce" });

  // A search always has an answer, so a 404 is a failure too.
  it.each([500, 503, 429, 401, 404])("throws an unbilled upstream error on HTTP %i, not 'no company found'", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x", { status })));
    const err = await run().then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as Error).message).not.toMatch(/No (?:UK company|confident)/);
  });
});
