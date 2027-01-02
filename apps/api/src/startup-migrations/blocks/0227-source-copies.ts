import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

// ─── Block 0227: the last good copy of a public source ──────────────────────
//
// One new, empty table; no existing table is altered and no row is read or
// rewritten, so there is no backlog to drain (DEC-20260504-B does not apply).
// It holds one row per source, replaced in place (lib/source-copies.ts), so it
// needs no retention sweep. The first is the CPSC recall register, about 3 MB.
export async function runMigration0227_sourceCopies(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS source_copies (
      source varchar(64) PRIMARY KEY,
      format integer NOT NULL,
      read_at timestamptz NOT NULL,
      records integer NOT NULL,
      data bytea NOT NULL,
      fewer_records integer,
      fewer_since timestamptz
    )
  `);
  return { block: "0227_sourceCopies", outcome: "ensured source_copies", duration_ms: Date.now() - startedAt };
}
