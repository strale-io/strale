/**
 * The bounds around one Lighthouse run (engine.ts), against a fake worker
 * process: the deadline, the queue, what the child is given, and what a
 * refused address or a site block does. No browser and no network.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { UpstreamUnavailableError } from "../../../lib/upstream-result.js";
import { MAX_RUNNING, MAX_WAITING, MIN_RUN_MS, WORKER_HEAP_MB, measureWithLighthouse, type MeasureOptions } from "./engine.js";

const { logWarnMock } = vi.hoisted(() => ({ logWarnMock: vi.fn() }));
vi.mock("../../../lib/log.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/log.js")>()),
  logWarn: logWarnMock,
}));

const workerPath = fileURLToPath(new URL("./__fixtures__/fake-worker.mjs", import.meta.url));

const measure = (path: string, over: Partial<MeasureOptions> = {}) =>
  measureWithLighthouse({
    browserWSEndpoint: "ws://browser?token=secret-value",
    url: `https://example.test${path}`,
    strategy: "mobile",
    userAgent: "test",
    deadline: Date.now() + 30_000,
    checkRequest: async () => {},
    checkDocument: () => {},
    workerPath,
    ...over,
  });
const failure = (run: Promise<unknown>) =>
  run.then(() => { throw new Error("expected a failure"); }, (e: unknown) => e as UpstreamUnavailableError);

afterEach(() => {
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

  it("a run past its deadline is killed and fails as a timeout, not retried", async () => {
    const started = Date.now();
    const err = await failure(measure("/hang", { deadline: started + MIN_RUN_MS + 300 }));
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(err).toMatchObject({ code: "timeout", retryable: false });
    expect(err.message).toMatch(/not charged/);
    expect(Date.now() - started).toBeLessThan(MIN_RUN_MS + 5_000);
    // The slot is free again.
    await expect(measure("/ok")).resolves.toHaveProperty("score", 0.5);
  }, 30_000);

  it("is not started at all when it could no longer finish", async () => {
    const started = Date.now();
    expect(await failure(measure("/ok", { deadline: started + MIN_RUN_MS - 1 }))).toMatchObject({ code: "timeout" });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("a worker that dies or loses the browser fails plainly", async () => {
    expect(await failure(measure("/crash"))).toMatchObject({ code: "worker_stopped", retryable: false });
    expect(await failure(measure("/run-error"))).toMatchObject({ code: "browser_run", retryable: false });
  });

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

  it("a refused redirect ends the measurement with that refusal", async () => {
    expect(await failure(measure("/redirect", { checkRequest }))).toBe(refusal);
  });

  it("a refused part of the page is only left out", async () => {
    expect((await measure("/part", { checkRequest })).warnings).toEqual(["part allowed: false"]);
    expect((await measure("/part")).warnings).toEqual(["part allowed: true"]);
  });

  it("a site block ends the measurement", async () => {
    const block = new Error("site refused");
    const checkDocument: MeasureOptions["checkDocument"] = (seen) => { if (seen.status === 403) throw block; };
    expect(await failure(measure("/blocked", { checkDocument }))).toBe(block);
  });
});

describe("the queue", () => {
  it("runs a few at a time, lets a few wait, and refuses the rest at once", async () => {
    const started = Date.now();
    const accepted = Array.from({ length: MAX_RUNNING + MAX_WAITING }, () => measure("/ok?ms=700"));
    let finished = 0;
    for (const run of accepted) void run.then(() => finished++);
    const err = await failure(measure("/ok"));
    expect(finished, "the extra call waited for a slot").toBe(0);
    expect(err).toMatchObject({ code: "busy", retryable: false, ownBudget: true });
    await expect(Promise.all(accepted)).resolves.toHaveLength(MAX_RUNNING + MAX_WAITING);
    // Six runs of 0.7 s, two at a time, take three turns.
    expect(Date.now() - started).toBeGreaterThan(2_000);
    await expect(measure("/ok")).resolves.toHaveProperty("score", 0.5);
  }, 60_000);

  it("a waiting call gives up while its caller is still there", async () => {
    const running = Array.from({ length: MAX_RUNNING }, () => measure("/ok?ms=2500"));
    expect(await failure(measure("/ok", { deadline: Date.now() + MIN_RUN_MS + 200 }))).toMatchObject({ code: "busy", ownBudget: true });
    await Promise.all(running);
    await expect(measure("/ok")).resolves.toHaveProperty("score", 0.5);
  }, 60_000);
});
