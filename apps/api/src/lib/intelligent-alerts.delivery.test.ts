/**
 * Situation alerts record what was delivered, and their cooldown survives a
 * restart (audit 2026-12-20, monitoring #5).
 *
 * Before: sendAssessmentEmail swallowed a failed send and the assessment was
 * logged with alert_sent: true; an undelivered escalation was marked done and
 * never retried; and the 60-minute cooldown lived in a Map, so every deploy
 * could re-page an outage that had just been emailed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SituationAssessment } from "./situation-assessment.js";

const sentEmails: string[] = [];
const healthEvents: Array<{ eventType: string; details: Record<string, unknown> }> = [];
const state = { failSend: false, paidFailures: 0, persistedCooldown: null as null | { state: string; created_at: string } };
const cooldownInserts: string[] = [];

vi.mock("./digest-sender.js", () => ({
  isEmailConfigured: () => true,
  sendDigestEmail: async (_html: string, subject: string) => {
    if (state.failSend) throw new Error("resend down");
    sentEmails.push(subject);
  },
}));
vi.mock("./health-monitor.js", () => ({
  logHealthEvent: async (e: { eventType: string; details: Record<string, unknown> }) => {
    healthEvents.push(e);
  },
}));
vi.mock("../db/index.js", () => ({
  getDb: () => ({
    execute: async (q: unknown) => {
      const text = JSON.stringify(q);
      if (text.includes("FROM transactions")) return [{ cnt: state.paidFailures }];
      if (text.includes("INSERT INTO health_monitor_events")) {
        cooldownInserts.push(text);
        return [];
      }
      if (text.includes("situation_alert_cooldown")) return state.persistedCooldown ? [state.persistedCooldown] : [];
      return [];
    },
  }),
}));

function assessment(dependency: string, overrides: Partial<SituationAssessment["impact"]> = {}): SituationAssessment {
  return {
    trigger: `${dependency}_probe_failed`,
    timestamp: new Date().toISOString(),
    correlatedSignals: [],
    rootCause: { category: "external_service", confidence: "high", explanation: `${dependency} is not responding.`, evidence: [] },
    impact: { severity: "warning", customersAffected: false, capabilitiesAffected: 3, affectedSlugs: [], ...overrides },
    action: { type: "investigate", selfResolving: false, estimatedRecoveryMinutes: null, operatorSteps: [], automaticActions: [] },
  };
}

const START = new Date("2026-12-20T10:00:00Z");
let mod: typeof import("./intelligent-alerts.js");

async function probe(dependency: string, healthy: boolean, atMinute: number, a = assessment(dependency)) {
  vi.setSystemTime(new Date(START.getTime() + atMinute * 60_000));
  await mod.handleDependencyProbeResult(dependency, healthy, a);
}

beforeEach(async () => {
  sentEmails.length = 0;
  healthEvents.length = 0;
  cooldownInserts.length = 0;
  Object.assign(state, { failSend: false, paidFailures: 0, persistedCooldown: null });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  vi.resetModules();
  mod = await import("./intelligent-alerts.js");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("situation alerts record the real send result", () => {
  it("logs alert_sent false when the email fails", async () => {
    state.failSend = true;
    const result = await mod.evaluateAndAlert(assessment("browserless", { customersAffected: true }));
    expect(result.alertSent).toBe(false);
    const logged = healthEvents.filter((e) => e.details.alert_sent === true);
    expect(logged).toHaveLength(0);
    expect(healthEvents.at(-1)?.details).toMatchObject({ alert_sent: false });
  });

  it("logs alert_sent true when it is delivered", async () => {
    const result = await mod.evaluateAndAlert(assessment("browserless", { customersAffected: true }));
    expect(result.alertSent).toBe(true);
    expect(sentEmails).toHaveLength(1);
  });

  it("retries an undelivered customer-impact escalation at the next recheck", async () => {
    state.paidFailures = 2;
    state.failSend = true;
    for (let m = 0; m <= 60; m += 2) await probe("vies", false, m);
    expect(sentEmails).toHaveLength(0);
    state.failSend = false;
    for (let m = 62; m <= 90; m += 2) await probe("vies", false, m);
    expect(sentEmails).toHaveLength(1);
  });

  it("stops retrying after three undelivered escalations in one outage", async () => {
    state.paidFailures = 2;
    state.failSend = true;
    // Escalation attempts at about 60, 76 and 92 minutes all fail.
    for (let m = 0; m <= 100; m += 2) await probe("vies", false, m);
    state.failSend = false;
    for (let m = 102; m <= 160; m += 2) await probe("vies", false, m);
    expect(sentEmails).toHaveLength(0);
  });
});

describe("the situation cooldown survives a restart", () => {
  it("does not re-page an outage emailed ten minutes before the restart", async () => {
    state.persistedCooldown = { state: "unhealthy", created_at: new Date(START.getTime() - 10 * 60_000).toISOString() };
    await probe("browserless", false, 0);
    await probe("browserless", false, 2);
    expect(sentEmails).toHaveLength(0);
  });

  it("pages again once the persisted cooldown has passed", async () => {
    state.persistedCooldown = null; // the DB query only returns rows inside the window
    await probe("browserless", false, 0);
    await probe("browserless", false, 2);
    expect(sentEmails).toHaveLength(1);
    expect(cooldownInserts.some((q) => q.includes("situation_alert_cooldown"))).toBe(true);
  });
});
