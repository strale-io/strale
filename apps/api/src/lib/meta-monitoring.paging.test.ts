/**
 * Audit batch 0.5: a failed critical meta-monitoring check pages a person.
 * Before this, critical results only became health_monitor_events rows that
 * nobody read.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("../db/index.js", () => ({ getDb: vi.fn() }));
vi.mock("./health-monitor.js", () => ({ logHealthEvent: vi.fn() }));
vi.mock("./alert-once.js", () => ({ alertOnce: vi.fn() }));
vi.mock("./log.js", () => ({ logError: vi.fn(), logWarn: vi.fn(), log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { pageCriticalFailures } = await import("./meta-monitoring.js");
type Results = Parameters<typeof pageCriticalFailures>[0];

const DAY = 24 * 60 * 60 * 1000;

describe("pageCriticalFailures", () => {
  it("pages only failed critical checks that no other path already pages", async () => {
    const page = vi.fn().mockResolvedValue(true);
    const results: Results = [
      { check: "pipeline_freshness", severity: "critical", passed: true, details: "ok" },
      { check: "staleness", severity: "warning", passed: false, details: "3 stale" },
      { check: "scheduler_heartbeat", severity: "critical", passed: false, details: "no tick" },
      {
        check: "chain_pending_backlog",
        severity: "critical",
        passed: false,
        details: "412 rows pending",
        affected: ["a", "b"],
      },
    ];

    const paged = await pageCriticalFailures(results, page);

    expect(paged).toBe(1);
    expect(page).toHaveBeenCalledTimes(1);
    const [key, cooldown, alert] = page.mock.calls[0];
    expect(key).toBe("meta-monitoring:chain_pending_backlog");
    expect(cooldown).toBe(DAY);
    expect(alert.severity).toBe("critical");
    expect(alert.subject).toContain("chain_pending_backlog");
    expect(alert.body).toContain("412 rows pending");
    expect(alert.body).toContain("Affected (2): a, b");
  });

  it("counts only pages that were actually sent", async () => {
    const page = vi.fn().mockResolvedValue(false);
    const paged = await pageCriticalFailures(
      [{ check: "x", severity: "critical", passed: false, details: "d" }],
      page,
    );
    expect(page).toHaveBeenCalledTimes(1);
    expect(paged).toBe(0);
  });

  it("keeps paging the other checks when one page throws", async () => {
    const page = vi.fn().mockRejectedValueOnce(new Error("db down")).mockResolvedValueOnce(true);
    const paged = await pageCriticalFailures(
      [
        { check: "a", severity: "critical", passed: false, details: "d" },
        { check: "b", severity: "critical", passed: false, details: "d" },
      ],
      page,
    );
    expect(page).toHaveBeenCalledTimes(2);
    expect(paged).toBe(1);
  });
});
