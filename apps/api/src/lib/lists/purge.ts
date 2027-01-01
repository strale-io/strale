/**
 * Deletes checked lists: LIST_KEEP_DAYS after upload, LIST_QUOTE_KEEP_HOURS
 * after a price that was never accepted, or as soon as the buyer asks.
 *
 * A list holds the customer's own data twice: in its file and rows, and as the
 * input and output of the calls that checked them. Both go. The call records
 * keep what every redacted call keeps (which tool, when, what it cost, its
 * hashes), so the charge can still be traced.
 *
 * A call's content is part of its integrity hash, which a worker adds within
 * about a minute. Content is therefore cleared only once that is done; the
 * list's own rows are cleared at once and its empty shell waits for the rest.
 *
 * Bounded per tick (DEC-20260504-B): at most LISTS_PER_BATCH lists, so at most
 * LISTS_PER_BATCH × LIST_MAX_ROWS rows, in one transaction, MAX_BATCHES times.
 * The tables are new and start empty, so there is no backlog.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { CUSTOMER_CONTENT_CLEAR_SQL } from "../customer-content.js";
import { rowsOf } from "./runner.js";

type Db = ReturnType<typeof getDb>;

export const LISTS_PER_BATCH = 5;
export const MAX_BATCHES = 10;
const PURGE_LOCK = 20270102;
/** When a shell still waits for a call's hash, it is looked at again this much later. */
const RETRY_MINUTES = 10;

export interface PurgeSummary {
  deleted: number;
  waiting: number;
  callsCleared: number;
  /** True when it stopped at the cap with lists possibly left. */
  hitCap: boolean;
}

export async function purgeExpiredLists(db: Db = getDb()): Promise<PurgeSummary> {
  const total: PurgeSummary = { deleted: 0, waiting: 0, callsCleared: 0, hitCap: false };
  // A list someone continued on its last day stops first; its calls settle, then it goes.
  await db.execute(sql`
    UPDATE check_lists SET status = 'stopped', stop_reason = 'took_too_long', finished_at = now()
    WHERE status = 'running' AND expires_at <= now()
  `);
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const n = await purgeBatch(db, total);
    if (n < LISTS_PER_BATCH) return total;
  }
  total.hitCap = true;
  return total;
}

async function purgeBatch(db: Db, total: PurgeSummary): Promise<number> {
  return db.transaction(async (tx) => {
    const [lock] = rowsOf<{ acquired: boolean }>(await tx.execute(sql`SELECT pg_try_advisory_xact_lock(${PURGE_LOCK}) AS acquired`));
    if (!lock?.acquired) return 0;
    const due = rowsOf<{ id: string }>(await tx.execute(sql`
      SELECT l.id FROM check_lists l
      WHERE l.expires_at <= now() AND l.status <> 'running'
        AND NOT EXISTS (SELECT 1 FROM check_list_items i WHERE i.list_id = l.id AND i.state = 'running')
      ORDER BY l.expires_at
      LIMIT ${LISTS_PER_BATCH}
      FOR UPDATE OF l SKIP LOCKED
    `)).map((r) => r.id);
    if (due.length === 0) return 0;
    const lists = sql.join(due.map((id) => sql`${id}::uuid`), sql`, `);

    await tx.execute(sql`UPDATE check_lists SET content = NULL, column_name = NULL, deleted_at = COALESCE(deleted_at, now()) WHERE id IN (${lists})`);
    await tx.execute(sql`UPDATE check_list_items SET value = NULL, cells = NULL, error = NULL WHERE list_id IN (${lists})`);

    const cleared = rowsOf(await tx.execute(sql`
      UPDATE transactions SET ${CUSTOMER_CONTENT_CLEAR_SQL}, redacted_at = now(), deletion_reason = 'check_list_retention'
      WHERE id IN (SELECT i.transaction_id FROM check_list_items i WHERE i.list_id IN (${lists}) AND i.transaction_id IS NOT NULL)
        AND legal_hold = false AND redacted_at IS NULL AND deleted_at IS NULL
        AND status IN ('completed', 'failed')
        AND COALESCE(compliance_hash_state, '') NOT IN ('pending', 'deferred')
      RETURNING id
    `)).length;

    const gone = rowsOf(await tx.execute(sql`
      DELETE FROM check_lists l
      WHERE l.id IN (${lists}) AND NOT EXISTS (
        SELECT 1 FROM check_list_items i JOIN transactions t ON t.id = i.transaction_id
        WHERE i.list_id = l.id AND t.legal_hold = false AND t.redacted_at IS NULL AND t.deleted_at IS NULL
      )
      RETURNING l.id
    `)).length;
    await tx.execute(sql`UPDATE check_lists SET expires_at = now() + make_interval(mins => ${RETRY_MINUTES}) WHERE id IN (${lists})`);

    total.callsCleared += cleared;
    total.deleted += gone;
    total.waiting += due.length - gone;
    return due.length;
  });
}
