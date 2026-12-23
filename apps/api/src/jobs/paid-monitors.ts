/**
 * Paid recurring monitors scheduler (DEC-20261220-B layer 2).
 *
 * A 60-second job on the durable coordinator (lib/job-coordinator.ts), so one
 * replica runs a tick at a time and a restart does not reset the cadence. The
 * tick itself (lib/monitors/runner.ts) is also safe under two concurrent
 * runners: monitors are claimed with SKIP LOCKED and a run is unique per
 * (monitor, slot), so a double tick never dispatches, or charges, twice.
 *
 * Off unless STRALE_MONITORS_ENABLED is "true", or "internal:<account ids>",
 * where the tick runs only those accounts' monitors (lib/monitors/scope.ts). While
 * off, the job's heartbeat reports fresh (markJobNotStarted), so the watch on
 * /health/jobs pages for a stalled scheduler and never for the switch. The
 * switch is read here once, at boot. The tick stops starting new
 * runs after TICK_BUDGET_MS so it does not hold the coordinator's sequential
 * loop for long; whatever is still due runs on the next tick.
 */
import { registerJobSync } from "../lib/job-coordinator.js";
import { markJobNotStarted } from "../lib/job-heartbeats.js";
import { log, logWarn } from "../lib/log.js";
import { monitorsMode } from "../lib/monitors/config.js";
import { runMonitorTick } from "../lib/monitors/runner.js";
import { endTrialIfDue, logTrialSummaryDaily } from "../lib/monitors/trial.js";

export const PAID_MONITORS_JOB = "paid-monitors";
const TICK_INTERVAL_MS = 60_000;
const TICK_BUDGET_MS = 25_000;
/**
 * Longer than a whole tick: the run phase (TICK_BUDGET_MS to start runs, plus
 * one sync call's ceiling) and the alert phase (ALERT_BUDGET_MS, 20 s, plus
 * one DELIVERY_TIMEOUT_MS send, 10 s).
 */
const LEASE_MS = 5 * 60_000;

/**
 * One tick, with the one-week trial around it (lib/monitors/trial.ts; remove
 * with it): the trial is ended before anything is claimed, so no run starts
 * after its time, and its daily line is written after.
 */
export async function paidMonitorsTick(): Promise<void> {
  await endTrialIfDue();
  await runMonitorTick({ budgetMs: TICK_BUDGET_MS });
  await logTrialSummaryDaily();
}

export function startPaidMonitors(): boolean {
  const mode = monitorsMode();
  if (mode === "off") {
    const value = process.env.STRALE_MONITORS_ENABLED;
    if (value && value !== "false") {
      // Not echoed: a mistyped list may hold account ids.
      logWarn("paid-monitors-switch-not-understood", "STRALE_MONITORS_ENABLED is set to a value that does not parse; monitors stay off");
    }
    markJobNotStarted(PAID_MONITORS_JOB);
    return false;
  }
  registerJobSync({
    name: PAID_MONITORS_JOB,
    intervalMs: TICK_INTERVAL_MS,
    startupDelayMs: 60_000,
    leaseMs: LEASE_MS,
    handler: paidMonitorsTick,
  });
  log.info({ label: "paid-monitors-started", mode }, "paid-monitors-started");
  return true;
}
