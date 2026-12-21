/**
 * Audit 2026-12-20: self-heal diagnostic findings reached only the log, whose
 * sink is dormant, while the heartbeat stayed green. They now page a person
 * through alertOnce, at most once a day, and a failed send never throws.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { alertOnce, sendFails } = vi.hoisted(() => ({ alertOnce: vi.fn(), sendFails: { on: false } }));
// A failing send is rejected by a plain function: vitest's spy wrapper reports a
// rejection returned through vi.fn as a test failure even when the caller catches it.
vi.mock("../lib/alert-once.js", () => ({
  alertOnce: (...args: unknown[]) => {
    const result = alertOnce(...args);
    return sendFails.on ? Promise.reject(new Error("mail down")) : result;
  },
}));

const report = { failed: 2, passed: 5, checksRun: 7, criticalFindings: ["a: FAILED", "b: FAILED"] };

beforeEach(() => {
  alertOnce.mockReset();
  sendFails.on = false;
});

describe("diagnostic findings reach a person", () => {
  it("sends one deduplicated warning naming every finding", async () => {
    alertOnce.mockResolvedValue(true);
    const { reportDiagnosticFindings } = await import("./test-scheduler.js");
    await reportDiagnosticFindings(report);
    expect(alertOnce).toHaveBeenCalledTimes(1);
    const [key, windowMs, alert] = alertOnce.mock.calls[0];
    expect(key).toBe("diagnostics-findings");
    // Under the daily cadence, so one slow run cannot skip the next day.
    expect(windowMs).toBe(23 * 60 * 60 * 1000);
    expect(alert.subject).toContain("2 check(s) failed");
    expect(alert.body).toContain("a: FAILED");
    expect(alert.body).toContain("b: FAILED");
    expect(alert.severity).toBe("warning");
  });

  it("does not throw when the alert is not sent", async () => {
    alertOnce.mockResolvedValue(false);
    const { reportDiagnosticFindings } = await import("./test-scheduler.js");
    await expect(reportDiagnosticFindings(report)).resolves.toBeUndefined();
    expect(alertOnce).toHaveBeenCalledTimes(1);
  });

  it("does not throw when sending the alert fails", async () => {
    // Review of batch 0.6: covers the .catch, which a resolved mock never reaches.
    sendFails.on = true;
    const { reportDiagnosticFindings } = await import("./test-scheduler.js");
    await expect(reportDiagnosticFindings(report)).resolves.toBeUndefined();
    expect(alertOnce).toHaveBeenCalledTimes(1);
  });
});
