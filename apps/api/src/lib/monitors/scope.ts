/**
 * Whose monitors the scheduler may touch (DEC-20261220-B layer 2).
 *
 * Fails closed: unless monitors are launched, a run is claimed and an alert is
 * sent only for Strale's own accounts, by the repository's one definition of
 * an internal account (lib/internal-accounts.ts). A monitor a customer owns
 * can exist while the switch is not "true" (after a rollback from launch), and
 * must then neither be charged nor call the customer's webhook.
 *
 * Recovery of a run that already started (runner.ts recoverStaleRuns) is not
 * scoped: it never sends a call, it only records what the ledger says.
 */
import { sql, type SQL } from "drizzle-orm";
import { internalAccountEmailExclusionSql } from "../internal-accounts.js";
import { monitorsLaunched } from "./config.js";

/** An `AND …` clause on the column holding the monitor's owner; empty once launched. */
export function monitorOwnerScope(userIdColumn: SQL): SQL {
  if (monitorsLaunched()) return sql``;
  // internalAccountEmailExclusionSql MATCHES internal addresses (its name is
  // from the callers that wrap it in NOT).
  return sql`AND ${userIdColumn} IN (SELECT id FROM users WHERE (${internalAccountEmailExclusionSql()}))`;
}
