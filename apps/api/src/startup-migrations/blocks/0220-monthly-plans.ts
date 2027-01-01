import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

// ─── Block 0220: monthly plans ──────────────────────────────────────────────
//
// Three new, empty tables. No existing table is altered and no row is read or
// rewritten. Nothing writes to them unless STRALE_PLANS_ENABLED opens plans.
//
// The keys carry the money rules: one plan_invoices row per Stripe invoice is
// what gives a paid month exactly once, and one Stripe customer per account is
// what ties a webhook to an account.
export async function runMigration0220_monthlyPlans(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS plan_customers (
      user_id uuid PRIMARY KEY REFERENCES users(id),
      stripe_customer_id varchar(255) NOT NULL CONSTRAINT plan_customers_stripe_customer_id_unique UNIQUE,
      checkout_claimed_at timestamptz,
      last_synced_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS plan_subscriptions (
      stripe_subscription_id varchar(255) PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES users(id),
      plan_key varchar(32),
      status varchar(32),
      current_period_end timestamptz,
      cancel_at_period_end boolean NOT NULL DEFAULT false,
      ended_at timestamptz,
      read_seq integer NOT NULL DEFAULT 0,
      applied_seq integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS plan_subscriptions_user_idx ON plan_subscriptions (user_id)`);
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS plan_invoices (
      stripe_invoice_id varchar(255) PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES users(id),
      stripe_subscription_id varchar(255) NOT NULL,
      plan_key varchar(32) NOT NULL,
      period_start timestamptz NOT NULL,
      period_end timestamptz NOT NULL,
      amount_paid_cents integer NOT NULL,
      credit_cents integer NOT NULL,
      stripe_payment_intent_id varchar(255),
      revoked_at timestamptz,
      handled_reversals jsonb NOT NULL DEFAULT '[]'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS plan_invoices_user_period_idx ON plan_invoices (user_id, period_end)`);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS plan_invoices_payment_intent_idx ON plan_invoices (stripe_payment_intent_id)`);
  return { block: "0220_monthlyPlans", outcome: "ensured plan_customers, plan_subscriptions and plan_invoices", duration_ms: Date.now() - startedAt };
}
