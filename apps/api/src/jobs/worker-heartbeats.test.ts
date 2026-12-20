/**
 * Audit 2026-12-20: auto top-up (card charges) and async jobs (callbacks and
 * the 90-day purge) wrote no heartbeat, so a stalled loop never showed on
 * /health/jobs. Each now marks success on a clean tick and only then.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const markJobSuccess = vi.fn();
const state = { topUpThrows: false, purgeThrows: false };

vi.mock("../lib/job-heartbeats.js", () => ({ markJobSuccess }));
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
vi.mock("../lib/topup-bonus.js", () => ({ topUpOffersLive: () => true }));
vi.mock("../lib/jobs/callbacks.js", () => ({ claimDueCallbacks: async () => [], sendClaimed: vi.fn() }));

const savedStripe = process.env.STRIPE_SECRET_KEY;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  markJobSuccess.mockReset();
  Object.assign(state, { topUpThrows: false, purgeThrows: false });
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
