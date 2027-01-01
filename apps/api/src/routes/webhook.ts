import { Hono } from "hono";
import { getDb } from "../db/index.js";
import { getStripe } from "../lib/stripe.js";
import { log, logError } from "../lib/log.js";
import { alertOnce } from "../lib/alert-once.js";
import { assessTopUpSession } from "../lib/stripe-settlement.js";
import type Stripe from "stripe";
import { creditStripeTopUp } from "../lib/stripe-topup-credit.js";
import { takeBackPlanPayment, type PlanTakeBack } from "../lib/plans/take-back.js";
import { handlePlanEvent } from "../lib/plans/webhook.js";
import { topUpOffersLive } from "../lib/topup-bonus.js";
import { handleTopUpDispute, handleTopUpRefund, type ChargeLike, type DisputeLike, type TakeBackOutcome } from "../lib/stripe-dispute.js";
import {
  AUTO_TOPUP_KIND,
  parseAutoTopUpConfig,
  getAutoTopUpRow,
  saveAutoTopUpCard,
  settleIntent,
  type AutoTopUpConfig,
} from "../lib/auto-topup.js";

export const webhookRoute = new Hono();

/**
 * Events that can carry a settled Checkout Session.
 *
 * `completed` alone is not enough and never was: for delayed-notification
 * payment methods Stripe fires it while `payment_status` is still "unpaid" and
 * sends `async_payment_succeeded` when the money actually arrives. The
 * pre-WP11 handler listened only to `completed` and read neither field, so it
 * credited on the first event and would never have credited at all on the
 * second — wrong in both directions at once.
 */
const TOP_UP_EVENTS = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
]);

/**
 * One page per uncredited session per day.
 *
 * The missing-wallet branch answers 503, so Stripe redelivers on its own
 * backoff schedule; without a cooldown that one incident becomes an email per
 * retry. Incident 2026-08-14 is the case study — five identical CRITICALs in
 * ninety minutes trained the reader to filter the alert that mattered.
 */
const UNCREDITED_ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** The auto top-up the customer asked for at checkout, from our own session metadata. */
export function autoTopUpOptIn(metadata: Record<string, string> | null | undefined): AutoTopUpConfig | null {
  const threshold = metadata?.auto_topup_threshold_cents;
  const amount = metadata?.auto_topup_amount_cents;
  if (!threshold || !amount) return null;
  const parsed = parseAutoTopUpConfig({ threshold_cents: Number(threshold), amount_cents: Number(amount) });
  return parsed.ok ? parsed.config : null;
}

async function saveCardFromCheckout(
  stripe: Stripe,
  db: unknown,
  session: Stripe.Checkout.Session,
  userId: string,
  config: AutoTopUpConfig,
): Promise<void> {
  const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
  const piId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!customerId || !piId) {
    log.warn({ label: "auto-topup-card-not-saved", session_id: session.id, reason: "no customer or payment intent" }, "auto-topup-card-not-saved");
    return;
  }
  const pi = await stripe.paymentIntents.retrieve(piId, { expand: ["payment_method"] });
  const pm = pi.payment_method;
  const pmId = typeof pm === "string" ? pm : pm?.id;
  if (!pmId) {
    log.warn({ label: "auto-topup-card-not-saved", session_id: session.id, reason: "no payment method" }, "auto-topup-card-not-saved");
    return;
  }
  const card = typeof pm === "object" && pm ? pm.card : null;
  const { replacedPaymentMethodId } = await saveAutoTopUpCard(db, {
    userId,
    customerId,
    paymentMethodId: pmId,
    brand: card?.brand ?? null,
    last4: card?.last4 ?? null,
    ...config,
  });
  // One saved card per account: the one this replaced comes off the Stripe customer.
  if (replacedPaymentMethodId) {
    await stripe.paymentMethods.detach(replacedPaymentMethodId).catch((err) =>
      logError("auto-topup-old-card-detach-failed", err, { user_id: userId }),
    );
  }
  log.info({ label: "auto-topup-card-saved", user_id: userId, session_id: session.id }, "auto-topup-card-saved");
}

// POST /webhooks/stripe — Stripe webhook for payment confirmation
webhookRoute.post("/stripe", async (c) => {
  const stripe = getStripe();
  const sig = c.req.header("stripe-signature");

  if (!sig) {
    return c.json({ error: "Missing stripe-signature header" }, 400);
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    logError("stripe-webhook-secret-missing", new Error("STRIPE_WEBHOOK_SECRET not configured"));
    return c.json({ error: "Webhook not configured" }, 500);
  }

  // Stripe needs the raw body for signature verification
  const rawBody = await c.req.text();

  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err) {
    logError("stripe-webhook-signature-invalid", err);
    return c.json({ error: "Invalid signature" }, 400);
  }

  // Monthly plans first: a plan's Checkout Session also arrives as
  // checkout.session.completed, and is never a wallet top-up.
  const plan = await handlePlanEvent(getDb(), stripe, event);
  if (plan) return plan.status === 200 ? c.json({ received: true }) : c.json({ error: plan.error, received: false }, plan.status);

  if (TOP_UP_EVENTS.has(event.type)) {
    // WP11: the crediting decision is read from Stripe's own record of the
    // sale — payment_status, amount_total, currency — not from the
    // `metadata.amount_cents` string we wrote ourselves when creating the
    // session. Metadata is our request echoed back; it is not evidence that
    // money moved, nor of how much.
    const assessment = assessTopUpSession(event.data.object as never);

    if (assessment.kind === "ignore") {
      log.info(
        { label: "stripe-webhook-no-credit", event_type: event.type, reason: assessment.reason },
        "stripe-webhook-no-credit",
      );
      return c.json({ received: true });
    }

    if (assessment.kind === "escalate") {
      // The customer has paid and we cannot safely credit them. This is the
      // one branch that must never be quiet: the pre-WP11 handler logged and
      // returned 200 for the equivalent cases, so absent metadata consumed the
      // event and the money simply never arrived in a balance.
      //
      // 200 rather than a retryable 5xx, deliberately. Every condition that
      // lands here is a property of the session object itself — no user_id, a
      // currency the wallet cannot hold, an absent amount — and redelivering
      // the same object cannot change any of them. Retrying would page four
      // more times over three days and end in the same place. What was missing
      // was never a retry; it was anyone finding out.
      logError(
        "stripe-webhook-uncredited-payment",
        new Error(`Paid Stripe session could not be credited: ${assessment.reason}`),
        { session_id: assessment.sessionId, event_type: event.type },
      );
      await alertOnce(
        `stripe-uncredited:${assessment.sessionId ?? "unknown"}`,
        UNCREDITED_ALERT_COOLDOWN_MS,
        {
          subject: "Stripe payment received but not credited",
          severity: "critical",
          body:
            `A paid Checkout Session could not be credited to a wallet.\n\n` +
            `session: ${assessment.sessionId ?? "unknown"}\n` +
            `event:   ${event.type}\n` +
            `reason:  ${assessment.reason}\n\n` +
            `The money is in Stripe. Reconcile from the Stripe dashboard and credit ` +
            `the wallet manually through the wallet service.`,
        },
      ).catch((err) => logError("stripe-webhook-alert-failed", err));
      return c.json({ received: true });
    }

    if (assessment.metadataMismatchCents !== undefined) {
      // Not fatal — the customer is credited what they actually paid — but our
      // record of the sale and Stripe's disagree, which should never happen
      // while `/v1/wallet/topup` is the only session-creating path.
      logError(
        "stripe-webhook-amount-mismatch",
        new Error("Session metadata amount disagrees with amount_total"),
        {
          session_id: assessment.sessionId,
          metadata_cents: assessment.metadataMismatchCents,
          amount_total_cents: assessment.amountCents,
        },
      );
    }

    const db = getDb();

    // One crediting path for every card top-up (lib/stripe-topup-credit.ts):
    // wallet lock, the stripe_session_id idempotency check (it also covers the
    // completed → async_payment_succeeded pair, which carry the same session
    // id), the closed-account check, the credit, and the top-up bonus, in one
    // transaction. A throw propagates to a 500, deliberately: Stripe's retry
    // schedule is the durable queue for a transient database failure.
    //
    // A closed account's wallet must not be credited: erasure zeroes the
    // balance and tells the customer `balance_zeroed`, so crediting afterwards
    // puts real money where it can never be spent. Reachable when a
    // delayed-notification payment settles after the account closes.
    const outcome = await creditStripeTopUp(db, {
      userId: assessment.userId,
      amountCents: assessment.amountCents,
      stripeRef: assessment.sessionId,
      label: "Stripe top-up",
    });
    const credited = outcome.kind === "credited";
    const walletMissing = outcome.kind === "wallet_missing";
    const accountClosed = outcome.kind === "account_closed";

    if (accountClosed) {
      // Not retryable — the account will not reopen — and not silent either.
      // The money is real and needs a refund decision, which is a human's.
      logError(
        "stripe-webhook-uncredited-payment",
        new Error("Paid Stripe session belongs to a closed account"),
        { session_id: assessment.sessionId, user_id: assessment.userId },
      );
      await alertOnce(
        `stripe-uncredited:${assessment.sessionId}`,
        UNCREDITED_ALERT_COOLDOWN_MS,
        {
          subject: "Stripe payment received for a closed account",
          severity: "critical",
          audience: "founder", // a refund decision is a human's
          body:
            `A paid Checkout Session settled against an account that has been closed.

` +
            `session: ${assessment.sessionId}
` +
            `user:    ${assessment.userId}
` +
            `amount:  ${assessment.amountCents} cents

` +
            `The wallet was zeroed on closure and crediting it now would put money ` +
            `somewhere it can never be spent. Refund the customer in Stripe.`,
        },
      ).catch((err) => logError("stripe-webhook-alert-failed", err));
      return c.json({ received: true });
    }

    if (walletMissing) {
      // Unlike the escalate branch above, this one IS retryable, and that is
      // the difference WP1 pinned when it recorded this case as a known
      // money-loss path. A wallet can appear between deliveries — an operator
      // opens one, or an account repair runs — so a 503 buys the payment
      // Stripe's own retry schedule instead of consuming the event with a 200.
      //
      // After WP11's atomic signup a user without a wallet is unreachable
      // through the signup paths, which is exactly why reaching it means
      // something is wrong that a log line will not fix. The page is
      // deduplicated per session so the retry schedule cannot turn one
      // incident into five identical emails.
      logError(
        "stripe-webhook-uncredited-payment",
        new Error("Paid Stripe session has no wallet to credit"),
        { session_id: assessment.sessionId, user_id: assessment.userId },
      );
      await alertOnce(
        `stripe-uncredited:${assessment.sessionId}`,
        UNCREDITED_ALERT_COOLDOWN_MS,
        {
          subject: "Stripe payment received but not credited",
          severity: "critical",
          body:
            `A paid Checkout Session has no wallet to credit.\n\n` +
            `session: ${assessment.sessionId}\n` +
            `user:    ${assessment.userId}\n` +
            `amount:  ${assessment.amountCents} cents\n\n` +
            `The money is in Stripe and the webhook is being retried. Open the ` +
            `account's wallet so the next delivery lands, or credit it manually ` +
            `through the wallet service.`,
        },
      ).catch((err) => logError("stripe-webhook-alert-failed", err));
      return c.json({ error: "wallet_missing", received: false }, 503);
    } else if (credited) {
      log.info(
        {
          label: "stripe-webhook-credited",
          session_id: assessment.sessionId,
          amount_cents: assessment.amountCents,
          bonus_cents: outcome.kind === "credited" ? outcome.bonusCents : 0,
        },
        "stripe-webhook-credited",
      );
    }

    // Auto top-up opt-in at checkout: record the card Stripe saved. Only on
    // the first credit, or on a redelivery when no settings row exists yet
    // (the first attempt failed here). A redelivery never switches back on an
    // auto top-up the customer has since turned off. A failure answers 500 so
    // Stripe redelivers; the credit is idempotent and will not repeat.
    const session = event.data.object as Stripe.Checkout.Session;
    const optIn = autoTopUpOptIn(session.metadata);
    if (optIn && topUpOffersLive()) {
      try {
        if (credited || (outcome.kind === "duplicate" && !(await getAutoTopUpRow(db, assessment.userId)))) {
          await saveCardFromCheckout(stripe, db, session, assessment.userId, optIn);
        }
      } catch (err) {
        logError("stripe-webhook-auto-topup-card-save-failed", err, { session_id: assessment.sessionId });
        return c.json({ error: "auto_topup_card_save_failed", received: false }, 500);
      }
    }
  }

  if (event.type === "payment_intent.succeeded") {
    // Backup path for auto top-up charges; the job settles them itself as
    // soon as Stripe answers. Crediting is idempotent on the PaymentIntent id.
    const pi = event.data.object as Stripe.PaymentIntent;
    const userId = pi.metadata?.user_id;
    if (pi.metadata?.kind === AUTO_TOPUP_KIND && userId) {
      await settleIntent(getDb(), userId, pi, stripe);
    }
  }

  if (event.type === "charge.dispute.created") {
    // A customer disputed a card payment. Take back the credit that top-up
    // added, bonus first, up to the balance left, and switch auto top-up off
    // (lib/stripe-dispute.ts, Terms §4), then page: whether to contest the
    // dispute is a person's call in the Stripe dashboard. A throw answers 500
    // so Stripe redelivers; a top-up is never taken back more than once.
    const dispute = event.data.object as Stripe.Dispute;
    const outcome = await handleTopUpDispute(getDb(), stripe, dispute as unknown as DisputeLike);
    const plan = outcome.kind === "handled" ? null : await takeBackPlanPayment(getDb(), stripe, {
      kind: "dispute", paymentIntentId: outcome.paymentIntentId, share: 1, eventKey: dispute.id,
    });
    // Our side forgets the card before this; a failed detach leaves it on the
    // Stripe customer, unusable by us, and the page says to remove it there.
    let cardLine =
      outcome.kind === "handled" && outcome.alreadyHandled
        ? "auto top-up: left as it is (this dispute was already handled)\n"
        : "auto top-up: was not on\n";
    if (outcome.kind === "handled" && outcome.detachPaymentMethodId) {
      const state = outcome.autoTopUpTurnedOff ? "switched off" : "already off";
      const detached = await stripe.paymentMethods
        .detach(outcome.detachPaymentMethodId)
        .then(() => true)
        .catch((err) => {
          logError("dispute-card-detach-failed", err, { user_id: outcome.userId });
          return false;
        });
      cardLine = detached
        ? `auto top-up: ${state}, card removed\n`
        : `auto top-up: ${state}; removing card ${outcome.detachPaymentMethodId} at Stripe failed, remove it in the dashboard\n`;
    }
    log.warn({ label: "stripe-dispute", dispute_id: dispute.id, ...outcome, plan }, "stripe-dispute");
    const amount = `EUR ${((dispute.amount ?? 0) / 100).toFixed(2)}`;
    await alertOnce(`stripe-dispute:${dispute.id}`, UNCREDITED_ALERT_COOLDOWN_MS, {
      subject: "Card payment disputed",
      severity: "critical",
      audience: "founder", // answering a chargeback happens in Stripe, by Petter
      body:
        `A customer disputed a card payment of ${amount}.\n\n` +
        `dispute:   ${dispute.id}\n` +
        `reason:    ${dispute.reason ?? "unknown"}\n` +
        (plan ? planTakeBackLines(plan) : takeBackLines(outcome)) +
        (outcome.kind === "handled" ? cardLine : "") +
        `\nDecide in the Stripe dashboard whether to contest the dispute before its deadline. ` +
        `If it is won, ${plan ? "the plan and its credit are" : "the credit taken back is"} not restored by itself; give it back by hand.`,
    }).catch((err) => logError("stripe-webhook-alert-failed", err));
  }

  if (event.type === "charge.refunded") {
    // We refunded a card payment (from the Stripe dashboard). Take back the
    // refunded share of the credit that top-up added, bonus first, up to the
    // balance left (lib/stripe-dispute.ts, Terms §4). A refund is our own act,
    // so this is a note, not a page.
    const charge = event.data.object as Stripe.Charge;
    const outcome = await handleTopUpRefund(getDb(), stripe, charge as unknown as ChargeLike);
    const plan = outcome.kind === "handled" ? null : await takeBackPlanPayment(getDb(), stripe, {
      kind: "refund",
      paymentIntentId: outcome.paymentIntentId,
      share: charge.amount > 0 ? charge.amount_refunded / charge.amount : 0,
      eventKey: `refund-${charge.id}-${charge.amount_refunded}`,
    });
    log.warn({ label: "stripe-refund", charge_id: charge.id, ...outcome, plan }, "stripe-refund");
    const refunded = `EUR ${((charge.amount_refunded ?? 0) / 100).toFixed(2)} of EUR ${((charge.amount ?? 0) / 100).toFixed(2)}`;
    await alertOnce(`stripe-refund:${charge.id}:${charge.amount_refunded}`, UNCREDITED_ALERT_COOLDOWN_MS, {
      subject: "Card payment refunded",
      severity: (plan?.shortfallCents ?? (outcome.kind === "handled" ? outcome.shortfallCents : 0)) > 0 ? "warning" : "info",
      body:
        `A card payment was refunded: ${refunded} so far.\n\n` +
        `charge:    ${charge.id}\n` +
        (plan ? planTakeBackLines(plan) : takeBackLines(outcome)) +
        (outcome.kind === "handled" && outcome.autoTopUpTurnedOff
          ? "auto top-up: switched off so the card is not charged again at once; the card is kept and the customer can switch it back on\n"
          : "") +
        `\nIf this refund fails or is cancelled at Stripe, the credit taken back is not restored by itself; give it back by hand.`,
    }).catch((err) => logError("stripe-webhook-alert-failed", err));
  }

  return c.json({ received: true });
});

/** The take-back part of a dispute or refund alert, in plain lines. */
function takeBackLines(outcome: TakeBackOutcome): string {
  if (outcome.kind !== "handled") {
    return `No top-up in the ledger matches this payment (payment intent ${outcome.paymentIntentId ?? "none"}); nothing was taken back.\n`;
  }
  const eur = (cents: number) => `${(cents / 100).toFixed(2)} EUR`;
  const taken = outcome.bonusTakenCents + outcome.creditTakenCents;
  return (
    `user:      ${outcome.userId}\n` +
    `top-up:    ${outcome.topUpRef} (${eur(outcome.topUpCents)}, bonus ${eur(outcome.bonusCents)})\n` +
    `owed back: ${eur(outcome.owedCents)} in total, ${eur(outcome.alreadyTakenCents)} taken earlier\n` +
    `taken now: ${eur(taken)} (bonus ${eur(outcome.bonusTakenCents)}, paid credit ${eur(outcome.creditTakenCents)})\n` +
    (outcome.shortfallCents > 0 ? `not taken: ${eur(outcome.shortfallCents)}, already spent\n` : "") +
    `balance:   ${outcome.balanceAfterCents === null ? "unknown" : eur(outcome.balanceAfterCents)} now in the wallet\n` +
    (outcome.alreadyHandled ? "This event was already handled by an earlier delivery; nothing more was taken.\n" : "")
  );
}

/** The same for a plan payment. */
function planTakeBackLines(plan: PlanTakeBack): string {
  const eur = (cents: number) => `${(cents / 100).toFixed(2)} EUR`;
  if (plan.alreadyHandled) return `user:      ${plan.userId}\nplan:      ${plan.planKey}, invoice ${plan.invoiceId}\nThis event was already handled by an earlier delivery; nothing more was taken.\n`;
  return (
    `user:      ${plan.userId}\n` +
    `plan:      ${plan.planKey}, invoice ${plan.invoiceId}\n` +
    `month:     ${plan.monthEnded ? "ended now" : "runs on"}; subscription: ${plan.subscription}\n` +
    `taken now: ${eur(plan.takenCents)} of the plan's credit\n` +
    (plan.shortfallCents > 0 ? `not taken: ${eur(plan.shortfallCents)}, already spent\n` : "") +
    (plan.autoTopUpPaused ? "auto top-up: paused, the card is kept\n" : "")
  );
}
