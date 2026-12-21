import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { useTestDatabase } from "../test-support/integration-db.js";
const DATABASE_URL_TEST = useTestDatabase();
const suite = DATABASE_URL_TEST ? describe : describe.skip;
const send = vi.fn(async (..._args: unknown[]) => {});
const bus = vi.fn(async (..._args: unknown[]) => true);
vi.mock("./digest-sender.js", async (original) => ({ ...await original<typeof import("./digest-sender.js")>(), isEmailConfigured: () => true, sendPrivateDigestEmail: (...args: unknown[]) => send(...args) }));
vi.mock("./alert-bus.js", async (original) => ({ ...await original<typeof import("./alert-bus.js")>(), deliverToBus: (...args: unknown[]) => bus(...args) }));
const { getDb, closeDbPool, withDatabase } = await import("../db/index.js");
const { sendBusinessSummary, renderBusinessSummaryText, scrubForBus } = await import("./business-summary.js");
const { runMigration0152_businessSummaryDeliveries } = await import("../startup-migrations/blocks/0152-business-summary-deliveries.js");
class Rollback extends Error {}

describe("bus text of the daily business summary", () => {
  it("carries the heading and has no email or 0x address even if the data does", () => {
    const period = { from: "2026-12-20T00:00:00Z", to: "2026-12-21T00:00:00Z", revenue_cents: 1234, payers: 2, top_share: 0.6, other_identified_payers_cents: 0, unattributed_cents: 0, repeat_payers: 1, repeat_payer_revenue_cents: 0, identity_status: "ok" };
    const summary = {
      daily: period, last_completed_week: period,
      top_tools: [{ slug: "someone@example.test", cents: 500, calls: 3 }, { slug: "0x52908400098527886E0F7030069857D2E4169EE7", cents: 5, calls: 1 }],
      failures_7d: { from: period.from, to: period.to, completed: 10, failed: 2, by_class: { upstream_error: 2 }, tools: [{ slug: "wallet-0x52908400098527886E0F7030069857D2E4169EE7", failed: 2, completed: 1, top_class: "upstream_error", top_class_failed: 2 }] },
    } as unknown as Parameters<typeof renderBusinessSummaryText>[0];
    const { subject, body } = renderBusinessSummaryText(summary, "2026-12-21");
    expect(subject).toBe("Business summary 2026-12-21");
    expect(body).toContain("Daily business summary 2026-12-21");
    expect(body).toContain("Failed attempts at priced tools, last 7 days");
    expect(body).not.toMatch(/@/);
    expect(body).not.toMatch(/0x[0-9a-fA-F]{6,}/);
  });
  it("scrubs addresses", () => {
    expect(scrubForBus("a@b.co and 0xabcdef1234")).toBe("[redacted] and [redacted]");
  });
});

suite("business summary bus post on disposable Postgres", () => {
  beforeAll(async () => { await runMigration0152_businessSummaryDeliveries(getDb()); });
  beforeEach(() => { send.mockClear(); bus.mockClear(); bus.mockImplementation(async () => true); vi.stubEnv("HEALTH_DIGEST_EMAIL", "owner@example.test"); });
  afterAll(async () => { vi.unstubAllEnvs(); await closeDbPool(); });
  const inRollback = (fn: (tx: ReturnType<typeof getDb>) => Promise<void>) =>
    expect(getDb().transaction(async (tx) => { await withDatabase(tx, async () => { await tx.execute(sql`DELETE FROM business_summary_deliveries`); await fn(tx as never); }); throw new Rollback(); })).rejects.toBeInstanceOf(Rollback);

  it("posts once per report day and not on a second tick", async () => {
    await inRollback(async () => {
      await sendBusinessSummary(new Date("2026-11-10T08:00:00Z"));
      await sendBusinessSummary(new Date("2026-11-10T09:00:00Z"));
      expect(bus).toHaveBeenCalledTimes(1);
      const arg = bus.mock.calls[0][0] as { subject: string; body: string; severity: string };
      expect(arg.subject).toBe("Business summary 2026-11-10");
      expect(arg.body).toContain("Daily business summary 2026-11-10");
      expect(arg.body).not.toMatch(/@/);
      expect(send).toHaveBeenCalledTimes(1);
    });
  });
  it("leaves the email unchanged when the bus fails, and retries the post next tick", async () => {
    await inRollback(async () => {
      bus.mockImplementation(async () => false);
      expect(await sendBusinessSummary(new Date("2026-11-10T08:00:00Z"))).toEqual({ outcome: "completed" });
      expect(send).toHaveBeenCalledTimes(1);
      bus.mockImplementation(async () => true);
      expect(await sendBusinessSummary(new Date("2026-11-10T09:00:00Z"))).toEqual({ outcome: "already_sent" });
      expect(bus).toHaveBeenCalledTimes(2);
      await sendBusinessSummary(new Date("2026-11-10T10:00:00Z"));
      expect(bus).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenCalledTimes(1);
    });
  });
  it("a throwing bus never blocks the email", async () => {
    await inRollback(async () => {
      bus.mockImplementation(async () => { throw new Error("boom"); });
      expect(await sendBusinessSummary(new Date("2026-11-10T08:00:00Z"))).toEqual({ outcome: "completed" });
      expect(send).toHaveBeenCalledTimes(1);
    });
  });
});
