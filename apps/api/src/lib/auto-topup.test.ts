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
    expect(text).toMatch(/charge_customer_id = s\.stripe_customer_id/);
    expect(text).toMatch(/charge_claimed_at = now\(\)/);
  });

  it("staleAttemptSql binds only numbers and takes held keys whether or not auto top-up is still on", () => {
    const text = expectBindShape(staleAttemptSql(10), ["number"]);
    expect(text).toMatch(/c\.charge_key IS NOT NULL/);
    expect(text).not.toMatch(/c\.enabled/);
    expect(text).toMatch(/SKIP LOCKED/);
  });

  it("stillChargeableSql binds only strings and the lease length, renews the lease, fences off a stale claim and re-checks the balance", () => {
    const text = expectBindShape(stillChargeableSql(CLAIM_FOR_SHAPE), ["string", "number"]);
    expect(text).toMatch(/SET attempt_started_at = now\(\)/);
    expect(text).toMatch(/c\.charge_claimed_at > clock_timestamp\(\) - make_interval/);
    expect(text).toMatch(/w\.balance_cents < c\.threshold_cents/);
    expect(text).toMatch(/RETURNING/);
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
/** The value a conditional (CASE) patch takes when the failed card is the one on file. */
function failedCardBranch(v: unknown): unknown {
  if (v === null || typeof v !== "object" || !("queryChunks" in (v as object))) return v;
  const { sql: text, params } = new PgDialect().sqlToQuery(v as SQL);
  const m = /THEN (false|NULL|\$(\d+)) ELSE/.exec(text);
  if (!m) return v;
  return m[1] === "false" ? false : m[1] === "NULL" ? null : params[Number(m[2]) - 1];
}

function fakeDb(opts: { live?: boolean; executeRows?: unknown[]; failUpdate?: boolean; cardOnFile?: string | null; noRow?: boolean } = {}) {
  const patches: Record<string, unknown>[] = [];
  const rawPatches: Record<string, unknown>[] = [];
  const db = {
    execute: vi.fn(async () => opts.executeRows ?? (opts.live === false ? [] : [{ ok: 1 }])),
    update: () => ({
      set: (patch: Record<string, unknown>) => {
        if (opts.failUpdate) throw new Error("db down");
        rawPatches.push(patch);
        patches.push(Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, failedCardBranch(v)])));
        const done = Promise.resolve(undefined) as Promise<undefined> & { returning: () => Promise<unknown[]> };
        // `returning` reports the card on file after the write (default: cleared).
        done.returning = async () => (opts.noRow ? [] : [{ pm: opts.cardOnFile ?? null }]);
        return { where: () => done };
      },
    }),
  };
  return { db, patches, rawPatches };
}

const CLAIM = CLAIM_FOR_SHAPE;
const meta = { charge_key: KEY };

function stripeReturning(impl: () => unknown) {
  const create = vi.fn(async () => impl());
  const detach = vi.fn(async () => ({}));
  return { stripe: { paymentIntents: { create }, paymentMethods: { detach } } as never, create, detach };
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

  it("forgets the saved card on a decline and detaches it at Stripe, as DELETE does (Terms)", async () => {
    const { db, patches } = fakeDb();
    const detach = vi.fn(async () => ({}));
    const create = vi.fn(async () => {
      throw Object.assign(new Error("Your card was declined."), { type: "StripeCardError", code: "card_declined", decline_code: "insufficient_funds" });
    });
    const stripe = { paymentIntents: { create }, paymentMethods: { detach } } as never;
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("failed");
    expect(patches.at(-1)).toMatchObject({ enabled: false });
    expect(patches.at(-1)).toMatchObject({ stripePaymentMethodId: null, cardBrand: null, cardLast4: null });
    expect(detach).toHaveBeenCalledWith(CLAIM.paymentMethodId);
  });

  it("forgets the card when a settled PaymentIntent turns out not to have succeeded", async () => {
    const { db, patches } = fakeDb();
    const detach = vi.fn(async () => ({}));
    await settleIntent(db, CLAIM.userId, { id: "pi_x", status: "requires_action", payment_method: "pm_seen", amount_received: 0, currency: "eur", metadata: meta } as never, { paymentMethods: { detach } } as never);
    expect(patches.at(-1)).toMatchObject({ enabled: false });
    expect(detach).toHaveBeenCalledWith("pm_seen");
  });

  it("a card saved mid-attempt survives the old attempt's late failure, and is not detached", async () => {
    const { db, rawPatches } = fakeDb({ cardOnFile: "pm_new" });
    const { stripe, detach } = stripeReturning(() => {
      throw Object.assign(new Error("declined"), { type: "StripeCardError", code: "card_declined", decline_code: "insufficient_funds" });
    });
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("failed");
    const patch = rawPatches.at(-1)!;
    // The clear is conditional on the failed card, bound as a string, never a literal null.
    for (const k of ["stripePaymentMethodId", "cardBrand", "cardLast4"]) {
      expect(patch[k]).not.toBeNull();
      const q = new PgDialect().sqlToQuery(patch[k] as SQL);
      expect(q.sql).toMatch(/CASE WHEN .* = \$1 THEN NULL ELSE/);
      expect(q.params).toEqual([CLAIM.paymentMethodId]);
    }
    expect(detach).not.toHaveBeenCalled();
  });

  it("a failed intent with payment_method nulled still forgets and detaches the card from last_payment_error", async () => {
    for (const lpe of ["pm_err", { id: "pm_err" }]) {
      const { db } = fakeDb();
      const detach = vi.fn(async () => ({}));
      await settleIntent(db, CLAIM.userId, { id: "pi_f", status: "requires_payment_method", payment_method: null, last_payment_error: { code: "card_declined", payment_method: lpe }, amount_received: 0, currency: "eur", metadata: meta } as never, { paymentMethods: { detach } } as never);
      expect(detach).toHaveBeenCalledWith("pm_err");
    }
  });

  it("a newer card on file stays enabled; the switch-off and its status are conditional on the failed card", async () => {
    const { db, rawPatches } = fakeDb({ cardOnFile: "pm_new" });
    const { stripe } = stripeReturning(() => {
      throw Object.assign(new Error("declined"), { type: "StripeCardError", code: "card_declined", decline_code: "x" });
    });
    await chargeClaimed(db, stripe, CLAIM);
    for (const k of ["enabled", "lastStatus", "lastError"]) {
      const q = new PgDialect().sqlToQuery(rawPatches.at(-1)![k] as SQL);
      expect(q.sql).toMatch(/CASE WHEN .* = \$1 THEN/);
      expect(q.params.filter((p) => typeof p !== "string" && typeof p !== "boolean")).toEqual([]);
      expect(q.params).toContain(CLAIM.paymentMethodId);
    }
  });

  it("with the failed card unknown, it switches off unconditionally as before", async () => {
    const { db, patches } = fakeDb();
    await settleIntent(db, CLAIM.userId, { id: "pi_u", status: "requires_action", payment_method: null, amount_received: 0, currency: "eur", metadata: meta } as never);
    expect(patches.at(-1)).toMatchObject({ enabled: false, lastStatus: "failed", lastError: "requires_action" });
  });

  it("does not detach when no row changed (the attempt had moved on)", async () => {
    const { db } = fakeDb({ noRow: true });
    const { stripe, detach } = stripeReturning(() => {
      throw Object.assign(new Error("declined"), { type: "StripeCardError", code: "card_declined", decline_code: "x" });
    });
    await chargeClaimed(db, stripe, CLAIM);
    expect(detach).not.toHaveBeenCalled();
  });

  it("still forgets the card on our side when Stripe's detach fails", async () => {
    const { db, patches } = fakeDb();
    const detach = vi.fn(async () => { throw new Error("stripe down"); });
    const stripe = { paymentIntents: { create: vi.fn(async () => ({ id: "pi_y", status: "requires_action", amount_received: 0, currency: "eur", metadata: meta })) }, paymentMethods: { detach } } as never;
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("failed");
    expect(patches.at(-1)).toMatchObject({ enabled: false });
  });

  it("switches auto top-up off when Stripe refuses the request itself (customer or card gone), instead of retrying forever", async () => {
    const { db, patches } = fakeDb();
    const { stripe, create } = stripeReturning(() => {
      throw Object.assign(new Error("No such customer"), { type: "StripeInvalidRequestError", code: "resource_missing", statusCode: 404 });
    });
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("failed");
    expect(create).toHaveBeenCalledTimes(1);
    expect(patches.at(-1)).toMatchObject({ enabled: false, chargeKey: null, lastStatus: "failed", lastError: "stripe_resource_missing" });
  });

  it("keeps the key on a rate limit, a key Stripe is still processing, or any other non-400/404: those are not a refusal", async () => {
    for (const err of [
      { type: "StripeInvalidRequestError", code: "idempotency_key_in_use", statusCode: 409 },
      { type: "StripeInvalidRequestError", code: "idempotency_key_in_use", statusCode: 400 },
      { type: "StripeInvalidRequestError", code: "some_conflict", statusCode: 409 },
      { type: "StripeInvalidRequestError", code: "unknown" },
      { type: "StripeRateLimitError", code: "rate_limit", statusCode: 429 },
      { type: "StripeInvalidRequestError", code: "lock_timeout", statusCode: 429 },
    ]) {
      const { db, patches } = fakeDb();
      const { stripe } = stripeReturning(() => {
        throw Object.assign(new Error("x"), err);
      });
      expect(await chargeClaimed(db, stripe, CLAIM)).toBe("retry");
      expect(patches).toEqual([]);
    }
  });

  it("switches auto top-up off when the bank wants the customer present", async () => {
    const { db, patches } = fakeDb();
    const { stripe } = stripeReturning(() => ({ id: "pi_3", status: "requires_action", amount_received: 0, currency: "eur", metadata: meta }));
    expect(await chargeClaimed(db, stripe, CLAIM)).toBe("failed");
    expect(patches.at(-1)).toMatchObject({ enabled: false, lastError: "requires_action" });
    expect(creditStripeTopUp).not.toHaveBeenCalled();
  });

  it("keeps the key when a lookup sees a charge still being confirmed", async () => {
    const { db, patches } = fakeDb();
    expect(await settleIntent(db, CLAIM.userId, { id: "pi_rc", status: "requires_confirmation", amount_received: 0, currency: "eur", metadata: meta } as never)).toBe("pending");
    expect(patches).toEqual([]);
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

/** A Stripe list result: iterated with for await, as the SDK's auto-pagination is. */
function listOf(items: unknown[], fail?: Error) {
  return {
    async *[Symbol.asyncIterator]() {
      if (fail) throw fail;
      yield* items;
    },
  };
}

const CLAIMED_EPOCH = 1_766_000_000;
const STALE_ROW = { user_id: CLAIM.userId, charge_key: KEY, charge_customer_id: "cus_test", claimed_epoch: String(CLAIMED_EPOCH) };

describe("recoverStaleCharges", () => {
  beforeEach(() => {
    creditStripeTopUp.mockReset();
    alertOnce.mockClear();
  });

  it("settles the PaymentIntent the claim's customer has for the key, from a list, and never creates a new charge", async () => {
    const { db, patches } = fakeDb({ executeRows: [STALE_ROW] });
    creditStripeTopUp.mockResolvedValue({ kind: "credited", amountCents: 2500, bonusCents: 0 });
    const other = { id: "pi_other", status: "succeeded", amount_received: 9900, currency: "eur", metadata: {} };
    const mine = { id: "pi_found", status: "succeeded", amount_received: 2500, currency: "eur", metadata: meta };
    const list = vi.fn(() => listOf([other, mine]));
    const search = vi.fn();
    const create = vi.fn();
    expect(await recoverStaleCharges(db, { paymentIntents: { list, search, create } } as never)).toBe(1);
    expect(list).toHaveBeenCalledWith({ customer: "cus_test", created: { gte: CLAIMED_EPOCH - 15 * 60 }, limit: 100 });
    // Search is eventually consistent; an empty answer during an incident would release a charged key.
    expect(search).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(creditStripeTopUp).toHaveBeenCalledTimes(1);
    expect(creditStripeTopUp).toHaveBeenCalledWith(db, expect.objectContaining({ stripeRef: "pi_found" }));
    expect(patches.at(-1)).toMatchObject({ chargeKey: null, chargeCustomerId: null, chargeClaimedAt: null, lastStatus: "succeeded" });
  });

  it("releases the key when the customer has no charge with it since the claim", async () => {
    const { db, patches } = fakeDb({ executeRows: [STALE_ROW] });
    const list = vi.fn(() => listOf([{ id: "pi_other", status: "succeeded", metadata: { charge_key: "auto-topup:other" } }]));
    expect(await recoverStaleCharges(db, { paymentIntents: { list } } as never)).toBe(1);
    expect(creditStripeTopUp).not.toHaveBeenCalled();
    expect(patches.at(-1)).toMatchObject({ chargeKey: null, attemptStartedAt: null, lastStatus: "not_charged" });
  });

  it("keeps the key when the lookup fails, and warns only once the charge has been stuck over an hour", async () => {
    const fresh = { ...STALE_ROW, claimed_epoch: String(Math.floor(Date.now() / 1000) - 20 * 60) };
    for (const [row, alerted] of [[fresh, false], [STALE_ROW, true]] as const) {
      alertOnce.mockClear();
      const { db, patches } = fakeDb({ executeRows: [row] });
      const list = vi.fn(() => listOf([], new Error("stripe down")));
      expect(await recoverStaleCharges(db, { paymentIntents: { list } } as never)).toBe(0);
      expect(patches).toEqual([]);
      if (alerted) {
        expect(alertOnce).toHaveBeenCalledWith(`auto-topup-recover-stuck:${CLAIM.userId}`, expect.any(Number), expect.objectContaining({ severity: "warning" }));
      } else {
        expect(alertOnce).not.toHaveBeenCalled();
      }
    }
  });

  it("keeps a charge stuck before confirmation held, does not count it, and warns once it is old", async () => {
    const { db, patches } = fakeDb({ executeRows: [STALE_ROW] });
    const list = vi.fn(() => listOf([{ id: "pi_rc", status: "requires_confirmation", amount_received: 0, currency: "eur", metadata: meta }]));
    expect(await recoverStaleCharges(db, { paymentIntents: { list } } as never)).toBe(0);
    expect(patches).toEqual([]);
    expect(creditStripeTopUp).not.toHaveBeenCalled();
    expect(alertOnce).toHaveBeenCalledWith(`auto-topup-recover-stuck:${CLAIM.userId}`, expect.any(Number), expect.objectContaining({ severity: "warning" }));
  });

  it("keeps a held charge it cannot look up, and alerts, rather than release it", async () => {
    for (const row of [
      { ...STALE_ROW, charge_key: "x' OR '1'='1" },
      { ...STALE_ROW, charge_customer_id: null },
      { ...STALE_ROW, claimed_epoch: null },
    ]) {
      alertOnce.mockClear();
      const { db, patches } = fakeDb({ executeRows: [row] });
      const list = vi.fn();
      expect(await recoverStaleCharges(db, { paymentIntents: { list } } as never)).toBe(0);
      expect(list).not.toHaveBeenCalled();
      expect(patches).toEqual([]);
      expect(alertOnce).toHaveBeenCalledTimes(1);
    }
  });
});
