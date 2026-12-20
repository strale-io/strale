/**
 * Auto top-up (growth bet 1, docs/strategy/2026-12-19-growth-decisions.md).
 *
 * A customer opts in at card checkout (POST /v1/wallet/topup with
 * `auto_topup`). Stripe saves the card for off-session use, the webhook
 * records it here, and jobs/auto-topup.ts charges `amount_cents` whenever the
 * wallet falls below `threshold_cents`.
 *
 * Money safety, in the order it matters:
 *
 *   1. Never charge twice for one top-up. A claim writes a Stripe idempotency
 *      key (`charge_key`) before Stripe is called, and keeps it until the
 *      outcome is known. A worker that crashes mid-call leaves the key in
 *      place; the takeover after the cooldown sends the same key, and Stripe
 *      returns the first PaymentIntent rather than creating a second.
 *   2. Never credit twice. Crediting goes through creditStripeTopUp, keyed on
 *      the PaymentIntent id under the wallet lock, whichever of this job and
 *      the webhook gets there first.
 *   3. Bounded. At most AUTO_TOPUP_MAX_CHARGES_PER_DAY charges per account per
 *      24 hours, counted from the ledger, and only while the balance is below
 *      the threshold.
 *   4. A declined card or one that needs the customer present switches auto
 *      top-up off. It is never retried with the same card until the customer
 *      turns it back on.
 *
 * Every timestamp comparison runs in SQL against now(); no Date reaches a
 * `sql` template (DEC-20260504-A, the PR-43 encoder incident).
 */
import { eq, sql } from "drizzle-orm";
import type Stripe from "stripe";

import { autoTopupSettings } from "../db/schema.js";
import { alertOnce } from "./alert-once.js";
import { log, logError } from "./log.js";
import { MIN_TOPUP_CENTS } from "./pricing-constants.js";
import { creditStripeTopUp } from "./stripe-topup-credit.js";
import { WALLET_CURRENCY } from "./stripe-settlement.js";

export const AUTO_TOPUP_MIN_THRESHOLD_CENTS = 500; // €5
export const AUTO_TOPUP_MAX_THRESHOLD_CENTS = 100_000; // €1,000
export const AUTO_TOPUP_MIN_AMOUNT_CENTS = MIN_TOPUP_CENTS; // €10
export const AUTO_TOPUP_MAX_AMOUNT_CENTS = 100_000; // €1,000
export const AUTO_TOPUP_MAX_CHARGES_PER_DAY = 3;
/** How long a claimed charge is leased before another worker may take it over. */
export const AUTO_TOPUP_LEASE_MINUTES = 15;
/** Accounts claimed per tick. */
export const AUTO_TOPUP_CLAIMS_PER_TICK = 10;

export const AUTO_TOPUP_KIND = "auto_topup";

export interface AutoTopUpConfig {
  thresholdCents: number;
  amountCents: number;
}

export type ConfigResult =
  | { ok: true; config: AutoTopUpConfig }
  | { ok: false; message: string; fix: string };

/** Validate `{ threshold_cents, amount_cents }` from a request body. */
export function parseAutoTopUpConfig(input: unknown): ConfigResult {
  const fix =
    `Send 'threshold_cents' between ${AUTO_TOPUP_MIN_THRESHOLD_CENTS} and ${AUTO_TOPUP_MAX_THRESHOLD_CENTS} ` +
    `and 'amount_cents' between ${AUTO_TOPUP_MIN_AMOUNT_CENTS} and ${AUTO_TOPUP_MAX_AMOUNT_CENTS}, both integers in EUR cents.`;
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, message: "'auto_topup' must be an object with 'threshold_cents' and 'amount_cents'.", fix };
  }
  const { threshold_cents: threshold, amount_cents: amount } = input as Record<string, unknown>;
  if (
    typeof threshold !== "number" || !Number.isInteger(threshold) ||
    threshold < AUTO_TOPUP_MIN_THRESHOLD_CENTS || threshold > AUTO_TOPUP_MAX_THRESHOLD_CENTS
  ) {
    return { ok: false, message: `'threshold_cents' must be an integer between ${AUTO_TOPUP_MIN_THRESHOLD_CENTS} and ${AUTO_TOPUP_MAX_THRESHOLD_CENTS}.`, fix };
  }
  if (
    typeof amount !== "number" || !Number.isInteger(amount) ||
    amount < AUTO_TOPUP_MIN_AMOUNT_CENTS || amount > AUTO_TOPUP_MAX_AMOUNT_CENTS
  ) {
    return { ok: false, message: `'amount_cents' must be an integer between ${AUTO_TOPUP_MIN_AMOUNT_CENTS} and ${AUTO_TOPUP_MAX_AMOUNT_CENTS}.`, fix };
  }
  return { ok: true, config: { thresholdCents: threshold, amountCents: amount } };
}

/** The stored settings row, or null. Internal: it holds Stripe ids. */
export async function getAutoTopUpRow(db: any, userId: string) {
  const [row] = await db
    .select()
    .from(autoTopupSettings)
    .where(eq(autoTopupSettings.userId, userId))
    .limit(1);
  return (row ?? null) as typeof autoTopupSettings.$inferSelect | null;
}

/** The customer-facing view of an account's auto top-up. No Stripe ids. */
export async function readAutoTopUp(db: any, userId: string) {
  const row = await getAutoTopUpRow(db, userId);
  return {
    enabled: row?.enabled ?? false,
    threshold_cents: row?.thresholdCents ?? null,
    amount_cents: row?.amountCents ?? null,
    card: row?.stripePaymentMethodId
      ? { brand: row.cardBrand ?? null, last4: row.cardLast4 ?? null }
      : null,
    last_status: row?.lastStatus ?? null,
    last_error: row?.lastError ?? null,
    last_charged_at: row?.lastChargedAt ? new Date(row.lastChargedAt).toISOString() : null,
    limits: {
      min_threshold_cents: AUTO_TOPUP_MIN_THRESHOLD_CENTS,
      max_threshold_cents: AUTO_TOPUP_MAX_THRESHOLD_CENTS,
      min_amount_cents: AUTO_TOPUP_MIN_AMOUNT_CENTS,
      max_amount_cents: AUTO_TOPUP_MAX_AMOUNT_CENTS,
      max_charges_per_day: AUTO_TOPUP_MAX_CHARGES_PER_DAY,
    },
  };
}

/**
 * Record the card a Checkout top-up saved, and switch auto top-up on.
 * Called by the webhook after the top-up itself is credited.
 */
export async function saveAutoTopUpCard(
  db: any,
  params: AutoTopUpConfig & {
    userId: string;
    customerId: string;
    paymentMethodId: string;
    brand: string | null;
    last4: string | null;
  },
): Promise<void> {
  const values = {
    enabled: true,
    thresholdCents: params.thresholdCents,
    amountCents: params.amountCents,
    stripeCustomerId: params.customerId,
    stripePaymentMethodId: params.paymentMethodId,
    cardBrand: params.brand?.slice(0, 32) ?? null,
    cardLast4: params.last4?.slice(0, 4) ?? null,
    attemptStartedAt: null,
    chargeKey: null,
    pendingPaymentIntentId: null,
    lastStatus: "card_saved",
    lastError: null,
    updatedAt: sql`now()`,
  };
  await db
    .insert(autoTopupSettings)
    .values({ userId: params.userId, ...values })
    .onConflictDoUpdate({ target: autoTopupSettings.userId, set: values });
}

/** Change the threshold or amount of a saved card, or switch it on or off. */
export async function updateAutoTopUp(
  db: any,
  userId: string,
  params: AutoTopUpConfig & { enabled: boolean },
): Promise<"updated" | "no_card"> {
  const rows = await db
    .update(autoTopupSettings)
    .set({
      enabled: params.enabled,
      thresholdCents: params.thresholdCents,
      amountCents: params.amountCents,
      // Turning it back on after a decline starts clean.
      ...(params.enabled ? { lastError: null } : {}),
      updatedAt: sql`now()`,
    })
    .where(sql`${autoTopupSettings.userId} = ${userId} AND ${autoTopupSettings.stripePaymentMethodId} IS NOT NULL`)
    .returning({ userId: autoTopupSettings.userId });
  return rows.length > 0 ? "updated" : "no_card";
}

/**
 * Switch auto top-up off and forget the card. Returns the payment method to
 * detach in Stripe, if there was one. The row stays (enabled false, no card),
 * so a replayed Checkout webhook cannot switch it back on.
 */
export async function disableAutoTopUp(db: any, userId: string): Promise<string | null> {
  const [before] = await db
    .select({ pm: autoTopupSettings.stripePaymentMethodId })
    .from(autoTopupSettings)
    .where(eq(autoTopupSettings.userId, userId))
    .limit(1);
  await db
    .update(autoTopupSettings)
    .set({ enabled: false, stripePaymentMethodId: null, cardBrand: null, cardLast4: null, lastStatus: "turned_off", updatedAt: sql`now()` })
    .where(eq(autoTopupSettings.userId, userId));
  return before?.pm ?? null;
}

export interface ClaimedCharge {
  userId: string;
  amountCents: number;
  customerId: string;
  paymentMethodId: string;
  chargeKey: string;
}

/**
 * Claim accounts that need a charge now. One statement, so the conditions and
 * the lease are applied atomically; SKIP LOCKED keeps replicas apart.
 *
 * `charge_key` is kept when a stale lease is taken over (COALESCE): that is
 * what makes the retry after a crash return the first PaymentIntent.
 */
export function claimSql(limit: number) {
  return sql`
    UPDATE auto_topup_settings s
    SET attempt_started_at = now(),
        charge_key = COALESCE(s.charge_key, 'auto-topup:' || s.user_id::text || ':' || gen_random_uuid()::text),
        updated_at = now()
    WHERE s.user_id IN (
      SELECT c.user_id
      FROM auto_topup_settings c
      JOIN wallets w ON w.user_id = c.user_id
      JOIN users u ON u.id = c.user_id
      WHERE c.enabled
        AND u.deleted_at IS NULL
        AND c.stripe_payment_method_id IS NOT NULL
        AND c.stripe_customer_id IS NOT NULL
        AND c.pending_payment_intent_id IS NULL
        AND (c.attempt_started_at IS NULL
             OR c.attempt_started_at < now() - make_interval(mins => ${AUTO_TOPUP_LEASE_MINUTES}))
        AND (c.charge_key IS NOT NULL OR w.balance_cents < c.threshold_cents)
        AND (
          SELECT count(*) FROM wallet_transactions wt
          WHERE wt.wallet_id = w.id
            AND wt.type = 'top_up'
            AND wt.stripe_session_id LIKE 'pi\\_%'
            AND wt.created_at > now() - interval '24 hours'
        ) < ${AUTO_TOPUP_MAX_CHARGES_PER_DAY}
      ORDER BY c.user_id
      LIMIT ${limit}
      FOR UPDATE OF c SKIP LOCKED
    )
    RETURNING s.user_id, s.amount_cents, s.stripe_customer_id, s.stripe_payment_method_id, s.charge_key
  `;
}

export async function claimCharges(db: any, limit = AUTO_TOPUP_CLAIMS_PER_TICK): Promise<ClaimedCharge[]> {
  const rows = (await db.execute(claimSql(limit))) as unknown as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    userId: String(r.user_id),
    amountCents: Number(r.amount_cents),
    customerId: String(r.stripe_customer_id),
    paymentMethodId: String(r.stripe_payment_method_id),
    chargeKey: String(r.charge_key),
  }));
}

/** The outcome is known: release the lease and the key. */
async function resolve(
  db: any,
  userId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  await db
    .update(autoTopupSettings)
    .set({ attemptStartedAt: null, chargeKey: null, updatedAt: sql`now()`, ...patch })
    .where(eq(autoTopupSettings.userId, userId));
}

async function switchOff(db: any, userId: string, reason: string): Promise<void> {
  log.warn({ label: "auto-topup-switched-off", user_id: userId, reason }, "auto-topup-switched-off");
  await resolve(db, userId, { enabled: false, pendingPaymentIntentId: null, lastStatus: "failed", lastError: reason.slice(0, 200) });
}

type IntentLike = Pick<Stripe.PaymentIntent, "id" | "status" | "amount_received" | "currency" | "metadata"> & {
  last_payment_error?: { code?: string | null; decline_code?: string | null } | null;
};

/**
 * Act on a PaymentIntent's state. Shared by the charge, the pending re-read,
 * and the webhook's `payment_intent.succeeded`.
 */
export async function settleIntent(db: any, userId: string, pi: IntentLike): Promise<"credited" | "duplicate" | "pending" | "failed" | "uncredited"> {
  if (pi.status === "processing") {
    await db
      .update(autoTopupSettings)
      .set({ pendingPaymentIntentId: pi.id, attemptStartedAt: null, updatedAt: sql`now()` })
      .where(eq(autoTopupSettings.userId, userId));
    return "pending";
  }
  if (pi.status !== "succeeded") {
    const code = pi.last_payment_error?.decline_code ?? pi.last_payment_error?.code ?? pi.status;
    await switchOff(db, userId, String(code));
    return "failed";
  }

  const amount = pi.amount_received;
  if ((pi.currency ?? "").toLowerCase() !== WALLET_CURRENCY || !Number.isSafeInteger(amount) || amount <= 0) {
    await alertUncredited(pi.id, userId, `currency=${pi.currency} amount_received=${String(amount)}`);
    await resolve(db, userId, { enabled: false, pendingPaymentIntentId: null, lastStatus: "failed", lastError: "charge_not_creditable" });
    return "uncredited";
  }

  const outcome = await creditStripeTopUp(db, {
    userId,
    amountCents: amount,
    stripeRef: pi.id,
    label: "Auto top-up",
  });
  if (outcome.kind === "wallet_missing" || outcome.kind === "account_closed") {
    await alertUncredited(pi.id, userId, outcome.kind);
    return "uncredited";
  }
  await resolve(db, userId, { pendingPaymentIntentId: null, lastStatus: "succeeded", lastError: null, lastChargedAt: sql`now()` });
  if (outcome.kind === "credited") {
    log.info(
      { label: "auto-topup-credited", user_id: userId, payment_intent: pi.id, amount_cents: outcome.amountCents, bonus_cents: outcome.bonusCents },
      "auto-topup-credited",
    );
    return "credited";
  }
  return "duplicate";
}

async function alertUncredited(paymentIntentId: string, userId: string, reason: string): Promise<void> {
  logError("auto-topup-uncredited-payment", new Error(`Auto top-up charged but not credited: ${reason}`), {
    payment_intent: paymentIntentId,
    user_id: userId,
  });
  await alertOnce(`auto-topup-uncredited:${paymentIntentId}`, 24 * 60 * 60 * 1000, {
    subject: "Auto top-up charged a card but did not credit the wallet",
    severity: "critical",
    body:
      `payment intent: ${paymentIntentId}\nuser: ${userId}\nreason: ${reason}\n\n` +
      `The money is in Stripe. Refund it in the Stripe dashboard, or credit the wallet through the wallet service.`,
  }).catch((err) => logError("auto-topup-alert-failed", err));
}

/** A Stripe error that says the card itself was refused, as opposed to Stripe or the network failing. */
function cardRefusal(err: unknown): { code: string; intent?: IntentLike } | null {
  const e = err as { type?: string; code?: string; decline_code?: string; payment_intent?: IntentLike };
  if (e?.type === "StripeCardError" || e?.code === "authentication_required" || e?.code === "card_declined") {
    return { code: e.decline_code ?? e.code ?? "card_error", intent: e.payment_intent };
  }
  return null;
}

/** Charge one claimed account. Never throws. */
export async function chargeClaimed(db: any, stripe: Stripe, claim: ClaimedCharge): Promise<string> {
  let pi: Stripe.PaymentIntent;
  try {
    pi = await stripe.paymentIntents.create(
      {
        amount: claim.amountCents,
        currency: WALLET_CURRENCY,
        customer: claim.customerId,
        payment_method: claim.paymentMethodId,
        off_session: true,
        confirm: true,
        description: "Strale wallet auto top-up",
        metadata: { user_id: claim.userId, kind: AUTO_TOPUP_KIND, amount_cents: String(claim.amountCents) },
      },
      { idempotencyKey: claim.chargeKey },
    );
  } catch (err) {
    const refusal = cardRefusal(err);
    if (refusal) {
      await switchOff(db, claim.userId, refusal.code);
      return "failed";
    }
    // Stripe or the network failed: the outcome is unknown. Keep the lease
    // and the key; the takeover after the cooldown resends the same key.
    logError("auto-topup-charge-error", err, { user_id: claim.userId });
    return "retry";
  }
  return settleIntent(db, claim.userId, pi);
}

/** Re-read charges Stripe left in `processing`. */
export async function reconcilePending(db: any, stripe: Stripe, limit = AUTO_TOPUP_CLAIMS_PER_TICK): Promise<number> {
  const rows = (await db.execute(sql`
    SELECT user_id, pending_payment_intent_id FROM auto_topup_settings
    WHERE pending_payment_intent_id IS NOT NULL
    ORDER BY updated_at
    LIMIT ${limit}
  `)) as unknown as Array<{ user_id: string; pending_payment_intent_id: string }>;
  let settled = 0;
  for (const row of rows) {
    try {
      const pi = await stripe.paymentIntents.retrieve(row.pending_payment_intent_id);
      const outcome = await settleIntent(db, String(row.user_id), pi);
      if (outcome !== "pending") settled++;
    } catch (err) {
      logError("auto-topup-reconcile-error", err, { user_id: row.user_id });
    }
  }
  return settled;
}
