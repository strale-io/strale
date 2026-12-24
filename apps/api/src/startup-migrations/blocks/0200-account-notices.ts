import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

// ─── Block 0200: who got a notice by email ─────────────────
//
// Two new, empty tables; no existing row is read or rewritten, so there is no
// backlog (DEC-20260504-B does not apply). Only lib/account-notice.ts uses them.
// The primary key of account_notices is what keeps a second run from writing to
// anyone twice. account_notice_codes holds the codes a test run issued.
export async function runMigration0200_accountNotices(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS account_notices (
      notice varchar(64) NOT NULL,
      user_id uuid NOT NULL REFERENCES users(id),
      text_sha256 varchar(64) NOT NULL,
      attempted_at timestamptz NOT NULL,
      sent_at timestamptz,
      provider_message_id varchar(128),
      refusal varchar(64),
      PRIMARY KEY (notice, user_id)
    )
  `);
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS account_notice_codes (
      code_sha256 varchar(64) PRIMARY KEY,
      notice varchar(64) NOT NULL,
      text_sha256 varchar(64) NOT NULL,
      cutoff timestamptz NOT NULL,
      accounts integer NOT NULL,
      issued_at timestamptz NOT NULL
    )
  `);
  return { block: "0200_accountNotices", outcome: "tables ensured", duration_ms: Date.now() - startedAt };
}
