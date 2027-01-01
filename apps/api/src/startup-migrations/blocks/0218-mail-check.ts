import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0218: the daily mail check's own memory (docs/operations/daily-mail-check.md).
 *
 * Four new, empty tables. None holds an address, a subject or any text from a
 * mail: message ids are stored as a keyed hash, the sign-in encrypted with a key
 * that only the mail-check service has. Nothing is backfilled.
 */
export async function runMigration0218_mailCheck(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS mail_check_runs (
      id bigserial PRIMARY KEY,
      local_day date NOT NULL,
      status text NOT NULL,
      started_at timestamptz NOT NULL DEFAULT now(),
      beat_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz,
      read_through timestamptz,
      error_code text,
      drafts integer NOT NULL DEFAULT 0,
      decisions integer NOT NULL DEFAULT 0,
      skipped integer NOT NULL DEFAULT 0,
      summary_sent boolean NOT NULL DEFAULT false
    )
  `);
  // At most one run at a time, whoever starts it.
  await tx.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS mail_check_runs_one_running
      ON mail_check_runs (status) WHERE status = 'running'
  `);
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS mail_check_messages (
      message_key text PRIMARY KEY,
      state text NOT NULL,
      first_seen_at timestamptz NOT NULL DEFAULT now(),
      reported_at timestamptz
    )
  `);
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS mail_check_spend (
      month text PRIMARY KEY,
      held_micro_eur bigint NOT NULL DEFAULT 0,
      spent_micro_eur bigint NOT NULL DEFAULT 0,
      calls integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS mail_check_signin (
      id integer PRIMARY KEY CHECK (id = 1),
      token_sealed text,
      token_saved_at timestamptz,
      state_hash text,
      link_expires_at timestamptz,
      code text,
      code_at timestamptz
    )
  `);
  return { block: "0218_mailCheck", outcome: "tables ensured", duration_ms: Date.now() - startedAt };
}
