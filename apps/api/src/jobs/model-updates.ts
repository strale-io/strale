/**
 * model-updates — the loop that keeps the model registry (lib/models.ts) from
 * going stale without a person remembering to look.
 *
 * Daily, with no person and no particular Claude account involved:
 *
 *   A. Detection. Lists Anthropic's models (GET /v1/models, free) and, per
 *      role, finds a newer model of the same family (haiku, sonnet, opus) than
 *      the pinned id, and any pinned id that is no longer listed. It posts to
 *      the agent bus only when something is new, once per model id.
 *   B. Comparison. For a role whose MODEL_CANDIDATES entry has not been
 *      compared yet, runs the role's tools on both models (lib/model-compare.ts)
 *      and posts the aggregate. One role per tick, capped in money and time.
 *
 * Promotion is not done here. A master session promotes through a reviewed PR
 * (docs/operations/model-updates.md).
 *
 * Safety: the comparison writes no transactions row and touches no wallet,
 * usage or test result (it runs the raw executors under an async-context model
 * override). The only rows this job writes are its own ledger rows in
 * job_schedule, named `model-update:*`, with next_run_at far in the future and
 * last_outcome left empty, so neither the coordinator nor the heartbeat
 * reader ever treats them as jobs. job_schedule rather than
 * health_monitor_events because that table is pruned at 30 days and a ledger
 * that forgets would re-post and re-spend.
 *
 * Nothing here throws into the scheduler.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { registerJobSync } from "../lib/job-coordinator.js";
import { deliverToBus, busConfig } from "../lib/alert-bus.js";
import { suppressionReason } from "../lib/alerting.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { log, logError, logWarn } from "../lib/log.js";
import { MODELS, MODEL_CANDIDATES, type ModelRole } from "../lib/models.js";
import { compareRole, summarizeForBus, verdictLine, type CompareReport } from "../lib/model-compare.js";

const INTERVAL_MS = 24 * 60 * 60 * 1000;
const STARTUP_DELAY_MS = 25 * 60 * 1000;
const LIST_TIMEOUT_MS = 10_000;
const LIST_PAGE_LIMIT = 100;
const LIST_MAX_PAGES = 5;
const MODELS_URL = "https://api.anthropic.com/v1/models";

/** EUR cents one comparison may meter, both models together. */
export const COMPARE_MAX_COST_CENTS = 50;
/** One comparison's wall-clock budget; the coordinator's own ceiling is 15 minutes. */
export const COMPARE_MAX_MS = 10 * 60 * 1000;
/** A claim is retried on later days; each retry and each failure counts one, so a comparison runs at most about this many times in total, never more than four. */
export const COMPARE_MAX_ATTEMPTS = 3;
/** The job_schedule.job_name column is varchar(64). */
const MAX_KEY = 64;

// ─── Model list ─────────────────────────────────────────────────────────────

export interface ListedModel { id: string; created_at?: string }
export type Family = "haiku" | "sonnet" | "opus";

export function familyOf(id: string): Family | null {
  const m = /(haiku|sonnet|opus)/.exec(id);
  return m ? (m[1] as Family) : null;
}

/** [major, minor, ...] from `claude-sonnet-4-6`, `claude-haiku-4-5-20251001` or `claude-3-5-haiku-20241022`; null when there is none. */
export function versionOf(id: string): number[] | null {
  const withoutDate = id.replace(/-\d{8}$/, "");
  const m = /^claude-(?:(?:haiku|sonnet|opus)-)?((?:\d+)(?:-\d+)*)(?:-(?:haiku|sonnet|opus))?(?:-latest)?$/.exec(withoutDate);
  if (!m) return null;
  return m[1].split("-").map(Number);
}

function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Parse the /v1/models body without trusting its shape. */
export function parseModelList(body: unknown): { models: ListedModel[]; hasMore: boolean; lastId: string | null } {
  const b = (body ?? {}) as { data?: unknown; has_more?: unknown; last_id?: unknown };
  const models: ListedModel[] = [];
  if (Array.isArray(b.data)) {
    for (const row of b.data) {
      const r = (row ?? {}) as { id?: unknown; created_at?: unknown };
      if (typeof r.id === "string" && r.id.length > 0 && r.id.length <= 200) {
        models.push({ id: r.id, created_at: typeof r.created_at === "string" ? r.created_at : undefined });
      }
    }
  }
  return { models, hasMore: b.has_more === true, lastId: typeof b.last_id === "string" ? b.last_id : null };
}

/** Every listed model, or null when the list could not be read. Never throws. */
export async function fetchModelList(apiKey: string, fetchImpl: typeof fetch = fetch): Promise<ListedModel[] | null> {
  try {
    const all: ListedModel[] = [];
    let after: string | null = null;
    for (let page = 0; page < LIST_MAX_PAGES; page++) {
      const url = `${MODELS_URL}?limit=${LIST_PAGE_LIMIT}${after ? `&after_id=${encodeURIComponent(after)}` : ""}`;
      const res = await fetchImpl(url, {
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`models list returned HTTP ${res.status}`);
      const parsed = parseModelList(await readJsonWithLimit(res, 1_000_000, "models list", "the Anthropic models list"));
      all.push(...parsed.models);
      if (!parsed.hasMore || !parsed.lastId) return all;
      after = parsed.lastId;
    }
    return all;
  } catch (error) {
    logWarn("model-updates-list-failed", `model list not read: ${(error as Error).message}`);
    return null;
  }
}

// ─── Detection ──────────────────────────────────────────────────────────────

export interface Detection {
  /** Newer model id -> roles it would replace. Roles already compared against exactly this id are left out. */
  newer: Map<string, ModelRole[]>;
  /** Pinned model id -> roles pinning it, for ids the list no longer holds. */
  gone: Map<string, ModelRole[]>;
}

export function detect(listed: ListedModel[], roles: Array<{ role: ModelRole; pinned: string; candidate?: string }>): Detection {
  const ids = new Set(listed.map((m) => m.id));
  const out: Detection = { newer: new Map(), gone: new Map() };
  for (const { role, pinned, candidate } of roles) {
    if (!ids.has(pinned)) out.gone.set(pinned, [...(out.gone.get(pinned) ?? []), role]);
    const family = familyOf(pinned);
    const pinnedVersion = versionOf(pinned);
    if (!family || !pinnedVersion) continue;
    let best: ListedModel | null = null;
    let bestVersion: number[] = pinnedVersion;
    for (const m of listed) {
      if (familyOf(m.id) !== family) continue;
      const v = versionOf(m.id);
      if (!v) continue;
      const c = compareVersions(v, bestVersion);
      const laterSnapshot = c === 0 && best !== null && (m.created_at ?? "") > (best.created_at ?? "");
      if (c > 0 || laterSnapshot) { best = m; bestVersion = v; }
    }
    // A candidate that is already the newest is being compared; the comparison post covers it.
    if (best && best.id !== candidate) out.newer.set(best.id, [...(out.newer.get(best.id) ?? []), role]);
  }
  return out;
}

// ─── Ledger ─────────────────────────────────────────────────────────────────

export interface Ledger {
  /** True when this caller now owns `key` and should act on it. */
  claim(key: string): Promise<boolean>;
  /** The key's work is done; `note` is kept for whoever looks. */
  finish(key: string, note: string): Promise<void>;
  /** Give the key back so a later tick acts on it again. */
  release(key: string): Promise<void>;
  /** The work errored: count it, keep the claim, let a later tick retry up to COMPARE_MAX_ATTEMPTS. */
  fail(key: string, message: string): Promise<void>;
}

export const dbLedger: Ledger = {
  async claim(key) {
    const db = getDb();
    const inserted = await db.execute(sql`
      INSERT INTO job_schedule (job_name, interval_ms, next_run_at)
      VALUES (${key}, 0, now() + interval '100 years')
      ON CONFLICT (job_name) DO NOTHING
      RETURNING job_name
    `);
    if ((inserted as unknown as unknown[]).length > 0) return true;
    // Already there: only an unfinished, not-too-often-failed row from an earlier day is ours again.
    const retried = await db.execute(sql`
      UPDATE job_schedule SET updated_at = now(), consecutive_failures = consecutive_failures + 1
      WHERE job_name = ${key} AND last_finished_at IS NULL
        AND consecutive_failures < ${COMPARE_MAX_ATTEMPTS}
        AND updated_at < now() - interval '20 hours'
      RETURNING job_name
    `);
    return (retried as unknown as unknown[]).length > 0;
  },
  async finish(key, note) {
    await getDb().execute(sql`
      UPDATE job_schedule SET last_finished_at = now(), updated_at = now(), last_error = ${note.slice(0, 2000)}
      WHERE job_name = ${key}
    `);
  },
  async release(key) {
    await getDb().execute(sql`DELETE FROM job_schedule WHERE job_name = ${key} AND last_finished_at IS NULL`);
  },
  async fail(key, message) {
    await getDb().execute(sql`
      UPDATE job_schedule SET consecutive_failures = consecutive_failures + 1, updated_at = now(), last_error = ${message.slice(0, 500)}
      WHERE job_name = ${key}
    `);
  },
};

// ─── The job ────────────────────────────────────────────────────────────────

export interface ModelUpdatesDeps {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  ledger?: Ledger;
  deliver?: typeof deliverToBus;
  compare?: (role: ModelRole) => Promise<CompareReport>;
}
export interface ModelUpdatesOutcome {
  listed: number | null;
  posted_new: string[];
  posted_gone: string[];
  compared: string | null;
  skipped: string | null;
}

const ROLES = Object.keys(MODELS) as ModelRole[];

function keyFor(...parts: string[]): string | null {
  const key = `model-update:${parts.join(":")}`;
  return key.length <= MAX_KEY ? key : null;
}

export async function runModelUpdatesOnce(deps: ModelUpdatesDeps = {}): Promise<ModelUpdatesOutcome> {
  const env = deps.env ?? process.env;
  const outcome: ModelUpdatesOutcome = { listed: null, posted_new: [], posted_gone: [], compared: null, skipped: null };
  try {
    const apiKey = env.ANTHROPIC_API_KEY;
    // Without the bus nobody would see a result, so nothing is spent or checked.
    if (!apiKey || !busConfig(env) || suppressionReason(env)) {
      outcome.skipped = !apiKey ? "no ANTHROPIC_API_KEY" : "agent bus not configured";
      log.info({ label: "model-updates-skipped", reason: outcome.skipped }, "model-updates-skipped");
      return outcome;
    }
    const ledger = deps.ledger ?? dbLedger;
    const deliver = deps.deliver ?? deliverToBus;

    // A. Detection
    const listed = await fetchModelList(apiKey, deps.fetch);
    outcome.listed = listed ? listed.length : null;
    if (listed && listed.length > 0) {
      const found = detect(listed, ROLES.map((role) => ({ role, pinned: MODELS[role].id, candidate: MODEL_CANDIDATES[role]?.entry.id })));
      for (const [kind, map] of [["new", found.newer], ["gone", found.gone]] as const) {
        for (const [id, roles] of map) {
          const key = keyFor(kind, id);
          if (!key || !(await ledger.claim(key))) continue;
          const text = kind === "new"
            ? `A newer model than the one pinned is listed: ${id}, for role${roles.length === 1 ? "" : "s"} ${roles.join(", ")}.\nAdd it to MODEL_CANDIDATES in apps/api/src/lib/models.ts with its settings and price; the daily job then compares it. See docs/operations/model-updates.md.`
            : `A pinned model id is no longer listed by Anthropic: ${id}, used by role${roles.length === 1 ? "" : "s"} ${roles.join(", ")}.\nCalls on it may start failing. Promote a replacement; see docs/operations/model-updates.md.`;
          const sent = await deliver({ subject: kind === "new" ? `Newer model available: ${id}` : `Pinned model no longer listed: ${id}`, body: text, severity: "warning" }, { env });
          if (sent) {
            (kind === "new" ? outcome.posted_new : outcome.posted_gone).push(id);
            try { await ledger.finish(key, text); } catch (error) { logError("model-updates-ledger-finish-failed", error, { key }); }
          } else {
            await ledger.release(key); // the bus was unreachable: try again on a later day
          }
        }
      }
    }

    // B. Comparison: one role per tick, the first with a candidate not yet compared.
    for (const role of ROLES) {
      const candidate = MODEL_CANDIDATES[role];
      if (!candidate) continue;
      const key = keyFor("cmp", role, candidate.entry.id);
      if (!key) { logWarn("model-updates-key-too-long", `ledger key for role ${role} is over 64 characters; not compared`); continue; }
      if (!(await ledger.claim(key))) continue;
      try {
        const report = await (deps.compare ?? ((r) => compareRole({ role: r, maxCostCents: COMPARE_MAX_COST_CENTS, maxMs: COMPARE_MAX_MS })))(role);
        const comparable = report.exercised_runs > 0;
        const sent = await deliver({
          subject: `Model comparison, ${role}: ${!comparable ? "no tool exercised both models" : report.ok ? "clean" : "needs a look"}`,
          body: summarizeForBus(report),
          severity: "warning",
        }, { env });
        if (!sent) {
          // Keep the claim and count an attempt: a later day retries, at most COMPARE_MAX_ATTEMPTS times.
          await ledger.fail(key, "bus delivery failed");
          break;
        }
        outcome.compared = role;
        // The post is out; a ledger error here must not send the comparison round again.
        try { await ledger.finish(key, verdictLine(report)); } catch (error) { logError("model-updates-ledger-finish-failed", error, { key }); }
      } catch (error) {
        await ledger.fail(key, error instanceof Error ? error.message : String(error));
        logError("model-updates-compare-failed", error, { role });
      }
      break;
    }
  } catch (error) {
    logError("model-updates-failed", error);
  }
  log.info({ label: "model-updates-tick", ...outcome }, "model-updates-tick");
  return outcome;
}

export function startModelUpdates(): void {
  registerJobSync({
    name: "model-updates",
    intervalMs: INTERVAL_MS,
    startupDelayMs: STARTUP_DELAY_MS,
    handler: async () => { await runModelUpdatesOnce(); },
  });
  log.info({ label: "model-updates-scheduled", interval_ms: INTERVAL_MS }, "model-updates-scheduled");
}
