/**
 * Deletes checked lists: LIST_KEEP_DAYS after upload, LIST_QUOTE_KEEP_HOURS
 * after a price that was never accepted, or as soon as the buyer asks.
 *
 * The list's own data, its file and its rows, goes on the first pass, whatever
 * the list or its calls are doing and whatever the launch switch says. A call
 * still on its way then finds nothing to write its answer to (runner.ts
 * `settle`).
 *
 * The same data also stands on the calls' transactions, as input and output.
 * They are found by the key each call is billed under, so one that finished
 * after the list lost track of it is found too. They keep what every redacted
 * call keeps (which tool, when, what it cost, its hashes), so the charge can
 * still be traced. That content is part of a call's integrity hash, which a
 * worker adds within about a minute, so it is cleared once that is done, or
 * after BACKSTOP_HOURS in any state. Until then the list's empty shell waits.
 *
 * A list uploaded with an Idempotency-Key leaves a row without content for
 * LIST_KEY_DAYS, so a late repeat of that upload is refused and not charged.
 *
 * Bounded per tick (DEC-20260504-B): at most LISTS_PER_BATCH lists, so at most
 * LISTS_PER_BATCH × LIST_MAX_ROWS rows, in one transaction, MAX_BATCHES times.
 * The tables are new and start empty, so there is no backlog.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { CUSTOMER_CONTENT_CLEAR_SQL } from "../customer-content.js";
import { LIST_KEY_DAYS } from "./config.js";
import { callKeySql, rowsOf } from "./runner.js";

type Db = ReturnType<typeof getDb>;

export const LISTS_PER_BATCH = 5;
export const MAX_BATCHES = 10;
const PURGE_LOCK = 20270102;
/** When a shell still waits for a call's hash, it is looked at again this much later. */
const RETRY_MINUTES = 10;
/** A hash or a call that is not finished by then never will be: its content goes all the same. */
export const BACKSTOP_HOURS = 24;
/** A call that started less than this ago may still record a transaction. */
const LATE_CALL_MINUTES = 15;

export interface PurgeSummary {
  deleted: number;
  waiting: number;
  callsCleared: number;
  /** True when it stopped at the cap with lists possibly left. */
  hitCap: boolean;
}

export async function purgeExpiredLists(db: Db = getDb()): Promise<PurgeSummary> {
  const total: PurgeSummary = { deleted: 0, waiting: 0, callsCleared: 0, hitCap: false };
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
      SELECT id FROM check_lists WHERE expires_at <= now()
      ORDER BY expires_at LIMIT ${LISTS_PER_BATCH} FOR UPDATE SKIP LOCKED
    `)).map((row) => row.id);
    if (due.length === 0) return 0;
    const lists = sql.join(due.map((id) => sql`${id}::uuid`), sql`, `);

    await tx.execute(sql`
      UPDATE check_lists SET content = NULL, column_name = NULL, request_hash = NULL, deleted_at = COALESCE(deleted_at, now()),
             status = CASE WHEN status = 'running' THEN 'stopped' ELSE status END
      WHERE id IN (${lists})`);
    await tx.execute(sql`UPDATE check_list_items SET value = NULL, site = NULL, cells = NULL, error = NULL WHERE list_id IN (${lists})`);

    const calls = sql`(SELECT DISTINCT i.list_id, l.user_id, l.deleted_at, ${callKeySql("i")} AS key
                       FROM check_list_items i JOIN check_lists l ON l.id = i.list_id WHERE i.list_id IN (${lists}) AND i.claimed_at IS NOT NULL)`;
    const cleared = rowsOf(await tx.execute(sql`
      UPDATE transactions t SET ${CUSTOMER_CONTENT_CLEAR_SQL}, redacted_at = now(), deletion_reason = 'check_list_retention'
      FROM ${calls} c
      WHERE t.user_id = c.user_id AND t.idempotency_key = c.key
        AND t.legal_hold = false AND t.redacted_at IS NULL AND t.deleted_at IS NULL
        AND ((t.status IN ('completed', 'failed') AND COALESCE(t.compliance_hash_state, '') NOT IN ('pending', 'deferred'))
             OR c.deleted_at < now() - make_interval(hours => ${BACKSTOP_HOURS}))
      RETURNING t.id
    `)).length;

    const waiting = sql`
      EXISTS (SELECT 1 FROM ${calls} c JOIN transactions t ON t.user_id = c.user_id AND t.idempotency_key = c.key
              WHERE c.list_id = l.id AND t.legal_hold = false AND t.redacted_at IS NULL AND t.deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM check_list_items i WHERE i.list_id = l.id AND i.state IN ('running', 'queued')
                 AND i.claimed_at > now() - make_interval(mins => ${LATE_CALL_MINUTES}))`;
    const ready = rowsOf<{ id: string }>(await tx.execute(sql`SELECT l.id FROM check_lists l WHERE l.id IN (${lists}) AND NOT (${waiting})`)).map((row) => row.id);
    if (ready.length) {
      const done = sql.join(ready.map((id) => sql`${id}::uuid`), sql`, `);
      const keyUntil = sql`created_at + make_interval(days => ${LIST_KEY_DAYS})`;
      await tx.execute(sql`DELETE FROM check_lists WHERE id IN (${done}) AND (idempotency_hash IS NULL OR ${keyUntil} <= now())`);
      await tx.execute(sql`DELETE FROM check_list_items WHERE list_id IN (${done})`);
      await tx.execute(sql`UPDATE check_lists SET expires_at = ${keyUntil} WHERE id IN (${done})`);
    }
    const gone = ready.length;
    await tx.execute(sql`UPDATE check_lists SET expires_at = now() + make_interval(mins => ${RETRY_MINUTES}) WHERE id IN (${lists}) AND expires_at <= now()`);

    total.callsCleared += cleared;
    total.deleted += gone;
    total.waiting += due.length - gone;
    return due.length;
  });
}
