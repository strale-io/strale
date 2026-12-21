import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { useTestDatabase } from "../test-support/integration-db.js";
const DATABASE_URL_TEST = useTestDatabase();
const suite = DATABASE_URL_TEST ? describe : describe.skip;
const { getDb, closeDbPool } = await import("../db/index.js");
const { loadHeldForBus, renderHeld } = await import("./morning-email.js");
const { alertOnce } = await import("./alert-once.js");

suite("held-for-bus list", () => {
  beforeAll(() => { vi.stubEnv("BUS_GITHUB_TOKEN", ""); vi.stubEnv("BUS_REPO", ""); });
  afterAll(async () => { vi.unstubAllEnvs(); await closeDbPool(); });
  it("lists bus-only signals recorded while the bus is off, one line per key with a count, and nothing once the bus is set up", async () => {
    const db = getDb();
    await db.execute(sql`DELETE FROM health_monitor_events WHERE event_type = 'alert_sent' AND details->>'alert_key' LIKE 'held-test-%'`);
    // Force bus-only retries past the cooldown by seeding rows directly the way alertOnce records them.
    for (let i = 0; i < 3; i++) {
      await db.execute(sql`INSERT INTO health_monitor_events (event_type, tier, action_taken, details, created_at)
        VALUES ('alert_sent', 0, 'alert send failed: Held thing', ${JSON.stringify({ alert_key: "held-test-a", severity: "warning", subject: "Held thing", sent: false, channel: "none", audience: "agent", bus_only: true })}::jsonb, now() - (${i} || ' hours')::interval)`);
    }
    await db.execute(sql`INSERT INTO health_monitor_events (event_type, tier, action_taken, details)
      VALUES ('alert_sent', 0, 'x', ${JSON.stringify({ alert_key: "held-test-b", severity: "warning", subject: "Not bus only", sent: false, channel: "none", audience: "agent" })}::jsonb)`);
    const held = (await loadHeldForBus(new Date())).filter((h) => h.subject === "Held thing" || h.subject === "Not bus only");
    expect(held).toEqual([{ subject: "Held thing", count: 3 }]);
    expect(renderHeld(held)).toContain("Held for the bus (bus not set up)");
    expect(renderHeld(held)).toContain("Held thing (3 attempts)");
    vi.stubEnv("BUS_GITHUB_TOKEN", "t"); vi.stubEnv("BUS_REPO", "o/r");
    expect(await loadHeldForBus(new Date())).toEqual([]);
    await db.execute(sql`DELETE FROM health_monitor_events WHERE details->>'alert_key' LIKE 'held-test-%'`);
  });
  it("alertOnce records the bus-only marker when the bus is off", async () => {
    const db = getDb();
    await db.execute(sql`DELETE FROM health_monitor_events WHERE details->>'alert_key' = 'held-test-live'`);
    await alertOnce("held-test-live", 60_000, { subject: "Held live", body: "b", severity: "warning", busOnly: true });
    const rows = await db.execute(sql`SELECT details FROM health_monitor_events WHERE details->>'alert_key' = 'held-test-live'`) as unknown as Array<{ details: { bus_only?: boolean; sent: boolean } }>;
    expect(rows[0].details).toMatchObject({ bus_only: true, sent: false });
    await db.execute(sql`DELETE FROM health_monitor_events WHERE details->>'alert_key' = 'held-test-live'`);
  });
});
