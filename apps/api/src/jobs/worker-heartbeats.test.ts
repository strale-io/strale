/**
 * Audit 2026-12-20: auto top-up (card charges) and async jobs (callbacks and
 * the 90-day purge) wrote no heartbeat, so a stalled loop never showed on
 * /health/jobs. Each now marks success on a clean tick and only then.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const markJobSuccess = vi.fn();
const markJobNotStarted = vi.fn();
const state = { topUpThrows: false, purgeThrows: false, offersLive: true };

vi.mock("../lib/job-heartbeats.js", () => ({ markJobSuccess, markJobNotStarted }));
vi.mock("../lib/log.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  logError: vi.fn(),
  logWarn: vi.fn(),
}));
vi.mock("../db/index.js", () => ({
  getDb: () => ({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      if (state.purgeThrows) throw new Error("db down");
      return fn({ execute: async () => [{ acquired: false }] });
    },
  }),
}));
vi.mock("../lib/auto-topup.js", () => ({
  reconcilePending: async () => {
    if (state.topUpThrows) throw new Error("stripe down");
    return 0;
  },
  recoverStaleCharges: async () => 0,
  claimCharges: async () => [],
  chargeClaimed: async () => "charged",
}));
vi.mock("../lib/stripe.js", () => ({ getStripe: () => ({}) }));
vi.mock("../lib/stripe-webhook-events.js", () => ({ checkStripeWebhookEvents: async () => undefined }));
vi.mock("../lib/topup-bonus.js", () => ({ topUpOffersLive: () => state.offersLive }));
vi.mock("../lib/jobs/callbacks.js", () => ({ claimDueCallbacks: async () => [], sendClaimed: vi.fn() }));

const savedStripe = process.env.STRIPE_SECRET_KEY;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  markJobSuccess.mockReset();
  markJobNotStarted.mockReset();
  Object.assign(state, { topUpThrows: false, purgeThrows: false, offersLive: true });
  process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
});

afterEach(() => {
  vi.useRealTimers();
  if (savedStripe === undefined) delete process.env.STRIPE_SECRET_KEY;
  else process.env.STRIPE_SECRET_KEY = savedStripe;
});

describe("auto top-up heartbeat", () => {
  it("marks success after a clean tick", async () => {
    const { startAutoTopUp } = await import("./auto-topup.js");
    startAutoTopUp();
    await vi.advanceTimersByTimeAsync(46_000);
    expect(markJobSuccess).toHaveBeenCalledWith("auto-topup");
  });

  it("does not mark success when the tick fails", async () => {
    state.topUpThrows = true;
    const { startAutoTopUp } = await import("./auto-topup.js");
    startAutoTopUp();
    await vi.advanceTimersByTimeAsync(46_000);
    expect(markJobSuccess).not.toHaveBeenCalled();
  });

  it("reports itself deliberately off when top-up offers are switched off", async () => {
    // Review of batch 0.6: the launch/rollback switch must not page.
    state.offersLive = false;
    const { startAutoTopUp } = await import("./auto-topup.js");
    startAutoTopUp();
    expect(markJobNotStarted).toHaveBeenCalledWith("auto-topup");
  });

  it("reports itself deliberately off without a Stripe key", async () => {
    delete process.env.STRIPE_SECRET_KEY;
    const { startAutoTopUp } = await import("./auto-topup.js");
    startAutoTopUp();
    expect(markJobNotStarted).toHaveBeenCalledWith("auto-topup");
  });

  it("stays unmarked, so it goes stale and pages, when production has no Stripe key", async () => {
    // Review of batch 0.6: a key dropped from Railway must not read as green.
    delete process.env.STRIPE_SECRET_KEY;
    vi.stubEnv("NODE_ENV", "production");
    try {
      const { startAutoTopUp } = await import("./auto-topup.js");
      startAutoTopUp();
      await vi.advanceTimersByTimeAsync(46_000);
      expect(markJobNotStarted).not.toHaveBeenCalled();
      expect(markJobSuccess).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("does not report itself off when it starts", async () => {
    const { startAutoTopUp } = await import("./auto-topup.js");
    startAutoTopUp();
    expect(markJobNotStarted).not.toHaveBeenCalled();
  });
});

describe("async jobs heartbeat", () => {
  it("marks success after a clean tick", async () => {
    const { startAsyncJobs } = await import("./async-jobs.js");
    startAsyncJobs();
    await vi.advanceTimersByTimeAsync(51_000);
    expect(markJobSuccess).toHaveBeenCalledWith("async-jobs");
  });

  it("does not mark success when the purge fails", async () => {
    state.purgeThrows = true;
    const { startAsyncJobs } = await import("./async-jobs.js");
    startAsyncJobs();
    await vi.advanceTimersByTimeAsync(51_000);
    expect(markJobSuccess).not.toHaveBeenCalled();
  });
});
