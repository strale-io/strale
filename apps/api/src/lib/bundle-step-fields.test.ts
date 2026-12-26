import { describe, expect, it, vi } from "vitest";

const { executor } = vi.hoisted(() => ({ executor: vi.fn() }));
vi.mock("../db/index.js", () => ({ getDb: () => ({
  select: () => ({ from: () => ({ where: () => {
    const rows = [{ slug: "meta-extract", capabilityType: "deterministic", isActive: true, visible: true, lifecycleState: "active" }];
    return Object.assign(Promise.resolve(rows), { orderBy: async () => [{
      capabilitySlug: "meta-extract", stepOrder: 0, inputMap: { url: "$input.url" },
      canParallel: false, parallelGroup: null, gateCondition: null,
    }] });
  } }) }),
}) }));
vi.mock("../capabilities/index.js", () => ({ getExecutor: () => executor }));
vi.mock("../capabilities/guarded-executor.js", async (original) => ({
  ...await original<typeof import("../capabilities/guarded-executor.js")>(),
  assertGuardedAllow: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./invocation-facts.js", () => ({ recordPaidInvocation: vi.fn().mockResolvedValue(undefined) }));

import { bundleStepOutput } from "./bundle-step-fields.js";
import { executeSolution } from "./solution-executor.js";

const OUTPUT = { url: "u", title: "t", json_ld: [], hreflang: {}, structured_data: {}, limits_reached: [] };

describe("bundleStepOutput", () => {
  it("a bundle returns meta-extract as it was before its new fields", async () => {
    executor.mockResolvedValue({ output: OUTPUT, provenance: { source: "test" } });
    const result = await executeSolution("test-solution", { url: "u" }, { userId: null });
    expect(result?.errors).toEqual([]);
    expect(result?.steps["meta-extract"]).toEqual({ url: "u", title: "t", json_ld: [] });
    // The tool's own answer is untouched.
    expect(OUTPUT).toHaveProperty("hreflang");
  });

  it("a bundle still says when one of the fields it returns was cut", async () => {
    const about = ["description: cut to 100,000 characters.", "og.title: cut to 100,000 characters.", "json_ld: not every block is returned, only the first 1,000.", "feeds: only the first 500 are returned."];
    const other = ["hreflang and structured_data: only the first 4,194,304 characters of the page are read.", "hreflang.alternates: only the first 500 are returned.", "structured_data.items: only the first 200 are returned."];
    executor.mockResolvedValue({ output: { ...OUTPUT, limits_reached: [...other, ...about] }, provenance: { source: "test" } });
    const result = await executeSolution("test-solution", { url: "u" }, { userId: null });
    expect(result?.steps["meta-extract"]).toEqual({ url: "u", title: "t", json_ld: [], limits_reached: about });
    expect(bundleStepOutput("meta-extract", { ...OUTPUT, limits_reached: other })).not.toHaveProperty("limits_reached");
  });

  it("leaves every other tool's output alone, the same fields included", () => {
    const output = { hreflang: 1, limits_reached: 2 };
    expect(bundleStepOutput("seo-audit", output)).toBe(output);
  });
});
