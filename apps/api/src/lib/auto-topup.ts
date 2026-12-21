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
 *   1. Never charge twice for one top-up. A claim writes a fresh key
 *      (`charge_key`) before Stripe is called; it is the Stripe idempotency key
 *      and is also stored in the PaymentIntent's metadata. Only a row with no
 *      key can be claimed for a new charge. A key left behind by a crash or a
 *      network failure is never resent: after the lease runs out,
 *      recoverStaleCharges lists the customer's PaymentIntents since the
 *      claim (a list is strongly consistent; Stripe's search index can lag
 *      by an hour) and settles the one carrying the key, or releases the key
 *      if Stripe has none. The lease is renewed just before Stripe is
 *      called, so a slow charge is not recovered while it is still running.
 *   2. Never credit twice. Crediting goes through creditStripeTopUp, keyed on
 *      the PaymentIntent id under the wallet lock, whichever of this job and
 *      the webhook gets there first.
 *   3. A settlement only touches the attempt it belongs to. Every state change
 *      after a charge is scoped to the PaymentIntent's own `charge_key`, so a
 *      late webhook for an old charge cannot release a newer attempt.
 *   4. Bounded. At most AUTO_TOPUP_MAX_CHARGES_PER_DAY charges per account per
 *      24 hours, counted from the ledger, and only while the balance is below
 *      the threshold.
 *   5. A declined card or one that needs the customer present switches auto
 *      top-up off. It is never retried with the same card until the customer
 *      turns it back on.
 *
 * Every timestamp comparison runs in SQL against now(); no Date reaches a
 * `sql` template (DEC-20260504-A, the PR-43 encoder incident).
 */
import { and, eq, sql } from "drizzle-orm";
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
 *
 * An attempt in flight (`charge_key`, `pending_payment_intent_id`) is left
 * alone: recovery finds it at Stripe by its key, whatever card is on file now.
 * Returns the card this one replaced, if any, so the caller can detach it.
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
): Promise<{ replacedPaymentMethodId: string | null }> {
  const before = await getAutoTopUpRow(db, params.userId);
  const values = {
    enabled: true,
    thresholdCents: params.thresholdCents,
    amountCents: params.amountCents,
    stripeCustomerId: params.customerId,
    stripePaymentMethodId: params.paymentMethodId,
    cardBrand: params.brand?.slice(0, 32) ?? null,
    cardLast4: params.last4?.slice(0, 4) ?? null,
    lastStatus: "card_saved",
    lastError: null,
    updatedAt: sql`now()`,
  };
  await db
    .insert(autoTopupSettings)
    .values({ userId: params.userId, ...values })
    .onConflictDoUpdate({ target: autoTopupSettings.userId, set: values });
  const old = before?.stripePaymentMethodId ?? null;
  return { replacedPaymentMethodId: old && old !== params.paymentMethodId ? old : null };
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
 * Switch auto top-up off but keep the card, so the customer can switch it
 * back on. Used when we refund a top-up: the refund drops the balance, and
 * without this the next tick would charge the same card again at once.
 * Returns whether it was on.
 */
export async function pauseAutoTopUp(db: any, userId: string): Promise<boolean> {
  const rows = await db
    .update(autoTopupSettings)
    .set({ enabled: false, lastStatus: "turned_off", updatedAt: sql`now()` })
    .where(and(eq(autoTopupSettings.userId, userId), eq(autoTopupSettings.enabled, true)))
    .returning({ userId: autoTopupSettings.userId });
  return rows.length > 0;
}

/**
 * Switch auto top-up off and forget the card. Returns the payment method to
 * detach in Stripe, if there was one. The row stays (enabled false, no card),
 * so a replayed Checkout webhook cannot switch it back on, and an attempt in
 * flight is still recovered by its key.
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
 * Claim accounts that need a new charge now. One statement, so the conditions
 * and the lease are applied atomically; SKIP LOCKED keeps replicas apart.
 * Only rows with no attempt in flight are claimed, and each claim gets a new
 * key. A row that still holds a key is recoverStaleCharges' business.
 */
export function claimSql(limit: number) {
  return sql`
    UPDATE auto_topup_settings s
    SET attempt_started_at = now(),
        charge_key = 'auto-topup:' || s.user_id::text || ':' || gen_random_uuid()::text,
        charge_customer_id = s.stripe_customer_id,
        charge_claimed_at = now(),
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
        AND c.charge_key IS NULL
        AND c.pending_payment_intent_id IS NULL
        AND w.balance_cents < c.threshold_cents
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

/**
 * Re-take attempts whose lease ran out with the key still held (a crash, a
 * network failure, or a card change or switch-off while it was in flight).
 * Enabled or not: a charge may have gone through either way.
 */
export function staleAttemptSql(limit: number) {
  return sql`
    UPDATE auto_topup_settings s
    SET attempt_started_at = now(), updated_at = now()
    WHERE s.user_id IN (
      SELECT c.user_id
      FROM auto_topup_settings c
      WHERE c.charge_key IS NOT NULL
        AND c.pending_payment_intent_id IS NULL
        AND (c.attempt_started_at IS NULL
             OR c.attempt_started_at < now() - make_interval(mins => ${AUTO_TOPUP_LEASE_MINUTES}))
      ORDER BY c.user_id
      LIMIT ${limit}
      FOR UPDATE OF c SKIP LOCKED
    )
    RETURNING s.user_id, s.charge_key, s.charge_customer_id,
      floor(extract(epoch from s.charge_claimed_at))::bigint AS claimed_epoch
  `;
}

/** Only state changes for this attempt: rows whose key has moved on are untouched. */
async function updateAttempt(db: any, userId: string, chargeKey: string | null, patch: Record<string, unknown>): Promise<void> {
  if (!chargeKey) return;
  await db
    .update(autoTopupSettings)
    .set({ ...patch, updatedAt: sql`now()` })
    .where(and(eq(autoTopupSettings.userId, userId), eq(autoTopupSettings.chargeKey, chargeKey)));
}

/** The outcome is known: release the lease and the key. */
function resolve(db: any, userId: string, chargeKey: string | null, patch: Record<string, unknown>): Promise<void> {
  return updateAttempt(db, userId, chargeKey, {
    attemptStartedAt: null,
    chargeKey: null,
    chargeCustomerId: null,
    chargeClaimedAt: null,
    pendingPaymentIntentId: null,
    ...patch,
  });
}

/** Where a switched-off account's card is detached at Stripe; both optional so a caller without Stripe still forgets the card. */
interface CardDetach { stripe?: Pick<Stripe, "paymentMethods">; paymentMethodId?: string | null }

/**
 * Switch off after a failure and forget the card, like DELETE /auto-topup
 * (disableAutoTopUp): the Terms say declining or switching off removes the
 * saved card. Our side forgets it in the same write that releases the attempt;
 * the Stripe detach is best effort afterwards.
 */
async function switchOff(db: any, userId: string, chargeKey: string | null, reason: string, card: CardDetach = {}): Promise<void> {
  log.warn({ label: "auto-topup-switched-off", user_id: userId, reason }, "auto-topup-switched-off");
  const failed = card.paymentMethodId ?? null;
  // Forget the card only if it is still the one that failed: saveAutoTopUpCard
  // leaves an in-flight charge_key alone, so a card saved mid-attempt must
  // survive this attempt's late failure.
  // Same test for the switch-off itself: a newer card on file is not the
  // failed one, so it stays enabled and keeps its status. A row with no card
  // is switched off as before.
  const onFailedCard = (failedValue: unknown, col: unknown) =>
    failed === null ? failedValue
      : sql`CASE WHEN ${autoTopupSettings.stripePaymentMethodId} IS NULL OR ${autoTopupSettings.stripePaymentMethodId} = ${failed} THEN ${typeof failedValue === "boolean" ? sql.raw(String(failedValue)) : failedValue} ELSE ${col} END`;
  const keepUnlessFailed = (col: unknown) =>
    failed === null ? col : sql`CASE WHEN ${autoTopupSettings.stripePaymentMethodId} = ${failed} THEN NULL ELSE ${col} END`;
  const patch = {
    attemptStartedAt: null, chargeKey: null, chargeCustomerId: null, chargeClaimedAt: null, pendingPaymentIntentId: null,
    enabled: onFailedCard(false, autoTopupSettings.enabled),
    lastStatus: onFailedCard("failed", autoTopupSettings.lastStatus),
    lastError: onFailedCard(reason.slice(0, 200), autoTopupSettings.lastError),
    stripePaymentMethodId: keepUnlessFailed(autoTopupSettings.stripePaymentMethodId),
    cardBrand: keepUnlessFailed(autoTopupSettings.cardBrand),
    cardLast4: keepUnlessFailed(autoTopupSettings.cardLast4),
  };
  if (!chargeKey) return;
  const rows: Array<{ pm: string | null }> = await db
    .update(autoTopupSettings)
    .set({ ...patch, updatedAt: sql`now()` })
    .where(and(eq(autoTopupSettings.userId, userId), eq(autoTopupSettings.chargeKey, chargeKey)))
    .returning({ pm: autoTopupSettings.stripePaymentMethodId });
  // Detach only if a row changed and the write cleared the failed card (a card
  // still on file afterwards is a different, newer one).
  if (rows.length > 0 && rows[0]!.pm === null) await detachCard(card, userId);
}

async function detachCard(card: CardDetach, userId: string): Promise<void> {
  if (!card.stripe || !card.paymentMethodId) return;
  // Never throws: the card is already forgotten here, and a failed detach must
  // not turn a resolved switch-off into a retry of the charge.
  try {
    await card.stripe.paymentMethods.detach(card.paymentMethodId);
  } catch (err) {
    logError("auto-topup-detach-failed", err, { user_id: userId });
  }
}

function intentPaymentMethodId(pi: IntentLike): string | null {
  const idOf = (pm: unknown): string | null =>
    typeof pm === "string" ? pm : typeof (pm as { id?: unknown } | null | undefined)?.id === "string" ? (pm as { id: string }).id : null;
  // A failed intent has payment_method nulled; Stripe keeps the card on the error.
  return idOf((pi as { payment_method?: unknown }).payment_method)
    ?? idOf((pi as { last_payment_error?: { payment_method?: unknown } | null }).last_payment_error?.payment_method);
}

type IntentLike = Pick<Stripe.PaymentIntent, "id" | "status" | "amount_received" | "currency" | "metadata"> & {
  last_payment_error?: { code?: string | null; decline_code?: string | null } | null;
};

/**
 * Act on a PaymentIntent's state. Shared by the charge, the pending re-read,
 * stale-attempt recovery and the webhook's `payment_intent.succeeded`. The
 * attempt it belongs to is the `charge_key` in its metadata.
 */
export async function settleIntent(db: any, userId: string, pi: IntentLike, stripe?: Pick<Stripe, "paymentMethods">, knownPaymentMethodId?: string | null): Promise<"credited" | "duplicate" | "pending" | "failed" | "uncredited"> {
  const chargeKey = typeof pi.metadata?.charge_key === "string" ? pi.metadata.charge_key : null;
  if (pi.status === "processing") {
    await updateAttempt(db, userId, chargeKey, { pendingPaymentIntentId: pi.id, attemptStartedAt: null });
    return "pending";
  }
  if (pi.status === "requires_confirmation") {
    // Only seen when a lookup overlaps a create that is still running: not an
    // outcome yet. Keep the key; the next recovery after the lease reads it again.
    return "pending";
  }
  if (pi.status !== "succeeded") {
    const code = pi.last_payment_error?.decline_code ?? pi.last_payment_error?.code ?? pi.status;
    await switchOff(db, userId, chargeKey, String(code), { stripe, paymentMethodId: intentPaymentMethodId(pi) ?? knownPaymentMethodId ?? null });
    return "failed";
  }

  const amount = pi.amount_received;
  if ((pi.currency ?? "").toLowerCase() !== WALLET_CURRENCY || !Number.isSafeInteger(amount) || amount <= 0) {
    await alertUncredited(pi.id, userId, `currency=${pi.currency} amount_received=${String(amount)}`);
    await resolve(db, userId, chargeKey, { enabled: false, lastStatus: "failed", lastError: "charge_not_creditable" });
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
    await resolve(db, userId, chargeKey, { enabled: false, lastStatus: "failed", lastError: "not_credited" });
    return "uncredited";
  }
  await resolve(db, userId, chargeKey, { lastStatus: "succeeded", lastError: null, lastChargedAt: sql`now()` });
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

/**
 * Still the same attempt, still switched on, still the same card, account
 * still open, balance still below the threshold? Checked just before Stripe
 * is called, so a switch-off, a card change, a closure or a manual top-up
 * since the claim stops the charge. It also renews the lease, so the charge
 * that follows has the whole lease to finish before recovery may look at it.
 *
 * It also refuses once the claim is a minute short of one lease old.
 * Recovery takes a row over only after the lease from the claim ran out, and
 * it never moves `charge_claimed_at`, so a pre-check that passes here does not
 * overlap a recovery that has looked the key up. `clock_timestamp()` (re-read
 * if this statement waits on recovery's row lock, unlike `now()`) and the
 * minute of margin keep that true across a lock wait.
 */
export function stillChargeableSql(claim: ClaimedCharge) {
  return sql`
    UPDATE auto_topup_settings c
    SET attempt_started_at = now(), updated_at = now()
    FROM users u, wallets w
    WHERE u.id = c.user_id
      AND w.user_id = c.user_id
      AND c.user_id = ${claim.userId}::uuid
      AND c.charge_key = ${claim.chargeKey}
      AND c.charge_claimed_at > clock_timestamp() - make_interval(mins => ${AUTO_TOPUP_LEASE_MINUTES - 1})
      AND c.enabled
      AND c.stripe_payment_method_id = ${claim.paymentMethodId}
      AND u.deleted_at IS NULL
      AND w.balance_cents < c.threshold_cents
    RETURNING 1 AS ok
  `;
}

/**
 * A request Stripe refused as invalid (a customer or card deleted in the
 * dashboard, a card no longer attached): nothing was charged, and sending it
 * again will fail the same way. Rate limits and idempotency conflicts are not
 * this.
 */
function permanentRefusal(err: unknown): string | null {
  const e = err as { type?: string; code?: string; statusCode?: number };
  if (e?.type !== "StripeInvalidRequestError") return null;
  // Only a plain 400 or 404 says nothing was charged. A 409
  // (`idempotency_key_in_use`) means Stripe is still working on this key and
  // the charge may yet succeed; anything else is not known to be final.
  if (e.statusCode !== 400 && e.statusCode !== 404) return null;
  if (e.code === "idempotency_key_in_use") return null;
  return `stripe_${e.code ?? "invalid_request"}`;
}

/** Charge one claimed account. Never throws: an unknown outcome keeps the key for recovery. */
export async function chargeClaimed(db: any, stripe: Stripe, claim: ClaimedCharge): Promise<string> {
  try {
    const live = (await db.execute(stillChargeableSql(claim))) as unknown as unknown[];
    if (live.length === 0) {
      // Nothing was sent to Stripe with this key, so it can simply go.
      await resolve(db, claim.userId, claim.chargeKey, {});
      return "skipped";
    }
  } catch (err) {
    logError("auto-topup-precheck-error", err, { user_id: claim.userId });
    return "retry";
  }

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
        metadata: {
          user_id: claim.userId,
          kind: AUTO_TOPUP_KIND,
          amount_cents: String(claim.amountCents),
          charge_key: claim.chargeKey,
        },
      },
      { idempotencyKey: claim.chargeKey },
    );
  } catch (err) {
    const refusal = cardRefusal(err);
    if (refusal) {
      try {
        await switchOff(db, claim.userId, claim.chargeKey, refusal.code, { stripe, paymentMethodId: claim.paymentMethodId });
      } catch (dbErr) {
        logError("auto-topup-switch-off-error", dbErr, { user_id: claim.userId });
        return "retry";
      }
      return "failed";
    }
    const permanent = permanentRefusal(err);
    if (permanent) {
      logError("auto-topup-charge-refused", err, { user_id: claim.userId });
      try {
        await switchOff(db, claim.userId, claim.chargeKey, permanent, { stripe, paymentMethodId: claim.paymentMethodId });
      } catch (dbErr) {
        logError("auto-topup-switch-off-error", dbErr, { user_id: claim.userId });
        return "retry";
      }
      return "failed";
    }
    // Stripe or the network failed: the outcome is unknown. Keep the lease
    // and the key; recoverStaleCharges looks the key up after the lease.
    logError("auto-topup-charge-error", err, { user_id: claim.userId });
    return "retry";
  }
  try {
    return await settleIntent(db, claim.userId, pi, stripe, claim.paymentMethodId);
  } catch (err) {
    // Stripe charged; our write failed. The key stays, and recovery (or the
    // webhook) settles the PaymentIntent later. Crediting is idempotent.
    logError("auto-topup-settle-error", err, { user_id: claim.userId, payment_intent: pi.id });
    return "retry";
  }
}

const CHARGE_KEY_SHAPE = /^auto-topup:[0-9a-f-]{36}:[0-9a-f-]{36}$/;

/** How far before the claim the listing starts, for clock skew between us and Stripe. */
const CLAIM_LISTING_SLACK_SECONDS = 15 * 60;

/** A held charge recovery still cannot look up after this long gets a daily warning. */
const RECOVERY_ALERT_AFTER_SECONDS = 60 * 60;

/** The PaymentIntent created with this key, from a strongly consistent list of the customer's charges since the claim. */
async function findIntentByKey(stripe: Stripe, customerId: string, claimedEpoch: number, chargeKey: string) {
  for await (const pi of stripe.paymentIntents.list({
    customer: customerId,
    created: { gte: claimedEpoch - CLAIM_LISTING_SLACK_SECONDS },
    limit: 100,
  })) {
    if (pi.metadata?.charge_key === chargeKey) return pi;
  }
  return null;
}

/**
 * Settle attempts left holding a key after their lease. The key is looked up
 * at Stripe, never resent: if Stripe has a PaymentIntent for it, that is
 * settled (credited if it succeeded); if not, nothing was charged and the
 * key is released for a fresh claim. The lookup is a list of the claim's
 * customer since the claim, never a search: search is eventually consistent,
 * and an empty search during a Stripe incident would release a key whose
 * charge went through.
 */
export async function recoverStaleCharges(db: any, stripe: Stripe, limit = AUTO_TOPUP_CLAIMS_PER_TICK): Promise<number> {
  const rows = (await db.execute(staleAttemptSql(limit))) as unknown as Array<{
    user_id: string;
    charge_key: string;
    charge_customer_id: string | null;
    claimed_epoch: string | number | null;
  }>;
  let recovered = 0;
  for (const row of rows) {
    const userId = String(row.user_id);
    const chargeKey = String(row.charge_key);
    const customerId = row.charge_customer_id ? String(row.charge_customer_id) : "";
    const claimedEpoch = Number(row.claimed_epoch);
    try {
      if (!CHARGE_KEY_SHAPE.test(chargeKey) || !customerId || !Number.isSafeInteger(claimedEpoch) || claimedEpoch <= 0) {
        // Not a key this module wrote. Leave it held and say so once a day;
        // releasing it could let a charge that went through be charged again.
        logError("auto-topup-bad-charge-key", new Error("held charge has no usable key, customer or claim time"), { user_id: userId });
        await alertOnce(`auto-topup-bad-charge-key:${userId}`, 24 * 60 * 60 * 1000, {
          subject: "Auto top-up has a held charge it cannot look up",
          severity: "warning",
          body: `user: ${userId}\nThe account's auto top-up is paused on a charge record it cannot check at Stripe. Check the customer's payments in Stripe, then clear charge_key.`,
        }).catch((err) => logError("auto-topup-alert-failed", err));
        continue;
      }
      const pi = await findIntentByKey(stripe, customerId, claimedEpoch, chargeKey);
      if (pi) {
        const settled = await settleIntent(db, userId, pi, stripe);
        if (settled === "pending" && pi.status === "requires_confirmation") {
          // Still held. A charge that never gets past confirmation would be
          // re-read after every lease, forever: say so once it is old.
          if (Date.now() / 1000 - claimedEpoch > RECOVERY_ALERT_AFTER_SECONDS) {
            await alertOnce(`auto-topup-recover-stuck:${userId}`, 24 * 60 * 60 * 1000, {
              subject: "Auto top-up has a charge stuck before confirmation",
              severity: "warning",
              body: `user: ${userId}
payment intent: ${pi.id}
The held charge has been in requires_confirmation for over an hour. Check it in Stripe, cancel it if it is not going anywhere, then clear charge_key.`,
            }).catch((e) => logError("auto-topup-alert-failed", e));
          }
          continue;
        }
      } else {
        await resolve(db, userId, chargeKey, { lastStatus: "not_charged" });
      }
      recovered++;
    } catch (err) {
      // The lease is held again; the next attempt comes after it runs out.
      logError("auto-topup-recover-error", err, { user_id: userId });
      if (Number.isSafeInteger(claimedEpoch) && Date.now() / 1000 - claimedEpoch > RECOVERY_ALERT_AFTER_SECONDS) {
        // Safe for money (the key stays held), but auto top-up is stuck for
        // this account until someone looks.
        await alertOnce(`auto-topup-recover-stuck:${userId}`, 24 * 60 * 60 * 1000, {
          subject: "Auto top-up cannot check a held charge at Stripe",
          severity: "warning",
          body: `user: ${userId}
Recovery has failed to look up this account's held charge for over an hour. Check the customer's payments in Stripe and the auto-topup-recover-error logs.`,
        }).catch((e) => logError("auto-topup-alert-failed", e));
      }
    }
  }
  return recovered;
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
      const outcome = await settleIntent(db, String(row.user_id), pi, stripe);
      if (outcome !== "pending") settled++;
    } catch (err) {
      logError("auto-topup-reconcile-error", err, { user_id: row.user_id });
    }
  }
  return settled;
}
