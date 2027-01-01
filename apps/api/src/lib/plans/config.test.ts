import { describe, expect, it } from "vitest";
import { parsePlanOffers, PLAN_LEVELS } from "./config.js";
import { dealFromPrice } from "./stripe-objects.js";

const one = (entry: unknown, key = "level-1") => parsePlanOffers(JSON.stringify({ [key]: entry }));

describe("STRALE_PLAN_PRICES", () => {
  it("sells nothing when empty", () => {
    for (const raw of [undefined, "", "  ", "{}"]) expect(parsePlanOffers(raw)).toEqual({ offers: [], problem: null });
  });

  it("reads the plans in level order, with the limits from the code", () => {
    const { offers, problem } = parsePlanOffers(JSON.stringify({
      "level-2": { name: "B", monthly_cents: 2000, credit_cents: 100 },
      "level-1": { name: " A ", monthly_cents: 1000, credit_cents: 0 },
    }));
    expect(problem).toBeNull();
    expect(offers.map((o) => [o.key, o.name, o.monthlyCents, o.creditCents])).toEqual([["level-1", "A", 1000, 0], ["level-2", "B", 2000, 100]]);
    expect(offers[0]!.limits).toEqual(PLAN_LEVELS[0]!.limits);
  });

  it.each([
    ["an unknown plan", () => one({ name: "A", monthly_cents: 1000, credit_cents: 0 }, "level-9")],
    ["no name", () => one({ monthly_cents: 1000, credit_cents: 0 })],
    ["no credit given", () => one({ name: "A", monthly_cents: 1000 })],
    ["more credit than price", () => one({ name: "A", monthly_cents: 1000, credit_cents: 1001 })],
    ["a price in text", () => one({ name: "A", monthly_cents: "1000", credit_cents: 0 })],
    ["part of a cent", () => one({ name: "A", monthly_cents: 1000.5, credit_cents: 0 })],
    ["a price in euros by mistake", () => one({ name: "A", monthly_cents: 9, credit_cents: 0 })],
    ["a null entry", () => one(null)],
    ["a list", () => parsePlanOffers("[]")],
    ["broken JSON", () => parsePlanOffers("{")],
    ["one wrong entry among good ones", () => parsePlanOffers(JSON.stringify({ "level-1": { name: "A", monthly_cents: 1000, credit_cents: 0 }, "level-2": {} }))],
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

describe("dealFromPrice", () => {
  const price = (metadata: Record<string, string>) => dealFromPrice({ metadata });
  it("reads what was sold, and never guesses the credit", () => {
    expect(price({ strale_plan: "level-1", strale_credit_cents: "300" })).toEqual({ kind: "deal", planKey: "level-1", creditCents: 300 });
    expect(price({})).toEqual({ kind: "not_a_plan" });
    expect(dealFromPrice(null)).toEqual({ kind: "not_a_plan" });
    expect(price({ strale_plan: "gone", strale_credit_cents: "300" }).kind).toBe("unreadable");
    for (const bad of ["", "-1", "3.5", "1e9", "99999999"]) expect(price({ strale_plan: "level-1", strale_credit_cents: bad }).kind).toBe("unreadable");
  });
});
