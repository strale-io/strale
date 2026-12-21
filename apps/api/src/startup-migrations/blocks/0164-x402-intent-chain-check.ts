import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0164 — let the settlement reconciler ask the chain (audit item 1.6).
 *
 * An x402 intent whose facilitator call was interrupted sits in `settling`,
 * and until now only a person could say whether the USDC moved. The chain can
 * say it for us, read-only: USDC records every spent EIP-3009 authorization
 * under (payer, nonce). The intent row never kept either, because the payment
 * hash is one-way, so this block adds the three facts the lookup needs plus
 * two counters that bound it:
 *
 *   payer_address, authorization_nonce   what to look up on the chain
 *   authorization_valid_before           when the payer's signature stops
 *                                        working, which is when "not used"
 *                                        turns from "wait" into "never"
 *   chain_checks, last_chain_check_at    how many lookups were spent, so an
 *                                        intent that cannot be resolved is
 *                                        escalated after a limit instead of
 *                                        being retried forever
 *
 * All nullable or defaulted, so existing rows are untouched and keep the old
 * path (escalate to a person); only intents opened after this deploy carry the
 * lookup data. Each statement is guarded (IF NOT EXISTS) because the runner
 * gives blocks no surrounding transaction.
 */
export async function runMigration0164_x402IntentChainCheck(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();

  await tx.execute(sql`ALTER TABLE "x402_settlement_intents" ADD COLUMN IF NOT EXISTS "payer_address" text`);
  await tx.execute(sql`ALTER TABLE "x402_settlement_intents" ADD COLUMN IF NOT EXISTS "authorization_nonce" text`);
  await tx.execute(sql`ALTER TABLE "x402_settlement_intents" ADD COLUMN IF NOT EXISTS "authorization_valid_before" timestamp with time zone`);
  await tx.execute(sql`ALTER TABLE "x402_settlement_intents" ADD COLUMN IF NOT EXISTS "chain_checks" integer DEFAULT 0 NOT NULL`);
  await tx.execute(sql`ALTER TABLE "x402_settlement_intents" ADD COLUMN IF NOT EXISTS "last_chain_check_at" timestamp with time zone`);

  return {
    block: "0164_x402IntentChainCheck",
    outcome: "ensured the five chain-check columns on x402_settlement_intents",
    duration_ms: Date.now() - startedAt,
  };
}
