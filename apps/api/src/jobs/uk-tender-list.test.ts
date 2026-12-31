/**
 * The loop that keeps the uk-tender-search list warm, with the real list code
 * and a stubbed source: when it reads, when it does not, and what it reports.
 */
import { setImmediate as realTurn } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const markJobSuccess = vi.fn();
const state: { tool: { isActive: boolean; lifecycleState: string } | null; dbDown: boolean; asked: number; stopping: boolean } = {
  tool: null, dbDown: false, asked: 0, stopping: false,
};
vi.mock("../lib/shutdown.js", async (original) => ({ ...(await original<typeof import("../lib/shutdown.js")>()), isShuttingDown: () => state.stopping }));
vi.mock("../lib/job-heartbeats.js", () => ({ markJobSuccess }));
vi.mock("../db/index.js", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            state.asked++;
            if (state.dbDown) throw new Error("db down");
            return state.tool ? [state.tool] : [];
          },
        }),
      }),
    }),
  }),
}));

const MINUTE = 60_000;
const START = new Date("2026-12-23T12:00:00Z").getTime();
/** The first tick comes ten seconds after the start; lib/event-triggers.ts tests a new deploy from 30 seconds. */
const FIRST_TICK = 10_000;
/** Minutes after the first tick at which the source was asked. */
const reads: number[] = [];
const inits: RequestInit[] = [];
let status = 200;
let answerAfterMs = 0;
let body = "";
let tool: typeof import("../capabilities/uk-tender-search.js");
let search: (input: Record<string, unknown>) => Promise<{ output: Record<string, any> }>;

beforeEach(async () => {
  vi.resetModules();
  tool = await import("../capabilities/uk-tender-search.js");
  search = (await import("../capabilities/index.js")).getExecutor("uk-tender-search")! as typeof search;
  body = JSON.stringify({
    hitCount: tool.MIN_NOTICES,
    noticeList: Array.from({ length: tool.MIN_NOTICES }, (_, i) => ({
      item: {
        id: `n-${i}`, noticeIdentifier: `ref-${i}`, title: "Cleaning", description: "Offices", organisationName: "Example Council", cpvCodes: "90910000",
        regionText: "Wales", valueLow: 5000, valueHigh: 9000, noticeType: "Contract", noticeStatus: "Open", publishedDate: "2026-12-01T10:00:00Z",
        deadlineDate: "2029-01-31T12:00:00Z", start: "2029-03-01T00:00:00Z", end: "2030-03-01T00:00:00Z", isSuitableForSme: true, isSuitableForVco: false,
      },
    })),
  });
  vi.useFakeTimers({ now: START });
  reads.length = 0;
  inits.length = 0;
  markJobSuccess.mockReset();
  status = 200;
  answerAfterMs = 0;
  Object.assign(state, { tool: { isActive: true, lifecycleState: "active" }, dbDown: false, asked: 0, stopping: false });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    reads.push((Date.now() - START - FIRST_TICK) / MINUTE);
    inits.push(init);
    if (answerAfterMs) await new Promise((done) => setTimeout(done, answerAfterMs));
    return new Response(status === 200 ? body : "{}", { status });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const start = async () => (await import("./uk-tender-list.js")).startUkTenderList();
/** Then two real turns: the tool hands the thread back while it reads a list, and that is not on the test's clock. */
const minutes = async (n: number) => {
  await vi.advanceTimersByTimeAsync(n * MINUTE);
  await realTurn();
  await realTurn();
};

describe("uk-tender-list", () => {
  it("reads ten seconds after the start, then every half hour, with one request each", async () => {
    await start();
    await vi.advanceTimersByTimeAsync(FIRST_TICK - 1);
    expect(reads).toEqual([]);
    await minutes(100);
    expect(reads.map(Math.round)).toEqual([0, 30, 60, 90]);
    expect(new Headers(inits[0].headers).get("User-Agent")).toMatch(/\S/);
    expect(inits[0].method).toBe("POST");
    expect(markJobSuccess).toHaveBeenCalledWith("uk-tender-list");
  });

  it("callers and scheduled tests answer from its list and start no read of their own", async () => {
    await start();
    await minutes(2);
    for (let i = 0; i < 12; i++) {
      await minutes(5);
      const { output } = await search({ keywords: "cleaning" });
      expect(output.result).toBe("found");
      expect(Date.now() - Date.parse(output.list_read_at)).toBeLessThanOrEqual(30 * MINUTE);
    }
    expect(reads).toEqual([0, 30, 60]);
  });

  it.each([
    ["is not active", { isActive: false, lifecycleState: "active" }],
    ["is suspended", { isActive: true, lifecycleState: "suspended" }],
    ["is deactivated", { isActive: true, lifecycleState: "deactivated" }],
  ])("reads nothing while the tool %s, and that is no fault", async (_name, row) => {
    state.tool = row;
    await start();
    await minutes(60);
    expect(reads).toEqual([]);
    expect(markJobSuccess).toHaveBeenCalled();
    state.tool = { isActive: true, lifecycleState: "probation" };
    await minutes(5);
    expect(reads).toHaveLength(1);
  });

  it("reads for a tool that is not in the catalogue yet, so that onboarding's first run answers at once", async () => {
    state.tool = null;
    await start();
    await minutes(1);
    expect(reads).toEqual([0]);
    expect((await search({ keywords: "cleaning" })).output.result).toBe("found");
    expect(reads).toEqual([0]);
  });

  it.each([5_000, 20_000, 32_000])("answers the tests that start 30 seconds after a deploy when the source takes %i ms", async (ms) => {
    answerAfterMs = ms;
    await start();
    await vi.advanceTimersByTimeAsync(30_000);
    const test = search({ keywords: "cleaning" }).then((answer) => answer.output.result, (err: Error) => err.message);
    // Second by second: reading the list in takes real turns, which jump past no deadline this way.
    for (let s = 0; s < 13; s++) {
      await vi.advanceTimersByTimeAsync(1_000);
      await realTurn();
      await realTurn();
    }
    expect(await test).toBe("found");
    expect(reads).toEqual([0]);
  });

  it.each([403, 429, 500, 503])("waits longer after each failure (%i), reports none of them as success, and starts afresh after a good read", async (code) => {
    status = code;
    await start();
    await minutes(300);
    expect(reads).toEqual([0, 5, 15, 35, 75, 135, 195, 255]);
    expect(markJobSuccess).not.toHaveBeenCalled();
    status = 200;
    await minutes(50);
    expect(reads.slice(8)).toEqual([315, 345]);
    expect(markJobSuccess).toHaveBeenCalled();
    status = code;
    await minutes(45);
    expect(reads.slice(10)).toEqual([375, 380, 390]);
  });

  it("never has two reads under way, also when a caller asks during its read", async () => {
    answerAfterMs = 20_000;
    await start();
    await vi.advanceTimersByTimeAsync(FIRST_TICK);
    const caller = expect(search({ keywords: "cleaning" })).rejects.toMatchObject({ code: "list_being_read" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reads).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);
    await caller;
    expect((await search({ keywords: "cleaning" })).output.result).toBe("found");
    expect(reads).toHaveLength(1);
  });

  it("stands still while its own tick is not over", async () => {
    answerAfterMs = 12 * MINUTE;
    await start();
    await minutes(11);
    expect(reads).toEqual([0]);
    expect(state.asked).toBe(1);
    expect(markJobSuccess).not.toHaveBeenCalled();
  });

  it("does not ask, and reports no success, when a caller's read failed moments ago", async () => {
    status = 500;
    await start();
    await vi.advanceTimersByTimeAsync(FIRST_TICK / 2);
    await expect(search({ keywords: "cleaning" })).rejects.toMatchObject({ code: "HTTP 500" });
    await minutes(1);
    expect(reads).toHaveLength(1);
    expect(state.asked).toBe(1);
    expect(markJobSuccess).not.toHaveBeenCalled();
    await minutes(5);
    expect(reads.slice(1)).toEqual([5]);
  });

  it("asks nothing, of the catalogue or the source, once the server is shutting down", async () => {
    await start();
    await minutes(3);
    expect([reads, state.asked]).toEqual([[0], 1]);
    markJobSuccess.mockReset();
    state.stopping = true;
    await minutes(60);
    expect([reads, state.asked]).toEqual([[0], 1]);
    expect(markJobSuccess).not.toHaveBeenCalled();
  });

  it("reports no success when the catalogue cannot be read", async () => {
    state.dbDown = true;
    await start();
    await minutes(20);
    expect(reads).toEqual([]);
    expect(markJobSuccess).not.toHaveBeenCalled();
  });
});
