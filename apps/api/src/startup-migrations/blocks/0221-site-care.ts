import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

// ─── Block 0221: looking after websites ─────────────────────────────────────
//
// Four new, empty tables. No existing table is altered and no row is read or
// rewritten. Nothing writes to them unless STRALE_PLANS_ENABLED opens plans.
//
// care_sites is updated in place on every check, so its pages keep room for
// the next version of a row (fillfactor) and no index covers a column a check
// changes: Postgres then rewrites the row without touching any index. The
// table holds one row per website, so finding the due ones is a short scan.
export async function runMigration0221_siteCare(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS care_sites (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      url text NOT NULL,
      name varchar(120),
      check_minutes integer NOT NULL,
      alerts boolean NOT NULL DEFAULT true,
      status varchar(8) NOT NULL DEFAULT 'new',
      status_since timestamptz,
      failing_since timestamptz,
      next_check_at timestamptz NOT NULL DEFAULT now(),
      last_checked_at timestamptz,
      last_status_code integer,
      last_response_ms integer,
      last_reason text,
      problem text,
      told_down boolean NOT NULL DEFAULT false,
      down_told_at timestamptz,
      day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
      day_checks integer NOT NULL DEFAULT 0,
      day_watched_seconds integer NOT NULL DEFAULT 0,
      day_down_seconds integer NOT NULL DEFAULT 0,
      next_certificate_at timestamptz NOT NULL DEFAULT now(),
      certificate_checked_at timestamptz,
      certificate_valid_to timestamptz,
      certificate_told_to timestamptz,
      certificate_told_stage integer,
      next_health_at timestamptz NOT NULL DEFAULT now(),
      health jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    ) WITH (fillfactor = 50)
  `);
  await tx.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS care_sites_user_url_unique ON care_sites (user_id, url)`);
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS care_days (
      site_id uuid NOT NULL REFERENCES care_sites(id) ON DELETE CASCADE,
      day date NOT NULL,
      checks integer NOT NULL,
      watched_seconds integer NOT NULL,
      down_seconds integer NOT NULL,
      CONSTRAINT care_days_site_id_day_pk PRIMARY KEY (site_id, day)
    )
  `);
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS care_alerts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      site_id uuid NOT NULL REFERENCES care_sites(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id),
      kind varchar(16) NOT NULL,
      detail jsonb NOT NULL,
      state varchar(16) NOT NULL DEFAULT 'pending',
      batch_id uuid,
      attempts integer NOT NULL DEFAULT 0,
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      last_error text,
      created_at timestamptz NOT NULL DEFAULT now(),
      sent_at timestamptz
    )
  `);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS care_alerts_site_idx ON care_alerts (site_id, created_at)`);
  await tx.execute(sql`CREATE INDEX IF NOT EXISTS care_alerts_due_idx ON care_alerts (next_attempt_at) WHERE state = 'pending'`);
  // One row per account that gets alerts: is its address confirmed, and how much mail it had today.
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS care_accounts (
      user_id uuid PRIMARY KEY REFERENCES users(id),
      email_confirmed_at timestamptz,
      code_hash varchar(64),
      code_expires_at timestamptz,
      code_day date,
      codes_today integer NOT NULL DEFAULT 0,
      mail_day date,
      mails_today integer NOT NULL DEFAULT 0
    )
  `);
  return { block: "0221_siteCare", outcome: "ensured care_sites, care_days, care_alerts and care_accounts", duration_ms: Date.now() - startedAt };
}
