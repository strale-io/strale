/**
 * The start check: are the tools that should be loaded actually loaded?
 *
 * Until 2027-01-01 a start passed with any 200 tools loaded, so a hundred
 * could vanish while /health said "ok". This compares what this process loaded
 * with the tools the database has switched on, and with the last good start.
 *
 * What happens in each case:
 *  - everything on sale is loaded: start.
 *  - a few are missing (up to 2%, at least one): start and alert. Every paid
 *    path already answers "capability_unavailable" without charging when a tool
 *    has no executor.
 *  - a new build has lost more than 2%: refuse to start. It never listens, so
 *    Railway's healthcheck (/health/ready) fails and the previous deployment
 *    keeps serving.
 *
 * This check can itself cause an outage, because a refused start of the build
 * that is already live leaves nothing serving. So it refuses ONLY a commit that
 * has never had a good start, and only when it is worse than the last good
 * start. Everything else starts, with an alert: a restart or a Railway rollback
 * (the commit is known), no stored start, an empty database, a failed query.
 *
 * Switched-off tools don't count as missing: inactive or deactivated rows,
 * slugs in the DEACTIVATED map (whose database sync may have failed), and
 * deleted rows. When more than 2% of them are gone since the last stored start,
 * that is alerted and never refused: it may well be on purpose.
 */

import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb, type Database } from "../db/index.js";
import { getRegisteredCount, hasExecutor } from "../capabilities/index.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { alertOnce } from "./alert-once.js";
import { log, logError } from "./log.js";
import { deployCommitOrNull } from "./receipt/deploy-identity.js";
import { requiresDeployIdentity } from "./receipt/execution-receipt.js";
import { StartupFatalError } from "./startup-fatal.js";
import { withStartupDbRetry } from "./startup-db-retry.js";
import { isServableCapability } from "./x402-eligibility.js";

/** A new build may lose this share of its tools and still start. */
export const MAX_LOSS_SHARE = 0.02;
const RECORD_RETRY_MS = 60_000;
const ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const NAMES_SHOWN = 20;

export interface ToolRow {
  slug: string;
  is_active: boolean;
  visible: boolean;
  lifecycle_state: string;
}

export interface GoodStart {
  commit_sha: string;
  loaded: number;
  /** Switched on at that start, loaded or not. */
  active: number;
  missing_on_sale: number;
  missing_active: number;
}

export interface ToolCounts {
  loaded: number;
  /** Switched on in the database, on sale or not. */
  active: number;
  onSale: number;
  /** On sale with no executor: a buyer's call is refused. */
  missingOnSale: string[];
  /** Switched on with no executor, the ones on sale included. */
  missingActive: string[];
}

export interface ToolCheckResult {
  action: "pass" | "alert" | "block";
  reason:
    | "all-loaded"
    | "database-has-no-tools"
    | "few-missing"
    | "hidden-missing"
    | "many-switched-off"
    | "large-loss-new-build"
    | "large-loss-known-build"
    | "large-loss-no-baseline"
    | "large-loss-not-worse-than-before";
  allowance: number;
  /** How many fewer tools are switched on than at the last start. 0 when within the allowance. */
  switchedOff: number;
}

/** Each row is looked at once, so the cost grows with the number of tools and nothing else. */
export function countTools(
  rows: readonly ToolRow[],
  loaded: number,
  isLoaded: (slug: string) => boolean,
  switchedOff: { has(slug: string): boolean },
): ToolCounts {
  const counts: ToolCounts = { loaded, active: 0, onSale: 0, missingOnSale: [], missingActive: [] };
  for (const row of rows) {
    if (!row.is_active || row.lifecycle_state === "deactivated" || switchedOff.has(row.slug)) continue;
    const onSale = isServableCapability({
      isActive: row.is_active,
      visible: row.visible,
      lifecycleState: row.lifecycle_state,
    });
    counts.active++;
    if (onSale) counts.onSale++;
    if (isLoaded(row.slug)) continue;
    counts.missingActive.push(row.slug);
    if (onSale) counts.missingOnSale.push(row.slug);
  }
  return counts;
}

export function decideToolCheck(
  counts: ToolCounts,
  last: GoodStart | null,
  /** A production commit with no good start behind it. False when that cannot be told. */
  isNewBuild: boolean,
): ToolCheckResult {
  const allowance = Math.max(1, Math.floor(counts.active * MAX_LOSS_SHARE));
  const fewer = last && counts.active > 0 ? last.active - counts.active : 0;
  const switchedOff = fewer > allowance ? fewer : 0;
  const result = (action: ToolCheckResult["action"], reason: ToolCheckResult["reason"]) => ({ action, reason, allowance, switchedOff });
  if (counts.active === 0) return result("alert", "database-has-no-tools");

  const onSale = counts.missingOnSale.length;
  const active = counts.missingActive.length;
  // Two limits. Tools on sale: the whole gap counts, so several small losses in
  // a row cannot add up unseen. All switched-on tools (hidden ones included):
  // only the fall since the last good start counts, because a hidden tool may
  // have waited for its code since long before.
  const tooManyOnSale = onSale > allowance;
  const fellTooFar = active - (last?.missing_active ?? 0) > allowance;
  if (!tooManyOnSale && !fellTooFar) {
    if (onSale > 0) return result("alert", "few-missing");
    if (switchedOff > 0) return result("alert", "many-switched-off");
    return result("pass", active > 0 ? "hidden-missing" : "all-loaded");
  }
  if (!last) return result("alert", "large-loss-no-baseline");
  if (!isNewBuild) return result("alert", "large-loss-known-build");
  // No worse than what is serving now: refusing it would protect nothing, and
  // could block the fix.
  if (!fellTooFar && onSale <= last.missing_on_sale) return result("alert", "large-loss-not-worse-than-before");
  return result("block", "large-loss-new-build");
}

async function readCounts(db: Database): Promise<ToolCounts> {
  const rows = (await db.execute(sql`
    SELECT slug, is_active, visible, lifecycle_state FROM capabilities WHERE is_active
  `)) as unknown as ToolRow[];
  return countTools(rows, getRegisteredCount(), hasExecutor, getDeactivatedCapabilities());
}

async function readLastGoodStart(db: Database, commit: string | null): Promise<{ last: GoodStart | null; known: boolean }> {
  const [last] = (await db.execute(sql`
    SELECT commit_sha, loaded, active, missing_on_sale, missing_active FROM startup_tool_counts
     ORDER BY last_good_at DESC LIMIT 1
  `)) as unknown as GoodStart[];
  if (!last || commit === null || last.commit_sha === commit) return { last: last ?? null, known: last?.commit_sha === commit };
  const own = (await db.execute(sql`
    SELECT 1 FROM startup_tool_counts WHERE commit_sha = ${commit}
  `)) as unknown as unknown[];
  return { last, known: own.length > 0 };
}

function names(slugs: readonly string[]): string {
  const more = slugs.length - NAMES_SHOWN;
  return slugs.slice(0, NAMES_SHOWN).join(", ") + (more > 0 ? ` and ${more} more` : "");
}

/** The commit this process serves, or null outside production, where starts are never refused. */
function productionCommit(): string | null {
  return requiresDeployIdentity() ? deployCommitOrNull() : null;
}

export interface StartupToolCheck {
  commit: string | null;
  /** Null when the check could not read the database; the start goes ahead. */
  counts: ToolCounts | null;
  result: ToolCheckResult | null;
}

/**
 * Runs before the server listens and after the startup migrations, which may
 * switch tools off. Throws only to refuse a new build with a large loss.
 */
export async function runStartupToolCheck(
  opts: { startedAt?: number; db?: Database; commit?: string | null } = {},
): Promise<StartupToolCheck> {
  const commit = opts.commit === undefined ? productionCommit() : opts.commit;
  let counts: ToolCounts;
  let last: GoodStart | null;
  let known: boolean;
  const began = performance.now();
  try {
    ({ counts, last, known } = await withStartupDbRetry(
      "startup-tool-check",
      async () => {
        const db = opts.db ?? getDb();
        return { counts: await readCounts(db), ...(await readLastGoodStart(db, commit)) };
      },
      { startedAt: opts.startedAt },
    ));
  } catch (err) {
    // A check that cannot run must not stop the service. Alerted after listen.
    logError("startup-tool-check-failed", err, {});
    return { commit, counts: null, result: null };
  }

  const result = decideToolCheck(counts, last, commit !== null && !known);
  logResult(counts, last, result, Math.round(performance.now() - began));

  if (result.action === "block") {
    throw new StartupFatalError(
      `${counts.missingActive.length} of ${counts.active} switched-on tools did not load in this new build ` +
        `(${counts.missingOnSale.length} of them on sale; at most ${result.allowance} may be missing): ${names(counts.missingActive)}`,
      `A new version of the API refused to start because too many tools are missing from it. ` +
        `The previous version should still be serving: check /health. Restarting this one won't help.\n\n` +
        `The way out depends on why the tools are missing:\n` +
        `- Lost by mistake: fix the code and deploy again (look for "auto-register-" errors in the deploy log).\n` +
        `- Removed on purpose: switch them off too. In auto-register.ts, add them to DEACTIVATED, then deploy. Redeploying an old version does not help here.\n` +
        `- You want to undo a release that added tools: in Railway, redeploy the version from before that release. It is let through, and its start becomes the one new versions are compared with. Then deploy the revert.\n` +
        `- Tools without code were switched on in the database after the live version started: in Railway, redeploy the version that is live now. Its start is then stored with those tools missing, and the new version can be deployed.\n\n` +
        `To redeploy: Railway dashboard -> Deployments -> the version -> Redeploy. If nothing is serving, do that first with the last one that worked.`,
    );
  }
  return { commit, counts, result };
}

function logResult(counts: ToolCounts, last: GoodStart | null, result: ToolCheckResult, checkMs: number): void {
  const fields = {
    label: "startup-tool-check",
    action: result.action,
    reason: result.reason,
    loaded: counts.loaded,
    loaded_at_last_good_start: last?.loaded ?? null,
    active: counts.active,
    active_at_last_good_start: last?.active ?? null,
    on_sale: counts.onSale,
    missing_on_sale: counts.missingOnSale.length,
    missing_active: counts.missingActive.length,
    missing_slugs: counts.missingActive.slice(0, NAMES_SHOWN),
    allowance: result.allowance,
    check_ms: checkMs,
  };
  if (result.action !== "pass") log.error(fields, "startup-tool-check");
  // Hidden tools lost since the last start: no buyer meets them, so a line is enough.
  else if (counts.missingActive.length > (last?.missing_active ?? 0)) log.warn(fields, "startup-tool-check");
  else log.info(fields, "startup-tool-check");
}

/**
 * Runs once the server listens: tells a session what is missing, and stores
 * this start as good. Neither can fail the process. Storing is tried until it
 * succeeds, because a live build without a row looks like a new one.
 */
export async function reportAndRecordToolCheck(
  check: StartupToolCheck,
  opts: { db?: Database; retryMs?: number } = {},
): Promise<void> {
  await alertOnToolCheck(check, opts.db);
  if (check.commit !== null) await recordGoodStart(check.commit, check.counts, opts);
}

async function recordGoodStart(
  commit: string,
  known: ToolCounts | null,
  opts: { db?: Database; retryMs?: number },
): Promise<void> {
  let counts = known;
  try {
    const db = opts.db ?? getDb();
    counts ??= await checkLate(commit, db);
    await db.execute(sql`
      INSERT INTO startup_tool_counts (commit_sha, loaded, active, missing_on_sale, missing_active)
      VALUES (${commit}, ${counts.loaded}, ${counts.active}, ${counts.missingOnSale.length}, ${counts.missingActive.length})
      ON CONFLICT (commit_sha) DO UPDATE SET
        loaded = EXCLUDED.loaded,
        active = EXCLUDED.active,
        missing_on_sale = EXCLUDED.missing_on_sale,
        missing_active = EXCLUDED.missing_active,
        last_good_at = now()
    `);
    log.info({ label: "startup-tool-check-recorded", loaded: counts.loaded }, "startup-tool-check-recorded");
  } catch (err) {
    logError("startup-tool-check-record-failed", err, {});
    setTimeout(() => void recordGoodStart(commit, counts, opts), opts.retryMs ?? RECORD_RETRY_MS).unref();
  }
}

/** The check that could not read the database before listening, done now. It can only alert: this build is serving. */
async function checkLate(commit: string, db: Database): Promise<ToolCounts> {
  const began = performance.now();
  const counts = await readCounts(db);
  const { last } = await readLastGoodStart(db, commit);
  const result = decideToolCheck(counts, last, false);
  logResult(counts, last, result, Math.round(performance.now() - began));
  await alertOnToolCheck({ commit, counts, result }, db);
  return counts;
}

async function alertOnToolCheck({ counts, result }: StartupToolCheck, db?: Database): Promise<void> {
  const alerts = [];
  if (!result || (result.action === "alert" && result.reason !== "many-switched-off")) alerts.push(describeAlert(counts, result));
  if (counts && result?.switchedOff) alerts.push(describeSwitchedOff(counts, result));
  for (const alert of alerts) {
    // Keyed on what is missing: a restart does not repeat it, another lost tool does.
    const key = createHash("sha256").update(alert.identity).digest("hex").slice(0, 16);
    try {
      await alertOnce(`startup-tool-check:${key}`, ALERT_COOLDOWN_MS, { ...alert.message, db });
    } catch (err) {
      logError("startup-tool-check-alert-failed", err, {});
    }
  }
}

function describeSwitchedOff(counts: ToolCounts, { switchedOff }: ToolCheckResult) {
  return {
    identity: `switched-off:${counts.active + switchedOff}:${counts.active}`,
    message: {
      subject: `${switchedOff} fewer tools are switched on than at the last start`,
      severity: "warning" as const,
      body: `${counts.active} tools are switched on now, against ${counts.active + switchedOff} at the last start. The API is running, and the others cannot be bought.\n\n` +
        `If that was on purpose, there is nothing to do: the new number is stored and this is not sent again. ` +
        `If not, look at DEACTIVATED in auto-register.ts and at the latest startup migrations.`,
    },
  };
}

function describeAlert(counts: ToolCounts | null, result: ToolCheckResult | null) {
  if (!counts || !result) {
    return {
      identity: "not-run",
      message: {
        subject: "The API started without checking that its tools loaded",
        severity: "warning" as const,
        body: `The start check could not read the database, so it did not compare the loaded tools with the ones on sale. ` +
          `The API is running. Look for "startup-tool-check-failed" in the log.`,
      },
    };
  }
  if (result.reason === "database-has-no-tools") {
    return {
      identity: result.reason,
      message: {
        subject: "The API started, but the database has no tools switched on",
        severity: "critical" as const,
        body: `${counts.loaded} tools are loaded and none is switched on in the capabilities table, so nothing can be sold. Check the database.`,
      },
    };
  }
  const large = result.reason !== "few-missing";
  const onSale = counts.missingOnSale.length;
  const hidden = counts.missingActive.length - onSale;
  return {
    identity: [...counts.missingActive].sort().join(","),
    message: {
      subject: onSale > 0
        ? `${onSale} ${onSale === 1 ? "tool" : "tools"} on sale did not load at startup`
        : `${hidden} hidden ${hidden === 1 ? "tool" : "tools"} did not load at startup`,
      severity: large ? ("critical" as const) : ("warning" as const),
      body: `The API is running and everything else works. Calls to these tools are refused and not charged.\n\n` +
        `Missing: ${names([...counts.missingOnSale, ...counts.missingActive.filter((s) => !counts.missingOnSale.includes(s))])}\n\n` +
        (large ? `This is more than the ${result.allowance} that may be missing. It was let through (${result.reason}), because refusing it could have left nothing serving.\n\n` : "") +
        `Look for "auto-register-" errors in the log. If a tool was removed on purpose, add it to DEACTIVATED in auto-register.ts.`,
    },
  };
}
