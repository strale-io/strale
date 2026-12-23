/**
 * The one-week trial of paid monitors on Strale's own account, approved by
 * Petter on 2026-12-23: strale.io only, at most EUR 5, nothing published.
 * Temporary: delete this file, routes/internal-monitors-trial.ts, the workflow
 * and its script when the trial has been judged. Design:
 * docs/strategy/2026-12-22-paid-monitors-design.md, "The one-week trial".
 *
 * Everything the trial does is fixed here; a caller can only start it, stop it
 * or read its counts (routes/internal-monitors-trial.ts).
 *
 * One API key IS the trial. Its lifetime cap (maxSpendTotalCents) is the hard
 * EUR 5 limit over all the monitors, enforced under the wallet lock like any
 * key's cap (lib/api-keys.ts keyCapError); the monitors' own monthly caps are
 * not enough, because they reset on 1 January. The key's plaintext is thrown
 * away, so nothing but the scheduler can spend under it. There is only ever
 * one such key: once it is revoked the trial is over and `start` refuses, so
 * EUR 5 is the most this can cost however often the workflow is run.
 *
 * Keys have no expiry, so the scheduler ends the trial itself: 7 days after
 * the first run, or 14 days after the start if nothing ever ran, checked
 * before each tick claims anything (jobs/paid-monitors.ts). Runs need the
 * switch to list the account; without it nothing runs and nothing is spent.
 *
 * Nothing returned to a caller carries an id, an address or a balance: the
 * workflow's output is public. The account id goes to the server log only.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { apiKeys, users } from "../../db/schema.js";
import { keySpending } from "../api-keys.js";
import { generateApiKey, getKeyPrefix, hashApiKey } from "../auth.js";
import { MONITORS_TRIAL_ACCOUNT_EMAIL } from "../internal-accounts.js";
import { log, logError } from "../log.js";
import { lockWalletForUser } from "../wallet-service.js";
import { monitorInternalAccountIds, monitorsLaunched } from "./config.js";
import { createMonitor } from "./create.js";
import { deleteMonitor } from "./delete.js";

type Db = ReturnType<typeof getDb>;

export const TRIAL_KEY_LABEL = "monitors-trial-2026-12";
export const TRIAL_TOTAL_CAP_CENTS = 500;
export const TRIAL_DAYS = 7;
/** A start nobody follows up with the switch ends unused after this long. */
export const TRIAL_UNUSED_DAYS = 14;
/** POST /v1/api-keys allows this many active keys per account; so does this. */
const MAX_ACTIVE_KEYS = 25;

const API = "https://api.strale.io";
export const TRIAL_PATH = "/v1/internal/monitors-trial";
const SITE = "https://strale.io";
const HOUR = 3_600;
const DAY = 24 * HOUR;

/** The tool that watches our own on/off address; its finished runs flip it. */
const FLIP_TOOL = "url-health-check";

/**
 * Tool prices are read from the catalogue at creation. At today's prices the
 * most runs a week can hold (169 hourly, 8 daily) cost 338 + 24 + 40 + 24 + 40
 * and the capped one 12: 478 cents. Each cap covers its own week in one month.
 */
export const TRIAL_MONITORS = [
  { capability_slug: "uptime-check", inputs: { url: SITE }, interval_seconds: HOUR, monthly_cap_cents: 340 },
  { capability_slug: "ssl-check", inputs: { domain: "strale.io" }, interval_seconds: DAY, monthly_cap_cents: 24 },
  { capability_slug: "header-security-check", inputs: { url: SITE }, interval_seconds: DAY, monthly_cap_cents: 40 },
  { capability_slug: "tech-stack-detect", inputs: { url: SITE }, interval_seconds: DAY, monthly_cap_cents: 24 },
  { capability_slug: "whois-lookup", inputs: { domain: "strale.io" }, interval_seconds: DAY, monthly_cap_cents: 40 },
  // Four runs, a change on three of them, then the cap: proves the "changed"
  // alert, the cap and the "paused" alert in about four hours.
  { capability_slug: FLIP_TOOL, inputs: { url: `${API}${TRIAL_PATH}/flip` }, interval_seconds: HOUR, monthly_cap_cents: 12 },
] as const;

function rowsOf<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : (result as { rows?: T[] })?.rows ?? []) as T[];
}

// ─── What state the trial is in ────────────────────────────────────────────

interface Trial {
  userId: string;
  keyId: string;
  revoked: boolean;
  /** Past its end by the database clock, whether or not a tick has ended it yet. */
  over: boolean;
  /** Null until the first run: the 7 days have not begun. */
  firstRunAt: string | null;
  endsAt: string;
  revokedAt: string | null;
}

const ISO = 'YYYY-MM-DD"T"HH24:MI:SS"Z"';

async function findTrial(db: Pick<Db, "execute">): Promise<Trial | null> {
  const [t] = rowsOf<{
    user_id: string; key_id: string; over: boolean; first_run_at: string | null; ends_at: string; revoked_at: string | null;
  }>(await db.execute(sql`
    SELECT t.user_id, t.key_id, now() >= t.ends_at AS over,
           to_char(t.first_run_at AT TIME ZONE 'UTC', ${ISO}) AS first_run_at,
           to_char(t.ends_at AT TIME ZONE 'UTC', ${ISO}) AS ends_at,
           to_char(t.revoked_at AT TIME ZONE 'UTC', ${ISO}) AS revoked_at
    FROM (
      SELECT k.user_id, k.id AS key_id, k.revoked_at, f.first_run_at,
             COALESCE(f.first_run_at + make_interval(days => ${TRIAL_DAYS}),
                      k.created_at + make_interval(days => ${TRIAL_UNUSED_DAYS})) AS ends_at
      FROM api_keys k
      JOIN users u ON u.id = k.user_id AND u.email = ${MONITORS_TRIAL_ACCOUNT_EMAIL}
      LEFT JOIN LATERAL (
        SELECT MIN(r.created_at) AS first_run_at
        FROM monitor_runs r JOIN monitors m ON m.id = r.monitor_id
        WHERE m.api_key_id = k.id
      ) f ON true
      WHERE k.label = ${TRIAL_KEY_LABEL}
      ORDER BY k.created_at
      LIMIT 1
    ) t
  `));
  if (!t) return null;
  return {
    userId: t.user_id, keyId: t.key_id, revoked: t.revoked_at !== null, over: t.over,
    firstRunAt: t.first_run_at, endsAt: t.ends_at, revokedAt: t.revoked_at,
  };
}

// ─── Start ──────────────────────────────────────────────────────────────────

export type TrialRefusal =
  | "account_missing"
  | "account_closed"
  | "balance_too_low"
  | "too_many_keys"
  | "trial_ended";

export interface StartResult {
  created: string[];
  already_there: string[];
  /** Tool and the reason code only: an upstream message could hold anything. */
  not_created: Array<{ tool: string; reason: string }>;
}

/** Idempotent: a second start creates only what the first one could not. */
export async function startTrial(db: Db = getDb()): Promise<{ refused: TrialRefusal } | StartResult> {
  const key = await db.transaction(async (tx): Promise<{ refused: TrialRefusal } | { userId: string; keyId: string }> => {
    const [account] = await tx
      .select({ id: users.id, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.email, MONITORS_TRIAL_ACCOUNT_EMAIL))
      .limit(1);
    if (!account) return { refused: "account_missing" };
    // Serialises starts, and is the lock every key and wallet write takes.
    const wallet = await lockWalletForUser(tx, account.id);
    if (!wallet) return { refused: "account_missing" };
    const [open] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, account.id), isNull(users.deletedAt)));
    if (!open) return { refused: "account_closed" };

    const existing = await findTrial(tx);
    if (existing) {
      if (existing.revoked || existing.over) return { refused: "trial_ended" };
      return { userId: existing.userId, keyId: existing.keyId };
    }
    // What the account can spend now, open holds taken off.
    if (wallet.balanceCents < TRIAL_TOTAL_CAP_CENTS) return { refused: "balance_too_low" };
    const active = await tx.select({ id: apiKeys.id }).from(apiKeys)
      .where(and(eq(apiKeys.userId, account.id), isNull(apiKeys.revokedAt))).limit(MAX_ACTIVE_KEYS);
    if (active.length >= MAX_ACTIVE_KEYS) return { refused: "too_many_keys" };
    // Only the hash is kept. Nobody ever sees or needs the key itself: the
    // scheduler runs as the key's id.
    const plaintext = generateApiKey();
    const [created] = await tx.insert(apiKeys).values({
      userId: account.id,
      apiKeyHash: hashApiKey(plaintext),
      keyPrefix: getKeyPrefix(plaintext),
      label: TRIAL_KEY_LABEL,
      maxSpendTotalCents: TRIAL_TOTAL_CAP_CENTS,
    }).returning({ id: apiKeys.id });
    return { userId: account.id, keyId: created!.id };
  });
  if ("refused" in key) return key;
  resetTrialCache();

  const [user] = await db.select().from(users).where(eq(users.id, key.userId)).limit(1);
  const have = new Set(rowsOf<{ capability_slug: string }>(await db.execute(sql`
    SELECT capability_slug FROM monitors WHERE api_key_id = ${key.keyId}
  `)).map((m) => m.capability_slug));
  const result: StartResult = { created: [], already_there: [], not_created: [] };
  for (const m of TRIAL_MONITORS) {
    if (have.has(m.capability_slug)) {
      result.already_there.push(m.capability_slug);
      continue;
    }
    const made = await createMonitor(user!, key.keyId, {
      ...m, name: "Monitors trial", webhook_url: `${API}${TRIAL_PATH}/webhook`,
    }, { oncePerKeyAndTool: true });
    if (made.ok) {
      result.created.push(m.capability_slug);
    } else {
      const details = made.error.details as { reason?: unknown } | undefined;
      const reason = typeof details?.reason === "string" ? details.reason : made.error.error_code;
      result.not_created.push({ tool: m.capability_slug, reason });
      // The message is for the private log.
      log.warn({ label: "monitors-trial-not-created", tool: m.capability_slug, reason, detail: made.error.message }, "monitors-trial-not-created");
    }
  }
  // The one line to look for: the value STRALE_MONITORS_ENABLED needs.
  log.info(
    { label: "monitors-trial-account", account_id: key.userId, setting: `STRALE_MONITORS_ENABLED=internal:${key.userId}` },
    "monitors-trial-account",
  );
  return result;
}

// ─── End ────────────────────────────────────────────────────────────────────

/** Revoke the key and delete the monitors, together. False when there was nothing left to end. */
async function endTrial(db: Db, trial: Trial): Promise<boolean> {
  const ended = await db.transaction(async (tx) => {
    await lockWalletForUser(tx, trial.userId);
    const revoked = rowsOf<{ id: string }>(await tx.execute(sql`
      UPDATE api_keys SET revoked_at = now() WHERE id = ${trial.keyId} AND revoked_at IS NULL RETURNING id
    `));
    const live = rowsOf<{ id: string }>(await tx.execute(sql`
      SELECT id FROM monitors WHERE api_key_id = ${trial.keyId} AND user_id = ${trial.userId} AND status <> 'deleted' FOR UPDATE
    `));
    for (const m of live) await deleteMonitor(tx, m.id);
    return revoked.length > 0 || live.length > 0;
  });
  resetTrialCache();
  return ended;
}

/** Idempotent. False when no trial was ever started. */
export async function stopTrial(db: Db = getDb()): Promise<boolean> {
  const trial = await findTrial(db);
  if (!trial) return false;
  if (await endTrial(db, trial)) await logTrialSummary("stopped", db);
  return true;
}

/**
 * Before every tick claims anything: end the trial once its time is up. A
 * throw here fails the tick, so a trial that cannot be ended does not run on.
 * A revoked key with monitors left (someone revoked it by hand) is cleared too.
 */
export async function endTrialIfDue(db: Db = getDb()): Promise<boolean> {
  const trial = await findTrial(db);
  if (!trial || !(trial.over || trial.revoked)) return false;
  const ended = await endTrial(db, trial);
  if (ended) await logTrialSummary("ended", db);
  return ended;
}

// ─── The counts ─────────────────────────────────────────────────────────────

export interface TrialSummary {
  state: "not_started" | "waiting_for_first_run" | "running" | "ended";
  /** The switch, as this server read it, covers the trial's account. */
  switch_on: boolean;
  ends_at: string | null;
  slots_due: number;
  /** Slots that should have a run and have none. A slot counts five minutes after it is due. */
  slots_missing: number;
  runs: number;
  runs_in_progress: number;
  outcomes: Record<string, number>;
  /** Calls charged more than once, and charges no run accounts for. Both must be 0. */
  charged_twice: number;
  charges_without_run: number;
  /** What the runs say they cost, and what the wallet ledger says the key was charged. */
  billed_cents: number;
  debited_cents: number;
  cap_cents: number;
  alerts: Record<string, number>;
  /** Slots, runs and money agree. Read it when runs_in_progress is 0. */
  reconciles: boolean;
  monitors: Array<{
    tool: string; status: string; pause_reason: string | null;
    slots_due: number; slots_missing: number; runs: number; changes: number; billed_cents: number;
  }>;
}

const SLOT_GRACE_SECONDS = 300;

/** Read-only. Counts, tool names and the trial's own cents: no id, address or balance. */
export async function trialSummary(db: Db = getDb()): Promise<TrialSummary> {
  const trial = await findTrial(db);
  const summary: TrialSummary = {
    state: "not_started", switch_on: false, ends_at: null, slots_due: 0, slots_missing: 0, runs: 0, runs_in_progress: 0,
    outcomes: {}, charged_twice: 0, charges_without_run: 0, billed_cents: 0, debited_cents: 0,
    cap_cents: TRIAL_TOTAL_CAP_CENTS, alerts: {}, reconciles: true, monitors: [],
  };
  if (!trial) return summary;
  const ended = trial.revoked || trial.over;
  summary.state = ended ? "ended" : trial.firstRunAt ? "running" : "waiting_for_first_run";
  summary.switch_on = monitorsLaunched() || monitorInternalAccountIds().includes(trial.userId);
  summary.ends_at = trial.revokedAt ?? trial.endsAt;

  // The slots a monitor should have run: its first run's slot, then every slot
  // of the grid after that run was made (a monitor that waited for the switch
  // runs its old slot once and skips the ones it slept through), up to its
  // pause, its deletion or five minutes ago.
  summary.monitors = rowsOf<TrialSummary["monitors"][number]>(await db.execute(sql`
    SELECT m.capability_slug AS tool, m.status, m.pause_reason,
           COALESCE(s.due, 0)::int AS slots_due, COALESCE(s.missing, 0)::int AS slots_missing,
           COALESCE(r.runs, 0)::int AS runs, COALESCE(r.changes, 0)::int AS changes,
           COALESCE(r.billed_cents, 0)::int AS billed_cents
    FROM monitors m
    LEFT JOIN LATERAL (
      SELECT count(*) AS runs, SUM(billed_cents) AS billed_cents,
             count(*) FILTER (WHERE jsonb_array_length(COALESCE(changed_fields, '[]'::jsonb)) > 0) AS changes
      FROM monitor_runs WHERE monitor_id = m.id
    ) r ON true
    LEFT JOIN LATERAL (
      SELECT scheduled_for AS slot, created_at AS ran_at FROM monitor_runs
      WHERE monitor_id = m.id ORDER BY scheduled_for LIMIT 1
    ) f ON true
    LEFT JOIN LATERAL (
      SELECT count(*) AS due,
             count(*) FILTER (WHERE NOT EXISTS (
               SELECT 1 FROM monitor_runs x WHERE x.monitor_id = m.id AND x.scheduled_for = g.slot
             )) AS missing
      FROM generate_series(f.slot, now(), make_interval(secs => m.interval_seconds)) AS g(slot)
      WHERE g.slot = f.slot
         OR (g.slot > f.ran_at
             AND g.slot <= LEAST(now(), m.deleted_at) - make_interval(secs => ${SLOT_GRACE_SECONDS})
             AND (m.paused_at IS NULL OR g.slot <= m.paused_at))
    ) s ON true
    WHERE m.api_key_id = ${trial.keyId}
    ORDER BY m.capability_slug
  `));

  const outcomes = rowsOf<{ state: string; outcome: string | null; n: number }>(await db.execute(sql`
    SELECT r.state, r.outcome, count(*)::int AS n
    FROM monitor_runs r JOIN monitors m ON m.id = r.monitor_id
    WHERE m.api_key_id = ${trial.keyId} GROUP BY r.state, r.outcome
  `));
  for (const o of outcomes) {
    if (o.state === "dispatching") summary.runs_in_progress += o.n;
    else summary.outcomes[o.outcome ?? o.state] = (summary.outcomes[o.outcome ?? o.state] ?? 0) + o.n;
  }
  for (const a of rowsOf<{ event: string; state: string; n: number }>(await db.execute(sql`
    SELECT replace(r.alert_event, 'monitor.', '') AS event, r.alert_state AS state, count(*)::int AS n
    FROM monitor_runs r JOIN monitors m ON m.id = r.monitor_id
    WHERE m.api_key_id = ${trial.keyId} AND r.alert_event IS NOT NULL GROUP BY 1, 2
  `))) summary.alerts[`${a.event}_${a.state}`] = a.n;

  // The ledger's own view of the key, matched to the runs by transaction.
  const [charges] = rowsOf<{ twice: number; orphans: number }>(await db.execute(sql`
    SELECT count(*) FILTER (WHERE c.purchases > 1)::int AS twice,
           count(*) FILTER (WHERE NOT EXISTS (
             SELECT 1 FROM monitor_runs r JOIN monitors m ON m.id = r.monitor_id
             WHERE m.api_key_id = ${trial.keyId} AND r.transaction_id = c.reference_id
           ))::int AS orphans
    FROM (
      SELECT reference_id, count(*) AS purchases FROM wallet_transactions
      WHERE api_key_id = ${trial.keyId} AND type = 'purchase' AND amount_cents < 0
      GROUP BY reference_id
    ) c
  `));
  const [spent] = await keySpending(db, trial.userId, trial.keyId);

  for (const m of summary.monitors) {
    summary.slots_due += m.slots_due;
    summary.slots_missing += m.slots_missing;
    summary.runs += m.runs;
    summary.billed_cents += m.billed_cents;
  }
  summary.charged_twice = charges?.twice ?? 0;
  summary.charges_without_run = charges?.orphans ?? 0;
  summary.debited_cents = spent?.spent_total_cents ?? 0;
  summary.reconciles =
    summary.slots_missing === 0 && summary.charged_twice === 0 && summary.charges_without_run === 0 &&
    summary.billed_cents === summary.debited_cents && summary.debited_cents <= TRIAL_TOTAL_CAP_CENTS;
  return summary;
}

export async function logTrialSummary(reason: "started" | "daily" | "stopped" | "ended", db: Db = getDb()): Promise<TrialSummary> {
  const summary = await trialSummary(db);
  log.info({ label: "monitors-trial-summary", reason, ...summary }, "monitors-trial-summary");
  return summary;
}

let lastSummaryDay: string | null = null;

/**
 * After every tick: the daily line, on the first tick of each UTC day and the
 * first after a restart. Never fails the tick: it only reports.
 */
export async function logTrialSummaryDaily(db: Db = getDb(), now: () => number = Date.now): Promise<void> {
  const today = new Date(now()).toISOString().slice(0, 10);
  if (today === lastSummaryDay) return;
  try {
    const trial = await findTrial(db);
    if (trial && !trial.revoked) await logTrialSummary("daily", db);
    lastSummaryDay = today;
  } catch (err) {
    logError("monitors-trial-summary-failed", err);
  }
}

// ─── The two helper addresses ──────────────────────────────────────────────

export interface ActiveTrial {
  userId: string;
  /** What the on/off address answers now. */
  flipUp: boolean;
}

const CACHE_MS = 30_000;
let cached: { at: number; value: Promise<ActiveTrial | null> } | null = null;

/** For tests, and after a start or an end on this server. */
export function resetTrialCache(): void {
  cached = null;
  lastSummaryDay = null;
}

/**
 * The running trial, or null (the helpers then answer 404). The on/off address
 * is up or down by how many runs of its monitor have finished, so each hourly
 * run sees the other state whatever minute it lands on. Both addresses are
 * public, so the answer is held for 30 seconds: at most one query in that time,
 * and far less than the hour between two runs.
 */
export function activeTrial(db: Db = getDb()): Promise<ActiveTrial | null> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  const value = (async () => {
    const trial = await findTrial(db);
    if (!trial || trial.revoked || trial.over) return null;
    const [r] = rowsOf<{ n: number }>(await db.execute(sql`
      SELECT count(*)::int AS n FROM monitor_runs r JOIN monitors m ON m.id = r.monitor_id
      WHERE m.api_key_id = ${trial.keyId} AND m.capability_slug = ${FLIP_TOOL} AND r.state = 'completed'
    `));
    return { userId: trial.userId, flipUp: (r?.n ?? 0) % 2 === 0 };
  })();
  cached = { at: Date.now(), value };
  value.catch(() => { if (cached?.value === value) cached = null; });
  return value;
}
