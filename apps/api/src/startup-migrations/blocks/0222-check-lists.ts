import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

// ─── Block 0222: check a list (a CSV in, the same CSV with answers out) ─────
//
// Two new, empty tables; no existing table is altered and no row is read or
// rewritten, so there is no backlog to drain (DEC-20260504-B does not apply).
// Nothing writes to them while CHECK_A_LIST_LIVE (lib/lists/config.ts) is 0.
//
// The three unique indexes carry the promises: one running list per account,
// one list per Idempotency-Key, and, through the primary key, one row per
// distinct value. `call_no` is part of the key its call is billed under.
export async function runMigration0222_checkLists(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS check_lists (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      api_key_id uuid,
      capability_slug varchar(128) NOT NULL,
      status varchar(16) NOT NULL DEFAULT 'quoted',
      stop_reason varchar(48),
      wait_reason varchar(48),
      not_before timestamptz,
      content text,
      column_name varchar(120),
      delimiter varchar(1) NOT NULL,
      has_header boolean NOT NULL,
      column_index integer NOT NULL,
      row_count integer NOT NULL,
      value_rows integer NOT NULL,
      check_count integer NOT NULL,
      per_call integer NOT NULL,
      price_cents integer NOT NULL,
      free_calls integer NOT NULL DEFAULT 0,
      idempotency_hash varchar(64),
      request_hash varchar(64),
      last_claimed_at timestamptz,
      started_at timestamptz,
      finished_at timestamptz,
      deleted_at timestamptz,
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS check_lists_user_idx ON check_lists (user_id, created_at)`);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS check_lists_expiry_idx ON check_lists (expires_at)`);
  await tx.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS check_lists_one_running_unique
      ON check_lists (user_id) WHERE status = 'running'
  `);
  await tx.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS check_lists_idempotency_unique
      ON check_lists (user_id, idempotency_hash) WHERE idempotency_hash IS NOT NULL
  `);
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS check_list_items (
      list_id uuid NOT NULL REFERENCES check_lists(id) ON DELETE CASCADE,
      position integer NOT NULL,
      call_no integer NOT NULL,
      value text,
      site varchar(253),
      state varchar(16) NOT NULL DEFAULT 'queued',
      outcome varchar(48),
      cells jsonb,
      error text,
      claimed_at timestamptz,
      finished_at timestamptz,
      CONSTRAINT check_list_items_pkey PRIMARY KEY (list_id, position)
    )
  `);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS check_list_items_running_idx ON check_list_items (claimed_at) WHERE state = 'running'`);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS check_list_items_site_idx ON check_list_items (claimed_at) WHERE site IS NOT NULL`);
  return { block: "0222_checkLists", outcome: "ensured check_lists and check_list_items", duration_ms: Date.now() - startedAt };
}
