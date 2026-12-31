/**
 * Transaction milestone tracker.
 * Fires a webhook when daily transaction count crosses milestones (10, 50, 100, 500, 1000).
 * Resets at midnight UTC.
 */

import { sql } from "drizzle-orm";
import type { getDb } from "../db/index.js";
import { isWebhookConfigured, sendWebhook } from "./webhook.js";
import { fireAndForget } from "./fire-and-forget.js";

const MILESTONES = [10, 50, 100, 500, 1000];

let notifiedToday = new Set<number>();
let currentDateStr = todayUTC();

function todayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Call after every successful transaction (fire-and-forget).
 * The day's count only feeds the webhook, so without one it is not queried.
 */
export function recordMilestone(db: ReturnType<typeof getDb>): void {
  if (!isWebhookConfigured()) return;

  fireAndForget(
    async () => {
      const res: any = await db.execute(
        sql`SELECT COUNT(*)::text AS count FROM transactions WHERE status = 'completed' AND created_at >= DATE_TRUNC('day', NOW() AT TIME ZONE 'UTC')`,
      );
      const rows = Array.isArray(res) ? res : res?.rows ?? [];
      checkMilestone(Number(rows[0]?.count ?? 0));
    },
    { label: "milestone-check" },
  );
}

/**
 * Checks if a milestone was crossed and fires a webhook if so.
 */
function checkMilestone(todayTransactionCount: number): void {
  // Reset at midnight UTC
  const today = todayUTC();
  if (today !== currentDateStr) {
    notifiedToday = new Set<number>();
    currentDateStr = today;
  }

  for (const milestone of MILESTONES) {
    if (todayTransactionCount >= milestone && !notifiedToday.has(milestone)) {
      notifiedToday.add(milestone);
      fireAndForget(
        () =>
          sendWebhook({
            event: "milestone.transactions",
            milestone,
            date: today,
            total_transactions_today: todayTransactionCount,
          }),
        { label: "milestone-webhook", context: { milestone, date: today } },
      );
    }
  }
}
