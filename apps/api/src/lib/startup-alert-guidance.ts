/**
 * Operator guidance for the "API failed to start" alert (index.ts fatal catch).
 * Pure so the three diagnoses can be tested.
 *
 * 2026-12-21: six back-to-back deploys left an old container holding table
 * locks; block 0067 hit 55P03 after the shared retry budget in
 * startup-migration-block.ts was spent. The alert called it a broken deploy
 * and said to roll back. Railway's restart cleared it unaided.
 */

import { pgErrorCode } from "./db-error.js";
import { StartupFatalError } from "./startup-fatal.js";
import { isTransientDbConnectError } from "./startup-db-retry.js";

export type StartupFailureKind = "fatal-guidance" | "transient-connect" | "lock-contention" | "other";

/** 55P03 lock_not_available, 40P01 deadlock_detected (also unwraps DrizzleQueryError). */
export function isLockContentionError(err: unknown): boolean {
  const code = pgErrorCode(err);
  return code === "55P03" || code === "40P01";
}

export function classifyStartupFailure(err: unknown): StartupFailureKind {
  if (err instanceof StartupFatalError) return "fatal-guidance";
  if (isTransientDbConnectError(err)) return "transient-connect";
  if (isLockContentionError(err)) return "lock-contention";
  return "other";
}

export function startupAlertGuidance(err: unknown): string {
  switch (classifyStartupFailure(err)) {
    case "fatal-guidance":
      return (err as StartupFatalError).operatorGuidance;
    case "transient-connect":
      return (
        `This looks like TRANSIENT DB CONNECTIVITY (retry budget exhausted, DB likely still ` +
        `degraded). Check Postgres in the Railway dashboard (project: Strale). ` +
        `Once the DB is healthy, if the service shows CRASHED, run: railway redeploy --service strale`
      );
    case "lock-contention":
      return (
        `This looks like LOCK CONTENTION, not a broken deploy: usually overlapping deploys, ` +
        `where an older instance still holds a table lock while the new one runs its startup ` +
        `migrations. Railway's restart normally clears it, so do NOT roll back unless this ` +
        `alert repeats after the deploys have settled. Next step: check /health and the ` +
        `Railway deploy list (project: Strale) to see whether the service came up healthy. ` +
        `If it is CRASHED once deploys have settled, run: railway redeploy --service strale`
      );
    default:
      return (
        `This does NOT look like a transient DB issue. Likely causes: a broken deploy ` +
        `(bad migration, missing env var, or a code/import error). What to do: ` +
        `1) Open Railway deploy logs for the strale service. ` +
        `2) If this started right after a deploy, roll back: Railway dashboard -> ` +
        `Deployments -> previous working deploy -> Redeploy. ` +
        `3) If nothing was deployed recently, keep this email — the error diagnostics below ` +
        `is what a debugging session needs.`
      );
  }
}
