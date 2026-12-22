import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

// ─── Block 0175: paid recurring monitors (DEC-20261220-B layer 2) ───────────
//
// Two new, empty tables; no existing table is altered and no row is read or
// rewritten, so there is no backlog to drain (DEC-20260504-B does not apply).
// Nothing reads them unless STRALE_MONITORS_ENABLED is "true".
//
// The unique index on (monitor_id, scheduled_for) is what makes a run
// idempotent per slot: a second tick, a second replica or a restart that
// reaches the same slot inserts nothing and dispatches nothing.
// Design: docs/strategy/2026-12-22-paid-monitors-design.md.
export async function runMigration0175_paidMonitors(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS monitors (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      api_key_id uuid,
      capability_slug varchar(128) NOT NULL,
      inputs jsonb,
      name varchar(120),
      interval_seconds integer NOT NULL,
      max_price_cents integer NOT NULL,
      monthly_cap_cents integer NOT NULL,
      webhook_url text,
      status varchar(16) NOT NULL DEFAULT 'active',
      pause_reason varchar(48),
      paused_at timestamptz,
      next_run_at timestamptz NOT NULL,
      last_run_at timestamptz,
      last_snapshot jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    )
  `);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS monitors_due_idx ON monitors (status, next_run_at)`);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS monitors_user_idx ON monitors (user_id)`);
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS monitor_runs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      monitor_id uuid NOT NULL REFERENCES monitors(id),
      user_id uuid NOT NULL REFERENCES users(id),
      scheduled_for timestamptz NOT NULL,
      idempotency_key varchar(255) NOT NULL,
      state varchar(16) NOT NULL,
      outcome varchar(48),
      transaction_id uuid,
      http_status integer,
      reserved_cents integer NOT NULL DEFAULT 0,
      billed_cents integer NOT NULL DEFAULT 0,
      changed_fields jsonb,
      alert_event varchar(32),
      alert_state varchar(16) NOT NULL DEFAULT 'none',
      alert_attempts integer NOT NULL DEFAULT 0,
      alert_next_attempt_at timestamptz,
      alert_last_status_code integer,
      alert_last_error text,
      created_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz
    )
  `);
  await tx.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS monitor_runs_monitor_slot_unique
      ON monitor_runs (monitor_id, scheduled_for)
  `);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS monitor_runs_state_idx ON monitor_runs (state, created_at)`);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS monitor_runs_alert_due_idx ON monitor_runs (alert_state, alert_next_attempt_at)`);
  return { block: "0175_paidMonitors", outcome: "ensured monitors and monitor_runs", duration_ms: Date.now() - startedAt };
}
