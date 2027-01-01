/**
 * The paid-monitors heartbeat: a stalled scheduler shows on /health/jobs, and
 * one that is switched off never does, not even with the success row an
 * earlier internal week left behind.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const registered = vi.hoisted(() => ({ jobs: [] as Array<{ name: string; intervalMs: number; leaseMs: number }> }));
vi.mock("../lib/job-coordinator.js", () => ({ registerJobSync: (def: never) => { registered.jobs.push(def); } }));
const parts = vi.hoisted(() => ({ sites: async (): Promise<unknown> => undefined, monitors: async (): Promise<unknown> => undefined }));
vi.mock("../lib/site-care/checks.js", () => ({ runSiteCareTick: () => parts.sites() }));
vi.mock("../lib/monitors/runner.js", () => ({ runMonitorTick: () => parts.monitors() }));
vi.mock("../lib/monitors/trial.js", () => ({ endTrialIfDue: async () => {}, logTrialSummaryDaily: async () => {} }));
vi.mock("../db/index.js", () => ({ getDb: () => { throw new Error("no db in unit tests"); } }));

const watch = new URL("../../../../scripts/production-watch/watch.mjs", import.meta.url).href;
const { failingJobs: validInventory } = (await import(watch)) as { failingJobs: (data: { jobs: unknown[] }) => Array<{ id: string; ok: boolean }> };

const NOW = Date.UTC(2026, 11, 23, 12);
const ID = "paid-monitors";

async function boot(value: string | undefined) {
  if (value === undefined) delete process.env.STRALE_MONITORS_ENABLED;
  else process.env.STRALE_MONITORS_ENABLED = value;
  vi.resetModules();
  const heartbeats = await import("../lib/job-heartbeats.js");
  const { startPaidMonitors } = await import("./paid-monitors.js");
  const started = startPaidMonitors();
  /** /health/jobs with every other job fresh and this one's last success `age` seconds ago. */
  const report = (age: number | null) => {
    const successes = new Map(Object.keys(heartbeats.JOB_INTERVALS).map((id) => [id, NOW - 1000]));
    if (age === null) successes.delete(ID);
    else successes.set(ID, NOW - age * 1000);
    return heartbeats.jobFreshness(successes, NOW, 1e9);
  };
  /** The jobs the production watch would report from that inventory. */
  const alarms = (age: number | null) => validInventory({ jobs: report(age) }).filter((j) => !j.ok).map((j) => j.id);
  return { started, alarms };
}

beforeEach(() => { registered.jobs.length = 0; });
afterEach(() => { delete process.env.STRALE_MONITORS_ENABLED; delete process.env.STRALE_PLANS_ENABLED; });

describe("paid-monitors heartbeat", () => {
  it.each([undefined, "false", "internal", "internal:not-an-id"])("raises nothing and starts nothing while the switch is %s", async (value) => {
    const { started, alarms } = await boot(value);
    expect(started).toBe(false);
    expect(registered.jobs).toEqual([]);
    expect(alarms(null)).toEqual([]); // never ran
    expect(alarms(7 * 86_400)).toEqual([]); // last ran in an internal week, then switched off
  });

  it.each(["internal:00000000-0000-4000-8000-00000000000a", "true"])("starts the job and raises a stall when the switch is %s", async (value) => {
    const { started, alarms } = await boot(value);
    expect(started).toBe(true);
    expect(registered.jobs.map((j) => j.name)).toEqual([ID]);
    // A replica killed mid-tick holds the lease; its successor is not a stall.
    const { intervalMs, leaseMs } = registered.jobs[0]!;
    expect(alarms((leaseMs + 2 * intervalMs) / 1000)).toEqual([]);
    expect(alarms(16 * 60)).toEqual([ID]);
    expect(alarms(null)).toEqual([ID]);
  });

  it.each(["internal:00000000-0000-4000-8000-00000000000a", "true"])("starts it for monthly plans alone when only their switch is %s", async (value) => {
    process.env.STRALE_PLANS_ENABLED = value;
    const { started } = await boot(undefined);
    expect(started).toBe(true);
    expect(registered.jobs.map((j) => j.name)).toEqual([ID]);
    // The coordinator looks once a minute and counts from the end of a run, and a
    // tick can take most of that minute: a longer interval skips the next look.
    expect(registered.jobs[0]!.intervalMs).toBeLessThanOrEqual(5_000);
  });

  it("starts nothing for a plans switch that does not parse", async () => {
    process.env.STRALE_PLANS_ENABLED = "internal:someone";
    const { started } = await boot(undefined);
    expect(started).toBe(false);
  });
});

describe("one tick", () => {
  const never = () => new Promise<never>(() => {});
  const tick = async () => {
    process.env.STRALE_MONITORS_ENABLED = "true";
    return (await import("./paid-monitors.js")).paidMonitorsTick();
  };
  afterEach(() => { vi.useRealTimers(); parts.sites = parts.monitors = async () => undefined; });

  it("is over before the coordinator stops waiting for it, whatever hangs", async () => {
    await boot("true");
    const { watchdogFor } = await vi.importActual<typeof import("../lib/job-coordinator.js")>("../lib/job-coordinator.js");
    vi.useFakeTimers();
    parts.sites = parts.monitors = never;
    let over = false;
    void tick().catch(() => { over = true; });
    await vi.advanceTimersByTimeAsync(watchdogFor(registered.jobs[0]!.leaseMs) - 10_000);
    expect(over).toBe(true);
  });

  it("runs each part beside the other, and fails when one of them fails", async () => {
    let sitesRan = false;
    parts.monitors = async () => { while (!sitesRan) await new Promise((r) => setTimeout(r, 1)); };
    parts.sites = async () => { await new Promise((r) => setTimeout(r, 5)); sitesRan = true; };
    await tick();
    sitesRan = false;
    parts.sites = async () => { throw new Error("sites broke"); };
    let monitorsRan = false;
    parts.monitors = async () => { monitorsRan = true; };
    await expect(tick()).rejects.toThrow("sites broke");
    expect(monitorsRan).toBe(true);
  });
});
