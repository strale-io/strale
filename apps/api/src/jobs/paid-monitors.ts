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
 *
 * The same tick looks after the websites on monthly plans
 * (lib/site-care/checks.ts), under its own switch, STRALE_PLANS_ENABLED. The
 * job runs when either switch is on, and each part only under its own.
 */
import { registerJobSync } from "../lib/job-coordinator.js";
import { markJobNotStarted } from "../lib/job-heartbeats.js";
import { log, logWarn } from "../lib/log.js";
import { monitorsMode } from "../lib/monitors/config.js";
import { runMonitorTick } from "../lib/monitors/runner.js";
import { endTrialIfDue, logTrialSummaryDaily } from "../lib/monitors/trial.js";
import { plansMode, plansSwitch } from "../lib/plans/config.js";
import { runSiteCareTick } from "../lib/site-care/checks.js";

export const PAID_MONITORS_JOB = "paid-monitors";
/**
 * Due again at every look of the coordinator, which is once a minute. It counts
 * the interval from the end of a run, so the time a run took comes on top: with
 * 50 s here, a run of more than ten seconds would skip the next look.
 */
const TICK_INTERVAL_MS = 5_000;
const TICK_BUDGET_MS = 25_000;
/**
 * Longer than a whole tick: the run phase (TICK_BUDGET_MS to start runs, plus
 * one sync call's ceiling) and the alert phase (ALERT_BUDGET_MS, 20 s, plus
 * one DELIVERY_TIMEOUT_MS send, 10 s), after the websites (at most about two
 * minutes, when nothing answers: 20 s to start batches and 20 s for the last
 * one, 5 s and 10 s for certificates, 5 s and 22 s for the weekly checks, and
 * twice 20 s of mail).
 */
const LEASE_MS = 5 * 60_000;

/**
 * One tick: the websites first, as they are checked by the minute, then the
 * monitors. One part failing does not stop the other, and still fails the tick.
 *
 * The monitors have the one-week trial around them (lib/monitors/trial.ts;
 * remove with it): the trial is ended before anything is claimed, so no run starts
 * after its time, and its daily line is written after.
 */
export async function paidMonitorsTick(): Promise<void> {
  let failed: { err: unknown } | null = null;
  await runSiteCareTick().catch((err: unknown) => { failed = { err }; });
  if (monitorsMode() !== "off") {
    await endTrialIfDue();
    await runMonitorTick({ budgetMs: TICK_BUDGET_MS });
    await logTrialSummaryDaily();
  }
  if (failed) throw (failed as { err: unknown }).err;
}

export function startPaidMonitors(): boolean {
  const mode = monitorsMode();
  const plans = plansMode();
  // Not echoed: a mistyped list may hold account ids.
  const mistyped = (value: string | undefined) => Boolean(value && value !== "false");
  if (mode === "off" && mistyped(process.env.STRALE_MONITORS_ENABLED)) {
    logWarn("paid-monitors-switch-not-understood", "STRALE_MONITORS_ENABLED is set to a value that does not parse; monitors stay off");
  }
  if (plans === "off" && mistyped(plansSwitch())) {
    logWarn("plans-switch-not-understood", "STRALE_PLANS_ENABLED is set to a value that does not parse; monthly plans stay off");
  }
  if (mode === "off" && plans === "off") {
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
  log.info({ label: "paid-monitors-started", mode, plans }, "paid-monitors-started");
  return true;
}
