import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0228 — blocks 0191 and 0212 stop listing tools (DEC-20270102-B,
 * 2027-01-02).
 *
 * At every boot those two would put us-medical-device-check,
 * us-drug-label-lookup and fda-safety-search on sale after a green week, without
 * the real call that new tools now need, and outside the rule that takes a tool
 * off when a test fails twice in a row. Each of them stops for good once its own
 * key is in startup_migration_ledger, so this writes the three keys, with 0 rows
 * affected. jobs/same-day-launch.ts then decides about these tools alone.
 *
 * It lists nothing and hides nothing. A tool one of them has listed already has
 * its key, which stays as it is, and the tool stays on sale. Blocks run in order
 * of number, so at the first boot with this block 0191 and 0212 run once more
 * before it.
 */
export async function runMigration0228_retireWeekLongListings(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);
  const res = await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES ('0191_listUsMedicalDeviceCheck', 0),
           ('0212_listUsDrugLabelLookup', 0),
           ('0212_listFdaSafetySearch', 0)
    ON CONFLICT (block) DO NOTHING
    RETURNING block`);
  const retired = (Array.isArray(res) ? (res as Array<{ block: string }>) : []).map((r) => r.block);
  return {
    block: "0228_retireWeekLongListings",
    outcome: retired.length > 0 ? `retired without listing anything: ${retired.join(", ")}` : "no change (each had run or was retired before)",
    rows_affected: retired.length,
    duration_ms: Date.now() - startedAt,
  };
}
