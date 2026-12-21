/**
 * Audit batch 0.5: CHECK 6 (an active solution with a missing or inactive
 * step) is tier 1, but until 2026-12-20 it only logged and wrote a
 * health_monitor_events row. It now pages a person once a day at most.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const execute = vi.fn();
vi.mock("../db/index.js", () => ({ getDb: () => ({ execute }) }));
vi.mock("../lib/log.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) },
  logWarn: vi.fn(),
  logError: vi.fn(),
}));
const logHealthEvent = vi.fn();
vi.mock("../lib/health-monitor.js", () => ({ logHealthEvent }));
const alertOnce = vi.fn();
vi.mock("../lib/alert-once.js", () => ({ alertOnce }));
vi.mock("../lib/alerting.js", () => ({ sendAlert: vi.fn() }));

const { checkBrokenSolutions } = await import("./invariant-checker.js");

beforeEach(() => {
  execute.mockReset();
  logHealthEvent.mockReset();
  alertOnce.mockReset().mockResolvedValue(true);
});

describe("checkBrokenSolutions paging", () => {
  it("pages once, listing every broken solution and its steps", async () => {
    execute.mockResolvedValueOnce([
      { solution_slug: "kyb-essentials-se", solution_name: "KYB SE", capability_slug: "pep-check", step_status: "inactive" },
      { solution_slug: "kyb-essentials-se", solution_name: "KYB SE", capability_slug: "gone-cap", step_status: "missing" },
      { solution_slug: "invoice-verify-no", solution_name: "Invoice NO", capability_slug: "iban-validate", step_status: "inactive" },
    ]);

    const r = await checkBrokenSolutions();

    expect(r.alerts).toBe(2);
    expect(logHealthEvent).toHaveBeenCalledTimes(2);
    expect(alertOnce).toHaveBeenCalledTimes(1);
    const [key, cooldown, alert] = alertOnce.mock.calls[0];
    expect(key).toBe("invariant-broken-solutions");
    expect(cooldown).toBe(24 * 60 * 60 * 1000);
    expect(alert.severity).toBe("critical");
    expect(alert.subject).toContain("2 active solution(s)");
    expect(alert.body).toContain("kyb-essentials-se: pep-check (inactive), gone-cap (missing)");
    expect(alert.body).toContain("invoice-verify-no: iban-validate (inactive)");
  });

  it("does not page when every active solution is whole", async () => {
    execute.mockResolvedValueOnce([]);
    const r = await checkBrokenSolutions();
    expect(r.alerts).toBe(0);
    expect(alertOnce).not.toHaveBeenCalled();
  });
});
