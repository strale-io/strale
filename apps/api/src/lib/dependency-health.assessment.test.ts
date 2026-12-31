/**
 * Only failed probes are assessed (an assessment reads health_monitor_events
 * twice and the healthy path never used it), and the assessment waits until
 * this run's probe rows are stored, because it reads them as history.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  status: {} as Record<string, number>,
  assess: vi.fn(),
  handle: vi.fn(),
  insert: vi.fn(),
  getDb: vi.fn(),
  sent: [] as string[],
  names: [] as string[],
}));

vi.mock("./dependency-manifest.js", () => {
  const provider = (name: string) => ({
    name,
    displayName: name,
    description: "",
    baseUrl: `https://${name}.test`,
    authType: "none",
    healthProbe: { path: "/ping", method: "GET", healthyStatuses: [200], timeoutMs: 1000 },
    capabilities: [],
    tier: "self-hosted", // our own service: a confirmed outage emails at once
  });
  return {
    getActiveProviders: () => m.names.map(provider),
    getProvider: (name: string) => provider(name),
  };
});
vi.mock("./upstream-health-gate.js", () => ({ updateUpstreamHealth: () => {} }));
vi.mock("./event-triggers.js", () => ({ triggerOnDependencyChange: async () => {} }));
vi.mock("./situation-assessment.js", () => ({
  DEPENDENCY_CONTEXT: {},
  assessDependencyProbeFailure: m.assess,
}));
vi.mock("./intelligent-alerts.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./intelligent-alerts.js")>();
  m.handle.mockImplementation(actual.handleDependencyProbeResult);
  return { handleDependencyProbeResult: m.handle };
});
vi.mock("./digest-sender.js", () => ({
  isEmailConfigured: () => true,
  sendDigestEmail: async (_html: string, subject: string) => {
    m.sent.push(subject);
  },
}));
vi.mock("./health-monitor.js", () => ({ logHealthEvent: async () => {} }));
vi.mock("../db/index.js", () => ({ getDb: m.getDb }));

const { runDependencyHealthChecks, resetDependencyHealthCacheForTests } = await import("./dependency-health.js");

const db = { insert: () => ({ values: m.insert }), execute: async () => [] };

/** Run one probe cycle and wait for its background handling to finish. */
async function cycle() {
  const before = m.handle.mock.results.length;
  await runDependencyHealthChecks();
  await vi.waitFor(() => expect(m.handle.mock.results.length).toBe(before + 2));
  await Promise.all(m.handle.mock.results.slice(before).map((r) => r.value));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  resetDependencyHealthCacheForTests();
  m.names = ["alpha", "beta"];
  m.status = { alpha: 200, beta: 200, gamma: 200 };
  m.sent.length = 0;
  m.handle.mockClear();
  m.insert.mockReset().mockResolvedValue(undefined);
  m.getDb.mockReset().mockReturnValue(db);
  m.assess.mockReset().mockImplementation(async (name: string) => ({
    trigger: `${name}_probe_failed`,
    timestamp: new Date().toISOString(),
    correlatedSignals: [],
    rootCause: { category: "strale_infrastructure", confidence: "high", explanation: "down", evidence: [] },
    impact: { severity: "warning", customersAffected: false, capabilitiesAffected: 0, affectedSlugs: [] },
    action: { type: "investigate", selfResolving: false, estimatedRecoveryMinutes: null, operatorSteps: [], automaticActions: [] },
  }));
  // 401 is fatal for a probe, so a failure does not sit through the 5s retry.
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    new Response("{}", { status: m.status[new URL(url).hostname.split(".")[0]] })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("which probes are assessed", () => {
  it("assesses no healthy supplier and hands the handler null", async () => {
    await cycle();
    expect(m.assess).not.toHaveBeenCalled();
    expect(m.handle.mock.calls).toEqual([["alpha", true, null], ["beta", true, null]]);
  });

  it("assesses an unhealthy supplier once", async () => {
    m.status.beta = 401;
    await cycle();
    expect(m.assess).toHaveBeenCalledTimes(1);
    expect(m.assess.mock.calls[0][0]).toBe("beta");
  });
});

describe("assessment follows persistence", () => {
  it("waits for a delayed insert without holding up the caller", async () => {
    m.status.alpha = 401;
    let release!: () => void;
    m.insert.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));

    await runDependencyHealthChecks(); // resolves while the insert is pending
    await new Promise((r) => setTimeout(r, 50));
    expect(m.assess).not.toHaveBeenCalled();

    release();
    await vi.waitFor(() => expect(m.handle).toHaveBeenCalledTimes(2));
    expect(m.assess).toHaveBeenCalledTimes(1);
  });

  it("still assesses when persistence fails altogether", async () => {
    m.status.alpha = 401;
    m.getDb.mockImplementationOnce(() => {
      throw new Error("db unavailable");
    });
    await cycle();
    expect(m.insert).not.toHaveBeenCalled();
    expect(m.assess).toHaveBeenCalledTimes(1);
  });
});

describe("alerting still works end to end", () => {
  it("two failures then recovery send one alert and one recovery mail", async () => {
    // A name no earlier test failed: the handler's pending buffer is module state.
    m.names = ["gamma", "beta"];
    m.status.gamma = 401;
    await cycle();
    await cycle();
    m.status.gamma = 200;
    // Past the alert cooldown, which would otherwise hold back the recovery.
    vi.setSystemTime(Date.now() + 61 * 60_000);
    await cycle();
    await cycle();

    expect(m.sent).toHaveLength(2);
    expect(m.sent[1].toLowerCase()).toContain("recover");
    expect(m.assess).toHaveBeenCalledTimes(2);
  });
});
