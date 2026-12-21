/**
 * Escalation (2026-12-21): an alert key delivered to the agent bus and still
 * firing four hours later gets exactly one "[Strale NEEDS YOU]" email, found
 * from the existing health_monitor_events ledger (no new table). Real
 * Postgres, because the episode is read back with SQL on jsonb.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { useTestDatabase } from "../test-support/integration-db.js";

let channel: "bus" | "email" = "bus";
vi.mock("./alerting.js", () => ({
  sendAlertDetailed: vi.fn(async () => ({
    delivered: true,
    channel,
    busPosted: channel === "bus",
    emailed: channel === "email",
  })),
  sendEscalationEmail: vi.fn(async () => true),
}));

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;
const HOUR = 60 * 60 * 1000;

describeMaybe("alert escalation against a real database", () => {
  let client: ReturnType<typeof postgres>;
  let alertOnce: typeof import("./alert-once.js")["alertOnce"];
  let escalationEmail: ReturnType<typeof vi.fn>;
  const keys: string[] = [];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 2 });
    ({ alertOnce } = await import("./alert-once.js"));
    escalationEmail = (await import("./alerting.js")).sendEscalationEmail as unknown as ReturnType<typeof vi.fn>;
  });
  afterEach(async () => {
    channel = "bus";
    escalationEmail.mockClear();
    for (const key of keys.splice(0)) {
      await client`DELETE FROM health_monitor_events WHERE event_type IN ('alert_sent','alert_escalated') AND details->>'alert_key' = ${key}`;
    }
  });
  afterAll(async () => {
    await client.end();
  });

  const key = () => {
    const k = `test-escalation-${randomUUID()}`;
    keys.push(k);
    return k;
  };
  const opts = { subject: "Tool X is failing", body: "details here", severity: "critical" as const };
  const age = (k: string, ms: number) => client`
    UPDATE health_monitor_events SET created_at = created_at - make_interval(secs => ${ms / 1000})
     WHERE event_type IN ('alert_sent','alert_escalated') AND details->>'alert_key' = ${k}`;

  it("sends exactly one NEEDS YOU email when the key fires again 4h+ after its first bus delivery", async () => {
    const k = key();
    await alertOnce(k, HOUR, opts); // first delivery, to the bus
    expect(escalationEmail).not.toHaveBeenCalled();
    await age(k, 5 * HOUR);
    await alertOnce(k, HOUR, opts); // fires again 5h later
    expect(escalationEmail).toHaveBeenCalledTimes(1);
    const sent = escalationEmail.mock.calls[0][0] as { subject: string; body: string };
    expect(sent.subject).toBe("Tool X is failing");
    expect(sent.body).toMatch(/since .* \(Stockholm time\)/);
    expect(sent.body).toMatch(/no session has fixed it/);
    expect(sent.body).toContain("details here");
    await age(k, 2 * HOUR);
    await alertOnce(k, HOUR, opts); // and again, same episode
    expect(escalationEmail).toHaveBeenCalledTimes(1);
  });

  it("does not escalate before 4 hours", async () => {
    const k = key();
    await alertOnce(k, HOUR, opts);
    await age(k, 3 * HOUR);
    await alertOnce(k, HOUR, opts);
    expect(escalationEmail).not.toHaveBeenCalled();
  });

  it("treats a long quiet spell as a new episode, not an old one still open", async () => {
    const k = key();
    await alertOnce(k, HOUR, opts);
    await age(k, 30 * HOUR);
    await alertOnce(k, HOUR, opts);
    expect(escalationEmail).not.toHaveBeenCalled();
  });

  it("does not escalate what already reached Petter by email", async () => {
    const k = key();
    channel = "email"; // the bus was down, the email fallback delivered it
    await alertOnce(k, HOUR, opts);
    await age(k, 5 * HOUR);
    await alertOnce(k, HOUR, opts);
    expect(escalationEmail).not.toHaveBeenCalled();
  });

  it("never escalates founder-only or bus-only alerts", async () => {
    const f = key();
    await alertOnce(f, HOUR, { ...opts, audience: "founder" });
    await age(f, 5 * HOUR);
    await alertOnce(f, HOUR, { ...opts, audience: "founder" });
    const b = key();
    await alertOnce(b, HOUR, { ...opts, busOnly: true });
    await age(b, 5 * HOUR);
    await alertOnce(b, HOUR, { ...opts, busOnly: true });
    expect(escalationEmail).not.toHaveBeenCalled();
  });

  it("escalates again for a new episode after the old one was escalated", async () => {
    const k = key();
    await alertOnce(k, HOUR, opts);
    await age(k, 5 * HOUR);
    await alertOnce(k, HOUR, opts);
    expect(escalationEmail).toHaveBeenCalledTimes(1);
    await age(k, 40 * HOUR); // long quiet, then it returns
    await alertOnce(k, HOUR, opts);
    await age(k, 5 * HOUR);
    await alertOnce(k, HOUR, opts);
    expect(escalationEmail).toHaveBeenCalledTimes(2);
  });

  it("an escalation email that fails to send is retried at the next firing", async () => {
    const k = key();
    await alertOnce(k, HOUR, opts);
    await age(k, 5 * HOUR);
    escalationEmail.mockResolvedValueOnce(false);
    await alertOnce(k, HOUR, opts);
    await age(k, 2 * HOUR);
    await alertOnce(k, HOUR, opts);
    expect(escalationEmail).toHaveBeenCalledTimes(2);
  });

  /** n bus deliveries of the key, one every `stepMs`, the newest `stepMs` ago. */
  const seed = (k: string, n: number, stepMs: number) => client`
    INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, created_at)
    SELECT 'alert_sent', NULL, 0, 'seed', ${client.json({ alert_key: k, severity: "critical", subject: "s", sent: true, channel: "bus" })},
           now() - make_interval(secs => i * ${stepMs / 1000})
      FROM generate_series(1, ${n}) AS i`;

  it("a key firing every few minutes still escalates (the old 200-row cap hid the start of the episode)", async () => {
    const k = key();
    await seed(k, 300, 2 * 60 * 1000); // ~10h of firings, 2 minutes apart
    await alertOnce(k, 60 * 1000, opts);
    expect(escalationEmail).toHaveBeenCalledTimes(1);
  });

  it("does not re-escalate an episode that was escalated, however many rows follow", async () => {
    const k = key();
    await seed(k, 250, 2 * 60 * 1000);
    await alertOnce(k, 60 * 1000, opts);
    expect(escalationEmail).toHaveBeenCalledTimes(1);
    await seed(k, 250, 60 * 1000); // plenty of newer rows push the escalation row far down the list
    await alertOnce(k, 60 * 1000, opts);
    expect(escalationEmail).toHaveBeenCalledTimes(1);
  });
});
