/**
 * PATCH /v1/monitors/:id — change a monitor's cap, interval, webhook or name.
 *
 * What a change means for money, and why:
 *
 *  - The agreed price per run (`max_price_cents`) is not a field here and is
 *    never written: a monitor whose tool got dearer still pauses with
 *    `price_changed` instead of paying more.
 *  - The cap may be lowered below what is already billed this month. Nothing
 *    is refunded; the next due run is skipped and pauses the monitor
 *    (`monthly_cap_reached`), so no further run starts. A run already sent
 *    when the change lands still finishes, and is billed if it succeeds.
 *  - The status is not changed: raising the cap of a paused monitor does not
 *    resume it, that is POST /v1/monitors/:id/resume.
 *  - A new interval counts from the last run, never sooner than now. A run in
 *    flight has already moved `last_run_at` to its claim, so the next slot is a
 *    full interval after it and the change cannot start a second run beside it.
 *    A monitor that has not run yet keeps its first slot. Sending the interval
 *    it already has changes nothing.
 *  - Clearing the webhook cancels alerts not yet sent, as delete does. A new
 *    webhook receives them instead of the old one.
 *
 * One UPDATE, guarded on `status <> 'deleted'`: a delete (or an account
 * closure) that lands first wins, and nothing, a webhook URL included, is
 * written back to a deleted monitor.
 */
import { and, eq, ne, sql, type SQL } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { monitors } from "../../db/schema.js";

type Db = ReturnType<typeof getDb>;
export type MonitorRow = typeof monitors.$inferSelect;

export interface MonitorPatch {
  monthlyCapCents?: number;
  intervalSeconds?: number;
  webhookUrl?: string | null;
  name?: string | null;
}

/** `ownedBy` is the caller's scope. Null when no live monitor of the caller's has this id. */
export async function updateMonitor(
  id: string,
  ownedBy: SQL | undefined,
  patch: MonitorPatch,
  db: Db = getDb(),
): Promise<MonitorRow | null> {
  const interval = patch.intervalSeconds;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(monitors)
      .set({
        ...(patch.monthlyCapCents !== undefined ? { monthlyCapCents: patch.monthlyCapCents } : {}),
        ...(patch.webhookUrl !== undefined ? { webhookUrl: patch.webhookUrl } : {}),
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(interval !== undefined
          ? {
              intervalSeconds: interval,
              // Right-hand sides read the row as it was before this UPDATE.
              nextRunAt: sql`CASE
                WHEN ${monitors.intervalSeconds} = ${interval} OR ${monitors.lastRunAt} IS NULL THEN ${monitors.nextRunAt}
                ELSE greatest(now(), ${monitors.lastRunAt} + make_interval(secs => ${interval}))
              END` as unknown as Date,
            }
          : {}),
        updatedAt: sql`now()` as unknown as Date,
      })
      .where(and(eq(monitors.id, id), ownedBy, ne(monitors.status, "deleted")))
      .returning();
    if (!row) return null;
    if (patch.webhookUrl === null) {
      await tx.execute(sql`
        UPDATE monitor_runs SET alert_state = 'cancelled', alert_next_attempt_at = NULL
        WHERE monitor_id = ${id} AND alert_state = 'pending'
      `);
    }
    return row;
  });
}
