import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ alerts: [] as Array<{ subject: string; body: string }>, logged: [] as string[] }));
vi.mock("../alert-once.js", () => ({ alertOnce: async (_key: string, _ms: number, alert: { subject: string; body: string }) => { world.alerts.push(alert); return true; } }));
vi.mock("../log.js", () => ({ log: {}, logError: (label: string) => { world.logged.push(label); } }));

import { parsePlanOffers, PLAN_LEVELS, reportPlanPriceProblem } from "./config.js";
import { dealFromPrice } from "./stripe-objects.js";

const one = (entry: unknown, key = "sites-25") => parsePlanOffers(JSON.stringify({ [key]: entry }));

describe("STRALE_PLAN_PRICES", () => {
  it("sells nothing when empty", () => {
    for (const raw of [undefined, "", "  ", "{}"]) expect(parsePlanOffers(raw)).toEqual({ offers: [], problem: null });
  });

  it("reads the plans in level order, with the limits from the code", () => {
    const { offers, problem } = parsePlanOffers(JSON.stringify({
      "sites-100": { name: "B", monthly_cents: 2000, credit_cents: 100 },
      "sites-25": { name: " A ", monthly_cents: 1000, credit_cents: 0 },
    }));
    expect(problem).toBeNull();
    expect(offers.map((o) => [o.key, o.name, o.monthlyCents, o.creditCents])).toEqual([["sites-25", "A", 1000, 0], ["sites-100", "B", 2000, 100]]);
    expect(offers[0]!.limits).toEqual(PLAN_LEVELS[0]!.limits);
  });

  it.each([
    ["an unknown plan", () => one({ name: "A", monthly_cents: 1000, credit_cents: 0 }, "sites-9")],
    ["no name", () => one({ monthly_cents: 1000, credit_cents: 0 })],
    ["no credit given", () => one({ name: "A", monthly_cents: 1000 })],
    ["more credit than price", () => one({ name: "A", monthly_cents: 1000, credit_cents: 1001 })],
    ["a price in text", () => one({ name: "A", monthly_cents: "1000", credit_cents: 0 })],
    ["part of a cent", () => one({ name: "A", monthly_cents: 1000.5, credit_cents: 0 })],
    ["a price in euros by mistake", () => one({ name: "A", monthly_cents: 9, credit_cents: 0 })],
    ["a null entry", () => one(null)],
    ["a list", () => parsePlanOffers("[]")],
    ["broken JSON", () => parsePlanOffers("{")],
    ["one wrong entry among good ones", () => parsePlanOffers(JSON.stringify({ "sites-25": { name: "A", monthly_cents: 1000, credit_cents: 0 }, "sites-100": {} }))],
  ])("sells nothing at all with %s", (_what, parse) => {
    const { offers, problem } = parse();
    expect(offers).toEqual([]);
    expect(problem).toBeTruthy();
  });

  it("keeps every level above the one before", () => {
    PLAN_LEVELS.slice(1).forEach((plan, i) => {
      const below = PLAN_LEVELS[i]!;
      expect(plan.level).toBeGreaterThan(below.level);
      expect(plan.limits.maxSites).toBeGreaterThan(below.limits.maxSites);
      expect(plan.limits.minCheckMinutes).toBeLessThanOrEqual(below.limits.minCheckMinutes);
    });
  });
});

describe("at start", () => {
  afterEach(() => { vi.unstubAllEnvs(); world.alerts.length = 0; world.logged.length = 0; });

  it("logs and alerts when the prices cannot be read", async () => {
    vi.stubEnv("STRALE_PLAN_PRICES", '{"sites-25": {"name": "A", "monthly_cents": 9, "credit_cents": 0}}');
    await reportPlanPriceProblem();
    expect(world.logged).toEqual(["plan-prices-unreadable"]);
    expect(world.alerts).toHaveLength(1);
    expect(world.alerts[0]!.body).toContain("'sites-25' needs monthly_cents from 100 to 100000");
  });

  it.each([undefined, "", JSON.stringify({ "sites-25": { name: "A", monthly_cents: 1000, credit_cents: 0 } })])("says nothing with %s", async (raw) => {
    vi.stubEnv("STRALE_PLAN_PRICES", raw);
    await reportPlanPriceProblem();
    expect([world.logged, world.alerts]).toEqual([[], []]);
  });

  it("runs when the API starts", () => {
    expect(readFileSync(new URL("../../index.ts", import.meta.url), "utf8")).toMatch(/await reportPlanPriceProblem\(\)|void reportPlanPriceProblem\(\)/);
  });
});

describe("dealFromPrice", () => {
  const price = (metadata: Record<string, string>) => dealFromPrice({ metadata });
  it("reads what was sold, and never guesses the credit", () => {
    expect(price({ strale_plan: "sites-25", strale_credit_cents: "300" })).toEqual({ kind: "deal", planKey: "sites-25", creditCents: 300 });
    expect(price({})).toEqual({ kind: "not_a_plan" });
    expect(dealFromPrice(null)).toEqual({ kind: "not_a_plan" });
    expect(price({ strale_plan: "gone", strale_credit_cents: "300" }).kind).toBe("unreadable");
    for (const bad of ["", "-1", "3.5", "1e9", "99999999"]) expect(price({ strale_plan: "sites-25", strale_credit_cents: bad }).kind).toBe("unreadable");
  });
});
