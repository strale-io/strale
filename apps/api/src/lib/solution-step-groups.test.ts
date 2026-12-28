import { describe, expect, it, vi } from "vitest";

vi.mock("../db/index.js", () => ({ getDb: () => ({ select: () => ({ from: () => ({ where: async () => [] }) }) }) }));
import { validateSolution } from "./onboarding-gates.js";
import { unreadableRef } from "./solution-step-groups.js";

/** Steps numbered from 1, each with its parallel group. */
const steps = (...groups: Array<number | null>) => groups.map((parallelGroup, i) => ({ stepOrder: i + 1, parallelGroup }));

describe("unreadableRef", () => {
  it.each<[string, Array<number | null>, number, string, RegExp | null]>([
    ["an earlier step", [null, null], 1, "$steps[0].x", null],
    ["a step of an earlier group", [1, 1, 2], 2, "$steps[1].x", null],
    ["a sibling", [1, 1], 1, "$steps[0].x", /same parallel group \(1\)/],
    ["itself", [null, null], 1, "$steps[1].x", /does not run before/],
    ["a later step", [null, null], 0, "$steps[1].x", /does not run before/],
    // Group 1 starts with step 1, so its third step runs before step 2.
    ["an earlier step whose group starts later", [1, null, 1], 2, "$steps[1].x", /does not run before/],
    ["a step that is not there", [null, null], 1, "$steps[7].x", /does not exist/],
    ["all results, alone in its group", [1, 1, null], 2, "$all_results", null],
    ["all results, alone in a numbered group", [1, 1, 2], 2, "$all_results", null],
    ["all results beside a sibling", [null, 1, 1], 2, "$all_results", /leaves out the other steps of parallel group 1/],
    ["an input", [1, 1], 1, "$input.x", null],
    ["a fixed value", [1, 1], 1, "x", null],
  ])("%s", (_label, groups, index, ref, why) => {
    if (why) expect(unreadableRef(steps(...groups), index, ref)).toMatch(why);
    else expect(unreadableRef(steps(...groups), index, ref)).toBeNull();
  });
});

describe("validateSolution", () => {
  const validate = (inputMap: Record<string, string>, group: number | null) => validateSolution("example", { properties: { repo: {} } }, [
    { capabilitySlug: "first", stepOrder: 1, parallelGroup: 1, inputMap: { repo: "$input.repo" } },
    { capabilitySlug: "second", stepOrder: 2, parallelGroup: group, inputMap },
  ]);

  it.each([["$steps[0].license"], ["$all_results"]])("rejects %s from the same group and accepts it from the next", async (ref) => {
    expect(await validate({ x: ref }, 1)).toEqual([expect.objectContaining({ gate: "gate4a_step_ordering", severity: "error" })]);
    expect(await validate({ x: ref }, 2)).toEqual([]);
    expect(await validate({ x: ref }, null)).toEqual([]);
  });
});
