/** Delete a monitor: what DELETE /v1/monitors/:id does, for any caller already in a transaction. */
import { sql } from "drizzle-orm";
import type { getDb } from "../../db/index.js";

type Tx = Pick<ReturnType<typeof getDb>, "execute">;

export async function deleteMonitor(tx: Tx, monitorId: string): Promise<void> {
  // The monitor's content (its input, name, the watched values) goes with it,
  // as when the account is closed (lib/account-closure.ts).
  await tx.execute(sql`
    UPDATE monitors SET status = 'deleted', deleted_at = now(), updated_at = now(),
      inputs = NULL, name = NULL, last_snapshot = NULL, webhook_url = NULL
    WHERE id = ${monitorId}
  `);
  await tx.execute(sql`
    UPDATE monitor_runs SET alert_state = 'cancelled', alert_next_attempt_at = NULL
    WHERE monitor_id = ${monitorId} AND alert_state = 'pending'
  `);
}
