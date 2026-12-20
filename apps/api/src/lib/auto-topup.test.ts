/**
 * Auto top-up: request validation, the claim's bind shape (DEC-20260504-A),
 * and what each Stripe answer does to the settings row. The claim's
 * behaviour against real rows is in auto-topup.integration.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

const creditStripeTopUp = vi.hoisted(() => vi.fn());
vi.mock("./stripe-topup-credit.js", () => ({ creditStripeTopUp }));
const alertOnce = vi.hoisted(() => vi.fn(async () => true));
vi.mock("./alert-once.js", () => ({ alertOnce }));

import {
  AUTO_TOPUP_MAX_AMOUNT_CENTS,
  AUTO_TOPUP_MAX_THRESHOLD_CENTS,
  AUTO_TOPUP_MIN_AMOUNT_CENTS,
  AUTO_TOPUP_MIN_THRESHOLD_CENTS,
  chargeClaimed,
  claimSql,
  parseAutoTopUpConfig,
  recoverStaleCharges,
  settleIntent,
  staleAttemptSql,
  stillChargeableSql,
  type ClaimedCharge,
} from "./auto-topup.js";

describe("parseAutoTopUpConfig", () => {
  it("accepts integers inside the limits", () => {
    expect(parseAutoTopUpConfig({ threshold_cents: 1000, amount_cents: 5000 })).toEqual({
      ok: true,
      config: { thresholdCents: 1000, amountCents: 5000 },
    });
    expect(parseAutoTopUpConfig({ threshold_cents: AUTO_TOPUP_MIN_THRESHOLD_CENTS, amount_cents: AUTO_TOPUP_MAX_AMOUNT_CENTS }).ok).toBe(true);
  });

  it.each([
    [null],
    [[]],
    ["1000"],
    [{ threshold_cents: 1000 }],
    [{ amount_cents: 5000 }],
    [{ threshold_cents: AUTO_TOPUP_MIN_THRESHOLD_CENTS - 1, amount_cents: 5000 }],
    [{ threshold_cents: AUTO_TOPUP_MAX_THRESHOLD_CENTS + 1, amount_cents: 5000 }],
    [{ threshold_cents: 1000, amount_cents: AUTO_TOPUP_MIN_AMOUNT_CENTS - 1 }],
    [{ threshold_cents: 1000, amount_cents: AUTO_TOPUP_MAX_AMOUNT_CENTS + 1 }],
    [{ threshold_cents: 1000.5, amount_cents: 5000 }],
    [{ threshold_cents: "1000", amount_cents: 5000 }],
  ])("refuses %j", (input) => {
    const r = parseAutoTopUpConfig(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fix).toMatch(/threshold_cents/);
  });
});

/** No Date or Buffer reaches the encoder; only the given param types are bound. */
function expectBindShape(tag: SQL, allowed: string[]) {
  const chunks = (tag as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
  expect(chunks.some((c) => c instanceof Date || Buffer.isBuffer(c))).toBe(false);
  const { sql: text, params } = new PgDialect().sqlToQuery(tag);
  for (const p of params) expect(allowed).toContain(typeof p);
  return text;
}

describe("bind shape (DEC-20260504-A)", () => {
  it("claimSql binds only numbers, compares times on now(), and only claims rows with no attempt in flight", () => {
    const text = expectBindShape(claimSql(10), ["number"]);
    expect(text).toMatch(/now\(\)/);
    expect(text).toMatch(/c\.charge_key IS NULL/);
    expect(text).not.toMatch(/COALESCE/);
    expect(text).toMatch(/SKIP LOCKED/);
  });

  it("staleAttemptSql binds only numbers and takes held keys whether or not auto top-up is still on", () => {
    const text = expectBindShape(staleAttemptSql(10), ["number"]);
    expect(text).toMatch(/c\.charge_key IS NOT NULL/);
    expect(text).not.toMatch(/c\.enabled/);
    expect(text).toMatch(/SKIP LOCKED/);
  });

  it("stillChargeableSql binds only strings", () => {
    expectBindShape(stillChargeableSql(CLAIM_FOR_SHAPE), ["string"]);
  });
});

const KEY = "auto-topup:00000000-0000-4000-8000-000000000001:11111111-1111-4111-8111-111111111111";
const CLAIM_FOR_SHAPE: ClaimedCharge = {
  userId: "00000000-0000-4000-8000-000000000001",
  amountCents: 2500,
  customerId: "cus_test",
  paymentMethodId: "pm_test",
  chargeKey: KEY,
};

/**
 * A db double: records every `.update().set()` patch, and answers the
 * pre-charge check (`execute`) with `live` rows.
 */
function fakeDb(opts: { live?: boolean; executeRows?: unknown[]; failUpdate?: boolean } = {}) {
  const patches: Record<string, unknown>[] = [];
  const db = {
    execute: vi.fn(async () => opts.executeRows ?? (opts.live === false ? [] : [{ ok: 1 }])),
    update: () => ({
      set: (patch: Record<string, unknown>) => {
        if (opts.failUpdate) throw new Error("db down");
        patches.push(patch);
        return { where: async () => undefined };
      },
    }),
  };
  return { db, patches };
}

const CLAIM = CLAIM_FOR_SHAPE;
const meta = { charge_key: KEY };

function stripeReturning(impl: () => unknown) {
  const create = vi.fn(async () => impl());
  return { stripe: { paymentIntents: { create } } as never, create };
}

describe("chargeClaimed", () => {
  beforeEach(() => {
    creditStripeTopUp.mockReset();
    alertOnce.mockClear();
  });

  it("charges off-session with the claim's key as idempotency key and in metadata, and credits on success", async () => {
    const { db, patches } = fakeDb();
    creditStripeTopUp.mockResolvedValue({ kind: "credited", amountCents: 2500, bonusCents: 0 });
    const { stripe, create } = stripeReturning(() => ({
      id: "pi_1", status: "succeeded", amount_received: 2500, currency: "eur", metadata: meta,
    }));

    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("credited");

    const [params, options] = create.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(params).toMatchObject({
      amount: 2500, currency: "eur", customer: "cus_test", payment_method: "pm_test", off_session: true, confirm: true,
      metadata: { user_id: CLAIM.userId, kind: "auto_topup", charge_key: KEY },
    });
    expect(options).toEqual({ idempotencyKey: KEY });
    expect(creditStripeTopUp).toHaveBeenCalledWith(db, expect.objectContaining({ userId: CLAIM.userId, amountCents: 2500, stripeRef: "pi_1" }));
    expect(patches.at(-1)).toMatchObject({ attemptStartedAt: null, chargeKey: null, lastStatus: "succeeded" });
  });

  it("does not call Stripe when the account was switched off, changed card or closed since the claim", async () => {
    const { db, patches } = fakeDb({ live: false });
    const { stripe, create } = stripeReturning(() => ({}));
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("skipped");
    expect(create).not.toHaveBeenCalled();
    expect(patches.at(-1)).toMatchObject({ chargeKey: null, attemptStartedAt: null });
  });

  it("credits what Stripe collected, not what was asked", async () => {
    const { db } = fakeDb();
    creditStripeTopUp.mockResolvedValue({ kind: "credited", amountCents: 2000, bonusCents: 0 });
    const { stripe } = stripeReturning(() => ({ id: "pi_2", status: "succeeded", amount_received: 2000, currency: "eur", metadata: meta }));
    await chargeClaimed(db, stripe, CLAIM);
    expect(creditStripeTopUp.mock.calls[0]![1]).toMatchObject({ amountCents: 2000 });
  });

  it("keeps the lease and the key when Stripe or the network fails, for recovery to look up", async () => {
    const { db, patches } = fakeDb();
    const { stripe } = stripeReturning(() => {
      throw Object.assign(new Error("socket hang up"), { type: "StripeConnectionError" });
    });
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("retry");
    expect(patches).toEqual([]);
    expect(creditStripeTopUp).not.toHaveBeenCalled();
  });

  it("does not throw when our write fails after Stripe charged; the key stays for recovery", async () => {
    const { db } = fakeDb({ failUpdate: true });
    creditStripeTopUp.mockResolvedValue({ kind: "credited", amountCents: 2500, bonusCents: 0 });
    const { stripe } = stripeReturning(() => ({ id: "pi_7", status: "succeeded", amount_received: 2500, currency: "eur", metadata: meta }));
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("retry");
  });

  it("switches auto top-up off on a declined card", async () => {
    const { db, patches } = fakeDb();
    const { stripe } = stripeReturning(() => {
      throw Object.assign(new Error("Your card was declined."), { type: "StripeCardError", code: "card_declined", decline_code: "insufficient_funds" });
    });
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("failed");
    expect(patches.at(-1)).toMatchObject({ enabled: false, chargeKey: null, attemptStartedAt: null, lastStatus: "failed", lastError: "insufficient_funds" });
  });

  it("switches auto top-up off when the bank wants the customer present", async () => {
    const { db, patches } = fakeDb();
    const { stripe } = stripeReturning(() => ({ id: "pi_3", status: "requires_action", amount_received: 0, currency: "eur", metadata: meta }));
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("failed");
    expect(patches.at(-1)).toMatchObject({ enabled: false, lastError: "requires_action" });
    expect(creditStripeTopUp).not.toHaveBeenCalled();
  });

  it("parks a processing charge for the next tick to re-read", async () => {
    const { db, patches } = fakeDb();
    const { stripe } = stripeReturning(() => ({ id: "pi_4", status: "processing", amount_received: 0, currency: "eur", metadata: meta }));
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("pending");
    expect(patches.at(-1)).toMatchObject({ pendingPaymentIntentId: "pi_4" });
    expect(creditStripeTopUp).not.toHaveBeenCalled();
  });

  it("pages when a charged card cannot be credited (closed account)", async () => {
    const { db } = fakeDb();
    creditStripeTopUp.mockResolvedValue({ kind: "account_closed" });
    const { stripe } = stripeReturning(() => ({ id: "pi_5", status: "succeeded", amount_received: 2500, currency: "eur", metadata: meta }));
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("uncredited");
    expect(alertOnce).toHaveBeenCalledWith("auto-topup-uncredited:pi_5", expect.any(Number), expect.objectContaining({ severity: "critical" }));
  });

  it("never credits a charge in another currency", async () => {
    const { db, patches } = fakeDb();
    const { stripe } = stripeReturning(() => ({ id: "pi_6", status: "succeeded", amount_received: 2500, currency: "usd", metadata: meta }));
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("uncredited");
    expect(creditStripeTopUp).not.toHaveBeenCalled();
    expect(patches.at(-1)).toMatchObject({ enabled: false });
    expect(alertOnce).toHaveBeenCalled();
  });
});

describe("settleIntent", () => {
  beforeEach(() => creditStripeTopUp.mockReset());

  it("credits a PaymentIntent with no attempt key but changes no settings state", async () => {
    const { db, patches } = fakeDb();
    creditStripeTopUp.mockResolvedValue({ kind: "duplicate" });
    expect(await settleIntent(db, CLAIM.userId, { id: "pi_old", status: "succeeded", amount_received: 2500, currency: "eur", metadata: {} } as never)).toBe("duplicate");
    expect(creditStripeTopUp).toHaveBeenCalled();
    expect(patches).toEqual([]);
  });
});

describe("recoverStaleCharges", () => {
  beforeEach(() => creditStripeTopUp.mockReset());

  it("settles the PaymentIntent Stripe has for the key, and never creates a new charge", async () => {
    const { db, patches } = fakeDb({ executeRows: [{ user_id: CLAIM.userId, charge_key: KEY }] });
    creditStripeTopUp.mockResolvedValue({ kind: "credited", amountCents: 2500, bonusCents: 0 });
    const search = vi.fn(async () => ({ data: [{ id: "pi_found", status: "succeeded", amount_received: 2500, currency: "eur", metadata: meta }] }));
    const create = vi.fn();
    expect(await recoverStaleCharges(db, { paymentIntents: { search, create } } as never)).toBe(1);
    expect(search).toHaveBeenCalledWith({ query: `metadata['charge_key']:'${KEY}'`, limit: 1 });
    expect(create).not.toHaveBeenCalled();
    expect(creditStripeTopUp).toHaveBeenCalledWith(db, expect.objectContaining({ stripeRef: "pi_found" }));
    expect(patches.at(-1)).toMatchObject({ chargeKey: null, lastStatus: "succeeded" });
  });

  it("releases the key when Stripe has no charge for it", async () => {
    const { db, patches } = fakeDb({ executeRows: [{ user_id: CLAIM.userId, charge_key: KEY }] });
    const search = vi.fn(async () => ({ data: [] }));
    expect(await recoverStaleCharges(db, { paymentIntents: { search } } as never)).toBe(1);
    expect(creditStripeTopUp).not.toHaveBeenCalled();
    expect(patches.at(-1)).toMatchObject({ chargeKey: null, attemptStartedAt: null, lastStatus: "not_charged" });
  });

  it("keeps the key when the lookup fails", async () => {
    const { db, patches } = fakeDb({ executeRows: [{ user_id: CLAIM.userId, charge_key: KEY }] });
    const search = vi.fn(async () => { throw new Error("stripe down"); });
    expect(await recoverStaleCharges(db, { paymentIntents: { search } } as never)).toBe(0);
    expect(patches).toEqual([]);
  });

  it("never puts a key of an unexpected shape into a Stripe query", async () => {
    const { db } = fakeDb({ executeRows: [{ user_id: CLAIM.userId, charge_key: "x' OR '1'='1" }] });
    const search = vi.fn();
    await recoverStaleCharges(db, { paymentIntents: { search } } as never);
    expect(search).not.toHaveBeenCalled();
  });
});
