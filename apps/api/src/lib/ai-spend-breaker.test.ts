/**
 * Daily AI spend breaker (audit item 1.2). Fail-before: with no breaker an
 * Anthropic request is never refused however much has been spent today.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const alertOnce = vi.fn().mockResolvedValue(true);
vi.mock("./alert-once.js", () => ({ alertOnce: (...a: unknown[]) => alertOnce(...a) }));

const { warnMock } = vi.hoisted(() => ({ warnMock: vi.fn() }));
vi.mock("./log.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("./log.js")>()), logWarn: warnMock }));

const executed: unknown[] = [];
vi.mock("../db/index.js", () => ({
  getDb: () => ({
    execute: async (q: unknown) => {
      executed.push(q);
      return [{ cost_cents: "12.5" }];
    },
  }),
}));

import {
  AI_DAILY_CAP_CENTS,
  AI_SPEND_REFUSAL_PREFIX,
  CACHE_TTL_MS,
  assertAiSpendAllowed,
  configureAiSpendBreakerForTest,
  currentCapCents,
  recordAiSpend,
  type AiSpendStore,
} from "./ai-spend-breaker.js";
import { CapabilityRefusalError, isCapabilityRefusal, REFUSAL_MESSAGE_PATTERNS } from "./capability-refusal.js";
import { classifyTransactionFailure } from "./transaction-failure-taxonomy.js";
import { MODELS } from "./models.js";

function memoryStore(initial = 0) {
  const totals = new Map<string, number>();
  const store: AiSpendStore = {
    read: vi.fn(async (day) => totals.get(day) ?? initial),
    add: vi.fn(async (day, cents) => void totals.set(day, (totals.get(day) ?? initial) + cents)),
  };
  return { store, totals };
}

// Haiku-class usage that costs a known amount: 1M input tokens ~ $1.
const BIG_USAGE = { input_tokens: 1_000_000, output_tokens: 0 };

let clock = Date.parse("2026-12-21T10:00:00Z");
beforeEach(() => {
  alertOnce.mockClear();
  warnMock.mockClear();
  executed.length = 0;
  clock = Date.parse("2026-12-21T10:00:00Z");
  delete process.env.AI_DAILY_SPEND_CAP_CENTS;
});
afterEach(() => configureAiSpendBreakerForTest());

describe("assertAiSpendAllowed", () => {
  it("allows a request while today's spend is under the cap", async () => {
    const { store } = memoryStore(AI_DAILY_CAP_CENTS - 1);
    configureAiSpendBreakerForTest({ store, now: () => clock });
    await expect(assertAiSpendAllowed()).resolves.toBeUndefined();
  });

  it("refuses with a typed, unbilled refusal once the cap is reached, and raises a critical alert", async () => {
    const { store } = memoryStore(AI_DAILY_CAP_CENTS);
    configureAiSpendBreakerForTest({ store, now: () => clock });
    const err = await assertAiSpendAllowed().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CapabilityRefusalError);
    expect((err as Error).message.startsWith(AI_SPEND_REFUSAL_PREFIX)).toBe(true);
    expect(alertOnce).toHaveBeenCalledWith(
      expect.stringContaining("ai-spend-100-2026-12-21"),
      expect.any(Number),
      expect.objectContaining({ severity: "critical" }),
    );
  });

  it("the refusal is health-neutral and not filed as an upstream or internal fault", async () => {
    const { store } = memoryStore(AI_DAILY_CAP_CENTS);
    configureAiSpendBreakerForTest({ store, now: () => clock });
    const err = (await assertAiSpendAllowed().catch((e: unknown) => e)) as Error;
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(REFUSAL_MESSAGE_PATTERNS.some((p) => err.message.startsWith(p))).toBe(true);
    // Not "internal" (a defect) and not "upstream" (a vendor fault): a rationing
    // refusal must not count against any capability's quality.
    const cls = classifyTransactionFailure(err.message);
    expect(["internal", "upstream", "timeout"]).not.toContain(cls);
  });

  it("the cap can be raised by env without a deploy; bad values fall back", () => {
    process.env.AI_DAILY_SPEND_CAP_CENTS = "900";
    expect(currentCapCents()).toBe(900);
    process.env.AI_DAILY_SPEND_CAP_CENTS = "-3";
    expect(currentCapCents()).toBe(AI_DAILY_CAP_CENTS);
    process.env.AI_DAILY_SPEND_CAP_CENTS = "abc";
    expect(currentCapCents()).toBe(AI_DAILY_CAP_CENTS);
  });

  it("a new UTC day starts from zero", async () => {
    const { store } = memoryStore(0);
    (store.read as ReturnType<typeof vi.fn>).mockImplementation(async (day: string) =>
      day === "2026-12-21" ? 10_000 : 0,
    );
    configureAiSpendBreakerForTest({ store, now: () => clock });
    await expect(assertAiSpendAllowed()).rejects.toBeInstanceOf(CapabilityRefusalError);
    clock = Date.parse("2026-12-22T00:00:01Z");
    await expect(assertAiSpendAllowed()).resolves.toBeUndefined();
  });

  it("fails open when the store is down, and still counts this process's own spend", async () => {
    const store: AiSpendStore = {
      read: vi.fn().mockRejectedValue(new Error("db down")),
      add: vi.fn().mockRejectedValue(new Error("db down")),
    };
    configureAiSpendBreakerForTest({ store, now: () => clock });
    await expect(assertAiSpendAllowed()).resolves.toBeUndefined();
    for (let i = 0; i < 6; i++) recordAiSpend(MODELS.capability_default.id, BIG_USAGE);
    await expect(assertAiSpendAllowed()).rejects.toBeInstanceOf(CapabilityRefusalError);
  });
});

describe("recordAiSpend unpriced warning", () => {
  it("warns once for an unpriced model that reports tokens, and stays silent without usage", () => {
    const { store } = memoryStore(0);
    configureAiSpendBreakerForTest({ store, now: () => clock });
    recordAiSpend("unpriced-model-x", undefined);
    expect(warnMock).not.toHaveBeenCalledWith("ai-spend-unpriced", expect.anything());
    recordAiSpend("unpriced-model-x", { input_tokens: 10, output_tokens: 5 });
    recordAiSpend("unpriced-model-x", { input_tokens: 10, output_tokens: 5 });
    const calls = warnMock.mock.calls.filter((c) => c[0] === "ai-spend-unpriced");
    expect(calls).toHaveLength(1);
    expect(store.add).not.toHaveBeenCalled();
  });
});

describe("recordAiSpend", () => {
  it("writes the estimated cost to the store and trips the breaker without waiting for a re-read", async () => {
    const { store } = memoryStore(0);
    configureAiSpendBreakerForTest({ store, now: () => clock });
    await assertAiSpendAllowed();
    for (let i = 0; i < 6; i++) recordAiSpend(MODELS.capability_default.id, BIG_USAGE);
    expect(store.add).toHaveBeenCalled();
    await expect(assertAiSpendAllowed()).rejects.toBeInstanceOf(CapabilityRefusalError);
  });

  it("alerts at 50% and 80% once each, as warnings", async () => {
    const { store } = memoryStore(0);
    configureAiSpendBreakerForTest({ store, now: () => clock });
    await assertAiSpendAllowed();
    for (let i = 0; i < 5; i++) recordAiSpend(MODELS.capability_default.id, BIG_USAGE);
    await new Promise((r) => setTimeout(r, 10));
    const keys = alertOnce.mock.calls.map((c) => c[0] as string);
    expect(keys.filter((k) => k.includes("ai-spend-50-"))).toHaveLength(1);
    expect(keys.filter((k) => k.includes("ai-spend-80-"))).toHaveLength(1);
    expect(alertOnce.mock.calls.find((c) => (c[0] as string).includes("ai-spend-50-"))![2].severity).toBe("warning");
  });

  it("ignores a missing or unknown usage block without throwing", () => {
    const { store } = memoryStore(0);
    configureAiSpendBreakerForTest({ store, now: () => clock });
    expect(() => recordAiSpend("not-a-model", BIG_USAGE)).not.toThrow();
    expect(() => recordAiSpend(MODELS.capability_default.id, undefined)).not.toThrow();
    expect(store.add).not.toHaveBeenCalled();
  });
});

describe("default database store: bind-parameter shape (DEC-20260504-A)", () => {
  it("never sends a Date to the SQL bind encoder", async () => {
    configureAiSpendBreakerForTest({ now: () => clock }); // default dbStore, mocked getDb
    await assertAiSpendAllowed(); // read
    recordAiSpend(MODELS.capability_default.id, BIG_USAGE); // write
    await new Promise((r) => setTimeout(r, 10));
    expect(executed.length).toBeGreaterThanOrEqual(2);
    for (const q of executed) {
      const chunks = (q as { queryChunks?: unknown[] }).queryChunks ?? [];
      for (const c of chunks) {
        expect(c instanceof Date).toBe(false);
        expect(Buffer.isBuffer(c)).toBe(false);
      }
    }
  });

  it("reads the cache at most once per window", async () => {
    configureAiSpendBreakerForTest({ now: () => clock });
    await assertAiSpendAllowed();
    await assertAiSpendAllowed();
    expect(executed.length).toBe(1);
    clock += CACHE_TTL_MS + 1;
    await assertAiSpendAllowed();
    expect(executed.length).toBe(2);
  });
});
