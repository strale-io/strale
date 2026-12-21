/**
 * checkChainFailedCount pages (critical) only when a failed chain row was
 * created in the last 24h. Rows older than that are a warning: recorded, not
 * paged (meta-monitoring pageCriticalFailures pages critical only).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { vi } from "vitest";

let respond: () => Promise<unknown> = async () => [];
vi.mock("../db/index.js", () => ({ getDb: () => ({ execute: () => respond() }) }));

const { checkChainFailedCount } = await import("./chain-health-monitoring.js");
const { pageCriticalFailures } = await import("./meta-monitoring.js");

describe("checkChainFailedCount", () => {
  beforeEach(() => { respond = async () => []; });

  it("is a non-paging warning when every failed row is older than 24h", async () => {
    respond = async () => [{ failed_count: 1, recent_count: 0, recent_ids: null }];
    const r = await checkChainFailedCount();
    expect(r.severity).toBe("warning");
    expect(r.passed).toBe(false);
    expect(r.details).toContain("1 transactions");
    expect(r.details).toContain("older than 24h");
    const page = vi.fn(async () => true);
    expect(await pageCriticalFailures([r], page as never)).toBe(0);
    expect(page).not.toHaveBeenCalled();
  });

  it("is critical and pages when a failed row was created within 24h", async () => {
    respond = async () => [{ failed_count: 2, recent_count: 1, recent_ids: ["tx-new"] }];
    const r = await checkChainFailedCount();
    expect(r.severity).toBe("critical");
    expect(r.details).toContain("tx-new");
    const page = vi.fn(async () => true);
    expect(await pageCriticalFailures([r], page as never)).toBe(1);
  });

  it("passes when nothing failed", async () => {
    respond = async () => [{ failed_count: 0, recent_count: 0, recent_ids: null }];
    const r = await checkChainFailedCount();
    expect(r.passed).toBe(true);
  });
});
