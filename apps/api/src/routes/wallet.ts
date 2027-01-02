import { Hono } from "hono";
import { and, eq, desc, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { capabilities, solutions, transactions, wallets, walletTransactions } from "../db/schema.js";
import * as walletService from "../lib/wallet-service.js";
import { getStripe } from "../lib/stripe.js";
import { accountFreeCallLimitOn, freeCallsBeforeStart, readAccountFreeCalls } from "../lib/account-free-calls.js";
import { authMiddleware, requirePrimaryKey } from "../lib/middleware.js";
import { rateLimitByKey } from "../lib/rate-limit.js";
import { apiError } from "../lib/errors.js";
import { MIN_TOPUP_CENTS, SUGGESTED_TOPUP_CENTS } from "../lib/pricing-constants.js";
import { topUpBonusCents, topUpOffersLive, TOPUP_BONUS_TIERS } from "../lib/topup-bonus.js";
import {
  disableAutoTopUp,
  getAutoTopUpRow,
  parseAutoTopUpConfig,
  readAutoTopUp,
  updateAutoTopUp,
  type AutoTopUpConfig,
} from "../lib/auto-topup.js";
import { logError } from "../lib/log.js";
import type { AppEnv } from "../types.js";

const MAX_TOPUP_CENTS = 1_000_000; // €10,000 — F-0-016: cap single-session top-ups

// F-0-015: Stripe redirect URLs must be derived from FRONTEND_URL, not from
// the inbound request path. Fail fast at module load if the var is missing.
const FRONTEND_URL = process.env.FRONTEND_URL;
if (!FRONTEND_URL) {
  throw new Error(
    "FRONTEND_URL environment variable is required (used for Stripe top-up redirects)",
  );
}

export const walletRoute = new Hono<AppEnv>();

// All wallet routes require auth + DEC-21: 5 req/sec per key
walletRoute.use("*", authMiddleware);
walletRoute.use("/topup", requirePrimaryKey);
walletRoute.use("/auto-topup", requirePrimaryKey);
walletRoute.use("*", rateLimitByKey(5, 1000));

// POST /v1/wallet/topup — Create Stripe Checkout session
walletRoute.post("/topup", async (c) => {
  const user = c.get("user");
  const body = await c.req.json().catch(() => null);

  // F-0-013: don't log user email (PII). user.id is sufficient for
  // operational tracing; email can be recovered via the users table
  // by anyone with admin DB access.
  c.get("log").info(
    { label: "topup-attempt", amount_cents: body?.amount_cents ?? null },
    "topup-attempt",
  );

  const amountCents = body?.amount_cents;
  if (
    typeof amountCents !== "number" ||
    !Number.isInteger(amountCents) ||
    amountCents < MIN_TOPUP_CENTS ||
    amountCents > MAX_TOPUP_CENTS
  ) {
    return c.json(
      apiError(
        "invalid_request",
        `'amount_cents' must be an integer between ${MIN_TOPUP_CENTS} (€${MIN_TOPUP_CENTS / 100}) and ${MAX_TOPUP_CENTS} (€${MAX_TOPUP_CENTS / 100}).`,
        { fix: `Send 'amount_cents' as an integer between ${MIN_TOPUP_CENTS} and ${MAX_TOPUP_CENTS}.`, min_topup_cents: MIN_TOPUP_CENTS,
          min_amount_cents: MIN_TOPUP_CENTS,
          max_amount_cents: MAX_TOPUP_CENTS,
          suggested_amounts: SUGGESTED_TOPUP_CENTS,
        },
      ),
      400,
    );
  }

  // Growth bet 1: opt in to auto top-up at checkout. Stripe saves the card
  // for off-session use, and the webhook records it (lib/auto-topup.ts).
  let autoTopUp: AutoTopUpConfig | null = null;
  if (body?.auto_topup !== undefined && body?.auto_topup !== null) {
    if (!topUpOffersLive()) {
      return c.json(
        apiError("invalid_request", "Auto top-up is not available yet.", {
          fix: "Remove 'auto_topup' from the request and top up once.",
        }),
        400,
      );
    }
    const parsed = parseAutoTopUpConfig(body.auto_topup);
    if (!parsed.ok) {
      return c.json(apiError("invalid_request", parsed.message, { fix: parsed.fix }), 400);
    }
    autoTopUp = parsed.config;
  }
  const existingCustomer = autoTopUp ? (await getAutoTopUpRow(getDb(), user.id))?.stripeCustomerId : null;

  const stripe = getStripe();
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    ...(autoTopUp
      ? {
          ...(existingCustomer ? { customer: existingCustomer } : { customer_creation: "always" as const }),
          payment_intent_data: { setup_future_usage: "off_session" as const },
        }
      : {}),
    payment_method_types: ["card"],
    line_items: [
      {
        price_data: {
          currency: "eur",
          unit_amount: amountCents,
          product_data: {
            name: "Strale Wallet Top-Up",
            description: `Add €${(amountCents / 100).toFixed(2)} to your Strale wallet`,
          },
        },
        quantity: 1,
      },
    ],
    metadata: {
      user_id: user.id,
      amount_cents: String(amountCents),
      ...(autoTopUp
        ? {
            auto_topup_threshold_cents: String(autoTopUp.thresholdCents),
            auto_topup_amount_cents: String(autoTopUp.amountCents),
          }
        : {}),
    },
    success_url: `${FRONTEND_URL}/topup?status=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${FRONTEND_URL}/topup?status=cancelled`,
  });

  // F-0-013: drop email from the log. user.id + session.id are the
  // searchable keys operators need.
  c.get("log").info(
    { label: "topup-session-created", amount_cents: amountCents, session_id: session.id },
    "topup-session-created",
  );

  return c.json({
    checkout_url: session.url,
    session_id: session.id,
    amount_cents: amountCents,
    // Credited as a separate ledger row when the payment settles.
    bonus_cents: topUpBonusCents(amountCents),
    ...(autoTopUp
      ? { auto_topup: { threshold_cents: autoTopUp.thresholdCents, amount_cents: autoTopUp.amountCents } }
      : {}),
  });
});

/** What a top-up earns and whether auto top-up can be switched on. */
function offersBlock() {
  const live = topUpOffersLive();
  return {
    available: live,
    bonus_tiers: live ? TOPUP_BONUS_TIERS.map((t) => ({ min_cents: t.min_cents, percent: t.percent })) : [],
  };
}

// GET /v1/wallet/auto-topup — the account's auto top-up and its limits
walletRoute.get("/auto-topup", async (c) => {
  const view = await readAutoTopUp(getDb(), c.get("user").id);
  return c.json({ ...view, offers: offersBlock() });
});

// PUT /v1/wallet/auto-topup — change the threshold or amount, or switch it on or off
walletRoute.put("/auto-topup", async (c) => {
  if (!topUpOffersLive()) {
    return c.json(apiError("invalid_request", "Auto top-up is not available yet.", { fix: "Top up once with POST /v1/wallet/topup." }), 400);
  }
  const body = await c.req.json().catch(() => null);
  const parsed = parseAutoTopUpConfig(body);
  if (!parsed.ok) return c.json(apiError("invalid_request", parsed.message, { fix: parsed.fix }), 400);
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
    return c.json(apiError("invalid_request", "'enabled' must be true or false.", { fix: "Send 'enabled' as a boolean, or leave it out." }), 400);
  }
  const db = getDb();
  const result = await updateAutoTopUp(db, c.get("user").id, { ...parsed.config, enabled: body.enabled ?? true });
  if (result === "no_card") {
    return c.json(
      apiError("invalid_request", "No saved card for auto top-up.", {
        fix: "Top up once with POST /v1/wallet/topup and an 'auto_topup' object; that saves the card.",
      }),
      400,
    );
  }
  const view = await readAutoTopUp(db, c.get("user").id);
  return c.json(view);
});

// DELETE /v1/wallet/auto-topup — switch it off and forget the card
walletRoute.delete("/auto-topup", async (c) => {
  const db = getDb();
  const userId = c.get("user").id;
  const paymentMethodId = await disableAutoTopUp(db, userId);
  if (paymentMethodId) {
    // Best effort: the card is already unusable to us (no row points at it).
    await getStripe()
      .paymentMethods.detach(paymentMethodId)
      .catch((err) => logError("auto-topup-detach-failed", err, { user_id: userId }));
  }
  const view = await readAutoTopUp(db, userId);
  return c.json(view);
});

// GET /v1/wallet/balance — Check current balance
walletRoute.get("/balance", async (c) => {
  const user = c.get("user");
  const db = getDb();

  // One snapshot: the raw ledger balance, what open holds have set aside, and
  // the difference — what the customer can actually spend right now.
  const snap = await walletService.readWalletSnapshot(db, user.id);
  const balance = snap?.balanceCents ?? 0;
  const held = snap?.heldCents ?? 0;
  const available = snap?.availableCents ?? 0;
  c.header("X-Credits-Remaining", String(available));
  c.header("X-Credits-Currency", "EUR");
  return c.json({
    balance_cents: balance,
    available_cents: available,
    held_cents: held,
    currency: "EUR",
    // Free calls this month, shared by all free tools (DEC-20261224-A).
    ...(accountFreeCallLimitOn() ? { free_calls: freeCallsBeforeStart(user) ?? await readAccountFreeCalls(db, user.id) } : {}),
  });
});

// GET /v1/wallet/transactions — Wallet transaction history. What a row paid for is
// read through its reference to the call, so rows written before this say it too. A
// tool or bundle no longer on sale keeps its name. A row without a call (a top-up),
// or whose call the customer deleted, has null in all three fields.
walletRoute.get("/transactions", async (c) => {
  const user = c.get("user");
  const db = getDb();

  const [wallet] = await db
    .select({ id: wallets.id })
    .from(wallets)
    .where(eq(wallets.userId, user.id))
    .limit(1);

  if (!wallet) {
    return c.json({ transactions: [] });
  }

  const rows = await db
    .select({
      id: walletTransactions.id,
      amount_cents: walletTransactions.amountCents,
      type: walletTransactions.type,
      description: walletTransactions.description,
      created_at: walletTransactions.createdAt,
      transaction_id: transactions.id,
      tool_slug: sql<string | null>`COALESCE(${capabilities.slug}, ${transactions.solutionSlug})`,
      tool_name: sql<string | null>`COALESCE(${capabilities.name}, ${solutions.name}, ${transactions.solutionSlug})`,
    })
    .from(walletTransactions)
    .leftJoin(
      transactions,
      and(
        eq(transactions.id, walletTransactions.referenceId),
        eq(transactions.userId, user.id),
        isNull(transactions.deletedAt),
      ),
    )
    .leftJoin(capabilities, eq(capabilities.id, transactions.capabilityId))
    .leftJoin(solutions, eq(solutions.slug, transactions.solutionSlug))
    .where(eq(walletTransactions.walletId, wallet.id))
    .orderBy(desc(walletTransactions.createdAt))
    .limit(100);

  return c.json({ transactions: rows });
});
