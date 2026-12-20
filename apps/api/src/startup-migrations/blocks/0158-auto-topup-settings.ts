import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/** Auto top-up (growth bet 1): one row per account that saved a card for it.
 * A new, empty table; no existing production row is read or rewritten. */
export async function runMigration0158_autoTopupSettings(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS auto_topup_settings (
      user_id uuid PRIMARY KEY REFERENCES users(id),
      enabled boolean NOT NULL DEFAULT false,
      threshold_cents integer NOT NULL,
      amount_cents integer NOT NULL,
      stripe_customer_id varchar(255),
      stripe_payment_method_id varchar(255),
      card_brand varchar(32),
      card_last4 varchar(4),
      attempt_started_at timestamptz,
      charge_key varchar(128),
      charge_customer_id varchar(255),
      charge_claimed_at timestamptz,
      pending_payment_intent_id varchar(255),
      last_status varchar(32),
      last_error text,
      last_charged_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await tx.execute(sql`
    CREATE INDEX IF NOT EXISTS auto_topup_settings_enabled_idx
      ON auto_topup_settings (user_id) WHERE enabled
  `);
  return { block: "0158_autoTopupSettings", outcome: "table ensured", duration_ms: Date.now() - startedAt };
}
