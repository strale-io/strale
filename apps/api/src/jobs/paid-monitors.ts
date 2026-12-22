/**
 * Paid recurring monitors scheduler (DEC-20261220-B layer 2).
 *
 * A 60-second job on the durable coordinator (lib/job-coordinator.ts), so one
 * replica runs a tick at a time and a restart does not reset the cadence. The
 * tick itself (lib/monitors/runner.ts) is also safe under two concurrent
 * runners: monitors are claimed with SKIP LOCKED and a run is unique per
 * (monitor, slot), so a double tick never dispatches, or charges, twice.
 *
 * Off unless STRALE_MONITORS_ENABLED is "true". The tick stops starting new
 * runs after TICK_BUDGET_MS so it does not hold the coordinator's sequential
 * loop for long; whatever is still due runs on the next tick.
 */
import { registerJobSync } from "../lib/job-coordinator.js";
import { log } from "../lib/log.js";
import { monitorsEnabled } from "../lib/monitors/config.js";
import { runMonitorTick } from "../lib/monitors/runner.js";

export const PAID_MONITORS_JOB = "paid-monitors";
const TICK_INTERVAL_MS = 60_000;
const TICK_BUDGET_MS = 25_000;
/**
 * Longer than a whole tick: the run phase (TICK_BUDGET_MS to start runs, plus
 * one sync call's ceiling) and the alert phase (ALERT_BUDGET_MS, 20 s, plus
 * one DELIVERY_TIMEOUT_MS send, 10 s).
 */
const LEASE_MS = 5 * 60_000;

export function startPaidMonitors(): boolean {
  if (!monitorsEnabled()) return false;
  registerJobSync({
    name: PAID_MONITORS_JOB,
    intervalMs: TICK_INTERVAL_MS,
    startupDelayMs: 60_000,
    leaseMs: LEASE_MS,
    handler: async () => {
      await runMonitorTick({ budgetMs: TICK_BUDGET_MS });
    },
  });
  log.info({ label: "paid-monitors-started" }, "paid-monitors-started");
  return true;
}
