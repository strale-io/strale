import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

// ─── Block 0200: who got a notice by email ─────────────────
//
// One new, empty table; no existing row is read or rewritten, so there is no
// backlog (DEC-20260504-B does not apply). Only lib/account-notice.ts uses it.
// The primary key is what keeps a second run from writing to anyone twice.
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
  return { block: "0200_accountNotices", outcome: "table ensured", duration_ms: Date.now() - startedAt };
}
