/**
 * Whose monitors the scheduler may touch (DEC-20261220-B layer 2).
 *
 * Fails closed: unless monitors are launched, a run is claimed and an alert is
 * sent only for the accounts listed in the switch (config.ts), and for nobody
 * when there is no valid list. A monitor a customer owns can exist while the
 * switch is not "true" (after a rollback from launch), and must then neither
 * be charged nor call the customer's webhook.
 *
 * Recovery of a run that already started (runner.ts recoverStaleRuns) is not
 * scoped: it never sends a call, it only records what the ledger says.
 */
import { sql, type SQL } from "drizzle-orm";
import { monitorInternalAccountIds, monitorsLaunched } from "./config.js";

/** An `AND …` clause on the column holding the monitor's owner; empty once launched. */
export function monitorOwnerScope(userIdColumn: SQL): SQL {
  if (monitorsLaunched()) return sql``;
  const ids = monitorInternalAccountIds();
  if (!ids.length) return sql`AND false`;
  return sql`AND ${userIdColumn} IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`;
}
