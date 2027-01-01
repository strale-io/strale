/**
 * Housekeeping for checked lists, every minute: values a crash left running,
 * lists that ran too long, and deletion when a list's time is up.
 *
 * Deletion runs whatever CHECK_A_LIST_LIVE says, so switching the feature off
 * never leaves a customer's file behind. The checks themselves run in the loop
 * of lib/lists/runner.ts, which starts only when the switch is on.
 */
import { checkAListLive } from "../lib/lists/config.js";
import { purgeExpiredLists, type PurgeSummary } from "../lib/lists/purge.js";
import { recoverStale, startListRunner, stopOverdue } from "../lib/lists/runner.js";
import { markJobSuccess } from "../lib/job-heartbeats.js";
import { log, logError } from "../lib/log.js";
import { isShuttingDown } from "../lib/shutdown.js";

const TICK_INTERVAL_MS = 60_000;
const STARTUP_DELAY_MS = 40_000;

export interface CheckListsTickSummary {
  recovered: number;
  overdue: number;
  purge: PurgeSummary | null;
  errors: number;
}

/** One tick. Exported so tests drive it rather than waiting on the interval. */
export async function runCheckListsTickOnce(): Promise<CheckListsTickSummary> {
  const summary: CheckListsTickSummary = { recovered: 0, overdue: 0, purge: null, errors: 0 };
  const steps: Array<[string, () => Promise<void>]> = [
    ["check-lists-overdue-failed", async () => { summary.overdue = await stopOverdue(); }],
    ["check-lists-purge-failed", async () => { summary.purge = await purgeExpiredLists(); }],
  ];
  if (checkAListLive()) steps.unshift(["check-lists-recovery-failed", async () => { summary.recovered = await recoverStale(); }]);
  for (const [label, step] of steps) {
    try {
      await step();
    } catch (err) {
      summary.errors += 1;
      logError(label, err);
    }
  }
  const p = summary.purge;
  // Quiet when idle; a capped purge or an error always shows (DEC-20260504-A).
  if (summary.recovered || summary.overdue || summary.errors || p?.deleted || p?.waiting || p?.hitCap) {
    log.info({
      label: "check-lists-tick", recovered: summary.recovered, overdue: summary.overdue, lists_deleted: p?.deleted ?? 0,
      lists_waiting: p?.waiting ?? 0, calls_cleared: p?.callsCleared ?? 0, purge_hit_cap: p?.hitCap ?? false, errors: summary.errors,
    }, "check-lists-tick");
  }
  return summary;
}

let tickRunning = false;
async function guardedTick(): Promise<void> {
  if (tickRunning || isShuttingDown()) return;
  tickRunning = true;
  try {
    const summary = await runCheckListsTickOnce();
    if (summary.errors === 0) markJobSuccess("check-lists");
  } catch (err) {
    logError("check-lists-tick-unhandled", err);
  } finally {
    tickRunning = false;
  }
}

export function startCheckLists(): void {
  setTimeout(() => {
    void guardedTick();
    setInterval(() => void guardedTick(), TICK_INTERVAL_MS).unref();
  }, STARTUP_DELAY_MS).unref();
  startListRunner();
}
