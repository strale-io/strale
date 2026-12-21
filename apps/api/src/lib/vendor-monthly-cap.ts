/**
 * Monthly hard caps on Strale's spend with a per-call vendor.
 *
 * Some vendors bill Strale per lookup with no ceiling of their own. Petter
 * caps what Strale may spend with such a vendor each month as a number of
 * calls; this module enforces that number before the vendor call is sent.
 *
 * Design:
 *  - One row per (bucket_key, window_start) in `rate_limit_counters`, the
 *    table the free-tier monthly allowance and the upstream rate budgets
 *    already use, so no schema change. The key is `upstream-month:<vendor>`
 *    and the window is the UTC calendar month, so the count resets on the
 *    first of each month (UTC).
 *  - The reservation is one atomic statement: INSERT ... ON CONFLICT DO
 *    UPDATE ... WHERE count < cap RETURNING count. Postgres locks the row for
 *    the statement, so concurrent calls on any number of instances can never
 *    take more than `cap` slots; a refused call returns no row and the count
 *    never runs past the cap.
 *  - A slot is taken only by a call that is about to be sent to the vendor,
 *    after input validation and the paid-call guard. A call the vendor
 *    refused without billing (an unaccepted key) gives its slot back;
 *    anything else that reached the vendor keeps it, timeouts included,
 *    because Strale cannot tell whether the vendor billed it.
 *  - On a database error the call is refused (fail closed): sending it
 *    unmetered could break the cap on the one day the database struggles.
 *  - The refusal is an UpstreamUnavailableError with `ownBudget`, so the
 *    caller is not charged on either rail and the refusal does not count
 *    against the capability's quality floor.
 *
 * db-retention keeps `upstream-month:%` rows for the current month (see
 * jobs/db-retention.ts), as it does the free-tier month rows; otherwise the
 * seven-day sweep would delete the counter mid-month and reset the cap.
 *
 * Only strings are bound to the SQL; no Date reaches a sql template
 * (DEC-20260504-A).
 */

import { sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { logError } from "./log.js";
import { UpstreamUnavailableError } from "./upstream-result.js";

export interface VendorMonthlyCap {
  /** Short stable vendor key, used in the counter's bucket key. */
  vendor: string;
  /** The most calls Strale may send to the vendor in one UTC month. */
  maxCallsPerMonth: number;
  /** The upstream in words a caller and an operator recognise. */
  upstream: string;
}

/**
 * Cobalt Intelligence: USD 2.00 a lookup, pay as you go. Petter capped
 * Strale's Cobalt spend at USD 50 a month on 2026-12-21 (DEC-20261221-C,
 * docs/strategy/2026-12-21-founder-approvals.md), which is 25 lookups.
 * This constant is the only place the number lives.
 */
export const COBALT_MONTHLY_CAP: VendorMonthlyCap = {
  vendor: "cobalt",
  maxCallsPerMonth: 25,
  upstream: "US Secretary of State lookup service",
};

export function monthlyCapBucketKey(vendor: string): string {
  return `upstream-month:${vendor}`;
}

/** Start of the UTC calendar month containing `now`, as an ISO string. */
export function utcMonthStartIso(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

/** Start of the next UTC calendar month after `now`, as an ISO string. */
export function nextUtcMonthStartIso(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}

export interface MonthlyCapReservation {
  /** Calls counted this month, this one included. */
  count: number;
  /** The month the slot was taken in (ISO), so a release hits the same row. */
  windowStart: string;
  /** Give the slot back: only for a call the vendor refused without billing. */
  release: () => Promise<void>;
}

function rowsOf(res: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(res)) return res as Array<Record<string, unknown>>;
  return ((res as { rows?: unknown[] })?.rows ?? []) as Array<Record<string, unknown>>;
}

/**
 * Take one of this month's calls for `cap.vendor`, or throw an unbilled
 * UpstreamUnavailableError when the month's calls are used up or the counter
 * cannot be read. Call it immediately before the vendor request.
 */
export async function reserveMonthlyVendorCall(
  cap: VendorMonthlyCap,
  now: Date = new Date(),
): Promise<MonthlyCapReservation> {
  const key = monthlyCapBucketKey(cap.vendor);
  const start = utcMonthStartIso(now);
  const resumes = nextUtcMonthStartIso(now).slice(0, 10);

  let count: number | null = null;
  if (cap.maxCallsPerMonth > 0) {
    let rows: Array<Record<string, unknown>>;
    try {
      rows = rowsOf(
        await getDb().execute(sql`
          INSERT INTO rate_limit_counters (bucket_key, window_start, count, updated_at)
          VALUES (${key}, ${start}::timestamptz, 1, NOW())
          ON CONFLICT (bucket_key, window_start)
          DO UPDATE SET count = rate_limit_counters.count + 1, updated_at = NOW()
            WHERE rate_limit_counters.count < ${String(cap.maxCallsPerMonth)}::int
          RETURNING count
        `),
      );
    } catch (err) {
      logError("vendor-monthly-cap-unreadable", err, { vendor: cap.vendor });
      throw new UpstreamUnavailableError(
        cap.upstream,
        "Strale could not confirm its monthly budget for this lookup, so the call was not sent and you were not charged; retry shortly.",
        { code: "monthly_budget_unreadable", retryable: true, cause: err, ownBudget: true },
      );
    }
    if (rows.length > 0) count = Number(rows[0].count);
  }

  if (count === null || !(count <= cap.maxCallsPerMonth)) {
    throw new UpstreamUnavailableError(
      cap.upstream,
      `Strale's monthly budget for this lookup (${cap.maxCallsPerMonth} calls a month) is used up, so the call was not sent and you were not charged. It resets on ${resumes} (UTC).`,
      { code: "monthly_budget_spent", retryable: false, ownBudget: true },
    );
  }

  return {
    count,
    windowStart: start,
    release: async () => {
      try {
        await getDb().execute(sql`
          UPDATE rate_limit_counters
             SET count = count - 1, updated_at = NOW()
           WHERE bucket_key = ${key}
             AND window_start = ${start}::timestamptz
             AND count > 0
        `);
      } catch (err) {
        // Keeping the slot errs on the side of the cap; log and move on.
        logError("vendor-monthly-cap-release-failed", err, { vendor: cap.vendor });
      }
    },
  };
}
