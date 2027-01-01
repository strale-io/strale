/**
 * Commercial intelligence — the business read, not the numbers.
 *
 * `metrics.ts` answers "how much revenue, over what window, from a population
 * old enough to ask". That was enough while the only question was whether the
 * total was moving. It is not enough now: on 2026-08-22 revenue rose for the
 * second consecutive completed week while one buyer accounted for 99.3% of the
 * income. A daily report that stops at "€56.89, a record" describes an improving
 * business. The two figures together describe a single-customer dependency,
 * which is the opposite conclusion and the one that ranks the work.
 *
 * The "€56.89 record" and the "fourth consecutive week" that this docstring
 * originally cited are both instructive mistakes. The first is the week still in
 * progress, so it is not a record of anything yet; the second counted that
 * partial week as a rise and read four data points as four transitions. This
 * module returns "second" on the same series, which is how the error was
 * caught.
 *
 * So this module computes the twelve commercial questions DAILY-RUN.md lists,
 * and — the part that matters — turns them into stated conclusions. A caller
 * that renders `conclusions` cannot accidentally publish a table of numbers
 * with no reading attached, because the reading is what it gets.
 *
 * Everything here obeys the same contract as `metrics.ts`: canonical
 * populations, declared instrument ages, `Measurement<T>` with no value on the
 * unavailable arm, and ISO strings at every bind site (a `Date` reaching a
 * `sql` template throws at bind time — the PR-43 defect, DEC-20260504-A).
 */
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import type { Measurement, Window } from "./types.js";
import { coversWindow, evidenceFor, instrumentEnabledAt } from "./instruments.js";
import { externalCustomers, internalUserIds } from "./populations.js";
import { ACTOR_KEY_SQL } from "./actor-identity.js";

/** ISO strings only. See the module docstring. */
function iso(d: Date): string {
  return d.toISOString();
}

async function rows<T>(q: ReturnType<typeof sql>): Promise<T[]> {
  return (await getDb().execute(q)) as unknown as T[];
}

// ─── cash backing ──────────────────────────────────────────────────────────

/**
 * Wallet ledger types that add spendable credit. Only `top_up` is money a
 * customer paid; the rest is credit we gave (welcome trial, operator credit,
 * the top-up bonus, the credit a monthly plan includes: the plan's own price
 * is cash, but no figure here counts it yet). `bonus_reversal` and
 * `plan_credit_reversal` take given credit back, and
 * `credit_reversal` paid credit, after a card dispute or refund. Every other
 * ledger row (`purchase`, `refund`, `closure_forfeit`) moves credit out of or
 * back into the wallet without changing its kind.
 */
export const CASH_CREDIT_TYPES = ["top_up"] as const;
export const GIVEN_CREDIT_TYPES = ["top_up_bonus", "trial_credit", "operator_credit", "plan_credit"] as const;
export const GIVEN_REVERSAL_TYPES = ["bonus_reversal", "plan_credit_reversal"] as const;
export const CASH_REVERSAL_TYPES = ["credit_reversal"] as const;
const CREDIT_TYPES = [...CASH_CREDIT_TYPES, ...GIVEN_CREDIT_TYPES, ...GIVEN_REVERSAL_TYPES, ...CASH_REVERSAL_TYPES];

/**
 * One step of a wallet's ledger, in order. `movement` is the net of the
 * purchases, refunds and forfeits between two credit events, collapsed into
 * one step: spending takes from both kinds of credit in proportion, so only
 * the total between credit events matters.
 */
export interface LedgerStep {
  /** Epoch microseconds. */
  atUs: number;
  kind: "cash" | "given" | "given_reversal" | "cash_reversal" | "movement";
  cents: number;
}

/** From `fromUs` on, until the next segment, a wallet call is this share cash. */
export interface CashSegment { fromUs: number; share: number; funded: boolean }

/**
 * Follows what is left in a wallet, split into paid and given credit, and
 * returns the cash share of what the wallet holds after each credit event.
 *
 * Credit is fungible inside a wallet, so a call is taken to spend the two
 * kinds in the proportion the wallet holds them at that moment. Spending and
 * refunds scale both pools by the same factor and never change the share;
 * only credit events do. So a customer who spends the €2 welcome credit and
 * then tops up €10 has a share of 1, and one who tops up €500 and gets a €75
 * bonus has 500/575 until the next credit event. Counting everything ever
 * added instead (the first version of this fix) took the spent welcome credit
 * off every later call a second time.
 *
 * `funded` is whether the wallet has ever received a top-up: a call before the
 * first one is trial-funded, whatever the wallet holds later.
 */
export function cashShareSegments(steps: LedgerStep[]): CashSegment[] {
  let cash = 0;
  let given = 0;
  let funded = false;
  let share = 0;
  const out: CashSegment[] = [];
  for (const step of steps) {
    const total = cash + given;
    if (step.kind === "cash") {
      cash += step.cents;
      funded = funded || step.cents > 0;
    } else if (step.kind === "given") {
      given += step.cents;
    } else if (step.kind === "given_reversal") {
      // A take-back removes that much from what the wallet holds: for a bonus,
      // given credit first, then cash. Otherwise cash the wallet no longer has
      // stays in the model for good and lifts every later share.
      const back = Math.max(0, -step.cents);
      const fromGiven = Math.min(given, back);
      given -= fromGiven;
      cash = Math.max(0, cash - (back - fromGiven));
    } else if (step.kind === "cash_reversal") {
      // Paid credit taken back after a dispute or refund: that money is no
      // longer ours, so it leaves the cash pool first, then given credit.
      const back = Math.max(0, -step.cents);
      const fromCash = Math.min(cash, back);
      cash -= fromCash;
      given = Math.max(0, given - (back - fromCash));
    } else {
      // A net movement: debits scale both pools down, refunds back up.
      if (total > 0) {
        const f = Math.max(0, (total + step.cents) / total);
        cash *= f;
        given *= f;
      } else if (step.cents > 0) {
        cash += step.cents * share;
        given += step.cents * (1 - share);
      }
      continue;
    }
    cash = Math.max(0, cash);
    given = Math.max(0, given);
    const held = cash + given;
    // An empty wallet keeps its last share: its next call needs new credit first.
    if (held > 0) share = cash / held;
    out.push({ fromUs: step.atUs, share, funded });
  }
  return out;
}

/** The segment in force at `atUs` (segments sorted by `fromUs`), or none. */
export function segmentAt(segments: CashSegment[], atUs: number): CashSegment | null {
  let lo = 0;
  let hi = segments.length - 1;
  let hit: CashSegment | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid]!.fromUs <= atUs) { hit = segments[mid]!; lo = mid + 1; } else hi = mid - 1;
  }
  return hit;
}

const typeList = (types: readonly string[]) => types.map((t) => `'${t}'`).join(", ");
const EPOCH_US = (col: string) => `(EXTRACT(EPOCH FROM ${col}) * 1000000)::bigint`;

/** A paid, completed external call, with the cash behind it. */
export interface CashedCall {
  actorKey: string | null;
  /** UTC ISO week start, YYYY-MM-DD. */
  wk: string;
  funding: "x402" | "funded_account" | "trial_only";
  cents: number;
  cashCents: number;
}

/**
 * Every paid, completed external call in [from, to], aggregated by actor,
 * week and funding, with the cash behind it: x402 calls in full, wallet calls
 * by their wallet's cash share at the time (`cashShareSegments`). Three plain
 * queries; the share is worked out here rather than in SQL because it depends
 * on the order of the ledger.
 *
 * Known approximation: a held sync call writes its transaction row at reserve
 * time and its debit at capture, up to about a minute later. A top-up landing
 * in between gives that call the share from before the top-up. Small and rare;
 * not corrected.
 */
export async function cashedCalls(from: Date, to: Date): Promise<CashedCall[]> {
  return (await cashedCallsBy(from, to, null)).map(({ group: _group, ...c }) => ({ ...c, cashCents: Math.round(c.cashCents) }));
}

/**
 * The same population split further by one text expression over the
 * `transactions t` row (payer-sources.ts groups by where a call came from).
 * `cashCents` is not rounded here, so a split still adds up to `cashedCalls`.
 * `to` is included unless `endExclusive` says otherwise.
 */
export async function cashedCallsBy(
  from: Date, to: Date, group: SQL | null, opts: { endExclusive?: boolean } = {},
): Promise<(CashedCall & { group: string | null })[]> {
  // Empty without a group, so cashedCalls' own queries stay as they were.
  const groupCol = group ? sql`, ${group} AS grp` : sql``;
  const fromIso = iso(from);
  const toIso = iso(to);
  const until = sql.raw(opts.endExclusive ? "<" : "<=");
  const paid = sql`t.status = 'completed' AND t.price_cents > 0
      AND t.created_at >= ${fromIso} AND t.created_at ${until} ${toIso}
      AND ${externalCustomers("t")}`;
  const wallet = sql`t.user_id IS NOT NULL AND t.payment_method IS DISTINCT FROM 'x402'`;
  const wkSql = sql.raw(`to_char(date_trunc('week', t.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD')`);

  const [x402, walletCalls, ledger] = await Promise.all([
    // Not a wallet call: x402 is paid in full at the time; anything else
    // without an account (none expected) is not cash.
    rows<{ actor_key: string | null; wk: string; funding: "x402" | "trial_only"; cents: string; grp?: string | null }>(sql`
      SELECT ${sql.raw(ACTOR_KEY_SQL)} AS actor_key, ${wkSql} AS wk,
        CASE WHEN t.payment_method = 'x402' THEN 'x402' ELSE 'trial_only' END AS funding,
        SUM(t.price_cents)::int AS cents${groupCol}
      FROM transactions t
      WHERE ${paid} AND NOT (${wallet})
      GROUP BY 1, 2, 3${group ? sql`, 5` : sql``}`),
    rows<{ user_id: string; actor_key: string; wk: string; at_us: string; cents: string; grp?: string | null }>(sql`
      SELECT t.user_id::text AS user_id, ${sql.raw(ACTOR_KEY_SQL)} AS actor_key, ${wkSql} AS wk,
        ${sql.raw(EPOCH_US("t.created_at"))}::text AS at_us, SUM(t.price_cents)::int AS cents${groupCol}
      FROM transactions t
      WHERE ${paid} AND ${wallet}
      GROUP BY 1, 2, 3, 4${group ? sql`, 6` : sql``}`),
    // Each active wallet's ledger up to the window's end, with the debits and
    // refunds between two credit events collapsed into one row.
    rows<{ user_id: string; kind: LedgerStep["kind"]; at_us: string; cents: string }>(sql`
      WITH active AS (
        SELECT DISTINCT t.user_id FROM transactions t WHERE ${paid} AND ${wallet}
      ),
      ledger AS (
        SELECT w.user_id, wt.created_at, wt.amount_cents,
          CASE
            WHEN wt.type IN (${sql.raw(typeList(CASH_CREDIT_TYPES))}) THEN 'cash'
            WHEN wt.type IN (${sql.raw(typeList(GIVEN_CREDIT_TYPES))}) THEN 'given'
            WHEN wt.type IN (${sql.raw(typeList(GIVEN_REVERSAL_TYPES))}) THEN 'given_reversal'
            WHEN wt.type IN (${sql.raw(typeList(CASH_REVERSAL_TYPES))}) THEN 'cash_reversal'
            ELSE 'movement'
          END AS kind,
          SUM(CASE WHEN wt.type IN (${sql.raw(typeList(CREDIT_TYPES))}) THEN 1 ELSE 0 END)
            OVER (PARTITION BY w.user_id ORDER BY wt.created_at, wt.id ROWS UNBOUNDED PRECEDING) AS seg
        FROM wallets w
        JOIN wallet_transactions wt ON wt.wallet_id = w.id
        WHERE w.user_id IN (SELECT user_id FROM active) AND wt.created_at ${until} ${toIso}
      )
      SELECT user_id::text AS user_id, kind, ${sql.raw(EPOCH_US("created_at"))}::text AS at_us, amount_cents::int AS cents, seg, 0 AS ord
      FROM ledger WHERE kind <> 'movement'
      UNION ALL
      SELECT user_id::text, 'movement', ${sql.raw(EPOCH_US("MAX(created_at)"))}::text, SUM(amount_cents)::int, seg, 1
      FROM ledger WHERE kind = 'movement'
      GROUP BY user_id, seg
      ORDER BY 1, 5, 6`),
  ]);

  const stepsByUser = new Map<string, LedgerStep[]>();
  for (const r of ledger) {
    const list = stepsByUser.get(r.user_id) ?? [];
    list.push({ atUs: Number(r.at_us), kind: r.kind, cents: Number(r.cents) });
    stepsByUser.set(r.user_id, list);
  }
  const segmentsByUser = new Map<string, CashSegment[]>();
  for (const [user, steps] of stepsByUser) segmentsByUser.set(user, cashShareSegments(steps));

  const out = new Map<string, CashedCall & { group: string | null }>();
  const add = (c: CashedCall & { group: string | null }) => {
    const key = `${c.actorKey}|${c.wk}|${c.funding}|${c.group ?? ""}`;
    const prev = out.get(key);
    if (prev) { prev.cents += c.cents; prev.cashCents += c.cashCents; } else out.set(key, { ...c });
  };
  for (const r of x402) {
    const cents = Number(r.cents);
    add({ actorKey: r.actor_key, wk: r.wk, funding: r.funding, cents, cashCents: r.funding === "x402" ? cents : 0, group: r.grp ?? null });
  }
  for (const r of walletCalls) {
    const cents = Number(r.cents);
    const seg = segmentAt(segmentsByUser.get(r.user_id) ?? [], Number(r.at_us));
    const funded = seg?.funded ?? false;
    add({
      actorKey: r.actor_key, wk: r.wk,
      funding: funded ? "funded_account" : "trial_only",
      cents, cashCents: funded ? cents * seg!.share : 0,
      group: r.grp ?? null,
    });
  }
  return [...out.values()];
}

// ─── discrete weeks ────────────────────────────────────────────────────────

export interface DiscreteWeek {
  /** ISO week start (Monday) as YYYY-MM-DD. */
  startsOn: string;
  /** Everything billed for completed calls, whatever paid for it (gross usage). */
  cents: number;
  /**
   * The part of `cents` that was paid for in cash: x402 in full, wallet calls
   * net of bonus, trial and operator credit (see `cashShareSegments`).
   */
  cashCents: number;
  /**
   * Distinct payer identities with a completed paid call in the week. Revenue
   * whose `ACTOR_KEY_SQL` identity is NULL is not attributed to a payer.
   */
  payers: number;
  /**
   * Every completed external call in the week, free-tier included. NOT the
   * same denominator as `PayerFacts.calls`, which counts paid calls only —
   * printing the two adjacent without saying so invites a wrong ratio.
   */
  calls: number;
  /** True for the week currently in progress — it is not comparable yet. */
  partial: boolean;
  /** Days of the week that have elapsed, 1–7. */
  daysElapsed: number;
}

/**
 * Discrete ISO weeks, newest first.
 *
 * Rolling windows are the wrong instrument at this volume: on 2026-08-17 a
 * rolling 7d figure read as a 20% fall while every discrete week in the series
 * had risen, because one large day had just aged out. Both readings were
 * arithmetically correct and only one of them was about the business.
 *
 * The current week is returned with `partial: true` and its elapsed-day count,
 * so a caller cannot compare four elapsed days against seven and call the
 * difference a decline. `growth()` below refuses that comparison outright.
 */
export async function discreteWeeks(count = 5, now = new Date()): Promise<Measurement<DiscreteWeek[]>> {
  const guard = coversWindow("transaction_revenue", new Date(now.getTime() - count * 7 * 86_400_000));
  if (!guard.ok) {
    return {
      status: "unavailable",
      population: "external_customers",
      requestedWindow: { from: new Date(now.getTime() - count * 7 * 86_400_000), to: now, label: `last ${count} weeks` },
      reason: guard.absent
        ? { kind: "instrument_absent", instrument: "transaction_revenue" }
        : { kind: "instrument_too_young", instrument: "transaction_revenue", enabledAt: guard.enabledAt },
    };
  }
  const from = startOfIsoWeek(new Date(now.getTime() - (count - 1) * 7 * 86_400_000));
  const [r, cashed] = await Promise.all([rows<{ wk: string; cents: string; calls: string; payers: string }>(sql`
    SELECT to_char(date_trunc('week', t.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS wk,
           COALESCE(SUM(t.price_cents), 0)::int AS cents,
           COUNT(*)::int AS calls,
           COUNT(DISTINCT ${sql.raw(ACTOR_KEY_SQL)})
             FILTER (WHERE t.price_cents > 0)::int AS payers
    FROM transactions t
    WHERE t.status = 'completed'
      AND t.created_at >= ${iso(from)} AND t.created_at <= ${iso(now)}
      AND ${externalCustomers("t")}
    GROUP BY 1 ORDER BY 1 DESC`), cashedCalls(from, now)]);
  const currentWeek = isoDate(startOfIsoWeek(now));
  const byWeek = new Map(r.map((x) => [x.wk, x]));
  const cashByWeek = new Map<string, number>();
  for (const c of cashed) cashByWeek.set(c.wk, (cashByWeek.get(c.wk) ?? 0) + c.cashCents);
  // Densify. A week with no external traffic produces no GROUP BY row, and
  // `growth()` would then treat two weeks either side of the gap as adjacent —
  // reporting a week-on-week rise between weeks three apart. A missing bucket
  // genuinely means zero revenue, so filling it is both honest and what makes
  // the adjacency assumption downstream true rather than merely usual.
  const value: DiscreteWeek[] = [];
  for (let i = 0; i < count; i++) {
    const wk = isoDate(new Date(startOfIsoWeek(now).getTime() - i * 7 * 86_400_000));
    const hit = byWeek.get(wk);
    value.push({
      startsOn: wk,
      cents: Number(hit?.cents ?? 0),
      cashCents: cashByWeek.get(wk) ?? 0,
      calls: Number(hit?.calls ?? 0),
      payers: Number(hit?.payers ?? 0),
      partial: wk === currentWeek,
      daysElapsed: wk === currentWeek ? elapsedDaysInIsoWeek(now) : 7,
    });
  }
  if (r.length === 0) {
    return {
      status: "unavailable", population: "external_customers",
      requestedWindow: { from, to: now, label: `last ${count} weeks` },
      reason: { kind: "no_data" },
    };
  }
  return {
    status: "observed", value,
    window: { from, to: now, label: `${value.length} discrete ISO weeks` },
    population: "external_customers",
    instruments: evidenceFor(["transaction_revenue"]),
  };
}

export function startOfIsoWeek(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  // getUTCDay: 0=Sunday. ISO weeks start Monday, so Sunday is day 7.
  const dow = x.getUTCDay() === 0 ? 7 : x.getUTCDay();
  x.setUTCDate(x.getUTCDate() - (dow - 1));
  return x;
}

export function elapsedDaysInIsoWeek(now: Date): number {
  const start = startOfIsoWeek(now);
  return Math.min(7, Math.floor((now.getTime() - start.getTime()) / 86_400_000) + 1);
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export type GrowthVerdict =
  | { kind: "rising"; consecutive: number; latestFullCents: number; priorCents: number }
  | { kind: "falling"; consecutive: number; latestFullCents: number; priorCents: number }
  | { kind: "flat"; latestFullCents: number; priorCents: number }
  | { kind: "not_comparable"; why: string };

export type PayerTrendVerdict =
  | { verdict: "insufficient" }
  | {
      verdict: "rising" | "flat" | "falling";
      lastCompleted: number;
      previous: number;
      sentence: string;
    };

/** Compare the two newest completed weeks without drawing a trend from a partial week. */
export function payerTrend(weeks: DiscreteWeek[]): PayerTrendVerdict {
  const completed = weeks.filter((week) => !week.partial);
  if (completed.length < 2) return { verdict: "insufficient" };

  const lastCompleted = completed[0]!.payers;
  const previous = completed[1]!.payers;
  const verdict = lastCompleted > previous ? "rising" : lastCompleted < previous ? "falling" : "flat";
  const customers = `${lastCompleted} different ${lastCompleted === 1 ? "customer" : "customers"}`;
  const comparison = verdict === "rising"
    ? `up from ${previous}`
    : verdict === "falling"
      ? `down from ${previous}`
      : `the same as ${previous}`;

  return {
    verdict,
    lastCompleted,
    previous,
    sentence: `${customers} paid last week, ${comparison} the week before.`,
  };
}

/**
 * Growth as a direction with a reason, never as a bare percentage.
 *
 * Two refusals are deliberate:
 *  - a partial week is never compared against a full one, in either direction.
 *    A record-breaking partial week is still not evidence of growth, and a
 *    partial week below last week's total is not evidence of decline;
 *  - "rising" requires the run of full weeks, so one good week after three bad
 *    ones reports as one week up, not as growth.
 */
export function growth(weeks: DiscreteWeek[]): GrowthVerdict {
  const full = weeks.filter((w) => !w.partial);
  if (full.length < 2) {
    return {
      kind: "not_comparable",
      why: "fewer than two completed weeks of data — the week in progress is not comparable to a finished one",
    };
  }
  // weeks arrive newest-first.
  const [latest, prior] = full;
  if (latest!.cents === prior!.cents) {
    return { kind: "flat", latestFullCents: latest!.cents, priorCents: prior!.cents };
  }
  const rising = latest!.cents > prior!.cents;
  let consecutive = 0;
  for (let i = 0; i + 1 < full.length; i++) {
    const higher = full[i]!.cents > full[i + 1]!.cents;
    if (higher !== rising) break;
    consecutive++;
  }
  return rising
    ? { kind: "rising", consecutive, latestFullCents: latest!.cents, priorCents: prior!.cents }
    : { kind: "falling", consecutive, latestFullCents: latest!.cents, priorCents: prior!.cents };
}

// ─── payers ────────────────────────────────────────────────────────────────

export interface PayerFacts {
  /** Stable key per payer — a user id, or a keyed hash of the wallet. */
  key: string;
  cents: number;
  calls: number;
  /** Distinct UTC days on which this payer bought, inside the window. */
  activeDays: number;
  firstSeen: string;
  lastSeen: string;
  /** First purchase inside the window, by slug — what activated them. */
  firstSlugInWindow: string | null;
}

export interface Concentration {
  payers: number;
  /** True when the window is a week still in progress. Blocks comparison. */
  partialWindow: boolean;
  topShare: number;
  topCents: number;
  othersCents: number;
  unattributedCents: number;
  /** Null while the identity instrument is younger than the lookback. */
  newPayers: number | null;
  /** Keys of the payers counted as new — feeds `activatingSlugs`. */
  newPayerKeys: Set<string>;
  returningPayers: number | null;
  repeatPayers: number;
  /** Whether the largest payer is one of the repeaters. */
  topPayerRepeats: boolean;
  repeatPayersExcludingTop: number;
  activePayingDays: number;
  /** Share of revenue in the window that resolves to a payer at all, 0-1. */
  attributedShare: number;
  /**
   * Whether this window's `topShare` may be compared against another window's.
   *
   * False when the identity instrument is younger than the window, or when too
   * much revenue is unattributed. Both make `topShare` a share of whatever
   * happened to be visible rather than of the business, and comparing two such
   * figures produces a movement that is entirely an artefact of coverage.
   * Measured on the first production run of this module: the current week read
   * 99.3% against a prior week's 19.0%, and the prior week's figure was one
   * payer divided by five days of revenue nothing had been recording.
   */
  comparable: boolean;
}

/**
 * Who paid, how much, and how often — the population every concentration and
 * repeat question is answered from.
 *
 * `topShare` divides by ALL external revenue including the unattributed part.
 * Dividing by the attributed slice turns "one wallet, plus money we cannot yet
 * trace" into a confident 100%, which is the shape of the 2026-08-15 "one
 * paying customer" error.
 */
export interface PayerPopulation {
  payers: PayerFacts[];
  /** Revenue in the window that resolves to no payer at all. */
  unattributedCents: number;
}

export async function payerFacts(w: Window): Promise<Measurement<PayerPopulation>> {
  const r = await rows<{
    actor_key: string | null; cents: string; calls: string; active_days: string;
    first_seen: string; last_seen: string; first_slug: string | null;
  }>(sql`
    WITH paid AS (
      SELECT ${sql.raw(ACTOR_KEY_SQL)} AS actor_key,
             t.price_cents, t.created_at,
             COALESCE(t.solution_slug, c.slug) AS slug
      FROM transactions t
      LEFT JOIN capabilities c ON c.id = t.capability_id
      WHERE t.status = 'completed' AND t.price_cents > 0
        AND t.created_at >= ${iso(w.from)} AND t.created_at <= ${iso(w.to)}
        AND ${externalCustomers("t")}
    )
    SELECT actor_key,
           COALESCE(SUM(price_cents), 0)::int AS cents,
           COUNT(*)::int AS calls,
           COUNT(DISTINCT (created_at AT TIME ZONE 'UTC')::date)::int AS active_days,
           MIN(created_at) AS first_seen,
           MAX(created_at) AS last_seen,
           (ARRAY_AGG(slug ORDER BY created_at ASC))[1] AS first_slug
    FROM paid GROUP BY 1`);
  const identified = r.filter((x) => x.actor_key !== null);
  if (identified.length === 0) {
    return {
      status: "unavailable", population: "external_customers", requestedWindow: w,
      reason: { kind: "no_data" },
    };
  }
  const payers = identified.map((x) => ({
    key: x.actor_key!,
    cents: Number(x.cents),
    calls: Number(x.calls),
    activeDays: Number(x.active_days),
    firstSeen: x.first_seen,
    lastSeen: x.last_seen,
    firstSlugInWindow: x.first_slug,
  }));
  const guard = coversWindow("x402_payer_identity", w.from);
  const unattributed = r.filter((x) => x.actor_key === null).reduce((a, x) => a + Number(x.cents), 0);
  const base = {
    value: { payers, unattributedCents: unattributed },
    window: w, population: "external_customers" as const,
    instruments: evidenceFor(["x402_payer_identity"]),
    caveat: unattributed > 0
      ? `€${(unattributed / 100).toFixed(2)} of revenue in this period cannot be traced to any payer.`
      : undefined,
  };
  return guard.ok
    ? { status: "observed", ...base }
    : {
        status: "estimated", ...base,
        methodology:
          "A lower bound. Payer identity has only been recorded since " +
          (guard.enabledAt ? isoDate(guard.enabledAt) : "recently") +
          ", so buyers active earlier in this window are not counted",
      };
}

/**
 * Concentration and repeat, from the payer facts plus the history that decides
 * who is new.
 *
 * `returningPayers` is `null`, not 0, while the identity instrument is younger
 * than the lookback: nobody *can* have been seen before the instrument existed,
 * so a zero here would be a structural artefact presented as a finding.
 */
export async function concentration(
  w: Window,
  facts: PayerFacts[],
  unattributedCents: number,
  opts: { lookbackDays?: number; partialWindow?: boolean } = {},
): Promise<Concentration> {
  const lookbackDays = opts.lookbackDays ?? 90;
  const partialWindow = opts.partialWindow ?? false;
  const identifiedCents = facts.reduce((a, f) => a + f.cents, 0);
  const totalCents = identifiedCents + unattributedCents;
  const sorted = [...facts].sort((a, b) => b.cents - a.cents);
  const topCents = sorted[0]?.cents ?? 0;
  const lookbackFrom = new Date(w.from.getTime() - lookbackDays * 86_400_000);
  const guard = coversWindow("x402_payer_identity", lookbackFrom);

  const newPayerKeys = new Set(facts.map((f) => f.key));
  let returningPayers: number | null = null;
  let newPayers: number | null = null;
  if (facts.length > 0) {
    const prior = await rows<{ actor_key: string | null }>(sql`
      SELECT DISTINCT ${sql.raw(ACTOR_KEY_SQL)} AS actor_key
      FROM transactions t
      WHERE t.status = 'completed' AND t.price_cents > 0
        AND t.created_at >= ${iso(lookbackFrom)} AND t.created_at < ${iso(w.from)}
        AND ${externalCustomers("t")}`);
    const seen = new Set(prior.map((x) => x.actor_key).filter((k): k is string => k !== null));
    for (const f of facts) if (seen.has(f.key)) newPayerKeys.delete(f.key);
    // BOTH halves are gated, not just the pessimistic one. They sum to
    // `facts.length` by construction, so publishing `newPayers` while refusing
    // `returningPayers` states the same unmeasurable fact in its flattering
    // direction: before the instrument existed a returning buyer carries no
    // identity, is absent from `seen`, and therefore reads as brand new.
    returningPayers = guard.ok ? facts.length - newPayerKeys.size : null;
    newPayers = guard.ok ? newPayerKeys.size : null;
  }
  // "Days anyone paid us" is a union across payers, so it cannot be summed from
  // the per-payer counts without double-counting a day two buyers shared.
  const dayRows = await rows<{ n: string }>(sql`
    SELECT COUNT(DISTINCT (t.created_at AT TIME ZONE 'UTC')::date)::int AS n
    FROM transactions t
    WHERE t.status = 'completed' AND t.price_cents > 0
      AND t.created_at >= ${iso(w.from)} AND t.created_at <= ${iso(w.to)}
      AND ${externalCustomers("t")}`);
  const attributedShare = totalCents === 0 ? 0 : identifiedCents / totalCents;
  const topKey = sorted[0]?.key ?? null;
  const repeaters = facts.filter((f) => f.activeDays > 1);
  return {
    payers: facts.length,
    partialWindow,
    topShare: totalCents === 0 ? 0 : topCents / totalCents,
    attributedShare,
    // A partial window disqualifies comparison as surely as a young instrument
    // does. Two days of a week against a finished one is the same error
    // `growth()` refuses for revenue, and on a Monday it reads as a jump to
    // 100% concentration every single time.
    comparable:
      coversWindow("x402_payer_identity", w.from).ok && attributedShare >= 0.8 && !partialWindow,
    topCents,
    othersCents: identifiedCents - topCents,
    unattributedCents,
    newPayers,
    newPayerKeys,
    returningPayers,
    repeatPayers: repeaters.length,
    // Who repeated matters more than how many. A small buyer forming a habit is
    // the single signal we are looking for, and a bare count cannot tell it
    // apart from the big buyer simply buying again.
    topPayerRepeats: topKey !== null && repeaters.some((f) => f.key === topKey),
    repeatPayersExcludingTop: repeaters.filter((f) => f.key !== topKey).length,
    activePayingDays: Number(dayRows[0]?.n ?? 0),
  };
}

export interface QuietPayer { key: string; cents: number; lastSeen: string; daysQuiet: number }

/**
 * Where the "has this buyer stopped?" lookback may legitimately start.
 *
 * `quietPayers` used to share `concentration()`'s guard: refuse outright unless
 * the instrument covered the whole requested lookback. With a 90-day lookback
 * and payer identity switched on 2026-08-15 that answers `unavailable` until
 * mid-November, and it did — the metric has never once returned a value, while
 * "who has gone quiet" is the question the concentration reading most needs.
 *
 * The refusal is right for `newPayers`/`returningPayers` and wrong here, and
 * the difference is which way each one errs. Before the instrument existed a
 * buyer carries no identity, so:
 *
 *   - a returning buyer is absent from the prior set and reads as **new** — the
 *     flattering direction, which is why that pair stays gated (F2);
 *   - a quiet buyer is absent from the prior set and so is never reported at
 *     all — the pessimistic direction. Narrowing the lookback to the instrument
 *     can only *miss* a quiet payer, never invent one.
 *
 * So the lookback is clamped to the instrument rather than the metric refused,
 * and the narrowing is stated in the caveat instead of being silent. A shorter
 * lookback than asked for is a weaker instrument, not a wrong one.
 */
export type QuietLookback =
  | { kind: "full"; from: Date }
  | { kind: "narrowed"; from: Date; requestedFrom: Date; enabledAt: Date }
  | { kind: "impossible"; enabledAt: Date | null; absent: boolean };

export function resolveQuietLookback(
  windowFrom: Date,
  lookbackDays: number,
  enabledAt: Date | null | undefined,
): QuietLookback {
  const requestedFrom = new Date(windowFrom.getTime() - lookbackDays * 86_400_000);
  if (enabledAt === undefined) return { kind: "impossible", enabledAt: null, absent: true };
  if (enabledAt === null) return { kind: "impossible", enabledAt: null, absent: false };
  // The invariant is "there is covered time BEFORE the window", and it has to
  // hold on this path too. A lookback of zero or less puts `requestedFrom` at or
  // after `windowFrom`: an empty or inverted prior period, which would report
  // `observed: []` and an uncaveated "none" — an absence of evidence rendered as
  // evidence of absence. Not reachable from the shipped caller (default 90);
  // guarded because the comment below claims it unconditionally.
  if (requestedFrom >= windowFrom) return { kind: "impossible", enabledAt, absent: false };
  if (enabledAt <= requestedFrom) return { kind: "full", from: requestedFrom };
  // The clamp is only worth anything if some covered time remains BEFORE the
  // window. An instrument that switched on inside (or after) the window leaves
  // no prior period to have been active in, and "everyone looks new" is not a
  // narrower answer, it is a different and false one.
  if (enabledAt < windowFrom) {
    return { kind: "narrowed", from: enabledAt, requestedFrom, enabledAt };
  }
  return { kind: "impossible", enabledAt, absent: false };
}

/**
 * What the narrowing actually costs the reader — all of it, not the flattering half.
 *
 * The first version of this sentence said only that the count is a floor. Two
 * further things are true and were silent, and an independent review caught
 * both:
 *
 *  - **It is a modelling choice, not purely the instrument's limit.**
 *    `ACTOR_KEY_SQL` resolves an account buyer from `user_id`, which has been
 *    recorded since long before the wallet-identity instrument existed. Gating
 *    the whole metric on `x402_payer_identity` therefore also hides card payers
 *    whose last purchase predates it, for whom no instrument gap exists. Still
 *    conservative — it drops rows, never adds them — but attributing the loss
 *    entirely to "when payer identity began recording" overstates how forced it
 *    is.
 *  - **The euro figure is a window sum, not a lifetime.** It is also the sort
 *    key, so the ordering is an ordering of spend inside the narrowed window.
 */
function narrowedCaveat(
  lookback: Extract<QuietLookback, { kind: "narrowed" }>,
  lookbackDays: number,
): string {
  const since = isoDate(lookback.enabledAt);
  return (
    `Looks back only to ${since} instead of the ${lookbackDays} days asked for, ` +
    `so this is a floor on how many buyers have gone quiet, never a ceiling. ` +
    `Two consequences worth stating: the amounts shown are spend since ${since} ` +
    `rather than lifetime totals, and they order the list; and the cut-off is ` +
    `pinned to wallet-payer identity, so an account buyer whose last purchase ` +
    `predates ${since} is hidden too even though their identity was always recorded.`
  );
}

/**
 * Payers who bought before the window and have not bought inside it.
 *
 * Deliberately not called "churn". At this volume a buyer who skips a week has
 * not left, and calling it churn would invite a retention response to a
 * scheduling artefact. `daysQuiet` is the number the reader should judge on.
 */
/**
 * The quiet list and, inseparably, how far back it could actually see.
 *
 * `narrowedSince` is part of the *value*, not a note attached beside it. It was
 * originally carried only in `Measurement.caveat`, and an independent review
 * found the consequence: `interpret()` and the `--json` path both take the
 * value and never the wrapper, so the founder-facing sentence and the machine
 * consumer were both emitted unqualified. Putting it in the value makes it
 * impossible to render the list without having been handed the qualifier.
 */
/** Whole days between a payer's last purchase and the end of the window asked about. */
export function daysQuietAt(windowTo: Date, lastSeen: string): number {
  return Math.floor((windowTo.getTime() - new Date(lastSeen).getTime()) / 86_400_000);
}

/**
 * The window that answers "who has gone quiet" as of now: the last `days` days
 * up to `now`, so every payer it reports has been silent at least that long.
 *
 * Asked of the last completed week instead, the question is up to seven days
 * stale, and stale in the direction that hides the event being watched: on
 * 2026-09-11 the card customer, silent since 2026-08-28T19:16Z, read "9d ago"
 * from the week ending 2026-09-07 while the real silence was 13½ days. The
 * completed-week read stays beside it for comparison, labelled as such.
 */
export function trailingQuietWindow(now: Date, days = 7): Window {
  return { from: new Date(now.getTime() - days * 86_400_000), to: now, label: `the last ${days} days` };
}

export interface QuietRead {
  payers: QuietPayer[];
  /** Null when the full requested lookback was covered. */
  narrowedSince: Date | null;
}

export async function quietPayers(
  w: Window, lookbackDays = 90, minCents = 20,
): Promise<Measurement<QuietRead>> {
  const enabledAt = instrumentEnabledAt("x402_payer_identity");
  const lookback = resolveQuietLookback(w.from, lookbackDays, enabledAt);
  if (lookback.kind === "impossible") {
    return {
      status: "unavailable", population: "external_customers", requestedWindow: w,
      availableWindow: lookback.enabledAt
        ? { from: lookback.enabledAt, to: w.to, label: `since ${isoDate(lookback.enabledAt)}` }
        : undefined,
      reason: lookback.absent
        ? { kind: "instrument_absent", instrument: "x402_payer_identity" }
        : { kind: "instrument_too_young", instrument: "x402_payer_identity", enabledAt: lookback.enabledAt },
    };
  }
  const lookbackFrom = lookback.from;
  const r = await rows<{ actor_key: string | null; cents: string; last_seen: string }>(sql`
    SELECT ${sql.raw(ACTOR_KEY_SQL)} AS actor_key,
           COALESCE(SUM(t.price_cents), 0)::int AS cents,
           MAX(t.created_at) AS last_seen
    FROM transactions t
    WHERE t.status = 'completed' AND t.price_cents > 0
      AND t.created_at >= ${iso(lookbackFrom)} AND t.created_at < ${iso(w.from)}
      AND ${externalCustomers("t")}
    GROUP BY 1`);
  const active = await rows<{ actor_key: string | null }>(sql`
    SELECT DISTINCT ${sql.raw(ACTOR_KEY_SQL)} AS actor_key
    FROM transactions t
    WHERE t.status = 'completed' AND t.price_cents > 0
      AND t.created_at >= ${iso(w.from)} AND t.created_at <= ${iso(w.to)}
      AND ${externalCustomers("t")}`);
  const stillHere = new Set(active.map((x) => x.actor_key).filter(Boolean));
  const payers = r
    .filter((x) => x.actor_key !== null && !stillHere.has(x.actor_key) && Number(x.cents) >= minCents)
    .map((x) => ({
      key: x.actor_key!,
      cents: Number(x.cents),
      lastSeen: x.last_seen,
      daysQuiet: daysQuietAt(w.to, x.last_seen),
    }))
    .sort((a, b) => b.cents - a.cents);
  return {
    status: "observed",
    value: { payers, narrowedSince: lookback.kind === "narrowed" ? lookback.enabledAt : null },
    window: w, population: "external_customers",
    instruments: evidenceFor(["x402_payer_identity"]),
    caveat: lookback.kind === "narrowed" ? narrowedCaveat(lookback, lookbackDays) : undefined,
  };
}

// ─── the reading ───────────────────────────────────────────────────────────

export interface Conclusion {
  /** Which commercial question this answers. */
  topic: "trajectory" | "concentration" | "repeat" | "acquisition" | "attrition" | "coverage";
  /** One sentence, plain English, safe to put in front of a non-technical reader. */
  text: string;
  /** True when this is the single most important thing on the page today. */
  headline?: boolean;
}

export interface CommercialRead {
  weeks: DiscreteWeek[];
  growth: GrowthVerdict;
  concentration: Concentration | null;
  quiet: QuietPayer[] | null;
  /**
   * When the quiet list was computed over a narrowed lookback, the date it
   * actually reaches back to. Serialised alongside `quiet` so the JSON consumer
   * cannot render the list without the qualifier — the `Measurement.caveat` it
   * comes from lives on a wrapper this shape drops.
   */
  quietNarrowedSince: string | null;
  quietCaveat: string | null;
  activatingSlugs: Array<{ slug: string; payers: number }>;
  conclusions: Conclusion[];
}

const eur = (cents: number) => `€${(cents / 100).toFixed(2)}`;

/**
 * Turn the facts into the sentences a founder reads.
 *
 * This is the part the brief consumes. It is pure — no database, no clock — so
 * every rule below is directly testable against a constructed state, which is
 * how the concentration rule earns its keep: the case that matters is "revenue
 * up AND concentration up", and it has to be provable that this reads as bad
 * news rather than good.
 */
export function interpret(input: {
  weeks: DiscreteWeek[];
  growth: GrowthVerdict;
  concentration: Concentration | null;
  quiet: QuietPayer[] | null;
  /**
   * The date a narrowed quiet-payer lookback actually reaches back to, or null
   * when the lookback was full.
   *
   * The attrition sentence below is read by a non-technical founder and is the
   * only form of this finding that reaches him. Emitting it unqualified while
   * the qualifier sat on a wrapper this function never receives is exactly the
   * failure `Measurement` was introduced to prevent ("a caller renders `value`
   * and the flag goes unread — which is how '1 paying customer' reached a
   * dashboard"). Passing it here rather than printing it beside the list is
   * what makes the qualifier travel with the claim.
   */
  quietNarrowedSince?: Date | null;
  activatingSlugs: Array<{ slug: string; payers: number }>;
  /**
   * Last period's largest-buyer share, and ONLY when both periods are
   * `comparable`. Passing an incomparable prior share is how a coverage
   * artefact becomes a narrative about the business — see `Concentration
   * .comparable`. The caller is responsible for the gate because only it knows
   * which prior window it drew from.
   */
  priorTopShare?: number | null;
  /**
   * What `growth` was computed on. "cash" (the GOALS basis, DEC-20261220-A)
   * names it in the trajectory sentence, so it is not read against the billed
   * amounts in the concentration sentence that follows. Default "billed".
   */
  growthBasis?: "cash" | "billed";
}): Conclusion[] {
  const out: Conclusion[] = [];
  const rev = input.growthBasis === "cash" ? "Cash revenue" : "Revenue";
  const { growth: g, concentration: c } = input;

  // 1. Trajectory.
  if (g.kind === "not_comparable") {
    out.push({ topic: "trajectory", text: `${rev} trend cannot be read yet: ${g.why}.` });
  } else if (g.kind === "rising") {
    out.push({
      topic: "trajectory",
      text: g.consecutive > 1
        ? `${rev} rose for the ${ordinal(g.consecutive)} week running, reaching ${eur(g.latestFullCents)} in the last completed week.`
        : `${rev} rose in the last completed week, ${eur(g.priorCents)} to ${eur(g.latestFullCents)}.`,
    });
  } else if (g.kind === "falling") {
    out.push({
      topic: "trajectory",
      text: g.consecutive > 1
        ? `${rev} fell for the ${ordinal(g.consecutive)} week running, down to ${eur(g.latestFullCents)} in the last completed week.`
        : `${rev} fell in the last completed week, ${eur(g.priorCents)} to ${eur(g.latestFullCents)}.`,
    });
  } else {
    out.push({ topic: "trajectory", text: `${rev} was flat across the last two completed weeks, at ${eur(g.latestFullCents)}.` });
  }

  if (!c) {
    out.push({
      topic: "coverage",
      text: "We cannot yet tell how many separate buyers this revenue came from, so none of it should be read as a customer count.",
      headline: true,
    });
    return out;
  }

  // 2. Concentration — and the rule that exists because of 2026-08-22.
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const rose = input.priorTopShare != null && c.topShare > input.priorTopShare + 0.005;
  const growing = g.kind === "rising";
  if (c.payers === 0) {
    // Not reachable from the shipped caller today — `payerFacts` returns
    // `unavailable` when nobody is identified, so the CLI routes to the `!c`
    // branch first. Kept because `interpret()` is exported and pure: any future
    // caller that builds a Concentration itself hits this, and the alternative
    // was `payers <= 1` emitting the genuine single-customer sentence for an
    // empty set, next to a coverage line contradicting it.
    out.push({
      topic: "coverage",
      text: "No payment in this period can be traced to a buyer, so nothing here supports any statement about how many customers we have.",
      headline: true,
    });
    return out;
  }
  // A partial window cannot carry a concentration verdict, and until 2026-08-31
  // nothing enforced that. On day 1 of an ISO week whoever bought first is the
  // entire week by construction, so the single-customer sentence below fires
  // every Monday regardless of the business. `concentration()` has recorded
  // this in `partialWindow` since it was written — its own comment says "on a
  // Monday it reads as a jump to 100% concentration every single time" — but
  // the field was never read here, and the shipped caller never set it.
  //
  // Observed rather than hypothesised: on 2026-08-31 the pack's headline
  // conclusion was "the business currently has one customer and one point of
  // failure", computed from EUR 0.72 across 17 calls, while the last completed
  // week had 13 payers with the largest at 76.0%.
  //
  // Everything below this point — dependency, acquisition, repeat — reads the
  // same corrupted window ("nobody bought on more than one day" is trivially
  // true on a Monday), so the refusal covers the section rather than one
  // sentence.
  if (c.partialWindow) {
    out.push({
      topic: "concentration",
      text: `Too little of this period has elapsed to say how concentrated our income is: ${
        c.payers === 1 ? "one buyer has" : `${c.payers} buyers have`
      } bought so far, which describes the calendar rather than the business.`,
    });
    return out;
  }

  if (c.payers === 1) {
    out.push({
      topic: "concentration",
      text: "Every euro we can trace came from a single buyer, so the business currently has one customer and one point of failure.",
      headline: true,
    });
  } else if (c.topShare >= 0.6) {
    out.push({
      topic: "concentration",
      text: growing && rose
        ? `Revenue is growing and the dependency is deepening at the same time: the largest buyer now accounts for ${pct(c.topShare)}, up from ${pct(input.priorTopShare!)}. We are selling more to the same customer, not acquiring customers.`
        : `The largest buyer accounts for ${pct(c.topShare)} of revenue — ${eur(c.topCents)} against ${eur(c.othersCents)} from everyone else combined. Losing them would remove most of the income.`,
      headline: true,
    });
  } else {
    out.push({
      topic: "concentration",
      text: `Revenue is spread across ${c.payers} buyers with the largest at ${pct(c.topShare)}, so no single customer can take most of it away.`,
    });
  }

  // 3. Acquisition, and where growth came from.
  if (c.newPayers === null) {
    out.push({
      topic: "acquisition",
      text: "Whether any of these buyers is new cannot be answered yet — we have not been able to recognise a returning buyer for long enough to tell a first purchase from a repeat one.",
    });
  } else if (c.newPayers > 0) {
    const slugs = input.activatingSlugs.slice(0, 3).map((s) => s.slug);
    out.push({
      topic: "acquisition",
      text: slugs.length > 0
        ? `${c.newPayers} buyer${c.newPayers === 1 ? "" : "s"} bought for the first time, arriving through ${slugs.join(", ")}.`
        : `${c.newPayers} buyer${c.newPayers === 1 ? "" : "s"} bought for the first time.`,
    });
  } else {
    out.push({ topic: "acquisition", text: "No new buyer appeared this period." });
  }
  if (growing && c.newPayers !== null && c.newPayers > 0 && c.topShare >= 0.9) {
    out.push({
      topic: "acquisition",
      text: "The new buyers are rounding error against the largest one — they add names, not income.",
    });
  }

  // 4. Repeat.
  if (c.repeatPayers === 0) {
    out.push({
      topic: "repeat",
      text: "Nobody bought on more than one day, so there is no evidence yet of anyone building us into a routine.",
    });
  } else if (c.repeatPayersExcludingTop > 0) {
    out.push({
      topic: "repeat",
      text: `${c.repeatPayersExcludingTop} buyer${c.repeatPayersExcludingTop === 1 ? "" : "s"} other than the largest came back on a later day, which is the first sign of a second habit forming.`,
    });
  } else if (c.topPayerRepeats) {
    out.push({
      topic: "repeat",
      text: "Only the largest buyer came back on a later day; nobody else has developed a pattern.",
    });
  } else {
    // The count says somebody repeated and it was not the biggest buyer's
    // doing. Saying "only the largest" here would invert the one signal we are
    // actually looking for.
    out.push({
      topic: "repeat",
      text: `${c.repeatPayers} buyer${c.repeatPayers === 1 ? "" : "s"} came back on a later day, and the largest buyer was not among them.`,
    });
  }

  // 5. Attrition.
  if (input.quiet && input.quiet.length > 0) {
    const worst = input.quiet[0]!;
    const since = input.quietNarrowedSince
      ? ` This counts only buyers seen since ${isoDate(input.quietNarrowedSince)}, so it is a floor, and the amount is their spend since then rather than a lifetime total.`
      : "";
    out.push({
      topic: "attrition",
      text: `${input.quiet.length} previously paying buyer${input.quiet.length === 1 ? " has" : "s have"} gone quiet; the largest of them spent ${eur(worst.cents)} and last bought ${worst.daysQuiet} days ago.${since}`,
    });
  }

  // 6. Coverage — always last, because it qualifies everything above it.
  if (input.priorTopShare == null && c.payers > 1) {
    out.push({
      topic: "coverage",
      text: "How concentrated last period was cannot be measured on the same basis, so this week's spread is a first reading rather than a movement.",
    });
  }
  if (c.attributedShare < 1) {
    const share = 1 - c.attributedShare;
    if (share > 0.1) {
      out.push({
        topic: "coverage",
        text: `${pct(share)} of revenue cannot be traced to any buyer, so every customer count above is a floor rather than a total.`,
      });
    }
  }
  return out;
}

function ordinal(n: number): string {
  const names = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"];
  return names[n - 1] ?? `${n}th`;
}

/** Which capabilities or bundles were a new payer's first purchase. */
export function activatingSlugs(
  facts: PayerFacts[], newPayerKeys: Set<string>,
): Array<{ slug: string; payers: number }> {
  const counts = new Map<string, number>();
  for (const f of facts) {
    if (!newPayerKeys.has(f.key) || !f.firstSlugInWindow) continue;
    counts.set(f.firstSlugInWindow, (counts.get(f.firstSlugInWindow) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([slug, payers]) => ({ slug, payers }))
    .sort((a, b) => b.payers - a.payers);
}

export interface ToolMargin {
  tool: string;
  calls: number;
  revenue_cents: number;
  /** All priced components, including components of incomplete-cost calls. */
  known_cost_cents: number;
  cohort_cost_cents: number;
  known_calls: number;
  known_revenue_cents: number;
  unknown_cost_share: number;
  /** Matched known-cost cohort only; never subtract partial costs from all revenue. */
  margin: number | null;
  flag: "negative" | "thin" | null;
}
export function toolMargin(row: Omit<ToolMargin, "unknown_cost_share" | "margin" | "flag">, minimumKnownCalls = 20): ToolMargin {
  const margin = row.known_calls >= minimumKnownCalls && row.known_revenue_cents > 0
    ? (row.known_revenue_cents - row.cohort_cost_cents) / row.known_revenue_cents : null;
  return { ...row, unknown_cost_share: row.calls ? 1 - row.known_calls / row.calls : 0,
    margin, flag: row.known_calls >= minimumKnownCalls && row.cohort_cost_cents > row.known_revenue_cents ? "negative" : margin !== null && margin < 0.30 ? "thin" : null };
}
/** Historical NULLs stay unknown. Excludes harness traffic using the commercial population. */
export async function marginPerTool(window: Window): Promise<ToolMargin[]> {
  const result = await rows<Record<string, string>>(sql`
    SELECT COALESCE('solution:' || t.solution_slug, c.slug, 'unknown') AS tool,
      COUNT(*) AS calls,
      COALESCE(SUM(CASE WHEN t.status = 'completed' THEN t.price_cents ELSE 0 END), 0) AS revenue_cents,
      COUNT(t.cost_cents) AS known_calls,
      COALESCE(SUM(t.cost_cents), 0) AS cohort_cost_cents,
      COALESCE(SUM(COALESCE(t.cost_cents, (t.cost_breakdown->>'known_cost_cents')::numeric)), 0) AS known_cost_cents,
      COALESCE(SUM(CASE WHEN t.status = 'completed' THEN t.price_cents ELSE 0 END) FILTER (WHERE t.cost_cents IS NOT NULL), 0) AS known_revenue_cents
    FROM transactions t LEFT JOIN capabilities c ON c.id = t.capability_id
    WHERE t.status IN ('completed', 'failed') AND t.created_at >= ${iso(window.from)}
      AND t.created_at < ${iso(window.to)} AND ${externalCustomers("t")}
    GROUP BY 1 ORDER BY SUM(CASE WHEN t.status = 'completed' THEN t.price_cents ELSE 0 END) DESC`);
  return result.map((r) => toolMargin({ tool: r.tool!, calls: Number(r.calls), revenue_cents: Number(r.revenue_cents),
    known_calls: Number(r.known_calls), known_cost_cents: Number(r.known_cost_cents), cohort_cost_cents: Number(r.cohort_cost_cents), known_revenue_cents: Number(r.known_revenue_cents) }));
}

/** D10. Aggregates only: IP hashes are joined in SQL and never returned.
 * IP-to-signup matches are indicative (shared IPs and missing hashes limit attribution).
 * The cohort is grouped by signup month; paid conversions are observed through w.to.
 */
export async function monthlyFreeFunnel(w: Window) {
  const monthly = await rows<{ month: string; src: string | null; free_ips: number; free_calls: number }>(sql`
    SELECT to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
      t.client_meta->>'src' AS src,
      COUNT(DISTINCT t.client_ip_hash)::int AS free_ips,
      COUNT(*)::int AS free_calls
    FROM transactions t
    WHERE t.is_free_tier = true AND t.user_id IS NULL AND t.status = 'completed'
      AND t.created_at >= ${iso(w.from)}::timestamptz AND t.created_at < ${iso(w.to)}::timestamptz
      AND ${externalCustomers("t")}
    GROUP BY 1, 2 ORDER BY 1, 2`);
  const [windowTotals] = await rows<{ free_ips: number; free_calls: number }>(sql`
    SELECT COUNT(DISTINCT t.client_ip_hash)::int AS free_ips, COUNT(*)::int AS free_calls
    FROM transactions t
    WHERE t.is_free_tier = true AND t.user_id IS NULL AND t.status = 'completed'
      AND t.created_at >= ${iso(w.from)}::timestamptz AND t.created_at < ${iso(w.to)}::timestamptz
      AND ${externalCustomers("t")}`);
  // A distinct-IP total cannot be summed over source tags: one IP may use several.
  const totals = await rows<{ month: string; free_ips: number; free_calls: number }>(sql`
    SELECT to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
      COUNT(DISTINCT t.client_ip_hash)::int AS free_ips, COUNT(*)::int AS free_calls
    FROM transactions t
    WHERE t.is_free_tier = true AND t.user_id IS NULL AND t.status = 'completed'
      AND t.created_at >= ${iso(w.from)}::timestamptz AND t.created_at < ${iso(w.to)}::timestamptz
      AND ${externalCustomers("t")}
    GROUP BY 1 ORDER BY 1`);
  const signups = await rows<{ month: string; signup_src: string | null; first_call_src: string | null; first_free_signups: number; paid_conversions: number }>(sql`
    SELECT to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
      u.signup_src, first_call.client_meta->>'src' AS first_call_src,
      COUNT(*)::int AS first_free_signups,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM transactions p WHERE p.user_id = u.id AND p.status = 'completed'
          AND p.price_cents > 0 AND p.created_at >= u.created_at AND p.created_at < ${iso(w.to)}::timestamptz
      ))::int AS paid_conversions
    FROM users u
    JOIN LATERAL (
      SELECT t.is_free_tier, t.client_meta FROM transactions t
      WHERE (t.user_id = u.id OR (t.user_id IS NULL AND u.signup_ip_hash IS NOT NULL
        AND t.client_ip_hash = u.signup_ip_hash AND t.created_at <= u.created_at))
        AND t.status = 'completed' AND t.created_at < ${iso(w.to)}::timestamptz
        AND ${externalCustomers("t")}
      ORDER BY t.created_at, t.id LIMIT 1
    ) first_call ON first_call.is_free_tier = true
    WHERE u.created_at >= ${iso(w.from)}::timestamptz AND u.created_at < ${iso(w.to)}::timestamptz
      AND u.id NOT IN (${internalUserIds()})
    GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`);
  return {
    window: { from: iso(w.from), to: iso(w.to) }, window_totals: windowTotals, totals, by_src: monthly, signups,
    comparison: { august_free_callers: 2, august_window_days: 90, caller_target_multiplier: 5, paid_conversion_target: 2, stop_after_days: 45 },
    caveat: "Completed anonymous free calls only. Missing hashes cannot identify callers; IP joins can conflate shared networks. Signup cohorts and observed paid conversions are not proof of causation. Source slices are not additive distinct-IP totals.",
  };
}

// ─── Real cash vs trial-credit breakdown ──────────────────────────────────

export interface CashVsTrialActorRow {
  /** Null when an x402 or legacy row has no recorded payer identity. */
  actorKey: string | null;
  funding: "x402" | "funded_account" | "trial_only";
  /** Billed for the actor's completed calls in the window. */
  cents: number;
  /** The part of `cents` paid for in cash (all of it for x402, none for trial-only). */
  cashCents: number;
}

export interface CashVsTrialSummary {
  totalBilledCents: number;
  /** Cash behind the calls: x402 in full, Stripe-funded accounts net of given credit. */
  realCashCents: number;
  /**
   * Calls by Stripe-funded accounts that their bonus, trial or operator credit
   * paid for. Billed, but not cash: counting it as cash overstated revenue by
   * up to 15/115 once the top-up bonus went live.
   */
  givenCreditSpentByFundedCents: number;
  unattributedRealCashCents: number;
  /** Distinct payers. An account that paid both ways counts once here and in each of the two below. */
  realCashPayers: number;
  x402Payers: number;
  fundedAccountPayers: number;
  realCashTopShare: number;
  realCashTopTwoShare: number;
  trialOnlyCents: number;
  trialOnlyPayers: number;
}

/**
 * Pure aggregator so trial-credit burn is never confused with real cash payers.
 * Unattributed real-cash rows (`actorKey === null`) stay in `realCashCents` as
 * the denominator without being collapsed into a synthetic top payer.
 */
export function summarizeCashVsTrial(rowsInput: CashVsTrialActorRow[]): CashVsTrialSummary {
  const realCashAll = rowsInput.filter((r) => r.funding === "x402" || r.funding === "funded_account");
  // One actor can pay by x402 and from a funded wallet (an account's own x402
  // calls carry its user key); it is one payer, so cash is summed per actor.
  const cashByActor = new Map<string, number>();
  // A funded wallet spending only given credit (share 0) paid nothing; it is
  // not a cash payer for the window.
  for (const r of realCashAll) {
    if (r.actorKey !== null && r.cashCents > 0) cashByActor.set(r.actorKey, (cashByActor.get(r.actorKey) ?? 0) + r.cashCents);
  }
  const ranked = [...cashByActor.values()].sort((a, b) => b - a);
  // Only actors that paid cash that way: a funded wallet spending only given
  // credit is in neither count, so both stay subsets of realCashPayers.
  const actorsWith = (funding: CashVsTrialActorRow["funding"]) =>
    new Set(rowsInput.filter((r) => r.funding === funding && r.actorKey !== null && r.cashCents > 0).map((r) => r.actorKey)).size;
  const unattributedRealCashCents = realCashAll
    .filter((r) => r.actorKey === null)
    .reduce((sum, r) => sum + r.cashCents, 0);
  const trialOnly = rowsInput.filter((r) => r.funding === "trial_only");
  const realCashCents = realCashAll.reduce((sum, r) => sum + r.cashCents, 0);
  const givenCreditSpentByFundedCents = rowsInput
    .filter((r) => r.funding === "funded_account")
    .reduce((sum, r) => sum + (r.cents - r.cashCents), 0);
  const trialOnlyCents = trialOnly.reduce((sum, r) => sum + r.cents, 0);
  const top1 = ranked[0] ?? 0;
  const top2 = top1 + (ranked[1] ?? 0);
  return {
    totalBilledCents: rowsInput.reduce((sum, r) => sum + r.cents, 0),
    realCashCents,
    givenCreditSpentByFundedCents,
    unattributedRealCashCents,
    realCashPayers: cashByActor.size,
    x402Payers: actorsWith("x402"),
    fundedAccountPayers: actorsWith("funded_account"),
    realCashTopShare: realCashCents > 0 ? top1 / realCashCents : 0,
    realCashTopTwoShare: realCashCents > 0 ? top2 / realCashCents : 0,
    trialOnlyCents,
    // An account that spent welcome credit and then topped up in the same
    // window has a row on each side; it is a paying account, counted once.
    trialOnlyPayers: new Set(trialOnly.filter((r) => r.actorKey !== null && !cashByActor.has(r.actorKey)).map((r) => r.actorKey)).size,
  };
}

/**
 * Splits paid external transactions in `w` into real cash payers (x402, or
 * accounts that had completed a real Stripe `top_up` by the time of the call)
 * vs accounts that had only welcome trial or operator credit to spend.
 *
 * A funded account's calls count as cash only in the share its credit was paid
 * for at the time (`cashShareSegments`): the top-up bonus, the welcome credit and operator credit
 * it spends are billed but are not cash.
 */
export async function cashVsTrialBreakdown(w: Window): Promise<CashVsTrialSummary> {
  const calls = await cashedCalls(w.from, w.to);
  const byActor = new Map<string, CashVsTrialActorRow>();
  for (const c of calls) {
    const key = `${c.actorKey}|${c.funding}`;
    const prev = byActor.get(key);
    if (prev) { prev.cents += c.cents; prev.cashCents += c.cashCents; }
    else byActor.set(key, { actorKey: c.actorKey, funding: c.funding, cents: c.cents, cashCents: c.cashCents });
  }
  return summarizeCashVsTrial([...byActor.values()]);
}
