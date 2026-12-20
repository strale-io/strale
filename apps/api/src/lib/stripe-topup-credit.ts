/**
 * Credit a settled Stripe payment to a wallet, with the top-up bonus, exactly
 * once. The one crediting path for both rails that bring card money in:
 *
 *   - a Checkout Session (`cs_...`), from routes/webhook.ts;
 *   - an auto top-up PaymentIntent (`pi_...`), from lib/auto-topup.ts and
 *     the webhook's `payment_intent.succeeded` branch.
 *
 * Idempotency is the existing one (routes/webhook.integration.test.ts): the
 * in-transaction SELECT on `stripe_session_id` under the wallet row lock that
 * the first UPDATE takes, with the partial unique index as the backstop. The
 * bonus row is written in the same transaction as the top-up row, so it exists
 * exactly when the top-up row does, and carries `bonusLedgerRef(stripeRef)` so
 * a card dispute can find and take back the bonus that payment earned
 * (lib/stripe-dispute.ts).
 */
import { eq } from "drizzle-orm";

import { users, walletTransactions } from "../db/schema.js";
import { topUpBonusCents } from "./topup-bonus.js";
import * as walletService from "./wallet-service.js";

/** The ledger reference of the bonus a Stripe payment earned. Unique like the payment's own. */
export function bonusLedgerRef(stripeRef: string): string {
  return `${stripeRef}:bonus`;
}

export type CreditOutcome =
  | { kind: "credited"; amountCents: number; bonusCents: number }
  | { kind: "duplicate" }
  | { kind: "wallet_missing" }
  | { kind: "account_closed" };

export async function creditStripeTopUp(
  db: any,
  params: {
    userId: string;
    amountCents: number;
    /** cs_... or pi_...; unique in the ledger. */
    stripeRef: string;
    /** Shown in the customer's transaction list. */
    label: string;
  },
): Promise<CreditOutcome> {
  if (!Number.isSafeInteger(params.amountCents) || params.amountCents <= 0) {
    throw new Error(`creditStripeTopUp requires a positive integer amount, got ${params.amountCents}`);
  }
  let outcome: CreditOutcome = { kind: "duplicate" };

  await db.transaction(async (tx: any) => {
    // The wallet row lock first, as every money path takes it (close-account
    // included), so two confirmations of the same payment serialise here and
    // the second sees the first one's row, and a closure in flight either
    // finished before this read or waits for this credit.
    const wallet = await walletService.lockWalletForUser(tx, params.userId);
    if (!wallet) {
      outcome = { kind: "wallet_missing" };
      return;
    }

    const [existingTxn] = await tx
      .select({ id: walletTransactions.id })
      .from(walletTransactions)
      .where(eq(walletTransactions.stripeSessionId, params.stripeRef))
      .limit(1);
    if (existingTxn) {
      outcome = { kind: "duplicate" };
      return;
    }

    const [account] = await tx
      .select({ deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.id, params.userId))
      .limit(1);
    if (!account || account.deletedAt !== null) {
      outcome = { kind: "account_closed" };
      return;
    }

    await walletService.credit(tx, {
      walletId: wallet.id,
      amountCents: params.amountCents,
      type: "top_up",
      stripeSessionId: params.stripeRef,
      description: `${params.label}: EUR ${(params.amountCents / 100).toFixed(2)}`,
    });

    const bonusCents = topUpBonusCents(params.amountCents);
    if (bonusCents > 0) {
      await walletService.credit(tx, {
        walletId: wallet.id,
        amountCents: bonusCents,
        type: "top_up_bonus",
        stripeSessionId: bonusLedgerRef(params.stripeRef),
        description: `Top-up bonus: EUR ${(bonusCents / 100).toFixed(2)} (no cash value)`,
      });
    }
    outcome = { kind: "credited", amountCents: params.amountCents, bonusCents };
  });

  return outcome;
}
