/**
 * Auto top-up and the top-up bonus against a real Postgres.
 *
 * What a mocked db cannot show: the claim's conditions (threshold, lease,
 * daily cap, closed accounts) as one UPDATE over real rows; that a takeover
 * after a crash keeps the first Stripe idempotency key; and that crediting is
 * once per PaymentIntent with the bonus written in the same transaction.
 * Stripe is a double: these tests are about our ledger, not Stripe's.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

// The launch switch on, so the bonus is exercised; production keeps it off
// until the terms wording is approved.
vi.mock("./pricing-constants.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pricing-constants.js")>()),
  TOPUP_OFFERS_LIVE: 1,
}));

import { useTestDatabase } from "../test-support/integration-db.js";
import { autoTopupSettings, users, wallets, walletTransactions } from "../db/schema.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("auto top-up and bonus against a real database", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let lib: typeof import("./auto-topup.js");
  let credit: typeof import("./stripe-topup-credit.js");
  const seeded: { userId: string; walletId: string }[] = [];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    lib = await import("./auto-topup.js");
    credit = await import("./stripe-topup-credit.js");
  }, 120_000);

  afterAll(async () => {
    await client.end();
  });

  afterEach(async () => {
    for (const { userId, walletId } of seeded.splice(0)) {
      await db.delete(autoTopupSettings).where(eq(autoTopupSettings.userId, userId));
      await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
      await db.delete(wallets).where(eq(wallets.id, walletId));
      await db.delete(users).where(eq(users.id, userId));
    }
  });

  async function seed(balanceCents: number, opts: { thresholdCents?: number; amountCents?: number; enabled?: boolean } = {}) {
    const userId = randomUUID();
    const walletId = randomUUID();
    seeded.push({ userId, walletId });
    await db.insert(users).values({ id: userId, email: `atu-${userId}@example.test`, apiKeyHash: `hash-${userId}`, keyPrefix: "sk_test_atu" });
    await db.insert(wallets).values({ id: walletId, userId, balanceCents });
    await db.insert(autoTopupSettings).values({
      userId,
      enabled: opts.enabled ?? true,
      thresholdCents: opts.thresholdCents ?? 1000,
      amountCents: opts.amountCents ?? 2500,
      stripeCustomerId: "cus_test",
      stripePaymentMethodId: "pm_test",
    });
    return { userId, walletId };
  }

  const mine = (claims: { userId: string }[], userId: string) => claims.filter((c) => c.userId === userId);

  async function balance(walletId: string) {
    const [w] = await db.select({ b: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId));
    return w!.b;
  }

  function stripeSucceeding() {
    const create = vi.fn(async (p: { amount: number }, o: { idempotencyKey: string }) => ({
      id: `pi_test_${o.idempotencyKey.slice(-12)}`,
      status: "succeeded",
      amount_received: p.amount,
      currency: "eur",
      metadata: {},
    }));
    return { stripe: { paymentIntents: { create } } as never, create };
  }

  it("claims only accounts below their threshold, and leases the claim", async () => {
    const low = await seed(500);
    const high = await seed(5000);
    const off = await seed(0, { enabled: false });

    const first = await lib.claimCharges(db, 1000);
    expect(mine(first, low.userId)).toHaveLength(1);
    expect(mine(first, high.userId)).toHaveLength(0);
    expect(mine(first, off.userId)).toHaveLength(0);
    expect(mine(first, low.userId)[0]!.chargeKey).toMatch(/^auto-topup:/);

    // Leased: a second worker does not take it.
    expect(mine(await lib.claimCharges(db, 1000), low.userId)).toHaveLength(0);
  });

  it("charges, credits once with the bonus, and releases the claim", async () => {
    const a = await seed(0, { amountCents: 10_000 });
    const [claim] = mine(await lib.claimCharges(db, 1000), a.userId);
    const { stripe, create } = stripeSucceeding();

    expect(await lib.chargeClaimed(db, stripe, claim!)).toBe("credited");
    expect(create).toHaveBeenCalledTimes(1);
    expect(await balance(a.walletId)).toBe(11_000);

    const ledger = await db.select().from(walletTransactions).where(eq(walletTransactions.walletId, a.walletId));
    expect(ledger.map((r) => [r.type, r.amountCents]).sort()).toEqual([["top_up", 10_000], ["top_up_bonus", 1000]]);
    expect(ledger.find((r) => r.type === "top_up")!.stripeSessionId).toMatch(/^pi_test_/);
    expect(ledger.find((r) => r.type === "top_up_bonus")!.stripeSessionId).toBeNull();

    // The webhook backup arriving for the same PaymentIntent credits nothing more.
    const piId = ledger.find((r) => r.type === "top_up")!.stripeSessionId!;
    expect(await lib.settleIntent(db, a.userId, { id: piId, status: "succeeded", amount_received: 10_000, currency: "eur", metadata: {} } as never)).toBe("duplicate");
    expect(await balance(a.walletId)).toBe(11_000);

    const [row] = await db.select().from(autoTopupSettings).where(eq(autoTopupSettings.userId, a.userId));
    expect(row).toMatchObject({ chargeKey: null, attemptStartedAt: null, lastStatus: "succeeded" });
    expect(row!.lastChargedAt).not.toBeNull();
  });

  it("a takeover after a crash sends the same idempotency key", async () => {
    const a = await seed(0);
    const [first] = mine(await lib.claimCharges(db, 1000), a.userId);
    const failing = { paymentIntents: { create: vi.fn(async () => { throw Object.assign(new Error("ECONNRESET"), { type: "StripeConnectionError" }); }) } } as never;
    expect(await lib.chargeClaimed(db, failing, first!)).toBe("retry");

    // Not before the lease runs out ...
    expect(mine(await lib.claimCharges(db, 1000), a.userId)).toHaveLength(0);
    // ... and after it, the same key.
    await db.execute(sql`UPDATE auto_topup_settings SET attempt_started_at = now() - interval '20 minutes' WHERE user_id = ${a.userId}::uuid`);
    const [again] = mine(await lib.claimCharges(db, 1000), a.userId);
    expect(again!.chargeKey).toBe(first!.chargeKey);
  });

  it("stops at three charges in 24 hours", async () => {
    const a = await seed(0);
    for (let i = 0; i < 3; i++) {
      await db.insert(walletTransactions).values({ walletId: a.walletId, amountCents: 2500, type: "top_up", stripeSessionId: `pi_cap_${randomUUID()}` });
    }
    expect(mine(await lib.claimCharges(db, 1000), a.userId)).toHaveLength(0);
  });

  it("never claims a closed account", async () => {
    const a = await seed(0);
    await db.update(users).set({ deletedAt: sql`now()` }).where(eq(users.id, a.userId));
    expect(mine(await lib.claimCharges(db, 1000), a.userId)).toHaveLength(0);
  });

  it("a declined card switches auto top-up off and is not claimed again", async () => {
    const a = await seed(0);
    const [claim] = mine(await lib.claimCharges(db, 1000), a.userId);
    const declining = { paymentIntents: { create: vi.fn(async () => { throw Object.assign(new Error("declined"), { type: "StripeCardError", code: "card_declined" }); }) } } as never;
    expect(await lib.chargeClaimed(db, declining, claim!)).toBe("failed");
    const [row] = await db.select().from(autoTopupSettings).where(eq(autoTopupSettings.userId, a.userId));
    expect(row).toMatchObject({ enabled: false, chargeKey: null, lastStatus: "failed", lastError: "card_declined" });
    await db.execute(sql`UPDATE auto_topup_settings SET attempt_started_at = NULL WHERE user_id = ${a.userId}::uuid`);
    expect(mine(await lib.claimCharges(db, 1000), a.userId)).toHaveLength(0);
  });

  it("a Checkout top-up under €100 earns no bonus; one of €500 earns 15%", async () => {
    const a = await seed(0);
    expect(await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 9_999, stripeRef: `cs_test_${randomUUID()}`, label: "Stripe top-up" }))
      .toEqual({ kind: "credited", amountCents: 9_999, bonusCents: 0 });
    const ref = `cs_test_${randomUUID()}`;
    expect(await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 50_000, stripeRef: ref, label: "Stripe top-up" }))
      .toEqual({ kind: "credited", amountCents: 50_000, bonusCents: 7_500 });
    expect(await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 50_000, stripeRef: ref, label: "Stripe top-up" }))
      .toEqual({ kind: "duplicate" });
    expect(await balance(a.walletId)).toBe(9_999 + 50_000 + 7_500);
  });

  it("turning it off keeps the row, so a replayed checkout cannot switch it back on", async () => {
    const a = await seed(0);
    expect(await lib.disableAutoTopUp(db, a.userId)).toBe("pm_test");
    const row = await lib.getAutoTopUpRow(db, a.userId);
    expect(row).toMatchObject({ enabled: false, stripePaymentMethodId: null });
    expect(await lib.updateAutoTopUp(db, a.userId, { thresholdCents: 1000, amountCents: 2500, enabled: true })).toBe("no_card");
  });
});
