/**
 * The bounds around one Lighthouse run (engine.ts), against a fake worker
 * process: the deadline, the queue, what the child is given, and what a
 * refused address or a site block does. No browser and no network.
 */
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runAsCaller } from "../../../lib/caller-scope.js";
import { recordFailure } from "../../../lib/circuit-breaker.js";
import { shouldCountAgainstCapability } from "../../../lib/execution-outcome.js";
import { UpstreamUnavailableError } from "../../../lib/upstream-result.js";
import { MAX_PER_CALLER, MAX_RUNNING, MIN_RUN_MS, STOP_MS, WORKER_HEAP_MB, measureWithLighthouse, type MeasureOptions } from "./engine.js";

const { logWarnMock } = vi.hoisted(() => ({ logWarnMock: vi.fn() }));
vi.mock("../../../lib/log.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/log.js")>()),
  logWarn: logWarnMock,
}));

/** The circuit breaker reaches for the database only once it has decided that a failure counts. */
vi.mock("../../../db/index.js", () => ({ getDb: () => { throw new Error("the breaker counted it"); } }));

const workerPath = fileURLToPath(new URL("./__fixtures__/fake-worker.mjs", import.meta.url));

const measure = (path: string, over: Partial<MeasureOptions> = {}) =>
  measureWithLighthouse({
    browserWSEndpoint: "ws://browser?token=secret-value",
    url: `https://example.test${path}`,
    strategy: "mobile",
    userAgent: "test",
    deadline: Date.now() + 48_500,
    checkRequest: async () => {},
    checkReached: () => {},
    checkDocument: () => {},
    workerPath,
    ...over,
  });
const as = <T,>(caller: string, call: () => Promise<T>) => runAsCaller(caller, call);
const failure = (run: Promise<unknown>) =>
  run.then(() => { throw new Error("expected a failure"); }, (e: unknown) => e as UpstreamUnavailableError);

/** Waits in real time, also while the clock is a fake one. */
const until = async (done: () => boolean) => { while (!done()) await new Promise((resolve) => setImmediate(resolve)); };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  logWarnMock.mockReset();
});

describe("one measurement", () => {
  it("returns the worker's report; the child gets a capped heap and nothing of our settings", async () => {
    vi.stubEnv("BROWSERLESS_API_KEY", "stays-in-the-api");
    const report = await measure("/ok");
    expect(report.score).toBe(0.5);
    const seen = JSON.parse(report.warnings[0]!) as { apiSetting: string | null; args: string[]; argv: string[]; strategy: string };
    expect(seen.apiSetting).toBeNull();
    expect(seen.args).toContain(`--max-old-space-size=${WORKER_HEAP_MB}`);
    expect(seen.argv).toEqual([]); // the browser address and its token never reach the process list
    expect(seen.strategy).toBe("mobile");
  });

  it("a run past its deadline is killed, process and all, and fails as a slow page, not retried", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    let over = false;
    let pid = 0;
    const checkRequest = async (url: string) => { pid = Number(new URL(url).searchParams.get("pid")); };
    const late = failure(measure("/hang", { deadline: Date.now() + MIN_RUN_MS + 200, checkRequest }));
    const alive = () => { try { return process.kill(pid, 0); } catch { return false; } };
    await until(() => pid > 0);
    void late.then(() => { over = true; });
    await vi.advanceTimersByTimeAsync(MIN_RUN_MS);
    expect(over).toBe(false);
    expect(alive()).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    const err = await late;
    await vi.advanceTimersByTimeAsync(STOP_MS); // this worker does not stop when asked
    vi.useRealTimers();
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(err).toMatchObject({ code: "timeout", retryable: false });
    expect(err.message).toMatch(/not charged/);
    try {
      await vi.waitFor(() => expect(alive(), "the worker outlived its deadline").toBe(false), { timeout: 5_000 });
    } finally {
      if (alive()) process.kill(pid, "SIGKILL");
    }
    // The slot is free again.
    await expect(measure("/ok")).resolves.toHaveProperty("score", 0.5);
  }, 60_000);

  it("is not started without the time for a whole run, about 35 seconds", async () => {
    const started = Date.now();
    const err = await failure(measure("/ok", { deadline: started + 35_000 }));
    expect(err).toMatchObject({ code: "timeout", ownBudget: true });
    expect(err.message, "trying again with the same limit cannot help").toMatch(/not charged\. On POST \/v1\/do send timeout_seconds 50 to 60, or leave it out\.$/);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  /** Would three of these in a row suspend the tool for everyone? */
  const countsAgainstUs = async (err: Error) => {
    const counts = shouldCountAgainstCapability(err);
    const breaker = await recordFailure("page-speed-test", err.message).then(() => false, () => true);
    expect(breaker, "the breaker and the outcome disagree").toBe(counts);
    return counts;
  };

  it("a page that uses up the time or the memory never counts against the tool", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    let asked = false;
    const slow = failure(measure("/hang", { deadline: Date.now() + MIN_RUN_MS + 300, checkRequest: async () => { asked = true; } }));
    await until(() => asked);
    await vi.advanceTimersByTimeAsync(MIN_RUN_MS + 400);
    const killed = await slow;
    vi.useRealTimers();
    expect(killed).toMatchObject({ code: "timeout", targetFault: true });
    expect(await countsAgainstUs(killed)).toBe(false);

    const heavy = await failure(measure("/full-heap"));
    expect(heavy).toMatchObject({ code: "out_of_memory", targetFault: true, retryable: false });
    expect(await countsAgainstUs(heavy)).toBe(false);

    // The browser session ends at the same deadline and can report it first.
    vi.useFakeTimers({ toFake: ["Date"] });
    asked = false;
    const deadline = Date.now() + MIN_RUN_MS + 300;
    const raced = failure(measure("/late-run-error?ms=800", { deadline, checkRequest: async () => { asked = true; } }));
    await until(() => asked);
    vi.setSystemTime(deadline - 200);
    const race = await raced;
    vi.useRealTimers();
    expect(race).toMatchObject({ code: "timeout", targetFault: true });
    expect(await countsAgainstUs(race)).toBe(false);
  }, 60_000);

  it("our own worker or browser service failing does count against the tool", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const stuck = failure(measure("/no-start", { deadline: Date.now() + MIN_RUN_MS + 300 }));
    await vi.advanceTimersByTimeAsync(MIN_RUN_MS + 400);
    const noStart = await stuck;
    vi.useRealTimers();
    const failures = [noStart, await failure(measure("/crash")), await failure(measure("/run-error")), await failure(measure("/connect")), await failure(measure("/not-ended"))];
    expect(failures.map((err) => err.code)).toEqual(["browser_no_start", "worker_stopped", "browser_run", "browser_connect", "browser_not_ended"]);
    expect(await Promise.all(failures.map(countsAgainstUs))).toEqual([true, true, true, true, true]);
    expect(failures.map((err) => err.retryable)).toEqual([false, false, false, true, false]);
  }, 60_000);

  it("a browser that cannot be reached is retryable, and its token stays out of the error and the log", async () => {
    const err = await failure(measure("/connect"));
    expect(err).toMatchObject({ code: "browser_connect", retryable: true });
    expect(err.message).not.toContain("secret-value");
    expect(JSON.stringify(logWarnMock.mock.calls)).toContain("socket hang up");
    expect(JSON.stringify(logWarnMock.mock.calls)).not.toContain("secret-value");
  });
});

describe("addresses the page asks for", () => {
  const refusal = new Error("private address");
  const checkRequest = async (url: string) => { if (url.includes("10.0.0.1")) throw refusal; };

  it("a browser that does not end is logged, also when the run had already failed for another reason", async () => {
    const logged = ["page-speed-browser-not-ended", expect.any(String), { detail: expect.stringContaining("no answer") }];
    await failure(measure("/not-ended"));
    expect(logWarnMock.mock.calls).toEqual([logged]);
    expect(JSON.stringify(logWarnMock.mock.calls)).not.toContain("secret-value");
    logWarnMock.mockClear();
    expect(await failure(measure("/refused-not-ended", { checkRequest }))).toBe(refusal);
    await vi.waitFor(() => expect(logWarnMock.mock.calls).toEqual([logged]), { timeout: 5_000 });
  });

  it("a refused redirect ends the measurement with that refusal", async () => {
    expect(await failure(measure("/redirect", { checkRequest }))).toBe(refusal);
  });

  it("a refused part of the page is only left out", async () => {
    expect((await measure("/part", { checkRequest })).warnings).toEqual(["part allowed: false"]);
    expect((await measure("/part")).warnings).toEqual(["part allowed: true"]);
  });

  it("the address a part came from is judged too, and a refusal ends the measurement", async () => {
    const seen: string[][] = [];
    const allowed = await measure("/reached", { checkReached: (...asked) => { seen.push(asked); } });
    expect(allowed.warnings).toEqual(["address allowed: true"]);
    expect(seen).toEqual([["https://example.test/reached", "192.0.2.7"]]);
    expect(await failure(measure("/reached", { checkReached: () => { throw refusal; } }))).toBe(refusal);
  });

  it("a run that ends without a report asks the worker to end the browser, and keeps its own error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "stop-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const note = join(dir, "note");
    const checkRequest = async (url: string) => { if (url.includes("10.0.0.1")) throw refusal; };
    // This worker reports a failure of its own when it is asked to stop, as the real one can once its browser is gone.
    expect(await failure(measure(`/stop?note=${note}`, { checkRequest }))).toBe(refusal);
    await vi.waitFor(() => expect(readFileSync(note, "utf8")).toBe("asked to stop"), { timeout: 5_000 });
    expect(logWarnMock).not.toHaveBeenCalled();
  });

  it("a site block ends the measurement", async () => {
    const block = new Error("site refused");
    const checkDocument: MeasureOptions["checkDocument"] = (seen) => { if (seen.status === 403) throw block; };
    expect(await failure(measure("/blocked", { checkDocument }))).toBe(block);
  });
});

describe("the queue", () => {
  const settled = (runs: Promise<unknown>[]) =>
    Promise.all(runs.map((run) => run.then(() => "ok", (e: UpstreamUnavailableError) => e.code)));

  it("three calls at once from one customer all run at once", async () => {
    const started = Date.now();
    const runs = as("one", () => settled([1, 2, 3].map(() => measure("/ok?ms=3000"))));
    expect(await runs).toEqual(["ok", "ok", "ok"]);
    expect(Date.now() - started, "one of them waited").toBeLessThan(5_900);
  }, 60_000);

  it("a large batch from one customer leaves a place for another", async () => {
    let batchDone = false;
    const batch = as("batch", () => settled(Array.from({ length: 15 }, () => measure("/ok?ms=3000"))));
    void batch.then(() => { batchDone = true; });
    await expect(as("other", () => measure("/ok"))).resolves.toHaveProperty("score", 0.5);
    expect(batchDone, "the other customer waited for the batch").toBe(false);
    const results = await batch;
    // Three run, two wait for a place and get one, the rest are told at once.
    expect(results.filter((r) => r === "ok")).toHaveLength(MAX_PER_CALLER + 2);
    expect(results.filter((r) => r === "busy")).toHaveLength(10);
  }, 60_000);

  it("a call that can no longer have a whole run is refused straight away, unbilled, and never run late", async () => {
    const running = ["a", "b"].map((caller) => as(caller, () => settled(Array.from({ length: MAX_RUNNING / 2 }, () => measure("/ok?ms=2500")))));
    const started = Date.now();
    const err = await failure(as("late", () => measure("/ok", { deadline: started + 35_000 })));
    expect(err).toMatchObject({ code: "busy", retryable: false, ownBudget: true });
    expect(err.message).toMatch(/not charged/);
    expect(Date.now() - started).toBeLessThan(1_000);
    // With half a second to spare it waits that long and no longer.
    expect(await failure(as("late", () => measure("/ok", { deadline: Date.now() + MIN_RUN_MS + 500 })))).toMatchObject({ code: "busy" });
    expect(Date.now() - started).toBeLessThan(2_400);
    expect((await Promise.all(running)).flat()).toEqual(Array(MAX_RUNNING).fill("ok"));
  }, 60_000);

  it("a page gets the same load wait whether its call waited or not", async () => {
    const loadWait = (report: { warnings: string[] }) => (JSON.parse(report.warnings[0]!) as { loadWaitMs: number }).loadWaitMs;
    const direct = loadWait(await measure("/ok"));
    const running = ["a", "b"].map((caller) => as(caller, () => settled(Array.from({ length: MAX_RUNNING / 2 }, () => measure("/ok?ms=1500")))));
    const started = Date.now();
    const waited = loadWait(await as("queued", () => measure("/ok")));
    expect(Date.now() - started, "it did not wait").toBeGreaterThan(1_000);
    expect(direct).toBe(10_000);
    expect(waited).toBe(direct);
    await Promise.all(running);
  }, 60_000);
});
