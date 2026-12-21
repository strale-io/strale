/**
 * Daily AI spend breaker (audit item 1.2, finding #23).
 *
 * Every Anthropic request Strale makes goes through `createAnthropicClient`.
 * Before this module the only ceiling was the search-only, in-memory
 * `SEARCH_LLM_DAILY_CAP`: nothing bounded what the AI tools together could
 * spend in a day, and the free tier and x402 paths skip the per-key hourly
 * spend cap. A bug, a loop or an abusive caller could run the Anthropic bill
 * up with nothing to stop it.
 *
 * What it does
 * ------------
 *  - Every successful response adds its estimated cost (the same price table
 *    as `transactions.cost_breakdown`, `llmUsageDollars`) to one row per UTC
 *    day in `ai_spend_daily` (block 0166).
 *  - Before each request the day's total is checked. At or above the cap the
 *    request is refused with a `CapabilityRefusalError` (message starts with
 *    AI_SPEND_REFUSAL_PREFIX), so the caller is not charged (DEC-14) and the
 *    refusal does not open the circuit breaker or count against the quality
 *    floor: the capability is healthy, the platform is rationing.
 *  - A warning email goes out at 50% and 80% of the cap and a critical one
 *    when it trips (`alertOnce`, once per day per level).
 *
 * The cap
 * -------
 * AI_DAILY_CAP_CENTS = 500 (EUR 5.00 a day, EUR 35 a week at full tilt). The
 * company budget is EUR 50 a week for everything (docs/company/BUDGET.md); this
 * leaves EUR 15 a week for vendors and tests. Cost is estimated from token
 * counts, so the figure is a ceiling on the estimate, not on Anthropic's
 * invoice. Raise it without a deploy by setting AI_DAILY_SPEND_CAP_CENTS in
 * Railway (whole euro cents; 0 refuses every AI request).
 *
 * Limits, stated plainly
 * ----------------------
 *  - Several replicas each read the shared total at most every
 *    CACHE_TTL_MS and add their own unflushed spend, so the real overshoot is
 *    bounded by (replicas x seconds of spend in one cache window), not zero.
 *  - If the database is unreachable the breaker fails open (a refusal of every
 *    AI tool is the worse outcome) but still counts this process's own spend
 *    since it started, and logs a warning.
 *  - Requests that fail without a usage block (timeouts) cost nothing here;
 *    they are noted as unknown cost on the call record as before.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { alertOnce } from "./alert-once.js";
import { CapabilityRefusalError } from "./capability-refusal.js";
import { EUR_USD_RATE } from "./currency.js";
import { llmUsageDollars } from "./call-cost.js";
import { logError, logWarn } from "./log.js";

/** Daily ceiling on estimated AI spend, in euro cents. See the module note. */
export const AI_DAILY_CAP_CENTS = 500;
/** Warning levels, as fractions of the cap. */
export const AI_SPEND_ALERT_LEVELS = [0.5, 0.8] as const;
/** How long a read of the shared total is trusted. */
export const CACHE_TTL_MS = 15_000;

/** Prefix registered in REFUSAL_MESSAGE_PATTERNS (capability-refusal.ts). */
export const AI_SPEND_REFUSAL_PREFIX = "AI usage is paused for today";

export interface AiSpendStore {
  /** Total estimated spend for a UTC day (YYYY-MM-DD), in euro cents. */
  read(day: string): Promise<number>;
  /** Add spend to a UTC day. */
  add(day: string, cents: number): Promise<void>;
}

/** Whole-cent cap in force: the env override when valid, else the constant. */
export function currentCapCents(): number {
  const raw = process.env.AI_DAILY_SPEND_CAP_CENTS;
  if (raw === undefined || raw.trim() === "") return AI_DAILY_CAP_CENTS;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : AI_DAILY_CAP_CENTS;
}

const dbStore: AiSpendStore = {
  async read(day) {
    const rows = (await getDb().execute(
      sql`SELECT cost_cents::text AS cost_cents FROM ai_spend_daily WHERE day = ${day}::date`,
    )) as unknown as Array<{ cost_cents: string }>;
    return rows[0] ? Number(rows[0].cost_cents) : 0;
  },
  async add(day, cents) {
    // Strings only: no Date reaches the bind encoder (DEC-20260504-A).
    await getDb().execute(sql`
      INSERT INTO ai_spend_daily (day, cost_cents, updated_at)
      VALUES (${day}::date, ${String(cents)}::numeric, now())
      ON CONFLICT (day) DO UPDATE
        SET cost_cents = ai_spend_daily.cost_cents + EXCLUDED.cost_cents,
            updated_at = now()
    `);
  },
};

interface State {
  day: string;
  /** Last total read from the store, cents. */
  stored: number;
  readAt: number;
  /** Spend recorded here and not yet confirmed written. */
  pending: number;
  /** Spend this process has seen today, flushed or not (the fail-open floor). */
  seen: number;
  alerted: Set<string>;
}

let store: AiSpendStore = dbStore;
let now: () => number = () => Date.now();
let state: State | null = null;
let lastStoreWarnAt = -Infinity;
const warnedUnpriced = new Set<string>();

/** Test hook: swap the store and clock, and forget cached state. */
export function configureAiSpendBreakerForTest(opts: { store?: AiSpendStore; now?: () => number } = {}): void {
  store = opts.store ?? dbStore;
  now = opts.now ?? (() => Date.now());
  state = null;
  lastStoreWarnAt = -Infinity;
  warnedUnpriced.clear();
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function current(): State {
  const day = utcDay(now());
  if (!state || state.day !== day) {
    state = { day, stored: 0, readAt: -Infinity, pending: 0, seen: 0, alerted: new Set() };
  }
  return state;
}

function warnStore(error: unknown, what: string): void {
  const t = now();
  if (t - lastStoreWarnAt < 60_000) return;
  lastStoreWarnAt = t;
  logWarn("ai-spend-store-unavailable", `AI spend ${what} failed; breaker is counting this process only`, {
    error: error instanceof Error ? error.message : String(error),
  });
}

/** Today's estimated spend in cents: shared total (cached) plus unflushed spend. */
export async function currentSpendCents(): Promise<number> {
  const s = current();
  if (now() - s.readAt > CACHE_TTL_MS) {
    try {
      s.stored = await store.read(s.day);
      s.readAt = now();
    } catch (error) {
      s.readAt = now(); // do not hammer a down database on every call
      warnStore(error, "read");
    }
  }
  // seen >= pending always; if the store is down, seen is the floor.
  return Math.max(s.stored + s.pending, s.seen);
}

/**
 * Refuse the request when today's estimated spend has reached the cap.
 * Called before every Anthropic request; cheap when the cache is warm.
 */
export async function assertAiSpendAllowed(): Promise<void> {
  const cap = currentCapCents();
  const spent = await currentSpendCents();
  if (spent < cap) return;
  const s = current();
  void raiseAlert(s, "100", cap, spent);
  const untilUtcMidnight = Math.max(60, Math.ceil((Date.parse(`${s.day}T00:00:00Z`) + 86_400_000 - now()) / 1000));
  throw new CapabilityRefusalError(
    `${AI_SPEND_REFUSAL_PREFIX}: the platform's daily limit on AI processing has been reached. ` +
      `Nothing was charged. It resets at 00:00 UTC; try again then, or contact support.`,
    {
      fix: "Retry after 00:00 UTC. This is a platform-wide limit, not a problem with your request.",
      retryable: true,
      retry_after_seconds: untilUtcMidnight,
    },
  );
}

/** Add one response's estimated cost. Never throws: accounting must not break a call. */
export function recordAiSpend(model: string, usage: Record<string, unknown> | undefined): void {
  try {
    const dollars = llmUsageDollars(model, usage);
    if (dollars === null) {
      // An unpriced model or a response without token counts cannot be costed;
      // say so rather than letting it pass the cap unseen.
      if (usage && typeof usage.input_tokens === "number" && !warnedUnpriced.has(model)) {
        warnedUnpriced.add(model);
        logWarn("ai-spend-unpriced", `AI spend not counted: no price for model ${model}`);
      }
      return;
    }
    if (dollars <= 0) return;
    const cents = (dollars * 100) / EUR_USD_RATE;
    const s = current();
    s.pending += cents;
    s.seen += cents;
    const day = s.day;
    store.add(day, cents).then(
      () => {
        if (state && state.day === day) {
          state.pending = Math.max(0, state.pending - cents);
          state.stored += cents;
        }
      },
      (error: unknown) => warnStore(error, "write"),
    );
    void checkLevels(s);
  } catch (error) {
    logError("ai-spend-record-failed", error);
  }
}

async function checkLevels(s: State): Promise<void> {
  const cap = currentCapCents();
  if (cap <= 0) return;
  const spent = Math.max(s.stored + s.pending, s.seen);
  for (const level of AI_SPEND_ALERT_LEVELS) {
    if (spent >= cap * level) await raiseAlert(s, String(Math.round(level * 100)), cap, spent);
  }
  if (spent >= cap) await raiseAlert(s, "100", cap, spent);
}

async function raiseAlert(s: State, level: string, cap: number, spent: number): Promise<void> {
  const key = `ai-spend-${level}-${s.day}`;
  if (s.alerted.has(key)) return;
  s.alerted.add(key);
  const tripped = level === "100";
  try {
    await alertOnce(key, 24 * 3600_000, {
      severity: tripped ? "critical" : "warning",
      subject: tripped
        ? "AI spend limit reached — AI tools are paused until 00:00 UTC"
        : `AI spend at ${level}% of today's limit`,
      body: [
        `Estimated AI spend for ${s.day} (UTC) is about EUR ${(spent / 100).toFixed(2)} of the EUR ${(cap / 100).toFixed(2)} daily limit.`,
        tripped
          ? "Every AI-backed tool now refuses new requests, unbilled, until 00:00 UTC. Look for a loop or an abusive caller before raising the limit."
          : "No action is needed yet. If this is not expected traffic, look for a loop or an abusive caller.",
        "The limit is AI_DAILY_SPEND_CAP_CENTS in Railway (default 500).",
      ].join("\n\n"),
    });
  } catch (error) {
    logError("ai-spend-alert-failed", error, { alert_key: key });
  }
}
