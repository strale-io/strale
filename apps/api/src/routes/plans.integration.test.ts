/**
 * Monthly plans end to end against a real Postgres: our routes and the signed
 * webhook, with Stripe itself played by test-support/fake-stripe.ts.
 *
 * The promises under test: a paid month is given exactly once, whatever order
 * and however often Stripe's events come; money that leaves takes the month and
 * its credit with it; an account cannot buy two plans; and with the switch off
 * nothing answers.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import Stripe from "stripe";

import { apiKeys, autoTopupSettings, planCustomers, planInvoices, planSubscriptions, users, wallets, walletTransactions } from "../db/schema.js";
import { generateApiKey, getKeyPrefix, hashApiKey } from "../lib/auth.js";
import { planFor } from "../lib/plans/entitlement.js";
import { FakeStripe, unixNow, type FakeEvent } from "../test-support/fake-stripe.js";
import { useTestDatabase } from "../test-support/integration-db.js";

const SECRET = "whsec_plans_integration_secret";
const DAY = 24 * 60 * 60;
const MONTH = 30 * DAY;

const world = vi.hoisted(() => ({ stripe: null as any, alerts: [] as Array<{ key: string; subject: string; body: string }> }));
vi.mock("../lib/stripe.js", () => ({ getStripe: () => world.stripe }));
vi.mock("../lib/alert-once.js", async (original) => ({
  ...(await original<typeof import("../lib/alert-once.js")>()),
  alertOnce: async (key: string, _cooldown: number, alert: { subject: string; body: string }) => { world.alerts.push({ key, ...alert }); return true; },
}));

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;
if (DATABASE_URL_TEST) {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("FRONTEND_URL", "https://site.test");
  process.env.AUDIT_HMAC_SECRET ??= "plans-integration-secret-at-least-32-chars";
}

const PRICES = JSON.stringify({
  "sites-25": { name: "Small", monthly_cents: 900, credit_cents: 300 },
  "sites-100": { name: "Medium", monthly_cents: 2900, credit_cents: 0 },
});

describeMaybe("monthly plans against a real database", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let stripe: FakeStripe;
  const made: string[] = [];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    app = (await import("../app.js")).app;
  }, 120_000);

  beforeEach(() => {
    stripe = new FakeStripe();
    world.stripe = Object.assign(stripe, { webhooks: new Stripe("sk_test_fake").webhooks });
    world.alerts.length = 0;
    vi.stubEnv("STRALE_PLANS_ENABLED", "true");
    vi.stubEnv("STRALE_PLAN_PRICES", PRICES);
  });

  afterEach(async () => {
    for (const userId of made.splice(0)) {
      await db.delete(planInvoices).where(eq(planInvoices.userId, userId));
      await db.delete(planSubscriptions).where(eq(planSubscriptions.userId, userId));
      await db.delete(planCustomers).where(eq(planCustomers.userId, userId));
      await db.delete(autoTopupSettings).where(eq(autoTopupSettings.userId, userId));
      await db.execute(sql`DELETE FROM wallet_transactions WHERE wallet_id IN (SELECT id FROM wallets WHERE user_id = ${userId}::uuid)`);
      await db.delete(wallets).where(eq(wallets.userId, userId));
      await db.delete(apiKeys).where(eq(apiKeys.userId, userId));
      await db.delete(users).where(eq(users.id, userId));
    }
  });
  afterAll(async () => { vi.unstubAllEnvs(); await client?.end(); });

  interface Account { id: string; key: string; scopedKey: string }
  async function account(balanceCents = 0): Promise<Account> {
    const id = randomUUID();
    const key = generateApiKey();
    const scopedKey = generateApiKey();
    await db.insert(users).values({ id, email: `plans-${id}@example.com`, apiKeyHash: hashApiKey(key), keyPrefix: getKeyPrefix(key) });
    await db.insert(wallets).values({ userId: id, balanceCents });
    await db.insert(apiKeys).values({ userId: id, label: "scoped", apiKeyHash: hashApiKey(scopedKey), keyPrefix: getKeyPrefix(scopedKey) });
    made.push(id);
    return { id, key, scopedKey };
  }
  // The per-key rate limits are real; a retry after a second keeps them out of the way.
  async function call(method: string, path: string, key: string | null, body?: unknown): Promise<{ status: number; json: any }> {
    for (let i = 0; ; i++) {
      const res = await app.request(`http://localhost${path}`, {
        method, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (res.status !== 429 || i > 4) return { status: res.status, json: await res.json() };
      await new Promise((r) => setTimeout(r, 1050));
    }
  }
  async function deliver(event: FakeEvent): Promise<number> {
    const payload = JSON.stringify(event);
    const t = unixNow();
    const v1 = createHmac("sha256", SECRET).update(`${t}.${payload}`).digest("hex");
    return (await app.request("http://localhost/webhooks/stripe", { method: "POST", headers: { "stripe-signature": `t=${t},v1=${v1}` }, body: payload })).status;
  }
  const balance = async (id: string) => (await db.select({ c: wallets.balanceCents }).from(wallets).where(eq(wallets.userId, id)))[0]!.c;
  const ledger = async (id: string) => (await db.select({ type: walletTransactions.type, cents: walletTransactions.amountCents })
    .from(walletTransactions).innerJoin(wallets, eq(wallets.id, walletTransactions.walletId)).where(eq(wallets.userId, id)).orderBy(walletTransactions.createdAt));
  const invoices = (id: string) => db.select().from(planInvoices).where(eq(planInvoices.userId, id));

  async function buy(a: Account, plan = "sites-25", opts: { startedAt?: number; paidCents?: number } = {}) {
    const res = await call("POST", "/v1/plans/checkout", a.key, { plan });
    expect(res.status).toBe(200);
    return stripe.pay(res.json.checkout_url, opts);
  }
  async function subscribed(plan = "sites-25", opts: { startedAt?: number; paidCents?: number } = {}) {
    const a = await account();
    const bought = await buy(a, plan, opts);
    for (const e of bought.events) expect(await deliver(e)).toBe(200);
    return { a, ...bought };
  }

  describe("the switch", () => {
    const ROUTES: Array<[string, string]> = [["GET", "/v1/plans"], ["GET", "/v1/plans/subscription"], ["POST", "/v1/plans/checkout"], ["POST", "/v1/plans/portal"]];

    it.each([undefined, "", "false", "internal", "internal:someone"])("answers 404 on every route when it is %s", async (value) => {
      vi.stubEnv("STRALE_PLANS_ENABLED", value as string);
      const a = await account();
      for (const [method, path] of ROUTES) {
        const res = await call(method, path, a.key, method === "POST" ? { plan: "sites-25" } : undefined);
        expect([path, res.status, res.json.message]).toEqual([path, 404, "Not found."]);
      }
      expect(stripe.calls).toEqual([]);
    });

    it("opens to the listed accounts only in internal mode", async () => {
      const mine = await account();
      const other = await account();
      vi.stubEnv("STRALE_PLANS_ENABLED", `internal:${mine.id}`);
      expect((await call("GET", "/v1/plans", mine.key)).status).toBe(200);
      expect((await call("GET", "/v1/plans", other.key)).status).toBe(404);
      expect((await call("GET", "/v1/plans", null)).status).toBe(404);
    });

    it("sells nothing without prices", async () => {
      vi.stubEnv("STRALE_PLAN_PRICES", "");
      const a = await account();
      expect((await call("GET", "/v1/plans", null)).json.plans).toEqual([]);
      expect((await call("POST", "/v1/plans/checkout", a.key, { plan: "sites-25" })).status).toBe(400);
      expect(stripe.calls).toEqual([]);
    });

    it("still gives a paying customer the month after plans were switched off", async () => {
      const { a, subscription } = await subscribed();
      vi.stubEnv("STRALE_PLANS_ENABLED", "");
      const next = stripe.renew(subscription.id);
      for (const e of next.events) expect(await deliver(e)).toBe(200);
      expect(await balance(a.id)).toBe(600);
    });
  });

  describe("buying", () => {
    it("gives the month and its credit, and shows both", async () => {
      const { a } = await subscribed();
      expect(await balance(a.id)).toBe(300);
      expect(await ledger(a.id)).toEqual([{ type: "plan_credit", cents: 300 }]);
      const { json } = await call("GET", "/v1/plans/subscription", a.key);
      expect(json.plan).toMatchObject({ key: "sites-25", name: "Small", payment_overdue: false, max_sites: 25, min_check_minutes: 5 });
      expect(json.subscription).toMatchObject({ plan: "sites-25", status: "active", renews: true });
    });

    it("is never credited as a wallet top-up, and never marked as one at Stripe", async () => {
      const { a } = await subscribed("sites-100");
      expect(await ledger(a.id)).toEqual([]);
      for (const s of stripe.store.sessions.values()) expect(s.metadata).not.toHaveProperty("user_id");
    });

    it("needs the primary key", async () => {
      const a = await account();
      for (const [method, path] of [["POST", "/v1/plans/checkout"], ["POST", "/v1/plans/portal"], ["GET", "/v1/plans/subscription"]] as const) {
        const res = await call(method, path, a.scopedKey, method === "POST" ? { plan: "sites-25" } : undefined);
        expect([path, res.json.error_code]).toEqual([path, "primary_key_required"]);
      }
    });

    it("refuses a second plan while one runs, overdue included", async () => {
      const { a, subscription } = await subscribed();
      expect((await call("POST", "/v1/plans/checkout", a.key, { plan: "sites-100" })).status).toBe(409);
      stripe.renew(subscription.id, false);
      expect((await call("POST", "/v1/plans/checkout", a.key, { plan: "sites-100" })).status).toBe(409);
    });

    it("closes an earlier open checkout, so two tabs cannot buy two plans", async () => {
      const a = await account();
      const first = await call("POST", "/v1/plans/checkout", a.key, { plan: "sites-25" });
      const second = await call("POST", "/v1/plans/checkout", a.key, { plan: "sites-100" });
      expect(second.status).toBe(200);
      expect(() => stripe.pay(first.json.checkout_url)).toThrow(/expired/);
    });

    it("sells one plan when the first checkout is paid while a second is being prepared", async () => {
      const a = await account();
      const first = await call("POST", "/v1/plans/checkout", a.key, { plan: "sites-25" });
      stripe.before = (name) => { if (name === "checkout.sessions.expire") { stripe.before = () => {}; stripe.pay(first.json.checkout_url); } };
      expect((await call("POST", "/v1/plans/checkout", a.key, { plan: "sites-100" })).status).toBe(409);
      expect((await call("POST", "/v1/plans/checkout", a.key, { plan: "sites-100" })).json.message).toMatch(/already has a plan/);
    });

    it("prepares one checkout at a time per account, and frees the claim afterwards", async () => {
      const a = await account();
      const { startPlanCheckout } = await import("../lib/plans/checkout.js");
      const { planOffers } = await import("../lib/plans/config.js");
      const { getDb } = await import("../db/index.js");
      const user = { id: a.id, email: "x@example.com" };
      const start = () => startPlanCheckout(getDb(), world.stripe, user, planOffers()[0]!, "https://site.test");
      await start();
      stripe.before = () => new Promise((r) => setTimeout(r, 30));
      const both = (await Promise.all([start(), start()])).map((r) => r.kind).sort();
      expect(both).toEqual(["busy", "started"]);
      expect([...stripe.store.sessions.values()].filter((s) => s.status === "open")).toHaveLength(1);
      stripe.before = (name) => { if (name === "subscriptions.list") throw new Error("Stripe is down"); };
      await expect(start()).rejects.toThrow("Stripe is down");
      stripe.before = () => {};
      expect((await start()).kind).toBe("started");
      expect(stripe.store.customers.size).toBe(1);
      expect(stripe.store.prices.size).toBe(1);
    });
  });

  describe("events from Stripe", () => {
    it("gives a month once for repeated, parallel and reversed deliveries", async () => {
      const a = await account();
      const { events } = await buy(a);
      const many = [...events, ...events].reverse();
      expect(await Promise.all(many.map(deliver))).toEqual(many.map(() => 200));
      for (const e of events) await deliver(e);
      expect(await balance(a.id)).toBe(300);
      expect(await invoices(a.id)).toHaveLength(1);
      expect(await planFor(db, a.id)).toMatchObject({ planKey: "sites-25", inGrace: false });
    });

    it.each(["invoice.paid", "checkout.session.completed"])("needs only %s to arrive", async (type) => {
      const a = await account();
      const { events } = await buy(a);
      await deliver(events.find((e) => e.type === type)!);
      expect(await balance(a.id)).toBe(300);
      expect(await planFor(db, a.id)).not.toBeNull();
    });

    it("refuses a wrong signature", async () => {
      const a = await account();
      const { events } = await buy(a);
      const payload = JSON.stringify(events[1]);
      const res = await app.request("http://localhost/webhooks/stripe", { method: "POST", headers: { "stripe-signature": `t=${unixNow()},v1=${"0".repeat(64)}` }, body: payload });
      expect(res.status).toBe(400);
      expect(await invoices(a.id)).toHaveLength(0);
    });

    it("believes Stripe, not the event: an unpaid invoice sent as paid gives nothing", async () => {
      const { a, subscription } = await subscribed();
      const { invoice } = stripe.renew(subscription.id, false);
      expect(await deliver(stripe.event("invoice.paid", { ...invoice, status: "paid", amount_paid: 900 }))).toBe(200);
      expect(await balance(a.id)).toBe(300);
    });

    it("keeps the newest subscription read when an older one is slower", async () => {
      const { a, subscription } = await subscribed();
      const { syncSubscription } = await import("../lib/plans/record.js");
      const slow = Object.create(world.stripe);
      let release = () => {};
      const waiting = new Promise<void>((r) => { release = r; });
      let asked = () => {};
      const hasAsked = new Promise<void>((r) => { asked = r; });
      const old = structuredClone(stripe.store.subscriptions.get(subscription.id));
      slow.subscriptions = { retrieve: async () => { asked(); await waiting; return old; } };
      const older = syncSubscription(db, slow, a.id, subscription.id);
      await hasAsked;
      await stripe.subscriptions.update(subscription.id, { cancel_at_period_end: true });
      await syncSubscription(db, world.stripe, a.id, subscription.id);
      release();
      await older;
      const [row] = await db.select().from(planSubscriptions).where(eq(planSubscriptions.stripeSubscriptionId, subscription.id));
      expect(row!.cancelAtPeriodEnd).toBe(true);
    });

    it("asks for the event again when Stripe cannot be read, and then gives the month", async () => {
      const a = await account();
      const { events } = await buy(a);
      stripe.before = (name) => { if (name === "invoices.retrieve") throw new Error("Stripe is down"); };
      expect(await deliver(events[1]!)).toBe(500);
      stripe.before = () => {};
      expect(await deliver(events[1]!)).toBe(200);
      expect(await balance(a.id)).toBe(300);
    });

    it("leaves subscriptions of customers it does not know alone", async () => {
      const event = stripe.event("invoice.paid", { id: "in_other", object: "invoice", customer: "cus_other", subscription: "sub_other", lines: { data: [] } });
      expect(await deliver(event)).toBe(200);
      expect(stripe.calls).toEqual([]);
      expect(world.alerts).toEqual([]);
    });

    it("pages a person about a paid plan whose account is gone", async () => {
      const a = await account();
      const { events } = await buy(a);
      await db.delete(planCustomers).where(eq(planCustomers.userId, a.id));
      expect(await deliver(events[1]!)).toBe(200);
      expect(world.alerts.map((x) => x.subject)).toEqual(["Plan payment received but not recorded"]);
    });

    it("finds a month whose events never came when the customer looks", async () => {
      const a = await account();
      await buy(a);
      const { json } = await call("GET", "/v1/plans/subscription", a.key);
      expect(json.plan).toMatchObject({ key: "sites-25" });
      expect(await balance(a.id)).toBe(300);
    });

    it("gives the share of the credit that was paid for", async () => {
      const { a } = await subscribed("sites-25", { paidCents: 450 });
      expect(await balance(a.id)).toBe(150);
    });
  });

  describe("renewing, failing and cancelling", () => {
    it("adds one month and its credit per renewal", async () => {
      const { a, subscription } = await subscribed("sites-25", { startedAt: unixNow() - MONTH - 60 });
      const next = stripe.renew(subscription.id);
      for (const e of [...next.events, ...next.events]) await deliver(e);
      expect(await balance(a.id)).toBe(600);
      expect(await planFor(db, a.id)).toMatchObject({ inGrace: false });
    });

    it("keeps an overdue plan for three days, then pauses it, and resumes it on payment", async () => {
      const { a, subscription } = await subscribed("sites-25", { startedAt: unixNow() - MONTH - 2 * DAY });
      const failed = stripe.renew(subscription.id, false);
      for (const e of failed.events) await deliver(e);
      expect(await planFor(db, a.id)).toMatchObject({ planKey: "sites-25", inGrace: true });
      // Two more days pass.
      await db.execute(sql`UPDATE plan_invoices SET period_start = period_start - interval '2 days', period_end = period_end - interval '2 days' WHERE user_id = ${a.id}::uuid`);
      expect(await planFor(db, a.id)).toBeNull();
      expect(await balance(a.id)).toBe(300);
      for (const e of stripe.payLate(failed.invoice.id)) await deliver(e);
      expect(await planFor(db, a.id)).toMatchObject({ inGrace: false });
      expect(await balance(a.id)).toBe(600);
    });

    it("runs a cancelled plan to the end of the paid month, without grace", async () => {
      const { a, subscription } = await subscribed();
      const sub = await stripe.subscriptions.update(subscription.id, { cancel_at_period_end: true });
      await deliver(stripe.event("customer.subscription.updated", sub));
      expect(await planFor(db, a.id)).not.toBeNull();
      expect((await call("GET", "/v1/plans/subscription", a.key)).json.subscription.renews).toBe(false);
      await db.execute(sql`UPDATE plan_invoices SET period_start = period_start - interval '31 days', period_end = period_end - interval '31 days' WHERE user_id = ${a.id}::uuid`);
      expect(await planFor(db, a.id)).toBeNull();
    });

    it("opens the portal with only the plans on sale, and reuses its settings", async () => {
      const { a } = await subscribed();
      expect((await call("POST", "/v1/plans/portal", a.key)).json.portal_url).toMatch(/^https:\/\/billing\.stripe\.com\//);
      await call("POST", "/v1/plans/portal", a.key);
      const [portal, ...more] = [...stripe.store.portals.values()];
      expect(more).toEqual([]);
      expect(portal!.features.subscription_cancel).toMatchObject({ enabled: true, mode: "at_period_end" });
      expect(portal!.features.subscription_update.products).toHaveLength(2);
      const never = await account();
      expect((await call("POST", "/v1/plans/portal", never.key)).status).toBe(404);
    });
  });

  describe("money that leaves again", () => {
    it("a full refund ends the month, takes the credit and stops the next charge, once", async () => {
      const { a, invoice, subscription } = await subscribed();
      const event = stripe.refund(invoice.id, 900);
      expect(await Promise.all([event, event, event].map(deliver))).toEqual([200, 200, 200]);
      expect(await balance(a.id)).toBe(0);
      expect(await ledger(a.id)).toEqual([{ type: "plan_credit", cents: 300 }, { type: "plan_credit_reversal", cents: -300 }]);
      expect(await planFor(db, a.id)).toBeNull();
      expect(stripe.store.subscriptions.get(subscription.id)!.status).toBe("canceled");
      // The paid invoice delivered again does not bring it back.
      await deliver(stripe.event("invoice.paid", invoice));
      expect(await balance(a.id)).toBe(0);
      expect(world.alerts.every((x) => x.body.includes("plan:      sites-25"))).toBe(true);
    });

    it("a refunded customer can buy again the same day", async () => {
      const { a, invoice } = await subscribed();
      const refund = stripe.refund(invoice.id, 900);
      await deliver(refund);
      const { subscription, events } = await buy(a, "sites-100");
      for (const e of events) expect(await deliver(e)).toBe(200);
      // The old refund delivered again leaves the new plan alone.
      await deliver(refund);
      expect(await planFor(db, a.id)).toMatchObject({ planKey: "sites-100", inGrace: false });
      expect(stripe.store.subscriptions.get(subscription.id)!.status).toBe("active");
      expect((await call("GET", "/v1/plans/subscription", a.key)).json.subscription).toMatchObject({ plan: "sites-100", renews: true });
      expect(world.alerts.map((x) => x.subject)).not.toContain("An account pays for two plans");
    });

    it("part refunds take their share and leave the month", async () => {
      const { a, invoice } = await subscribed();
      const first = stripe.refund(invoice.id, 300);
      const second = stripe.refund(invoice.id, 300);
      await deliver(second);
      await deliver(first);
      expect(await balance(a.id)).toBe(100);
      expect(await planFor(db, a.id)).not.toBeNull();
    });

    it("takes no more than is left, and says what was spent", async () => {
      const { a, invoice } = await subscribed();
      await db.update(wallets).set({ balanceCents: 120 }).where(eq(wallets.userId, a.id));
      const event = stripe.refund(invoice.id, 900);
      await deliver(event);
      expect(await balance(a.id)).toBe(0);
      expect(world.alerts.at(-1)!.body).toContain("not taken: 1.80 EUR, already spent");
      // Money the customer adds afterwards is theirs: the same event takes nothing from it.
      await db.update(wallets).set({ balanceCents: 1000 }).where(eq(wallets.userId, a.id));
      expect(await deliver(event)).toBe(200);
      expect(await balance(a.id)).toBe(1000);
    });

    it("a dispute cancels the subscription now and pauses auto top-up first", async () => {
      const { a, invoice, subscription } = await subscribed();
      await db.insert(autoTopupSettings).values({ userId: a.id, enabled: true, thresholdCents: 500, amountCents: 2000, stripeCustomerId: "cus_x", stripePaymentMethodId: "pm_x" });
      await deliver(stripe.dispute(invoice.id));
      expect(stripe.store.subscriptions.get(subscription.id)!.status).toBe("canceled");
      expect(await planFor(db, a.id)).toBeNull();
      expect(await balance(a.id)).toBe(0);
      const [auto] = await db.select().from(autoTopupSettings).where(eq(autoTopupSettings.userId, a.id));
      expect(auto!.enabled).toBe(false);
    });

    it("finishes cancelling on the next delivery when Stripe failed after the credit was taken", async () => {
      const { a, invoice, subscription } = await subscribed();
      const event = stripe.dispute(invoice.id);
      stripe.before = (name) => { if (name === "subscriptions.cancel") throw new Error("Stripe is down"); };
      expect(await deliver(event)).toBe(500);
      stripe.before = () => {};
      expect(await deliver(event)).toBe(200);
      expect(stripe.store.subscriptions.get(subscription.id)!.status).toBe("canceled");
      expect(await ledger(a.id)).toHaveLength(2);
    });

    it.each(["refund", "dispute"] as const)("a %s that arrives before its payment leaves nothing behind", async (kind) => {
      const a = await account();
      const { invoice, events } = await buy(a);
      expect(await deliver(kind === "refund" ? stripe.refund(invoice.id, 900) : stripe.dispute(invoice.id))).toBe(200);
      for (const e of events) await deliver(e);
      expect(await balance(a.id)).toBe(0);
      expect(await planFor(db, a.id)).toBeNull();
    });

    it("refunding an older month leaves the running one alone", async () => {
      const { a, invoice, subscription } = await subscribed("sites-25", { startedAt: unixNow() - MONTH - 60 });
      for (const e of stripe.renew(subscription.id).events) await deliver(e);
      await deliver(stripe.refund(invoice.id, 900));
      expect(await balance(a.id)).toBe(300);
      expect(await planFor(db, a.id)).toMatchObject({ inGrace: false });
      expect(stripe.store.subscriptions.get(subscription.id)!.cancel_at_period_end).toBe(false);
    });

    it("refunding the month before leaves a renewal alone whose own event is still on its way", async () => {
      const { a, invoice, subscription } = await subscribed("sites-25", { startedAt: unixNow() - MONTH - 60 });
      const next = stripe.renew(subscription.id);
      await deliver(stripe.refund(invoice.id, 900));
      expect(stripe.store.subscriptions.get(subscription.id)).toMatchObject({ status: "active", cancel_at_period_end: false });
      for (const e of next.events) await deliver(e);
      expect(await planFor(db, a.id)).toMatchObject({ inGrace: false });
      expect(await balance(a.id)).toBe(300);
    });

    it("a refunded renewal does not fall back to grace on the month before", async () => {
      const { a, subscription } = await subscribed("sites-25", { startedAt: unixNow() - MONTH - 60 });
      const next = stripe.renew(subscription.id);
      for (const e of next.events) await deliver(e);
      const event = stripe.refund(next.invoice.id, 900);
      await deliver(event);
      expect(await planFor(db, a.id)).toBeNull();
    });
  });

  describe("closing the account", () => {
    const receipt = (json: any) => JSON.stringify(json.summary);

    it("ends the subscription at Stripe and keeps the billing record", async () => {
      const { a, subscription } = await subscribed();
      const res = await call("DELETE", "/v1/auth/me", a.key);
      expect(res.status).toBe(200);
      expect(stripe.store.subscriptions.get(subscription.id)!.status).toBe("canceled");
      expect(await db.select().from(planCustomers).where(eq(planCustomers.userId, a.id))).toEqual([]);
      expect(await invoices(a.id)).toHaveLength(1);
      expect(receipt(res.json)).toContain("plan_customers");
      // The kept record says the plan is over: Stripe's own event finds no account to write it to.
      const [kept] = await db.select().from(planSubscriptions).where(eq(planSubscriptions.userId, a.id));
      expect(kept).toMatchObject({ status: "canceled", cancelAtPeriodEnd: false });
      expect(kept!.endedAt).not.toBeNull();
    });

    it("deletes a Stripe customer that a checkout creates while the account closes", async () => {
      const a = await account();
      const customer = await stripe.customers.create({ email: "x@example.com" });
      let closing: Promise<{ status: number }>;
      await db.transaction(async (tx: any) => {
        // What ensurePlanCustomer does, held open until the closure waits for it.
        await tx.execute(sql`SELECT 1 FROM users WHERE id = ${a.id}::uuid FOR KEY SHARE`);
        await tx.insert(planCustomers).values({ userId: a.id, stripeCustomerId: customer.id! });
        closing = call("DELETE", "/v1/auth/me", a.key);
        await vi.waitFor(async () => {
          const [row] = await db.execute(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE 'update "users"%'`);
          expect(row!.n).toBe(1);
        }, { timeout: 8000, interval: 50 });
      });
      expect((await closing!).status).toBe(200);
      expect(stripe.store.customers.has(customer.id!)).toBe(false);
      expect(await db.select().from(planCustomers).where(eq(planCustomers.userId, a.id))).toEqual([]);
    });

    it("pages a person when Stripe keeps the customer", async () => {
      const { a } = await subscribed();
      stripe.before = (name) => { if (name === "customers.del") throw new Error("Stripe is down"); };
      expect((await call("DELETE", "/v1/auth/me", a.key)).status).toBe(200);
      expect(world.alerts.map((x) => x.subject)).toContain("Account closed but its monthly plan still runs at Stripe");
    });

    it("does not mention plans to an account that never had one", async () => {
      const a = await account();
      const res = await call("DELETE", "/v1/auth/me", a.key);
      expect(res.status).toBe(200);
      expect(receipt(res.json)).not.toContain("plan");
    });
  });
});
