/**
 * Audit item 1.3: a paid vendor that changes its answer format fails the call
 * with a clear, unbilled upstream error (and an alert), not a TypeError.
 *
 * Before the fix: a record without source_type, or a body that was not JSON,
 * reached the capability's own code and failed there (a SyntaxError or an
 * undefined-field read) instead of being classified as an upstream failure.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { alertOnce } = vi.hoisted(() => ({ alertOnce: vi.fn(async (..._a: unknown[]) => true) }));
vi.mock("../lib/alert-once.js", () => ({ alertOnce }));

import { getExecutor } from "./index.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import "./sanctions-check.js";
import "./pep-check.js";
import "./officer-pep-screen.js";
import "./adverse-media-check.js";

const savedKey = process.env.DILISENSE_API_KEY;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => {
  process.env.DILISENSE_API_KEY = "test-dilisense";
  alertOnce.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  if (savedKey === undefined) delete process.env.DILISENSE_API_KEY;
  else process.env.DILISENSE_API_KEY = savedKey;
});

const callers: Array<[string, Record<string, unknown>]> = [
  ["sanctions-check", { name: "Rosneft", entity_type: "company" }],
  ["pep-check", { name: "Jane Doe" }],
  ["officer-pep-screen", { officers: ["Ola Nordmann"] }],
  ["adverse-media-check", { name: "Rosneft" }],
];

// adverse-media-check falls back to Serper when Dilisense fails, so with no
// Serper key its error is the generic "both unavailable"; the shape alert is
// what proves the change was seen.
const FALLS_BACK = new Set(["adverse-media-check"]);

describe.each(callers)("%s", (slug, input) => {
  it("throws a classified, unbilled upstream error when records lack the fields it reads", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ found_records: [{ name: "X" }], total_hits: "many", news_exposures: [] })));
    const err = await getExecutor(slug)!(input).catch((e) => e);
    if (FALLS_BACK.has(slug)) expect(err.message).toMatch(/unavailable/);
    else {
      expect(err).toBeInstanceOf(UpstreamUnavailableError);
      expect(err.message).toMatch(/^Upstream unavailable: dilisense/);
      expect(err.retryable).toBe(false);
    }
    expect(alertOnce).toHaveBeenCalledTimes(1);
    expect(alertOnce.mock.calls[0][0]).toBe(`vendor-shape:dilisense:${slug}`);
  });

  it("treats a body that is not JSON as a format change, not a crash", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>maintenance</html>", { status: 200 })));
    const err = await getExecutor(slug)!(input).catch((e) => e);
    if (FALLS_BACK.has(slug)) expect(alertOnce).toHaveBeenCalledTimes(1);
    else {
      expect(err).toBeInstanceOf(UpstreamUnavailableError);
      expect(err.message).toMatch(/not JSON/);
    }
  });
});

describe("the check does not reject an ordinary answer", () => {
  it("keeps a clean sanctions screen and tolerates extra fields", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ timestamp: "now", found_records: [], new_field: 1 })));
    const { output } = await getExecutor("sanctions-check")!({ name: "Jane Doe", entity_type: "person" });
    expect(output.is_sanctioned).toBe(false);
    expect(alertOnce).not.toHaveBeenCalled();
  });
});
