/**
 * Auto top-up: request validation, the claim's bind shape (DEC-20260504-A),
 * and what each Stripe answer does to the settings row. The claim's
 * behaviour against real rows is in auto-topup.integration.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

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

describe("claimSql bind shape (DEC-20260504-A)", () => {
  it("binds only numbers: every time comparison runs on now() in SQL", () => {
    const tag = claimSql(10);
    const chunks = (tag as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
    expect(chunks.some((c) => c instanceof Date || Buffer.isBuffer(c))).toBe(false);

    const { sql: text, params } = new PgDialect().sqlToQuery(tag);
    for (const p of params) expect(typeof p).toBe("number");
    expect(text).toMatch(/now\(\)/);
    // The takeover keeps the first key: that is what makes a retry after a
    // crash return the first PaymentIntent instead of charging again.
    expect(text).toMatch(/charge_key = COALESCE\(s\.charge_key,/);
    expect(text).toMatch(/SKIP LOCKED/);
  });
});

/** A db double that records every `.update().set()` patch. */
function fakeDb() {
  const patches: Record<string, unknown>[] = [];
  const db = {
    update: () => ({
      set: (patch: Record<string, unknown>) => {
        patches.push(patch);
        return { where: async () => undefined };
      },
    }),
  };
  return { db, patches };
}

const CLAIM: ClaimedCharge = {
  userId: "00000000-0000-4000-8000-000000000001",
  amountCents: 2500,
  customerId: "cus_test",
  paymentMethodId: "pm_test",
  chargeKey: "auto-topup:u:k1",
};

function stripeReturning(impl: () => unknown) {
  const create = vi.fn(async () => impl());
  return { stripe: { paymentIntents: { create } } as never, create };
}

describe("chargeClaimed", () => {
  beforeEach(() => {
    creditStripeTopUp.mockReset();
    alertOnce.mockClear();
  });

  it("charges off-session with the claim's idempotency key and credits on success", async () => {
    const { db, patches } = fakeDb();
    creditStripeTopUp.mockResolvedValue({ kind: "credited", amountCents: 2500, bonusCents: 0 });
    const { stripe, create } = stripeReturning(() => ({
      id: "pi_1", status: "succeeded", amount_received: 2500, currency: "eur", metadata: {},
    }));

    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("credited");

    const [params, options] = create.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(params).toMatchObject({
      amount: 2500, currency: "eur", customer: "cus_test", payment_method: "pm_test", off_session: true, confirm: true,
      metadata: { user_id: CLAIM.userId, kind: "auto_topup" },
    });
    expect(options).toEqual({ idempotencyKey: CLAIM.chargeKey });
    expect(creditStripeTopUp).toHaveBeenCalledWith(db, expect.objectContaining({ userId: CLAIM.userId, amountCents: 2500, stripeRef: "pi_1" }));
    expect(patches.at(-1)).toMatchObject({ attemptStartedAt: null, chargeKey: null, lastStatus: "succeeded" });
  });

  it("credits what Stripe collected, not what was asked", async () => {
    const { db } = fakeDb();
    creditStripeTopUp.mockResolvedValue({ kind: "credited", amountCents: 2000, bonusCents: 0 });
    const { stripe } = stripeReturning(() => ({ id: "pi_2", status: "succeeded", amount_received: 2000, currency: "eur", metadata: {} }));
    await chargeClaimed(db, stripe, CLAIM);
    expect(creditStripeTopUp.mock.calls[0]![1]).toMatchObject({ amountCents: 2000 });
  });

  it("keeps the lease and the key when Stripe or the network fails, so the retry reuses the key", async () => {
    const { db, patches } = fakeDb();
    const { stripe } = stripeReturning(() => {
      throw Object.assign(new Error("socket hang up"), { type: "StripeConnectionError" });
    });
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("retry");
    expect(patches).toEqual([]);
    expect(creditStripeTopUp).not.toHaveBeenCalled();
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
    const { stripe } = stripeReturning(() => ({ id: "pi_3", status: "requires_action", amount_received: 0, currency: "eur", metadata: {} }));
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("failed");
    expect(patches.at(-1)).toMatchObject({ enabled: false, lastError: "requires_action" });
    expect(creditStripeTopUp).not.toHaveBeenCalled();
  });

  it("parks a processing charge for the next tick to re-read", async () => {
    const { db, patches } = fakeDb();
    const { stripe } = stripeReturning(() => ({ id: "pi_4", status: "processing", amount_received: 0, currency: "eur", metadata: {} }));
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("pending");
    expect(patches.at(-1)).toMatchObject({ pendingPaymentIntentId: "pi_4" });
    expect(creditStripeTopUp).not.toHaveBeenCalled();
  });

  it("pages when a charged card cannot be credited (closed account)", async () => {
    const { db } = fakeDb();
    creditStripeTopUp.mockResolvedValue({ kind: "account_closed" });
    const { stripe } = stripeReturning(() => ({ id: "pi_5", status: "succeeded", amount_received: 2500, currency: "eur", metadata: {} }));
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("uncredited");
    expect(alertOnce).toHaveBeenCalledWith("auto-topup-uncredited:pi_5", expect.any(Number), expect.objectContaining({ severity: "critical" }));
  });

  it("never credits a charge in another currency", async () => {
    const { db, patches } = fakeDb();
    const { stripe } = stripeReturning(() => ({ id: "pi_6", status: "succeeded", amount_received: 2500, currency: "usd", metadata: {} }));
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("uncredited");
    expect(creditStripeTopUp).not.toHaveBeenCalled();
    expect(patches.at(-1)).toMatchObject({ enabled: false });
    expect(alertOnce).toHaveBeenCalled();
  });
});
