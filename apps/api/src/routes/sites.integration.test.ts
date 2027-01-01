/**
 * Looking after websites, end to end against a real Postgres: our routes and
 * the tick of the job, with the checking tools, our own network and the mail
 * provider played by this file.
 *
 * The promises under test: "down" only after a second failed check and never
 * because of us; one mail for what happened, to the account's own address and
 * nobody else's; no row per check; a plan's limits hold; and with the switch
 * off nothing answers and nothing runs.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { apiKeys, careAccounts, careAlerts, careDays, careSites, planInvoices, users, wallets, transactions } from "../db/schema.js";
import { generateApiKey, getKeyPrefix, hashApiKey } from "../lib/auth.js";
import { useTestDatabase } from "../test-support/integration-db.js";

/** The mail provider, for what goes out through our own sender: the code that confirms an address. */
const provider = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; text: string }>, keys: [] as string[], error: null as null | { name: string; message: string } }));
vi.mock("resend", () => ({
  Resend: class {
    emails = {
      send: async (mail: { to: string; subject: string; text: string }, options: { idempotencyKey: string }) => {
        provider.keys.push(options.idempotencyKey);
        if (!provider.error) provider.sent.push(mail);
        return { error: provider.error };
      },
    };
  },
}));

const team = vi.hoisted(() => ({ alerts: [] as Array<{ key: string; body: string }> }));
vi.mock("../lib/alert-once.js", () => ({ alertOnce: async (key: string, _ms: number, alert: { body: string }) => { team.alerts.push({ key, body: alert.body }); return true; } }));

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;
if (DATABASE_URL_TEST) process.env.AUDIT_HMAC_SECRET ??= "sites-integration-secret-at-least-32-chars";
const TOOLS = ["uptime-check", "ssl-certificate-chain", "header-security-check", "broken-link-check"];
const DAY_MS = 86_400_000;

describeMaybe("looking after websites against a real database", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let care: typeof import("../lib/site-care/checks.js");
  let alertsLib: typeof import("../lib/site-care/alerts.js");
  const made: string[] = [];
  const addedTools: string[] = [];

  /** What each site answers: an HTTP status, or an error text for no answer. */
  let answers: Record<string, number | string | Error>;
  let online: boolean;
  let mails: Array<{ to: string; subject: string; text: string; key: string }>;
  let mailFails: boolean;
  let calls: string[];
  let certificate: { valid_from: string; valid_to: string } | null;

  const run = async (slug: string, input: Record<string, unknown>) => {
    calls.push(`${slug} ${input.url ?? input.host}`);
    if (slug === "uptime-check") {
      const answer = answers[new URL(String(input.url)).hostname] ?? 200;
      if (answer instanceof Error) throw answer;
      return typeof answer === "number" ? { status: "up", status_code: answer, latency_ms: 42 } : { status: "down", status_code: null, latency_ms: 42, error: answer };
    }
    if (slug === "ssl-certificate-chain") {
      if (!certificate) throw new Error("TLS connection failed");
      return { leaf_certificate: certificate };
    }
    if (slug === "broken-link-check") return { checked_count: 12, broken_count: 1, broken_links: [{ url: "https://example.org/gone", detail: "The page does not exist (HTTP 404)." }] };
    return { grade: "C", missing: [{ header: "content-security-policy" }] };
  };
  const sendMail = async (mail: (typeof mails)[number]) => {
    if (mailFails) throw new Error("provider is out");
    mails.push(mail);
  };
  const tick = (more: object = {}) => care.runSiteCareTick({ db: db as never, run, online: async () => online, sendMail, ...more });

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 6 });
    db = drizzle(client);
    app = (await import("../app.js")).app;
    care = await import("../lib/site-care/checks.js");
    alertsLib = await import("../lib/site-care/alerts.js");
    for (const slug of TOOLS) {
      const added = (await db.execute(sql`
        INSERT INTO capabilities (slug, name, description, category, price_cents, input_schema, output_schema, is_active)
        VALUES (${slug}, ${slug}, 'test', 'web', 2, '{}'::jsonb, '{}'::jsonb, true) ON CONFLICT (slug) DO NOTHING RETURNING slug`)) as unknown as unknown[];
      if (added.length) addedTools.push(slug);
    }
  }, 120_000);

  beforeEach(() => {
    vi.stubEnv("STRALE_PLANS_ENABLED", "true");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    provider.sent = []; provider.keys = []; provider.error = null; team.alerts = [];
    answers = {}; online = true; mails = []; mailFails = false; calls = [];
    certificate = { valid_from: new Date(Date.now() - 30 * DAY_MS).toISOString(), valid_to: new Date(Date.now() + 60 * DAY_MS).toISOString() };
  });
  afterEach(async () => {
    for (const userId of made.splice(0)) {
      await db.delete(careSites).where(eq(careSites.userId, userId));
      await db.delete(careAccounts).where(eq(careAccounts.userId, userId));
      await db.delete(planInvoices).where(eq(planInvoices.userId, userId));
      await db.delete(wallets).where(eq(wallets.userId, userId));
      await db.delete(apiKeys).where(eq(apiKeys.userId, userId));
      await db.delete(users).where(eq(users.id, userId));
    }
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    for (const slug of addedTools) await db.execute(sql`DELETE FROM capabilities WHERE slug = ${slug}`);
    await client?.end();
  });

  interface Account { id: string; key: string; scopedKey: string; email: string }
  async function account(plan: string | null = "sites-25", confirmed = true): Promise<Account> {
    const id = randomUUID();
    const [key, scopedKey] = [generateApiKey(), generateApiKey()];
    const email = `owner-${id}@sites.test`;
    await db.insert(users).values({ id, email, apiKeyHash: hashApiKey(key), keyPrefix: getKeyPrefix(key) });
    await db.insert(wallets).values({ userId: id, balanceCents: 0 });
    await db.insert(apiKeys).values({ userId: id, label: "scoped", apiKeyHash: hashApiKey(scopedKey), keyPrefix: getKeyPrefix(scopedKey) });
    if (plan) await pay(id, plan);
    if (confirmed) await db.insert(careAccounts).values({ userId: id, emailConfirmedAt: new Date() });
    made.push(id);
    return { id, key, scopedKey, email };
  }
  const pay = (userId: string, planKey: string) => db.insert(planInvoices).values({
    stripeInvoiceId: `in_${randomUUID()}`, userId, stripeSubscriptionId: `sub_${randomUUID()}`, planKey,
    periodStart: new Date(Date.now() - DAY_MS), periodEnd: new Date(Date.now() + 29 * DAY_MS), amountPaidCents: 900, creditCents: 0,
  });
  async function call(key: string, method: string, path: string, body?: unknown) {
    const res = await app.request(path, {
      method, headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as any };
  }
  /** Straight into the table: the routes look names up in DNS, and these do not exist. */
  async function site(userId: string, host = "shop.test", more: Partial<typeof careSites.$inferInsert> = {}): Promise<string> {
    const later = new Date(Date.now() + DAY_MS);
    const [row] = await db.insert(careSites).values({ userId, url: `https://${host}/`, checkMinutes: 15, nextCertificateAt: later, nextHealthAt: later, ...more }).returning({ id: careSites.id });
    return row!.id;
  }
  const read = async (id: string) => (await db.select().from(careSites).where(eq(careSites.id, id)))[0]!;
  const alertsOf = (id: string) => db.select().from(careAlerts).where(eq(careAlerts.siteId, id)).orderBy(careAlerts.createdAt);
  /** Let time pass for one site by moving everything we wrote down about it back. */
  const wait = (id: string, minutes: number) => db.execute(sql`
    UPDATE care_sites SET next_check_at = next_check_at - make_interval(mins => ${minutes}::int), last_checked_at = last_checked_at - make_interval(mins => ${minutes}::int),
      failing_since = failing_since - make_interval(mins => ${minutes}::int), status_since = status_since - make_interval(mins => ${minutes}::int),
      down_told_at = down_told_at - make_interval(mins => ${minutes}::int) WHERE id = ${id}::uuid`);

  describe("the switch", () => {
    it.each([undefined, "", "false", "internal:someone"])("%s: every route answers 404 and the job does nothing", async (value) => {
      const a = await account();
      const id = await site(a.id);
      vi.stubEnv("STRALE_PLANS_ENABLED", value as string);
      for (const [method, path] of [["GET", "/v1/sites"], ["POST", "/v1/sites"], ["GET", `/v1/sites/${id}`], ["PATCH", `/v1/sites/${id}`], ["DELETE", `/v1/sites/${id}`]] as const) {
        expect((await call(a.key, method, path, method === "GET" ? undefined : {})).status).toBe(404);
      }
      await tick();
      expect(calls).toEqual([]);
      expect((await read(id)).status).toBe("new");
    });

    it("in internal mode checks and mails only the listed accounts", async () => {
      const [listed, other] = [await account(), await account()];
      const [mine, theirs] = [await site(listed.id, "mine.test"), await site(other.id, "theirs.test")];
      await db.insert(careAlerts).values([{ siteId: mine, userId: listed.id, kind: "down", detail: {} }, { siteId: theirs, userId: other.id, kind: "down", detail: {} }]);
      vi.stubEnv("STRALE_PLANS_ENABLED", `internal:${listed.id}`);
      await tick();
      expect(calls).toEqual(["uptime-check https://mine.test/"]);
      expect(mails.map((m) => m.to)).toEqual([listed.email]);
      expect((await call(other.key, "GET", "/v1/sites")).status).toBe(404);
      expect((await read(theirs)).status).toBe("new");
    });
  });

  describe("saying that a site is down", () => {
    it("needs a second failed check, a minute after the first", async () => {
      const a = await account();
      const id = await site(a.id);
      await tick();
      expect(await read(id)).toMatchObject({ status: "up", lastStatusCode: 200, lastResponseMs: 42 });

      answers["shop.test"] = 503;
      await wait(id, 15);
      await tick();
      const first = await read(id);
      expect(first.status).toBe("up");
      expect(first.nextCheckAt.getTime() - Date.now()).toBeLessThan(50_000);
      await tick(); // not due yet
      expect(mails).toEqual([]);

      expect((await call(a.key, "GET", `/v1/sites/${id}`)).body.site).toMatchObject({
        status: "up", summary: "shop.test failed its last check and is checked again before we call it down. It answered with an error (HTTP 503).",
      });
      await wait(id, 1);
      await tick();
      expect(await read(id)).toMatchObject({ status: "down", lastReason: "It answered with an error (HTTP 503)." });
      expect(mails.map((m) => [m.to, m.subject])).toEqual([[a.email, "shop.test is down"]]);

      await wait(id, 15);
      await tick();
      expect(mails).toHaveLength(1);

      answers["shop.test"] = 200;
      await wait(id, 15);
      await tick();
      expect(mails.map((m) => m.subject)).toEqual(["shop.test is down", "shop.test is up again"]);
      expect(mails[1]!.text).toMatch(/It was down from \d+ \w+ \d{4}, \d\d:\d\d UTC to \d+/);
    });

    it("forgets one failed check when the next one is fine", async () => {
      const a = await account();
      const id = await site(a.id);
      answers["shop.test"] = "timeout"; await tick();
      answers["shop.test"] = 200; await wait(id, 1); await tick();
      answers["shop.test"] = "timeout"; await wait(id, 15); await tick();
      expect((await read(id)).status).toBe("up");
      expect(mails).toEqual([]);
    });

    it("does not take a failure from long ago as the first of two", async () => {
      const a = await account();
      const id = await site(a.id);
      answers["shop.test"] = 503;
      await tick();
      await wait(id, 60 * 24 * 20); // the plan lapsed, say
      await tick();
      expect((await read(id)).status).toBe("new");
      await wait(id, 1);
      await tick();
      expect((await read(id)).status).toBe("down");
    });

    it("records nothing when it is our own network that fails", async () => {
      const a = await account();
      const id = await site(a.id);
      answers["shop.test"] = "fetch failed (ECONNREFUSED)";
      online = false;
      for (let i = 0; i < 3; i++) { await tick(); await wait(id, 15); }
      expect(await read(id)).toMatchObject({ status: "new", failingSince: null, lastCheckedAt: null, dayChecks: 0 });
      // One site that answers proves our network works, without asking anybody else.
      await site(a.id, "fine.test");
      await tick();
      expect((await read(id)).failingSince).not.toBeNull();
    });

    it("keeps what it knows, and says why, when a site cannot be checked", async () => {
      const a = await account();
      const id = await site(a.id);
      await tick();
      const { inputRefusal } = await import("../lib/capability-refusal.js");
      answers["shop.test"] = inputRefusal("'url' must be a public address.", "url", "Send another.");
      await wait(id, 15);
      await tick();
      expect(await read(id)).toMatchObject({ status: "up", problem: "'url' must be a public address." });
      expect((await call(a.key, "GET", `/v1/sites/${id}`)).body.site.summary).toBe("shop.test could not be checked: 'url' must be a public address.");
    });
  });

  describe("mail", () => {
    async function goDown(ids: string[]) {
      await tick();
      for (const id of ids) await wait(id, 1);
      await tick();
    }

    it("tells an account about all its sites in one mail", async () => {
      const a = await account();
      answers["a.test"] = answers["b.test"] = 500;
      await goDown([await site(a.id, "a.test", { name: "Customer A" }), await site(a.id, "b.test")]);
      expect(mails).toHaveLength(1);
      expect(mails[0]!.subject).toBe("2 updates about your websites");
      expect(mails[0]!.text).toContain("Customer A is down\n");
      expect(mails[0]!.text).toContain("b.test is down\n");
    });

    it("waits half an hour before it says down again, and then only if it still is", async () => {
      const a = await account("sites-100"); // checks every five minutes
      const id = await site(a.id, "shop.test", { checkMinutes: 5 });
      const flap = async (to: number, minutes: number) => { answers["shop.test"] = to; await wait(id, minutes); await tick(); };
      await flap(500, 0); await flap(500, 1); await flap(200, 5);
      expect(mails.map((m) => m.subject)).toEqual(["shop.test is down", "shop.test is up again"]);
      await flap(500, 5); await flap(500, 1); // down again 11 minutes after the first mail
      expect((await read(id)).status).toBe("down");
      expect(mails).toHaveLength(2);
      await flap(500, 20);
      expect(mails.map((m) => m.subject).slice(2)).toEqual(["shop.test is down"]);
    });

    it("stops at ten a day for one site, and still says when it is up", async () => {
      const a = await account();
      const id = await site(a.id);
      await db.insert(careAlerts).values(Array.from({ length: 10 }, () => ({ siteId: id, userId: a.id, kind: "down", detail: {}, state: "sent" })));
      answers["shop.test"] = 500;
      await goDown([id]);
      expect((await read(id)).status).toBe("down");
      expect(mails).toEqual([]);
      await db.update(careSites).set({ toldDown: true }).where(eq(careSites.id, id));
      answers["shop.test"] = 200;
      await wait(id, 15); await tick();
      expect(mails.map((m) => m.subject)).toEqual(["shop.test is up again"]);
    });

    it("sends nothing while alerts are off, and the state of things when they are turned on", async () => {
      const a = await account();
      const id = await site(a.id);
      expect((await call(a.key, "PATCH", `/v1/sites/${id}`, { alerts: false })).body.site.alerts).toBe(false);
      answers["shop.test"] = 500;
      await goDown([id]);
      expect(mails).toEqual([]);
      await call(a.key, "PATCH", `/v1/sites/${id}`, { alerts: true });
      await wait(id, 15); await tick();
      expect(mails.map((m) => m.subject)).toEqual(["shop.test is down"]);
    });

    it("tries again with the same key when the provider fails, and drops news that is a day old", async () => {
      const a = await account();
      const id = await site(a.id);
      answers["shop.test"] = 500;
      mailFails = true;
      await goDown([id]);
      const [waiting] = await alertsOf(id);
      expect(waiting).toMatchObject({ state: "pending", attempts: 1, lastError: "provider is out" });
      mailFails = false;
      await db.update(careAlerts).set({ nextAttemptAt: new Date() }).where(eq(careAlerts.siteId, id));
      await tick();
      expect(mails.map((m) => m.key)).toEqual([`care-${waiting!.batchId}`]);
      expect((await alertsOf(id))[0]).toMatchObject({ state: "sent", attempts: 2, batchId: waiting!.batchId });

      await db.insert(careAlerts).values({ siteId: id, userId: a.id, kind: "down", detail: {}, createdAt: new Date(Date.now() - 25 * 3_600_000) });
      await tick();
      expect(mails).toHaveLength(1);
      expect((await alertsOf(id)).map((x) => x.state).sort()).toEqual(["expired", "sent"]);
    });

    it("keeps the order: what happened later waits until an earlier mail has gone", async () => {
      const a = await account();
      const id = await site(a.id);
      answers["shop.test"] = 500;
      mailFails = true;
      await goDown([id]);
      answers["shop.test"] = 200;
      mailFails = false; // the provider is back before the first mail is tried again
      await wait(id, 15); await tick();
      expect((await alertsOf(id)).map((x) => [x.kind, x.state])).toEqual([["down", "pending"], ["up", "pending"]]);
      expect(mails).toEqual([]);
      await db.update(careAlerts).set({ nextAttemptAt: new Date() }).where(eq(careAlerts.kind, "down"));
      await tick();
      expect(mails.map((m) => m.subject)).toEqual(["shop.test is down", "shop.test is up again"]);
      // Another account never waits for this one.
      expect((await alertsOf(id)).map((x) => x.state)).toEqual(["sent", "sent"]);
    });

    it("one account's unsent mail does not hold another account's", async () => {
      const [a, b] = [await account(), await account()];
      const [stuck, free] = [await site(a.id, "a.test"), await site(b.id, "b.test")];
      await db.insert(careAlerts).values([
        { siteId: stuck, userId: a.id, kind: "down", detail: {}, batchId: randomUUID(), attempts: 1, nextAttemptAt: new Date(Date.now() + 600_000) },
        { siteId: free, userId: b.id, kind: "down", detail: {} },
      ]);
      await tick();
      expect(mails.map((m) => m.subject)).toEqual(["b.test is down"]);
    });

    it("two senders at once send one mail", async () => {
      const a = await account();
      const id = await site(a.id);
      await db.insert(careAlerts).values([1, 2, 3].map(() => ({ siteId: id, userId: a.id, kind: "down", detail: {} })));
      const slow = async (mail: (typeof mails)[number]) => { await new Promise((r) => setTimeout(r, 50)); await sendMail(mail); };
      await Promise.all(Array.from({ length: 5 }, () => alertsLib.sendCareAlerts(db as never, slow)));
      expect(mails.map((m) => m.subject)).toEqual(["3 updates about your websites"]);
    });

    it("sends one account at most 30 mails a day, whatever it removes and adds again", async () => {
      const [a, other] = [await account(), await account()];
      await db.update(careAccounts).set({ mailsToday: 29, mailDay: sql`(now() AT TIME ZONE 'UTC')::date` as never }).where(eq(careAccounts.userId, a.id));
      const down = (userId: string, id: string) => db.insert(careAlerts).values({ siteId: id, userId, kind: "down", detail: {} });
      const first = await site(a.id, "a.test");
      await down(a.id, first);
      const noticed = async () => (await call(a.key, "GET", "/v1/sites")).body;
      expect(await noticed()).toMatchObject({ max_alert_emails_a_day: 30 });
      expect((await noticed()).notice).toBeUndefined();
      await tick();
      expect(mails.map((m) => m.subject)).toEqual(["a.test is down"]);
      expect(mails[0]!.text).toContain("This is the last alert we email you today");
      expect((await noticed()).notice).toBe("Today's 30 alert emails have been sent. News after that waits until midnight UTC and then comes in one email.");

      await db.delete(careSites).where(eq(careSites.id, first));
      await down(a.id, await site(a.id, "a.test"));
      await down(other.id, await site(other.id, "other.test"));
      await tick();
      expect(mails.map((m) => m.subject)).toEqual(["a.test is down", "other.test is down"]);

      await db.execute(sql`UPDATE care_accounts SET mail_day = mail_day - 1 WHERE user_id = ${a.id}::uuid`); // the next day
      await tick();
      expect(mails.map((m) => m.subject)).toEqual(["a.test is down", "other.test is down", "a.test is down"]);
      expect(mails.slice(1).map((m) => m.text).join()).not.toContain("last alert");
      expect((await noticed()).notice).toBeUndefined();
    });

    it("does not count another try of the same mail", async () => {
      const a = await account();
      await db.insert(careAlerts).values({ siteId: await site(a.id), userId: a.id, kind: "down", detail: {} });
      mailFails = true;
      await tick();
      await db.update(careAlerts).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(careAlerts.userId, a.id));
      mailFails = false;
      await tick();
      expect(mails).toHaveLength(1);
      expect((await db.select().from(careAccounts).where(eq(careAccounts.userId, a.id)))[0]!.mailsToday).toBe(1);
    });

    it("keeps the provider's key for the same words, and takes another one when they changed", async () => {
      const a = await account();
      const id = await site(a.id);
      await db.insert(careAlerts).values({ siteId: id, userId: a.id, kind: "down", detail: {} });
      const again = async () => {
        await db.update(careAlerts).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(careAlerts.siteId, id));
        await alertsLib.sendCareAlerts(db as never);
      };
      // Refused for any reason is not sent: the provider does not say what became of the earlier try.
      provider.error = { name: "invalid_idempotent_request", message: "Same key, other body" };
      await again();
      expect((await alertsOf(id))[0]!.state).toBe("pending");
      await again();
      await db.update(careSites).set({ name: "New name" }).where(eq(careSites.id, id));
      provider.error = null;
      await again();
      expect((await alertsOf(id))[0]!.state).toBe("sent");
      const [first, second, third] = provider.keys;
      expect(first).toMatch(/^care-[0-9a-f-]{36}-[0-9a-f]{16}$/);
      expect(second).toBe(first);
      expect(third).not.toBe(first);
      expect(third!.slice(0, 41)).toBe(first!.slice(0, 41));
    });

    it("says a certificate ends once per step, and again for a new certificate", async () => {
      const a = await account();
      const id = await site(a.id, "shop.test", { nextCertificateAt: new Date() });
      const daily = async (left: number) => {
        certificate = { valid_from: new Date(Date.now() - 80 * DAY_MS).toISOString(), valid_to: new Date(Math.floor(Date.now() / 60_000) * 60_000 + left * DAY_MS).toISOString() };
        await db.update(careSites).set({ nextCertificateAt: new Date() }).where(eq(careSites.id, id));
        await tick();
      };
      await daily(20);
      expect(mails).toEqual([]);
      await daily(13.5);
      await db.update(careSites).set({ nextCertificateAt: new Date() }).where(eq(careSites.id, id));
      await tick(); // the same certificate the same day
      expect(mails.map((m) => m.subject)).toEqual(["The certificate of shop.test ends in 13 days"]);
      await daily(6.5);
      expect(mails).toHaveLength(2);
      // Alerts off and on again: what ends soon is said once more.
      for (const alerts of [false, true]) expect((await call(a.key, "PATCH", `/v1/sites/${id}`, { alerts })).status).toBe(200);
      for (let i = 0; i < 2; i++) {
        await db.update(careSites).set({ nextCertificateAt: new Date() }).where(eq(careSites.id, id));
        await tick();
      }
      expect(mails).toHaveLength(3);
    });

    it("has no certificate to read on a site without https, and tries again within the hour when one cannot be read", async () => {
      const a = await account();
      await site(a.id, "plain.test", { url: "http://plain.test/", nextCertificateAt: new Date() });
      const id = await site(a.id, "shop.test", { nextCertificateAt: new Date() });
      certificate = null;
      await tick();
      expect(calls.filter((c) => c.startsWith("ssl"))).toEqual(["ssl-certificate-chain shop.test"]);
      expect((await read(id)).nextCertificateAt.getTime() - Date.now()).toBeLessThan(3_601_000);
    });
  });

  describe("confirming the address", () => {
    const codeIn = (text: string) => /minutes:\n\n(\S+)\n/.exec(text)![1]!;
    /** A key may ask five times a second. */
    const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1_050));
    const confirm = (key: string, code: unknown) => call(key, "POST", "/v1/sites/email/confirm", { code });

    it("sends no alert to an address nobody confirmed, and the state of things once it is", async () => {
      const a = await account("sites-25", false);
      const id = await site(a.id, "shop.test", { status: "down", statusSince: new Date(), name: "Words for a stranger", nextCertificateAt: new Date(0) });
      certificate = { ...certificate!, valid_to: new Date(Date.now() + 5.5 * DAY_MS).toISOString() };
      answers = { "shop.test": 500 };
      await tick();
      expect((await read(id)).certificateValidTo).not.toBeNull();
      expect(await alertsOf(id)).toEqual([]);
      // Not even one that is in the queue already.
      await db.insert(careAccounts).values({ userId: a.id });
      const [queued] = await db.insert(careAlerts).values({ siteId: id, userId: a.id, kind: "down", detail: {} }).returning({ id: careAlerts.id });
      await tick();
      expect(mails).toEqual([]);
      await db.delete(careAlerts).where(eq(careAlerts.id, queued!.id));

      const shown = await call(a.key, "GET", "/v1/sites");
      expect(shown.body.email_confirmed).toBe(false);
      expect(shown.body.notice).toContain("POST /v1/sites/email");
      expect((await call(a.key, "GET", `/v1/sites/${id}`)).body.email_confirmed).toBe(false);
      const changed = await call(a.key, "PATCH", `/v1/sites/${id}`, { alerts: true });
      expect([changed.body.email_confirmed, changed.body.notice, changed.body.max_alert_emails_a_day]).toEqual([false, shown.body.notice, 30]);

      const asked = await call(a.key, "POST", "/v1/sites/email");
      expect([asked.status, asked.body.email_confirmed]).toEqual([200, false]);
      expect(provider.sent.map((m) => m.to)).toEqual([a.email]);
      expect(provider.sent[0]!.text).not.toContain("Words for a stranger");
      expect(JSON.stringify(asked.body)).not.toContain(codeIn(provider.sent[0]!.text));
      expect((await confirm(a.key, codeIn(provider.sent[0]!.text))).body.email_confirmed).toBe(true);

      await nextSecond();
      const after = await call(a.key, "GET", "/v1/sites");
      expect([after.body.email_confirmed, after.body.notice]).toEqual([true, undefined]);
      await wait(id, 15);
      await db.update(careSites).set({ nextCertificateAt: new Date(0) }).where(eq(careSites.id, id));
      await tick();
      expect(mails.map((m) => m.to)).toEqual([a.email, a.email]);
      expect(mails.map((m) => m.subject)).toEqual(["Words for a stranger is down", "The certificate of Words for a stranger ends in 5 days"]);
      expect((await call(a.key, "POST", "/v1/sites/email")).body.email_confirmed).toBe(true);
      expect(provider.sent).toHaveLength(1);
    });

    it("takes only the last code, from the same account, in time", async () => {
      const [a, b] = [await account("sites-25", false), await account("sites-25", false)];
      const ask = async (who: Account) => {
        expect((await call(who.key, "POST", "/v1/sites/email")).status).toBe(200);
        return codeIn(provider.sent.at(-1)!.text);
      };
      const [first, second, theirs] = [await ask(a), await ask(a), await ask(b)];
      for (const wrong of [first, theirs, "guess"]) expect((await confirm(a.key, wrong)).status).toBe(400);
      await nextSecond();
      for (const none of [undefined, "", 5]) expect((await confirm(a.key, none)).status).toBe(400);
      await db.execute(sql`UPDATE care_accounts SET code_expires_at = now() - interval '1 second' WHERE user_id = ${a.id}::uuid`);
      expect((await confirm(a.key, second)).status).toBe(400);
      expect((await call(a.key, "GET", "/v1/sites")).body.email_confirmed).toBe(false);
      expect((await confirm(b.key, ` ${theirs}\n`)).status).toBe(200);
    });

    it("sends at most three codes a day, and counts one whose answer was lost: it may have arrived", async () => {
      const a = await account("sites-25", false);
      const ask = async () => {
        const { status, body } = await call(a.key, "POST", "/v1/sites/email");
        return status === 429 ? body.message : status;
      };
      provider.error = { name: "application_error", message: "provider is out" };
      expect(await ask()).toBe(503);
      provider.error = null;
      expect([await ask(), await ask(), await ask()]).toEqual([200, 200, "At most 3 codes are sent a day."]);
      expect(provider.keys).toHaveLength(3);
      await nextSecond();
      await db.execute(sql`UPDATE care_accounts SET code_day = code_day - 1 WHERE user_id = ${a.id}::uuid`);
      expect(await ask()).toBe(200);
    });

    it("needs a plan and the primary key, and does not exist while plans are off", async () => {
      const [a, free] = [await account("sites-25", false), await account(null, false)];
      expect((await call(free.key, "POST", "/v1/sites/email")).status).toBe(403);
      for (const path of ["/v1/sites/email", "/v1/sites/email/confirm"]) {
        expect((await call(a.scopedKey, "POST", path, { code: "x" })).body.error_code).toBe("primary_key_required");
      }
      vi.stubEnv("STRALE_PLANS_ENABLED", "");
      for (const path of ["/v1/sites/email", "/v1/sites/email/confirm"]) expect((await call(a.key, "POST", path, { code: "x" })).status).toBe(404);
      expect(provider.sent).toEqual([]);
    });
  });

  describe("what it costs", () => {
    it("writes no transaction and no row per check, and one row per finished day", async () => {
      const a = await account();
      const id = await site(a.id);
      const before = await db.$count(transactions);
      for (let i = 0; i < 5; i++) { await tick(); await wait(id, 15); }
      expect(await read(id)).toMatchObject({ dayChecks: 5, dayDownSeconds: 0 });
      expect((await read(id)).dayWatchedSeconds).toBeGreaterThanOrEqual(4 * 900);
      expect(await db.$count(transactions)).toBe(before);
      expect(await db.select().from(careDays).where(eq(careDays.siteId, id))).toEqual([]);

      await db.execute(sql`UPDATE care_sites SET day = day - 1 WHERE id = ${id}::uuid`);
      await tick();
      expect(await db.select().from(careDays).where(eq(careDays.siteId, id))).toMatchObject([{ checks: 5 }]);
      expect((await read(id)).dayChecks).toBe(1);
      expect((await call(a.key, "GET", `/v1/sites/${id}`)).body.site.last_30_days).toEqual({ checks: 6, down_minutes: 0, up_percent: 100 });
    });

    it("counts a finished day once when the new one starts without an answer", async () => {
      const a = await account();
      const id = await site(a.id);
      for (let i = 0; i < 4; i++) { await tick(); await wait(id, 15); }
      await db.execute(sql`UPDATE care_sites SET day = day - 1 WHERE id = ${id}::uuid`);
      const { inputRefusal } = await import("../lib/capability-refusal.js");
      answers["shop.test"] = inputRefusal("'url' must be a public address.", "url", "Send another.");
      await tick();
      const month = async () => (await call(a.key, "GET", `/v1/sites/${id}`)).body.site.last_30_days;
      expect(await month()).toMatchObject({ checks: 4 });
      expect(await read(id)).toMatchObject({ dayChecks: 0, dayWatchedSeconds: 0, dayDownSeconds: 0 });
      delete answers["shop.test"];
      await wait(id, 15); await tick();
      expect(await month()).toMatchObject({ checks: 5 });
    });

    it("counts the time a site was down", async () => {
      const a = await account();
      const id = await site(a.id);
      await tick();
      answers["shop.test"] = 500;
      await wait(id, 15); await tick();
      await wait(id, 2); await tick(); // confirmed: 2 minutes
      answers["shop.test"] = 200;
      await wait(id, 15); await tick(); // back: 15 more
      const { last_30_days: month } = (await call(a.key, "GET", `/v1/sites/${id}`)).body.site;
      expect(month.down_minutes).toBe(17);
      expect(month.up_percent).toBeCloseTo((15 / 32) * 100, 0);
    });

    it("two runners at once check a site once", async () => {
      const a = await account("sites-100");
      for (let i = 0; i < 10; i++) await site(a.id, `s${i}.test`);
      await Promise.all([tick(), tick(), tick()]);
      expect(calls.filter((c) => c.startsWith("uptime")).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `uptime-check https://s${i}.test/`));
    });

    it("gives every account a turn before one account gets a second", async () => {
      const big = await account("sites-100");
      const [b, c] = [await account(), await account()];
      const before = new Date(Date.now() - 600_000);
      // One account's sites have waited longest, and fill every batch of a tick.
      for (let i = 0; i < 100; i++) await site(big.id, `big${i}.test`, { nextCheckAt: before, nextCertificateAt: before });
      for (const [user, host] of [[b.id, "b1.test"], [b.id, "b2.test"], [c.id, "c1.test"]] as const) await site(user, host, { nextCertificateAt: new Date() });
      await tick({ budgetMs: 1, slowBudgetMs: 1 }); // time for one batch of each
      const first = (tool: string) => calls.filter((x) => x.startsWith(tool)).map((x) => x.split(" ")[1]!);
      for (const [tool, checked] of [["uptime-check", 100], ["ssl-certificate-chain", 25]] as const) {
        const seen = first(tool);
        expect(seen).toHaveLength(checked);
        expect(["b1.test", "b2.test", "c1.test"].filter((h) => seen.some((x) => x.includes(h)))).toEqual(["b1.test", "b2.test", "c1.test"]);
      }
    });

    it("one slow site does not keep the others waiting", async () => {
      const a = await account("sites-100");
      for (let i = 0; i < 100; i++) await site(a.id, `s${i}.test`, { nextCheckAt: new Date(Date.now() - (i === 0 ? 60_000 : 1_000)) });
      const slow = async (slug: string, input: Record<string, unknown>) => {
        if (String(input.url).includes("//s0.")) await new Promise((r) => setTimeout(r, 700));
        return run(slug, input);
      };
      // Every lane but one comes back for more well before the slow site answers.
      const b = await account("sites-100");
      for (let i = 0; i < 60; i++) await site(b.id, `t${i}.test`);
      await tick({ run: slow, budgetMs: 600 });
      expect(calls.filter((x) => x.startsWith("uptime"))).toHaveLength(160);
      expect(team.alerts).toEqual([]);
    });

    it("tells us when websites wait long past their time, and not when a tick is merely full", async () => {
      const [a, b] = [await account("sites-100"), await account()];
      for (let i = 0; i < 100; i++) await site(a.id, `s${i}.test`);
      for (let i = 0; i < 5; i++) await site(b.id, `t${i}.test`);
      await tick({ budgetMs: 1 });
      expect(team.alerts).toEqual([]);
      await db.execute(sql`UPDATE care_sites SET next_check_at = now() - interval '6 minutes' WHERE user_id IN (${a.id}::uuid, ${b.id}::uuid)`);
      await tick({ budgetMs: 1 });
      expect(team.alerts).toEqual([{ key: "site-care-behind", body: expect.stringContaining("5 websites on a monthly plan") }]);
    });

    it("still looks at certificates and links when sites that do not answer used up the time", async () => {
      const a = await account();
      await site(a.id, "shop.test", { nextCertificateAt: new Date(), nextHealthAt: new Date() });
      const slow = async (slug: string, input: Record<string, unknown>) => { await new Promise((r) => setTimeout(r, 60)); return run(slug, input); };
      await tick({ run: slow, budgetMs: 20 });
      expect(calls.map((x) => x.split(" ")[0]).sort()).toEqual(["broken-link-check", "header-security-check", "ssl-certificate-chain", "uptime-check"]);
    });

    it("leaves a site alone while another runner is taking it", async () => {
      const a = await account();
      const id = await site(a.id);
      let running!: Promise<void>;
      await db.transaction(async (tx) => {
        await tx.update(careSites).set({ nextCheckAt: new Date(Date.now() + 900_000) }).where(eq(careSites.id, id));
        running = tick();
        await new Promise((r) => setTimeout(r, 500));
      });
      await running;
      expect(calls).toEqual([]);
    });

    it("drops a result that comes back after the site was claimed again", async () => {
      const a = await account();
      const id = await site(a.id);
      const claimAgain = () => db.update(careSites).set({ nextCheckAt: new Date(Date.now() + 900_000) }).where(eq(careSites.id, id));
      await tick({ run: async (slug: string, input: Record<string, unknown>) => { await claimAgain(); answers["shop.test"] = 500; return run(slug, input); } });
      expect(await read(id)).toMatchObject({ status: "new", lastCheckedAt: null });
    });
  });

  describe("a plan's limits", () => {
    it("checks the oldest sites a smaller plan covers, and says so about the rest", async () => {
      const a = await account("sites-25");
      for (let i = 0; i < 26; i++) await site(a.id, `s${i}.test`, { createdAt: new Date(Date.now() - (100 - i) * 60_000) });
      await tick();
      expect(calls.sort()).toEqual(Array.from({ length: 25 }, (_, i) => `uptime-check https://s${i}.test/`).sort());
      const { body } = await call(a.scopedKey, "GET", "/v1/sites");
      expect(body.counts).toEqual({ up: 25, down: 0, waiting: 0, not_checked: 1 });
      expect(body.summary).toBe("25 of 26 websites are up.");
      expect(body.sites[25]).toMatchObject({ status: "not_checked", summary: "s25.test is not checked: the plan covers 25 websites." });
    });

    it("checks nothing without a paid month, and goes no faster than the plan allows", async () => {
      const none = await account(null);
      const id = await site(none.id, "none.test");
      const slow = await account("sites-25");
      const fast = await site(slow.id, "fast.test", { checkMinutes: 1 });
      await tick();
      expect(calls).toEqual(["uptime-check https://fast.test/"]);
      expect((await read(fast)).nextCheckAt.getTime() - Date.now()).toBeGreaterThan(4 * 60_000);
      expect((await call(none.key, "GET", `/v1/sites/${id}`)).body.site).toMatchObject({ status: "not_checked", summary: "none.test is not checked: there is no paid plan." });
    });

    it("runs no tool that is switched off in the catalogue", async () => {
      const a = await account();
      await site(a.id, "shop.test", { nextHealthAt: new Date() });
      await db.execute(sql`UPDATE capabilities SET is_active = false WHERE slug = 'broken-link-check'`);
      try { await tick(); } finally { await db.execute(sql`UPDATE capabilities SET is_active = true WHERE slug = 'broken-link-check'`); }
      expect(calls.sort()).toEqual(["header-security-check https://shop.test/", "uptime-check https://shop.test/"]);
    });
  });

  it("looks at links and security settings once a week", async () => {
    const a = await account();
    const id = await site(a.id, "shop.test", { nextHealthAt: new Date() });
    await tick();
    await tick();
    expect(calls.filter((c) => c.startsWith("broken"))).toHaveLength(1);
    expect((await call(a.key, "GET", `/v1/sites/${id}`)).body.site.weekly_check).toMatchObject({
      links: { checked: 12, broken: 1, broken_links: [{ url: "https://example.org/gone", detail: "The page does not exist (HTTP 404)." }] },
      security: { grade: "C", missing: ["content-security-policy"] }, problems: [],
    });
  });

  describe("the routes", () => {
    // An address needs no name lookup.
    const PUBLIC = "http://93.184.216.34";

    it("adds a site once, with the plan's settings, and removes it with its history", async () => {
      const a = await account();
      const added = await call(a.key, "POST", "/v1/sites", { url: `${PUBLIC}/shop#top`, name: " Shop " });
      expect(added.status).toBe(201);
      expect(added.body.site).toMatchObject({ url: `${PUBLIC}/shop`, name: "Shop", status: "waiting", summary: "Shop has not been checked yet.", check_minutes: 5, alerts: true });
      const again = await call(a.key, "POST", "/v1/sites", { url: `${PUBLIC}/shop` });
      expect([again.status, again.body.site.id]).toEqual([200, added.body.site.id]);
      const { id } = added.body.site;
      await db.insert(careAlerts).values({ siteId: id, userId: a.id, kind: "down", detail: {} });
      expect((await call(a.key, "DELETE", `/v1/sites/${id}`)).body).toEqual({ id, deleted: true });
      expect(await alertsOf(id)).toEqual([]);
      expect((await call(a.key, "GET", "/v1/sites")).body).toMatchObject({ summary: "No websites have been added.", sites: [] });
    });

    it("gives the last place to one of several requests", async () => {
      const a = await account();
      for (let i = 0; i < 24; i++) await site(a.id, `s${i}.test`);
      const { addSite } = await import("../lib/site-care/sites.js");
      const { planFor } = await import("../lib/plans/entitlement.js");
      const plan = (await planFor(db, a.id))!;
      const kinds = (await Promise.all([1, 2, 3, 4].map((i) => addSite(a.id, plan, `https://new${i}.test/`, {})))).map((r) => r.kind).sort();
      expect(kinds).toEqual(["added", "full", "full", "full"]);
      expect((await call(a.key, "POST", "/v1/sites", { url: PUBLIC })).status).toBe(409);
    });

    it.each([
      [{}, "'url' (the website's address) is required."],
      [{ url: "http://127.0.0.1/" }, null],
      [{ url: "http://169.254.169.254/latest/meta-data" }, null],
      [{ url: "https://user:secret@93.184.216.34/" }, "'url' must be an address without a user name or password."],
      [{ url: "ftp://93.184.216.34/" }, null],
      [{ url: "https://www.northdata.com/" }, "This website's terms do not allow automated checks, so it cannot be added."],
      [{ url: PUBLIC, check_minutes: 1 }, "'check_minutes' must be one of: 5, 15, 30, 60."],
      [{ url: PUBLIC, check_minutes: 7 }, "'check_minutes' must be one of: 5, 15, 30, 60."],
      [{ url: PUBLIC, alerts: "no" }, "'alerts' must be true or false."],
      [{ url: PUBLIC, email: "x@y.z" }, "Unknown field(s): email."],
    ])("refuses %j", async (body, message) => {
      const a = await account();
      const res = await call(a.key, "POST", "/v1/sites", body);
      expect(res.status).toBe(400);
      if (message) expect(res.body.message).toBe(message);
      expect(JSON.stringify(res.body)).not.toContain("secret");
      expect(calls).toEqual([]);
      expect(await db.$count(careSites, eq(careSites.userId, a.id))).toBe(0);
    });

    it("needs a plan to add, the primary key to change, and never shows another account's site", async () => {
      const [a, b] = [await account(), await account(null)];
      const id = await site(a.id);
      expect((await call(b.key, "POST", "/v1/sites", { url: PUBLIC })).status).toBe(403);
      for (const [method, path, body] of [["POST", "/v1/sites", { url: PUBLIC }], ["PATCH", `/v1/sites/${id}`, { name: "x" }], ["DELETE", `/v1/sites/${id}`, undefined]] as const) {
        expect((await call(a.scopedKey, method, path, body)).body.error_code).toBe("primary_key_required");
      }
      for (const [method, body] of [["GET", undefined], ["PATCH", { name: "x" }], ["DELETE", undefined]] as const) {
        expect((await call(b.key, method, `/v1/sites/${id}`, body)).status).toBe(404);
      }
      expect((await call(a.key, "GET", "/v1/sites/not-an-id")).status).toBe(404);
      expect((await read(id)).name).toBeNull();
    });

    it("closing the account removes its sites, and the receipt says so", async () => {
      const a = await account();
      const id = await site(a.id);
      await db.insert(careAlerts).values({ siteId: id, userId: a.id, kind: "down", detail: {} });
      const closed = await call(a.key, "DELETE", "/v1/auth/me", { confirm_email: a.email });
      expect(closed.status).toBe(200);
      expect(JSON.stringify(closed.body)).toContain("care_sites");
      expect(JSON.stringify(closed.body)).toContain("care_accounts");
      expect(await db.select().from(careAccounts).where(eq(careAccounts.userId, a.id))).toEqual([]);
      expect(await read(id)).toBeUndefined();
      expect(await alertsOf(id)).toEqual([]);
    });
  });
});
