import { describe, expect, it, vi } from "vitest";
import { SQL } from "drizzle-orm";

const executed: unknown[] = [];
const getDb = vi.hoisted(() => vi.fn());
vi.mock("../db/index.js", () => ({ getDb }));
vi.mock("../lib/job-coordinator.js", () => ({ registerJobSync: vi.fn() }));

import { runModelUpdatesOnce, detect, fetchModelList, dbLedger, versionOf, familyOf, type Ledger } from "./model-updates.js";
import { MODELS, MODEL_CANDIDATES } from "../lib/models.js";
import type { CompareReport } from "../lib/model-compare.js";

const env = { ANTHROPIC_API_KEY: "k", BUS_GITHUB_TOKEN: "t", BUS_REPO: "o/r" } as unknown as NodeJS.ProcessEnv;

function memoryLedger(): Ledger & { keys: Map<string, string> } {
  const keys = new Map<string, string>();
  return {
    keys,
    claim: async (k) => (keys.has(k) ? false : (keys.set(k, ""), true)),
    finish: async (k, n) => { keys.set(k, n); },
    release: async (k) => { keys.delete(k); },
    fail: async () => {},
  };
}
const listFetch = (ids: string[]) => (async () => new Response(JSON.stringify({ data: ids.map((id) => ({ id })), has_more: false }), { status: 200 })) as unknown as typeof fetch;
const allPinned = () => [...new Set(Object.values(MODELS).map((m) => m.id))];
const okReport = { ok: true, role: "capability_default", current_model: "a", candidate_model: "b", capabilities: 0, runs: 0, exercised_runs: 0, current_passes: 0, candidate_passes: 0, candidate_regressions: 0, cost_compared_runs: 0, current_cost_cents: 0, candidate_cost_cents: 0, total_cost_cents: 0, max_cost_cents: 50, stopped_by_cost_cap: false, stopped_by_deadline: false, not_run: 0, current_avg_ms: null, candidate_avg_ms: null, failures: [], warnings: [], skipped: [], results: [] } as CompareReport;
const candidateIds = () => Object.values(MODEL_CANDIDATES).map((c) => c!.entry.id);

describe("detection", () => {
  it("posts once for a newer model of the same family, and not again", async () => {
    const ledger = memoryLedger();
    const deliver = vi.fn(async () => true);
    const listed = [...allPinned(), ...candidateIds(), "claude-haiku-9-9"];
    const args = { env, fetch: listFetch(listed), ledger, deliver, compare: async () => okReport };
    const first = await runModelUpdatesOnce(args);
    expect(first.posted_new).toEqual(["claude-haiku-9-9"]);
    const newPosts = () => (deliver.mock.calls as unknown as Array<[{ subject: string }]>).filter((c) => c[0].subject.includes("claude-haiku-9-9")).length;
    expect(newPosts()).toBe(1);
    await runModelUpdatesOnce(args);
    expect(newPosts()).toBe(1);
  });

  it("does not post when nothing newer is listed", async () => {
    const deliver = vi.fn(async () => true);
    const out = await runModelUpdatesOnce({ env, fetch: listFetch([...allPinned(), ...candidateIds()]), ledger: memoryLedger(), deliver, compare: async () => okReport });
    expect(out.posted_new).toEqual([]);
    expect(out.posted_gone).toEqual([]);
    // only the comparison post may exist
    expect((deliver.mock.calls as unknown as Array<[{ subject: string }]>).every((c) => c[0].subject.startsWith("Model comparison"))).toBe(true);
  });

  it("flags a pinned id the list no longer holds", async () => {
    const [first, ...rest] = allPinned();
    const out = await runModelUpdatesOnce({ env, fetch: listFetch([...rest, ...candidateIds()]), ledger: memoryLedger(), deliver: vi.fn(async () => true), compare: async () => okReport });
    expect(out.posted_gone).toContain(first);
  });

  it("a failing list fetch neither throws nor posts", async () => {
    const deliver = vi.fn(async () => true);
    const failing = (async () => { throw new Error("network down"); }) as unknown as typeof fetch;
    const out = await runModelUpdatesOnce({ env, fetch: failing, ledger: memoryLedger(), deliver, compare: async () => okReport });
    expect(out.listed).toBeNull();
    expect(out.posted_new).toEqual([]);
    expect(deliver.mock.calls.every((c) => (c[0] as { subject: string }).subject.startsWith("Model comparison"))).toBe(true);
  });

  it("a non-200 or malformed list is treated as a failed fetch", async () => {
    expect(await fetchModelList("k", (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch)).toBeNull();
    expect(await fetchModelList("k", (async () => new Response("{not json", { status: 200 })) as unknown as typeof fetch)).toBeNull();
  });

  it("releases the claim when the bus is unreachable, so a later day retries", async () => {
    const ledger = memoryLedger();
    await runModelUpdatesOnce({ env, fetch: listFetch([...allPinned(), ...candidateIds(), "claude-haiku-9-9"]), ledger, deliver: vi.fn(async () => false), compare: async () => okReport });
    expect(ledger.keys.has("model-update:new:claude-haiku-9-9")).toBe(false);
  });

  it("parses ids and compares versions", () => {
    expect(familyOf("claude-sonnet-5-5")).toBe("sonnet");
    expect(versionOf("claude-sonnet-5-5")).toEqual([5, 5]);
    expect(versionOf("claude-haiku-4-5-20251001")).toEqual([4, 5]);
    const d = detect([{ id: "claude-sonnet-4-6" }, { id: "claude-sonnet-5-5" }], [{ role: "capability_reasoning", pinned: "claude-sonnet-4-6" }]);
    expect([...d.newer.keys()]).toEqual(["claude-sonnet-5-5"]);
  });
});

describe("comparison step", () => {
  it("spends nothing and checks nothing when the bus or key is missing", async () => {
    const fetchSpy = vi.fn();
    const compare = vi.fn();
    const noBus = await runModelUpdatesOnce({ env: { ANTHROPIC_API_KEY: "k" } as unknown as NodeJS.ProcessEnv, fetch: fetchSpy as never, ledger: memoryLedger(), compare });
    const noKey = await runModelUpdatesOnce({ env: { BUS_GITHUB_TOKEN: "t", BUS_REPO: "o/r" } as unknown as NodeJS.ProcessEnv, fetch: fetchSpy as never, ledger: memoryLedger(), compare });
    expect(noBus.skipped).toBeTruthy();
    expect(noKey.skipped).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(compare).not.toHaveBeenCalled();
  });

  it("compares a candidate once and posts the aggregate", async () => {
    const ledger = memoryLedger();
    const compare = vi.fn(async () => okReport);
    const deliver = vi.fn(async () => true);
    const args = { env, fetch: listFetch([...allPinned(), ...candidateIds()]), ledger, deliver, compare };
    const a = await runModelUpdatesOnce(args);
    expect(a.compared).toBeTruthy();
    const b = await runModelUpdatesOnce(args);
    expect(compare).toHaveBeenCalledTimes(2); // one role per tick: two candidate roles share two ticks
    expect(b.compared).not.toBe(a.compared);
    await runModelUpdatesOnce(args);
    await runModelUpdatesOnce(args);
    expect(compare.mock.calls.length).toBe(Object.keys(MODEL_CANDIDATES).length);
  });

  it("keeps the claim and counts a failure when the bus drops the comparison post", async () => {
    const fail = vi.fn(async () => {});
    const finish = vi.fn(async () => {});
    const ledger = { ...memoryLedger(), fail, finish };
    const out = await runModelUpdatesOnce({ env, fetch: listFetch([...allPinned(), ...candidateIds()]), ledger, deliver: vi.fn(async () => false), compare: async () => okReport });
    expect(fail).toHaveBeenCalledTimes(1);
    expect(out.compared).toBeNull();
    expect(finish.mock.calls.filter((c) => String((c as unknown[])[0]).includes(":cmp:"))).toHaveLength(0);
  });

  it("a throwing comparison is recorded as a failure and never escapes", async () => {
    const fail = vi.fn(async () => {});
    const ledger = { ...memoryLedger(), fail };
    const out = await runModelUpdatesOnce({ env, fetch: listFetch([...allPinned(), ...candidateIds()]), ledger, deliver: vi.fn(async () => true), compare: async () => { throw new Error("boom"); } });
    expect(fail).toHaveBeenCalledTimes(1);
    expect(out.compared).toBeNull();
  });
});

describe("dbLedger SQL", () => {
  it("binds no Date or Buffer, only strings and numbers (PR-43)", async () => {
    executed.length = 0;
    getDb.mockReturnValue({ execute: async (q: unknown) => { executed.push(q); return []; } });
    await dbLedger.claim("model-update:new:x");
    await dbLedger.finish("model-update:new:x", "note");
    await dbLedger.release("model-update:new:x");
    await dbLedger.fail("model-update:new:x", "oops");
    expect(executed.length).toBe(5);
    const params: unknown[] = [];
    // Parameters appear as raw (non-SQL, non-StringChunk) chunks.
    const collect = (q: unknown) => {
      if (q instanceof SQL) q.queryChunks.forEach(collect);
      else if (!(q && typeof q === "object" && "value" in (q as object))) params.push(q);
    };
    executed.forEach(collect);
    expect(params.length).toBeGreaterThan(0);
    for (const p of params) {
      expect(p instanceof Date).toBe(false);
      expect(Buffer.isBuffer(p)).toBe(false);
      expect(["string", "number"]).toContain(typeof p);
    }
  });
});
