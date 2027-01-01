import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const registry = vi.hoisted(() => ({ loaded: new Set<string>(), off: new Map<string, string>() }));
const alertOnce = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => true));
vi.mock("../capabilities/index.js", () => ({
  getRegisteredCount: () => registry.loaded.size,
  hasExecutor: (slug: string) => registry.loaded.has(slug),
}));
vi.mock("../capabilities/auto-register.js", () => ({ getDeactivatedCapabilities: () => registry.off }));
vi.mock("./alert-once.js", () => ({ alertOnce }));
const warn = vi.hoisted(() => vi.fn());
vi.mock("./log.js", () => ({ log: { info: vi.fn(), warn, error: vi.fn() }, logError: vi.fn() }));

import type { Database } from "../db/index.js";
import { StartupFatalError } from "./startup-fatal.js";
import { reportAndRecordToolCheck, runStartupToolCheck, type GoodStart, type ToolRow } from "./startup-tool-check.js";

const LIVE = "a".repeat(40);
const NEW = "b".repeat(40);
const good = (over: Partial<GoodStart> = {}): GoodStart => ({
  commit_sha: LIVE, loaded: 400, active: 400, missing_on_sale: 0, missing_active: 0, ...over,
});
const row = (slug: string, over: Partial<ToolRow> = {}): ToolRow => ({
  slug, is_active: true, visible: true, lifecycle_state: "active", ...over,
});
const slugs = (n: number, prefix = "tool") => Array.from({ length: n }, (_, i) => `${prefix}-${i}`);

/** Answers the three reads and the one write by what the statement says. */
function fakeDb(state: { rows: ToolRow[]; starts: GoodStart[]; failReads?: unknown; failWrites?: number }) {
  const writes: unknown[][] = [];
  const execute = vi.fn(async (query: { queryChunks: unknown[] }) => {
    const text = query.queryChunks.map((c) => (c as { value?: string[] })?.value?.join("") ?? "?").join("");
    const params = query.queryChunks.filter((c) => !(c as { value?: unknown })?.value);
    if (text.includes("INSERT INTO startup_tool_counts")) {
      if (state.failWrites) { state.failWrites--; throw new Error("write refused"); }
      writes.push(params);
      return [];
    }
    if (state.failReads) throw state.failReads;
    if (text.includes("FROM capabilities")) return state.rows;
    if (text.includes("ORDER BY last_good_at")) return state.starts.slice(0, 1);
    return state.starts.filter((s) => s.commit_sha === params[0]);
  });
  return { db: { execute } as unknown as Database, writes };
}

/** 400 tools on sale, `lost` of them not loaded. */
function catalogue(lost: number, total = 400) {
  const all = slugs(total);
  registry.loaded = new Set(all.slice(lost));
  return all.map((s) => row(s));
}

beforeEach(() => {
  registry.loaded = new Set();
  registry.off = new Map();
  alertOnce.mockClear();
  warn.mockClear();
});
afterEach(() => vi.useRealTimers());

const check = (state: Parameters<typeof fakeDb>[0], commit: string | null = NEW) =>
  runStartupToolCheck({ db: fakeDb(state).db, commit });

describe("a new build", () => {
  it("starts when everything on sale is loaded", async () => {
    const { result } = await check({ rows: catalogue(0), starts: [good()] });
    expect(result).toMatchObject({ action: "pass", reason: "all-loaded" });
  });

  it("starts with an alert when one tool on sale is missing", async () => {
    const { result, counts } = await check({ rows: catalogue(1), starts: [good()] });
    expect(result).toMatchObject({ action: "alert", reason: "few-missing" });
    expect(counts?.missingOnSale).toEqual(["tool-0"]);
  });

  it("starts at exactly 2% missing and is refused one above it", async () => {
    await expect(check({ rows: catalogue(8), starts: [good()] })).resolves.toMatchObject({ result: { action: "alert" } });
    await expect(check({ rows: catalogue(9), starts: [good()] })).rejects.toBeInstanceOf(StartupFatalError);
  });

  it("is refused after losing a hundred tools, which the old floor of 200 let through", async () => {
    const err = await check({ rows: catalogue(100), starts: [good()] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StartupFatalError);
    expect((err as Error).message).toContain("100 of 400 switched-on tools did not load");
    expect((err as Error).message).toContain("and 80 more");
  });

  it("tells the reader of the refusal email the way out", async () => {
    const err = (await check({ rows: catalogue(100), starts: [good()] }).catch((e: unknown) => e)) as StartupFatalError;
    expect(err.operatorGuidance).toContain("add them to DEACTIVATED");
    expect(err.operatorGuidance).toMatch(/undo a release that added tools.*redeploy the version from before that release.*Then deploy the revert/s);
    expect(err.operatorGuidance).toMatch(/switched on in the database.*redeploy the version that is live now/s);
  });

  it("is refused when new tools hide the loss in the total", async () => {
    const rows = [...catalogue(50), ...slugs(50, "new").map((s) => row(s))];
    for (const s of slugs(50, "new")) registry.loaded.add(s);
    expect(registry.loaded.size).toBe(400);
    await expect(check({ rows, starts: [good()] })).rejects.toBeInstanceOf(StartupFatalError);
  });

  it("is refused when several small losses add up to more than 2%", async () => {
    await expect(check({ rows: catalogue(9), starts: [good({ missing_on_sale: 8, missing_active: 8 })] }))
      .rejects.toBeInstanceOf(StartupFatalError);
  });

  it("is refused when many hidden tools are lost", async () => {
    const rows = [...catalogue(0), ...slugs(30, "hidden").map((s) => row(s, { visible: false }))];
    await expect(check({ rows, starts: [good()] })).rejects.toBeInstanceOf(StartupFatalError);
  });

  it("logs one warning for a few newly lost hidden tools", async () => {
    const rows = [...catalogue(0), ...slugs(8, "hidden").map((s) => row(s, { visible: false }))];
    const { result } = await check({ rows, starts: [good()] });
    expect(result?.action).toBe("pass");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ missing_active: 8, missing_slugs: slugs(8, "hidden") });
  });

  it("starts quietly when the hidden tools without code were already there last time", async () => {
    const rows = [...catalogue(0), ...slugs(30, "hidden").map((s) => row(s, { visible: false, lifecycle_state: "validating" }))];
    const { result } = await check({ rows, starts: [good({ missing_active: 30 })] });
    expect(result?.action).toBe("pass");
    expect(warn).not.toHaveBeenCalled();
  });

  it("starts when it is no worse than what is serving, as a revert after a rollback is", async () => {
    const starts = [good({ missing_on_sale: 30, missing_active: 30 })];
    await expect(check({ rows: catalogue(30), starts })).resolves.toMatchObject({
      result: { action: "alert", reason: "large-loss-not-worse-than-before" },
    });
  });

  it("can lose one tool of a small catalogue", async () => {
    await expect(check({ rows: catalogue(1, 10), starts: [good()] })).resolves.toMatchObject({ result: { action: "alert" } });
  });
});

describe("tools switched off in bulk never stop a start, but are reported", () => {
  const off = { result: { action: "alert", reason: "many-switched-off", switchedOff: 100 } };
  it.each([
    ["the row is inactive", { is_active: false }],
    ["the row is deactivated", { lifecycle_state: "deactivated" }],
  ])("%s", async (_name, over) => {
    const rows = catalogue(100).map((r, i) => (i < 100 ? { ...r, ...over } : r));
    await expect(check({ rows, starts: [good()] })).resolves.toMatchObject(off);
  });

  it("the slug is in DEACTIVATED but its database sync failed", async () => {
    const rows = catalogue(100);
    registry.off = new Map(slugs(100).map((s) => [s, "off"]));
    await expect(check({ rows, starts: [good()] })).resolves.toMatchObject(off);
  });

  it("the manifest and the row are both gone", async () => {
    const rows = catalogue(100).slice(100);
    await expect(check({ rows, starts: [good()] })).resolves.toMatchObject(off);
  });

  it("says nothing within the allowance, or with no stored start", async () => {
    await expect(check({ rows: catalogue(0, 393), starts: [good()] })).resolves.toMatchObject({ result: { action: "pass" } });
    await expect(check({ rows: catalogue(0, 250), starts: [] })).resolves.toMatchObject({ result: { action: "pass" } });
  });

  it("sends its own alert beside the one for a missing tool, and stores the new number", async () => {
    const { db, writes } = fakeDb({ rows: catalogue(1, 250), starts: [good()] });
    await reportAndRecordToolCheck(await runStartupToolCheck({ db, commit: NEW }), { db });
    expect(alertOnce.mock.calls.map((c) => (c[2] as { subject: string }).subject)).toEqual([
      "1 tool on sale did not load at startup",
      "150 fewer tools are switched on than at the last start",
    ]);
    expect(writes).toEqual([[NEW, 249, 250, 1, 1]]);
  });
});

describe("the check never causes the outage itself", () => {
  it("lets the running build restart whatever is missing", async () => {
    await expect(check({ rows: catalogue(200), starts: [good()] }, LIVE)).resolves.toMatchObject({
      result: { action: "alert", reason: "large-loss-known-build" },
    });
  });

  it("lets a rollback to an older good build start, although newer tools are on sale", async () => {
    const starts = [good({ commit_sha: "c".repeat(40), loaded: 500 }), good()];
    await expect(check({ rows: catalogue(100), starts }, LIVE)).resolves.toMatchObject({
      result: { action: "alert", reason: "large-loss-known-build" },
    });
  });

  it("starts when no good start is stored", async () => {
    await expect(check({ rows: catalogue(100), starts: [] })).resolves.toMatchObject({
      result: { action: "alert", reason: "large-loss-no-baseline" },
    });
  });

  it("starts on an empty database", async () => {
    registry.loaded = new Set(slugs(400));
    await expect(check({ rows: [], starts: [good()] })).resolves.toMatchObject({
      result: { action: "alert", reason: "database-has-no-tools" },
    });
  });

  it("starts when the commit is not a production one", async () => {
    await expect(check({ rows: catalogue(100), starts: [good()] }, null)).resolves.toMatchObject({ result: { action: "alert" } });
  });

  it("starts when its own query fails, and says that it did not check", async () => {
    const outcome = await check({ rows: [], starts: [], failReads: new Error('relation "startup_tool_counts" does not exist') });
    expect(outcome).toEqual({ commit: NEW, counts: null, result: null });
    await reportAndRecordToolCheck(outcome, { db: fakeDb({ rows: [], starts: [] }).db });
    expect(alertOnce.mock.calls[0]?.[2]).toMatchObject({ subject: expect.stringContaining("without checking") });
  });

  it("names the missing tools once the database can be read again", async () => {
    vi.useFakeTimers();
    const state = { rows: catalogue(1), starts: [good()], failReads: new Error("down") as unknown };
    const { db, writes } = fakeDb(state);
    const outcome = await runStartupToolCheck({ db, commit: NEW });
    await reportAndRecordToolCheck(outcome, { db, retryMs: 1000 });
    expect(writes).toEqual([]);
    state.failReads = undefined;
    await vi.advanceTimersByTimeAsync(1100);
    expect(alertOnce.mock.calls.map((c) => (c[2] as { body: string }).body)).toEqual([
      expect.stringContaining("could not read the database"),
      expect.stringContaining("Missing: tool-0"),
    ]);
    expect(writes).toEqual([[NEW, 399, 400, 1, 1]]);
  });
});

describe("after the server listens", () => {
  it("names the missing tool in one alert and stores the start", async () => {
    const { db, writes } = fakeDb({ rows: catalogue(1), starts: [good()] });
    await reportAndRecordToolCheck(await runStartupToolCheck({ db, commit: NEW }), { db });
    expect(alertOnce).toHaveBeenCalledTimes(1);
    expect(alertOnce.mock.calls[0]?.[2]).toMatchObject({
      subject: "1 tool on sale did not load at startup", severity: "warning", body: expect.stringContaining("tool-0"),
    });
    expect(writes).toEqual([[NEW, 399, 400, 1, 1]]);
  });

  it("uses the same alert key for the same missing tools and another for others", async () => {
    for (const lost of [1, 1, 2]) {
      const { db } = fakeDb({ rows: catalogue(lost), starts: [good()] });
      await reportAndRecordToolCheck(await runStartupToolCheck({ db, commit: NEW }), { db });
    }
    const keys = alertOnce.mock.calls.map((c) => c[0]);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("sends nothing when everything is loaded, and stores nothing outside production", async () => {
    const { db, writes } = fakeDb({ rows: catalogue(0), starts: [] });
    await reportAndRecordToolCheck(await runStartupToolCheck({ db, commit: null }), { db });
    expect(alertOnce).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("keeps trying to store the start, and a failed alert does not stop it", async () => {
    vi.useFakeTimers();
    alertOnce.mockRejectedValueOnce(new Error("bus down"));
    const { db, writes } = fakeDb({ rows: catalogue(1), starts: [], failWrites: 2 });
    await reportAndRecordToolCheck(await runStartupToolCheck({ db, commit: NEW }), { db, retryMs: 1000 });
    expect(writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(2100);
    expect(writes).toHaveLength(1);
  });
});

describe("index.ts runs the check", () => {
  // Read as text: importing index.ts would start the server.
  const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
  const at = (pattern: RegExp) => source.search(pattern);

  it("waits for it after the migrations and before the server listens", () => {
    const run = at(/^ {2}const toolCheck = await runStartupToolCheck\(/m);
    expect(run).toBeGreaterThan(at(/\brunStartupMigrations\(/));
    expect(at(/\brunStartupMigrations\(/)).toBeGreaterThan(-1);
    expect(at(/= serve\(/)).toBeGreaterThan(run);
  });

  it("reports and stores the start once the server listens", () => {
    expect(at(/^ {4}void reportAndRecordToolCheck\(toolCheck\);/m)).toBeGreaterThan(at(/= serve\(/));
    expect(at(/= serve\(/)).toBeGreaterThan(-1);
  });
});
