/**
 * Auto top-up charger (lib/auto-topup.ts). A 60s tick: first re-read charges
 * Stripe left in `processing` and look up attempts left holding a key, then
 * claim and charge accounts whose balance is below their threshold.
 *
 * Starts only when the launch switch is on (TOPUP_OFFERS_LIVE) and Stripe is
 * configured. Replicas are kept apart by the claim's SKIP LOCKED and lease;
 * double charges are prevented by the per-attempt key and its recovery, not
 * by this loop (see lib/auto-topup.ts).
 */
import { getDb } from "../db/index.js";
import { claimCharges, chargeClaimed, reconcilePending, recoverStaleCharges } from "../lib/auto-topup.js";
import { log, logError } from "../lib/log.js";
import { getStripe } from "../lib/stripe.js";
import { checkStripeWebhookEvents } from "../lib/stripe-webhook-events.js";
import { topUpOffersLive } from "../lib/topup-bonus.js";
import { markJobNotStarted, markJobSuccess } from "../lib/job-heartbeats.js";

const TICK_INTERVAL_MS = 60_000;
const STARTUP_DELAY_MS = 45_000;

export async function runAutoTopUpTickOnce(): Promise<{ settled: number; outcomes: Record<string, number> }> {
  const db = getDb();
  const stripe = getStripe();
  const settled = (await reconcilePending(db, stripe)) + (await recoverStaleCharges(db, stripe));
  const claims = await claimCharges(db);
  const outcomes: Record<string, number> = {};
  for (const claim of claims) {
    const outcome = await chargeClaimed(db, stripe, claim);
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  }
  if (settled > 0 || claims.length > 0) {
    log.info({ label: "auto-topup-tick", settled, claimed: claims.length, outcomes }, "auto-topup-tick");
  }
  return { settled, outcomes };
}

let tickRunning = false;
async function guardedTick(): Promise<void> {
  if (tickRunning) return;
  tickRunning = true;
  try {
    await runAutoTopUpTickOnce();
    // Card charges for auto top-up run here; a stalled loop must show on
    // /health/jobs (audit 2026-12-20), so success is marked only on a clean tick.
    markJobSuccess("auto-topup");
  } catch (err) {
    logError("auto-topup-tick-unhandled", err);
  } finally {
    tickRunning = false;
  }
}

export function startAutoTopUp(): void {
  if (!topUpOffersLive()) {
    markJobNotStarted("auto-topup");
    return;
  }
  if (!process.env.STRIPE_SECRET_KEY) {
    log.warn({ label: "auto-topup-not-started" }, "auto-topup-not-started: STRIPE_SECRET_KEY unset");
    // Off on purpose only outside production. In production a missing key is a
    // fault: offers are live, so leaving the heartbeat unset lets /health/jobs
    // go stale and production-watch page (review of batch 0.6).
    if ((process.env.NODE_ENV ?? "").toLowerCase() !== "production") markJobNotStarted("auto-topup");
    return;
  }
  setTimeout(() => {
    // Pages if Stripe does not send the events disputes and the backup path need.
    void checkStripeWebhookEvents(getStripe());
    void guardedTick();
    setInterval(() => void guardedTick(), TICK_INTERVAL_MS).unref();
  }, STARTUP_DELAY_MS).unref();
}
