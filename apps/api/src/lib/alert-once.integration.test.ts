/**
 * alertOnce holds a key for the whole cooldown only after a delivered alert
 * (audit 2026-12-20, monitoring #4). Until then every attempt, delivered or
 * not, started the 6-24 hour cooldown, so an alert sent during a short email
 * outage was simply lost.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { useTestDatabase } from "../test-support/integration-db.js";

const sendResults: boolean[] = [];
vi.mock("./alerting.js", () => ({
  sendAlertDetailed: vi.fn(async () => {
    const delivered = sendResults.shift() ?? true;
    return { delivered, channel: delivered ? "email" : "none", busPosted: false, emailed: delivered };
  }),
  sendEscalationEmail: vi.fn(async () => true),
}));

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;
const DAY = 24 * 60 * 60 * 1000;

describeMaybe("alertOnce cooldown against a real database", () => {
  let client: ReturnType<typeof postgres>;
  let alertOnce: typeof import("./alert-once.js")["alertOnce"];
  let sendAlert: ReturnType<typeof vi.fn>;
  const keys: string[] = [];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 2 });
    ({ alertOnce } = await import("./alert-once.js"));
    sendAlert = (await import("./alerting.js")).sendAlertDetailed as unknown as ReturnType<typeof vi.fn>;
  });

  afterEach(async () => {
    sendResults.length = 0;
    sendAlert.mockClear();
    for (const key of keys.splice(0)) {
      await client`DELETE FROM health_monitor_events WHERE event_type = 'alert_sent' AND details->>'alert_key' = ${key}`;
    }
  });

  afterAll(async () => {
    await client.end();
  });

  function newKey(): string {
    const key = `test-alert-once-${randomUUID()}`;
    keys.push(key);
    return key;
  }
  const opts = { subject: "s", body: "b", severity: "critical" as const };

  /** Move every row for this key back in time, as if written `ms` ago. */
  async function age(key: string, ms: number) {
    await client`
      UPDATE health_monitor_events SET created_at = now() - make_interval(secs => ${ms / 1000})
       WHERE event_type = 'alert_sent' AND details->>'alert_key' = ${key}`;
  }

  it("holds a delivered alert for the whole cooldown", async () => {
    const key = newKey();
    expect(await alertOnce(key, DAY, opts)).toBe(true);
    await age(key, 23 * 60 * 60 * 1000);
    expect(await alertOnce(key, DAY, opts)).toBe(false);
    expect(sendAlert).toHaveBeenCalledTimes(1);
  });

  it("retries a failed send after 30 minutes instead of waiting out the cooldown", async () => {
    const key = newKey();
    sendResults.push(false, true);
    expect(await alertOnce(key, DAY, opts)).toBe(false);
    expect(await alertOnce(key, DAY, opts)).toBe(false); // inside the retry pause
    expect(sendAlert).toHaveBeenCalledTimes(1);
    await age(key, 31 * 60 * 1000);
    expect(await alertOnce(key, DAY, opts)).toBe(true);
    expect(sendAlert).toHaveBeenCalledTimes(2);
    const [row] = await client`
      SELECT count(*) FILTER (WHERE (details->>'sent')::boolean)::int AS delivered,
             count(*) FILTER (WHERE NOT (details->>'sent')::boolean)::int AS failed
        FROM health_monitor_events WHERE event_type = 'alert_sent' AND details->>'alert_key' = ${key}`;
    expect(row).toMatchObject({ delivered: 1, failed: 1 });
  });

  it("stops retrying after three failed sends in the window", async () => {
    const key = newKey();
    sendResults.push(false, false, false, true);
    for (let i = 0; i < 3; i++) {
      expect(await alertOnce(key, DAY, opts)).toBe(false);
      await age(key, 31 * 60 * 1000 * (i + 1));
    }
    expect(await alertOnce(key, DAY, opts)).toBe(false);
    expect(sendAlert).toHaveBeenCalledTimes(3);
  });

  it("keeps retrying a bus-only signal past the three-failure limit (no email to spam, so no reason to stop)", async () => {
    const key = newKey();
    sendResults.push(false, false, false, false, true);
    for (let i = 0; i < 4; i++) {
      expect(await alertOnce(key, DAY, { ...opts, busOnly: true })).toBe(false);
      await age(key, 31 * 60 * 1000 * (i + 1));
    }
    expect(await alertOnce(key, DAY, { ...opts, busOnly: true })).toBe(true);
    expect(sendAlert).toHaveBeenCalledTimes(5);
  });

  it("treats rows written before the sent flag existed as delivered", async () => {
    const key = newKey();
    await client`
      INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details)
      VALUES ('alert_sent', NULL, 0, 'alert sent: legacy', ${client.json({ alert_key: key, severity: "critical", subject: "legacy" })})`;
    expect(await alertOnce(key, DAY, opts)).toBe(false);
    expect(sendAlert).not.toHaveBeenCalled();
  });
});
