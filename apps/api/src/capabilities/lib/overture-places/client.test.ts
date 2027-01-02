import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerRequest, WorkerResponse } from "./shared.js";

/** A fake worker: answers each request through `respond`, records what it was sent. */
class FakeChild extends EventEmitter {
  connected = true;
  sent: WorkerRequest[] = [];
  constructor(private respond: (req: WorkerRequest, self: FakeChild) => WorkerResponse | null) { super(); }
  sendError: Error | null = null;
  send(req: WorkerRequest, cb?: (err: Error | null) => void) {
    this.sent.push(req);
    if (this.sendError) { const e = this.sendError; queueMicrotask(() => cb?.(e)); return false; }
    const reply = this.respond(req, this);
    if (reply) queueMicrotask(() => this.emit("message", reply));
    return true;
  }
  kill() { this.connected = false; queueMicrotask(() => this.emit("exit", null)); return true; }
}

const children: FakeChild[] = [];
let respond: (req: WorkerRequest, self: FakeChild) => WorkerResponse | null = () => null;
let sendError: Error | null = null;
let forked: unknown[] = [];
vi.mock("node:child_process", () => ({
  fork: (...args: unknown[]) => { forked = args; const c = new FakeChild(respond); c.sendError = sendError; children.push(c); return c; },
}));
vi.mock("./shared.js", async (orig) => ({
  ...(await orig<typeof import("./shared.js")>()),
  resolvePlacesRelease: async () => ({ release: "2026-10-21.0", files: ["s3://x"] }),
}));

const { MAX_BUSINESS_WAITING, queryBusinesses, queryPlaces, requireSearchTime, stopPlacesWorker } = await import("./client.js");
const { runAsCaller } = await import("../../../lib/caller-scope.js");
const { setCostDeadline, withCallCost } = await import("../../../lib/call-cost.js");
const { shouldCountAgainstCapability } = await import("../../../lib/execution-outcome.js");
const q = { latitude: 59, longitude: 18, radius_m: 100, query: null, category: null, limit: 1 };
const ok = (req: WorkerRequest, retire = false): WorkerResponse =>
  ({ id: req.id, ok: true, result: { release: req.release.release, files_scanned: 1, rows: [] }, retire });

describe("places worker client", () => {
  afterEach(() => { stopPlacesWorker(); children.length = 0; });

  it("reuses one worker across calls and passes the resolved release", async () => {
    respond = (req) => ok(req);
    await queryPlaces(q);
    await queryPlaces(q);
    expect(children).toHaveLength(1);
    expect(children[0].sent[0].release.release).toBe("2026-10-21.0");
  });

  it("forks a fresh worker after one retires, instead of sending into its exit", async () => {
    // The retiring worker exits only after its reply is delivered; a call sent
    // to it in that window would be lost (the race seen in the live run).
    respond = (req, self) => (self === children[0] ? ok(req, true) : ok(req));
    await queryPlaces(q);
    await queryPlaces(q);
    expect(children).toHaveLength(2);
    expect(children[0].sent).toHaveLength(1);
    expect(children[1].sent).toHaveLength(1);
  });

  it("rejects the call, without an uncaught exception, on a spawn 'error' or a failed IPC send", async () => {
    respond = (_req, self) => { queueMicrotask(() => self.emit("error", new Error("spawn EAGAIN"))); return null; };
    await expect(queryPlaces(q)).rejects.toThrow(/worker failed: spawn EAGAIN/);
    sendError = new Error("EPIPE");
    respond = (req) => ok(req);
    await expect(queryPlaces(q)).rejects.toThrow(/worker failed: EPIPE/);
    sendError = null;
    // The failed worker was dropped; the next call forks a healthy one.
    await expect(queryPlaces(q)).resolves.toBeDefined();
  });

  it("refuses at once beyond the queue bound, as rate limited", async () => {
    respond = () => null; // the running call never answers
    const running = queryPlaces(q).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0)); // let it leave the queue and start
    const waiting = [1, 2, 3, 4].map(() => queryPlaces(q));
    await expect(queryPlaces(q)).rejects.toThrow(/rate limited: too many searches queued/);
    respond = (req) => ok(req);
    stopPlacesWorker(); // the stuck call fails; the queued ones run on fresh workers
    await running;
    await expect(Promise.all(waiting)).resolves.toHaveLength(4);
  });

  it("surfaces a worker error and a worker crash as errors", async () => {
    respond = (req) => ({ id: req.id, ok: false, error: "boom", retire: false });
    await expect(queryPlaces(q)).rejects.toThrow(/failed: boom/);
    respond = (_req, self) => { queueMicrotask(() => self.emit("exit", 1)); return null; };
    stopPlacesWorker();
    await expect(queryPlaces(q)).rejects.toThrow(/exited \(code 1\)/);
  });
});

describe("local-business-search beside places-search", () => {
  const business = { box: { west: 11, east: 12, south: 57, north: 58 }, circle: null, categories: ["hotel"], brand: null, licenses: [], limit: 1, offset: 0 };
  const search = (caller: string, seconds = 50) =>
    runAsCaller(caller, () => withCallCost(() => { setCostDeadline(seconds * 1000); return queryBusinesses(business); }, 1));
  /** The outcome so far, without waiting for one. */
  const watch = (call: Promise<unknown>) => {
    const seen = { state: "waiting" };
    call.then(() => { seen.state = "answered"; }, (err: Error) => { seen.state = err.message; });
    return seen;
  };
  const passes = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const businessOnly = (answer: (req: WorkerRequest) => WorkerResponse | null) => (req: WorkerRequest) => (req.job.kind === "search" ? ok(req) : answer(req));

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(async () => { await passes(120_000); stopPlacesWorker(); children.length = 0; vi.useRealTimers(); });

  it("never delays or refuses a places-search, however many large searches run and wait", async () => {
    respond = businessOnly(() => null); // no business search ever answers
    const searches = ["a", "b", "c", "d"].map((caller) => watch(search(caller)));
    await passes(0);
    // As many as places-search takes on its own: one running and four waiting.
    const places = [queryPlaces(q)];
    await passes(0);
    for (let i = 0; i < 4; i++) places.push(queryPlaces(q));
    const seen = places.map(watch);
    await passes(0);
    expect(seen.map((s) => s.state)).toEqual(Array(5).fill("answered"));
    expect(searches[0].state).toBe("waiting");
    // Each tool has its own worker, so a large search stopped or retired takes no places-search with it.
    expect(children.map((c) => c.sent.map((m) => m.job.kind))).toEqual([["businesses"], Array(5).fill("search")]);
  });

  it("runs one search per caller and keeps at most two waiting; the rest are refused as busy", async () => {
    respond = businessOnly(() => null);
    const calls = ["a", "a", "b", "c", "d"].map((caller) => watch(search(caller)));
    await passes(0);
    expect(MAX_BUSINESS_WAITING).toBe(2);
    expect(calls.map((c) => c.state)).toEqual(["waiting", expect.stringMatching(/your previous search is still running.*not charged/), "waiting", "waiting", expect.stringMatching(/other searches are running.*not charged/)]);
    expect(children[0].sent).toHaveLength(1);
  });

  it("lets the waiting ones run in turn, and the same caller again once done", async () => {
    respond = businessOnly((req) => ok(req));
    await expect(Promise.all(["a", "b", "c"].map((caller) => search(caller)))).resolves.toHaveLength(3);
    await expect(search("a")).resolves.toBeDefined();
    expect(children).toHaveLength(1);
  });

  it("stops a search when its call is out of time, and refuses a waiting one that can no longer fit", async () => {
    respond = businessOnly(() => null);
    const [first, second, late] = [watch(search("a", 50)), watch(search("b", 60)), watch(search("c", 30))];
    await passes(9_000);
    expect(late.state).toMatch(/other searches are running/);
    await passes(39_900);
    expect(first.state).toBe("waiting");
    expect(children[0].connected).toBe(true);
    await passes(200);
    expect(first.state).toMatch(/^Upstream unavailable: .*timeout: .*not charged/);
    expect(children[0].connected).toBe(false); // the query does not run on for a caller that has gone
    expect(second.state).toMatch(/other searches are running/);
    respond = businessOnly((req) => ok(req));
    await expect(search("a")).resolves.toBeDefined();
  });

  // Dispatch does not count its own timeout against a tool. This tool stops a search just before that, so its own must not count either.
  it.each([
    [20, false],
    [30, false],
    [40, false],
    [50, true], // the whole default time, two to five times what the largest areas take
    [60, true],
  ])("with %i seconds for the call, a search that times out counts against the tool: %s", async (seconds, counts) => {
    respond = businessOnly(() => null);
    const failed = search("a", seconds).catch((err: unknown) => err);
    await passes(seconds * 1000);
    const err = await failed;
    expect((err as Error).message).toMatch(/timeout: .*not charged/);
    expect(shouldCountAgainstCapability(err)).toBe(counts);
  });

  it.each([5, 10, 15, 18.9])("refuses a call given %s seconds before it asks anyone, as the caller's to change and not counted", async (seconds) => {
    const err = await withCallCost(async () => { setCostDeadline(seconds * 1000); return requireSearchTime(); }, 1).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/^'timeout_seconds' must be at least 20 .*Nothing was searched/);
    expect((err as { details: unknown }).details).toMatchObject({ field: "timeout_seconds", fix: expect.stringMatching(/^Send 'timeout_seconds' between 20 and 60/), retryable: false });
    expect(shouldCountAgainstCapability(err)).toBe(false);
  });

  it.each([20, 50, 60, null])("lets a call with %s seconds search", async (seconds) => {
    await expect(withCallCost(async () => { if (seconds) setCostDeadline(seconds * 1000); return requireSearchTime(); }, 1)).resolves.toBeUndefined();
  });
});

describe("startWorker", () => {
  it("starts this folder's worker with no argument and no setting from elsewhere", async () => {
    respond = (req) => ok(req);
    await queryPlaces(q);
    expect(forked).toEqual([expect.stringMatching(/overture-places\/worker\.ts$/), [], { execArgv: ["--import", "tsx"], stdio: ["ignore", "ignore", "inherit", "ipc"] }]);
    stopPlacesWorker();
  });
});
