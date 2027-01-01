/** The shared fetch, and how settings become a registered tool. */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { getDirectExecutor, getExecutor } from "../capabilities/index.js";
import { snapshotCallCost, withCallCost } from "../lib/call-cost.js";
import { registerDataAccess } from "../lib/data-access.js";
import { FAMILIES_DIR, loadSource, loadTool, registerFamilyTool } from "./registry.js";
import { loadRecording, unlimited } from "./recordings.js";
import { SourceSchema, ToolSchema } from "./settings.js";
import { createSourceFetch, sourceUrl, type SourceFetchDeps } from "./source-fetch.js";

const SLUG = "eu-hourly-labour-cost";
const source = loadSource("eurostat");
const recording = loadRecording("eurostat", SLUG)!;
const network = vi.hoisted(() => ({ request: vi.fn(), takeSlot: vi.fn() }));
vi.mock("../lib/safe-fetch.js", async (original) => ({ ...await original<object>(), safeFetch: network.request }));
vi.mock("../lib/db-rate-limit.js", async (original) => ({ ...await original<object>(), takeUpstreamSlot: network.takeSlot }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("the shared fetch", () => {
  const fetcher = (request: SourceFetchDeps["request"], more: Partial<SourceFetchDeps> = {}) => createSourceFetch(source, { request, takeSlot: unlimited, ...more });

  it("asks only the source's own address, without following a redirect", async () => {
    const request = vi.fn(async () => json({ ok: 1 }));
    await fetcher(request)("lc_lci_lev", [["geo", "SE&geo=US"]]);
    expect(request).toHaveBeenCalledWith(`${source.base_url}lc_lci_lev?geo=SE%26geo%3DUS`, expect.objectContaining({ maxRedirects: 0, timeoutMs: source.timeout_ms }));
  });

  it.each(["../../../../secret", "https://example.com/x", "//example.com/x", "x?y=1", "x#y"])("cannot be steered elsewhere by the table name %s", (table) => {
    const href = sourceUrl(source, table, []);
    expect(href.startsWith(source.base_url)).toBe(true);
    expect(new URL(href).pathname.split("/").length).toBe(new URL(`${source.base_url}x`).pathname.split("/").length);
  });

  it("refuses a table name that is only dots", () => expect(() => sourceUrl(source, "..", [])).toThrow(/refused to leave/));

  it.each([500, 503, 429, 403])("HTTP %i is the source being unavailable", async (status) => {
    await expect(fetcher(async () => json({}, status))("t", [])).rejects.toMatchObject({ name: "UpstreamUnavailableError" });
  });

  it("refuses an answer over the size limit", async () => {
    await expect(fetcher(async () => new Response(`"${"x".repeat(source.max_bytes)}"`))("t", [])).rejects.toMatchObject({ name: "UpstreamUnavailableError" });
  });

  it("stops asking after repeated failures, and asks again after the pause", async () => {
    let now = 0;
    const request = vi.fn(async () => json({}, 503));
    const fetch = fetcher(request, { now: () => now });
    for (let i = 0; i < source.breaker.failures + 3; i++) await Promise.allSettled([fetch("t", [])]);
    expect(request).toHaveBeenCalledTimes(source.breaker.failures);
    await expect(fetch("t", [])).rejects.toThrow(/short pause/);
    now = source.breaker.pause_seconds * 1000;
    request.mockResolvedValueOnce(json({ ok: 1 }));
    await expect(fetch("t", [])).resolves.toMatchObject({ status: 200 });
  });

  it("does not ask when our own limit is spent or cannot be read", async () => {
    const request = vi.fn(async () => json({}));
    await expect(fetcher(request, { takeSlot: async () => ({ allowed: false, retryAfterSeconds: 7 }) })("t", [])).rejects.toMatchObject({ name: "UpstreamUnavailableError" });
    await expect(fetcher(request, { takeSlot: async () => { throw new Error("db"); } })("t", [])).rejects.toMatchObject({ name: "UpstreamUnavailableError" });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("settings files", () => {
  const tool = loadTool("eurostat", SLUG).settings;
  it.each([
    ["two known answers", { known_answers: tool.known_answers.slice(0, 2) }, /at least three/],
    ["a price under the floor", { price_cents: 1 }, /price_cents/],
    ["a slipped digit in the price", { price_cents: 300 }, /is a digit wrong/],
    ["an unknown key", { run: "code" }, /Unrecognized key/],
    ["a description of its own", { description: "Today's live labour cost" }, /Unrecognized key/],
    ["a web address outside seen_at", { config: { dataset: "https://example.com" } }, /only seen_at/],
    ["a known answer without a unit", { known_answers: tool.known_answers.map((a) => ({ ...a, expect: { value: 1, period: "2025" } })) }, /unit/],
    ["a known answer that leaves out Eurostat's remark", { known_answers: tool.known_answers.map(({ expect: { note: _, ...rest }, ...a }) => ({ ...a, expect: rest })) }, /note/],
  ])("may not have %s", (_, change, message) => {
    const read = ToolSchema.safeParse({ ...tool, ...change });
    expect(read.success).toBe(false);
    expect(JSON.stringify(read.error?.issues)).toMatch(message);
  });

  it("a source may not be a host whose terms forbid our use", () => {
    const read = SourceSchema.safeParse({ ...source, base_url: "https://api.gopluslabs.io/", hosts: ["api.gopluslabs.io"] });
    expect(JSON.stringify(read.error?.issues)).toMatch(/forbid/);
  });
});

describe("registering", () => {
  const good = () => { const t = loadTool("eurostat", SLUG); return { family: "eurostat", engine: t.settings.engine, settings_fingerprint: t.fingerprint }; };
  const dir = mkdtempSync(join(tmpdir(), "families-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("runs as any other tool: stamped, with its cost recorded, and no answer when the source is down", async () => {
    registerDataAccess(SLUG, { lane: "preferred", acquisition_method: "direct_api" });
    registerFamilyTool(SLUG, good());
    network.takeSlot.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
    network.request.mockImplementation(async (url: string) => json(recording.answers[url].body));
    await withCallCost(async () => {
      const { output, provenance } = await getExecutor(SLUG)!({ country: "SE", year: 2025 });
      expect(output).toMatchObject({ value: 43.1, unit: "EUR per hour worked" });
      expect(provenance).toMatchObject({ acquisition_method: "direct_api" });
      expect(snapshotCallCost()).toMatchObject({ cost_breakdown: { known_cost_cents: 0, unknowns: [], vendors: [{ provider: `free_upstream:${SLUG}`, source: "Eurostat" }] } });
    });
    network.request.mockImplementation(async () => json({}, 503));
    await expect(getExecutor(SLUG)!({ country: "SE", year: 2025 })).rejects.toMatchObject({ name: "UpstreamUnavailableError" });
  });

  it.each([
    ["settings changed after the manifest was written", { settings_fingerprint: "0".repeat(16) }],
    ["a manifest for another engine version", { engine: "eurostat@1" }],
    ["a family without an engine", { family: "constructor" }],
  ])("refuses %s", (_, change) => {
    expect(() => registerFamilyTool(SLUG, { ...good(), ...change })).toThrow();
  });

  it("refuses broken settings and registers nothing, while the next tool still registers", () => {
    cpSync(FAMILIES_DIR, dir, { recursive: true });
    const path = join(dir, "eurostat/tools/broken-tool.yaml");
    cpSync(join(dir, `eurostat/recordings/${SLUG}.json`), join(dir, "eurostat/recordings/broken-tool.json"));
    writeFileSync(path, readFileSync(join(dir, `eurostat/tools/${SLUG}.yaml`), "utf8").replace(SLUG, "broken-tool").replace("price_cents: 3", "price_cents: 0"));
    expect(() => registerFamilyTool("broken-tool", good(), dir)).toThrow(/price_cents/);
    expect(getDirectExecutor("broken-tool")).toBeUndefined();
    expect(() => registerFamilyTool(SLUG, good(), dir)).not.toThrow();
  });

  it("refuses a recording that changed after the manifest was written, since the tool's own words come from it", () => {
    const path = join(dir, `eurostat/recordings/${SLUG}.json`);
    writeFileSync(path, readFileSync(path, "utf8").replaceAll('"Construction"', '"Building"'));
    expect(() => registerFamilyTool(SLUG, good(), dir)).toThrow(/written from other settings/);
  });
});
