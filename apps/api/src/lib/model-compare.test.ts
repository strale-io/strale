import { describe, expect, it, vi } from "vitest";

// The comparison must never open the database: no transactions row, no wallet,
// no usage or test result. Any handle request fails the test.
const getDb = vi.hoisted(() => vi.fn(() => { throw new Error("the comparison must not touch the database"); }));
vi.mock("../db/index.js", () => ({ getDb }));

import { compareRole, summarizeForBus, verdictLine, type PlanItem, type Run } from "./model-compare.js";
import { MODELS, MODEL_CANDIDATES, MODEL_PRICES, withModelOverride } from "./models.js";

const item = (slug: string): PlanItem => ({ slug, input: { secret_input: "SENSITIVE-INPUT" }, manifest: {} as never, module: {} });
const plan = (n: number) => ({ plan: Array.from({ length: n }, (_, i) => item(`tool-${i}`)), skipped: [] });
const run = (model: string, over: Partial<Run> = {}): Run => ({
  model, verdict: "pass", checks_failed: [], ms: 100, cost_cents: 1, known_cost_cents: 1, vendors: [], output: { secret: "SENSITIVE-OUTPUT" }, ...over,
});

describe("compareRole", () => {
  it("stops before the next pair once the cost cap is reached, and says so", async () => {
    const seen: string[] = [];
    const report = await compareRole(
      { role: "capability_default", maxCostCents: 3 },
      { plan: plan(5), run: async (it, model) => { seen.push(`${it.slug}:${model}`); return run(model, { cost_cents: 1 }); } },
    );
    // 2 cents per pair: the cap of 3 lets two pairs run (2 < 3, then 4 >= 3 stops).
    expect(report.runs).toBe(2);
    expect(report.total_cost_cents).toBe(4);
    expect(report.stopped_by_cost_cap).toBe(true);
    expect(report.not_run).toBe(3);
    expect(report.ok).toBe(false);
    expect(verdictLine(report)).toMatch(/cost cap/);
  });

  it("counts unknown-cost runs against the cap (a failing side cannot run free)", async () => {
    const report = await compareRole(
      { role: "capability_default", maxCostCents: 3 },
      { plan: plan(10), run: async (_i, m) => run(m, { cost_cents: null, known_cost_cents: 0.5, verdict: "api_error" }) },
    );
    expect(report.stopped_by_cost_cap).toBe(true);
    expect(report.runs).toBeLessThan(10);
  });

  it("stops at the deadline", async () => {
    const report = await compareRole({ role: "capability_default", maxMs: 0 }, { plan: plan(2), run: async (_i, m) => run(m) });
    expect(report.stopped_by_deadline).toBe(true);
    expect(report.runs).toBe(0);
  });

  it("aggregates both sides and flags a regression", async () => {
    const cand = MODEL_CANDIDATES.capability_default!.entry.id;
    const report = await compareRole(
      { role: "capability_default" },
      { plan: plan(3), run: async (it, model) => (it.slug === "tool-1" && model === cand ? run(model, { verdict: "fail", checks_failed: ["x"] }) : run(model)) },
    );
    expect(report.current_passes).toBe(3);
    expect(report.candidate_passes).toBe(2);
    expect(report.candidate_regressions).toBe(1);
    expect(report.ok).toBe(false);
    expect(report.current_model).toBe(MODELS.capability_default.id);
    expect(report.candidate_model).toBe(cand);
  });

  it("is clean when the candidate matches, and keeps outputs out of the report", async () => {
    const report = await compareRole({ role: "capability_default" }, { plan: plan(2), run: async (_i, m) => run(m) });
    expect(report.ok).toBe(true);
    expect(JSON.stringify(report)).not.toContain("SENSITIVE");
    expect(verdictLine(report)).toMatch(/^Clean/);
  });

  it("with nothing exercised it is inconclusive, never ok", async () => {
    const report = await compareRole({ role: "digest" }, { plan: plan(0) });
    expect(report.ok).toBe(false);
    expect(verdictLine(report)).toMatch(/^Inconclusive/);
  });

  it("opens no database handle", async () => {
    await compareRole({ role: "capability_default" }, { plan: plan(2), run: async (_i, m) => run(m) });
    expect(getDb).not.toHaveBeenCalled();
  });
});

describe("summarizeForBus", () => {
  it("carries counts and short class names, never inputs, outputs or raw messages", async () => {
    const report = await compareRole(
      { role: "capability_default", keepOutput: true },
      { plan: plan(1), run: async (_i, m) => run(m, { verdict: "fail", error: "boom for acme-corp 556000-0000 at /secret/path", checks_failed: ["name=Acme"] }) },
    );
    const text = summarizeForBus(report);
    expect(text).not.toMatch(/SENSITIVE|acme|556000|\/secret|name=Acme/i);
  });
});

describe("withModelOverride", () => {
  it("shows the candidate only inside its own async context", async () => {
    const candidate = MODEL_CANDIDATES.capability_default!;
    const real = MODELS.capability_default.id;
    const realPrice = MODEL_PRICES.capability_default.input;
    let inside = "";
    let insidePrice = 0;
    const other = new Promise<string>((resolve) => setTimeout(() => resolve(MODELS.capability_default.id), 5));
    await withModelOverride("capability_default", candidate, async () => {
      await new Promise((r) => setTimeout(r, 1));
      inside = MODELS.capability_default.id;
      insidePrice = MODEL_PRICES.capability_default.input;
    });
    expect(inside).toBe(candidate.entry.id);
    expect(insidePrice).toBe(candidate.price.input);
    expect(await other).toBe(real); // a concurrent customer call outside the override
    expect(MODELS.capability_default.id).toBe(real);
    expect(MODEL_PRICES.capability_default.input).toBe(realPrice);
  });
});
