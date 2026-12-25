import { describe, expect, it } from "vitest";
import { getDirectExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import "./data-quality-check.js";

const data = [{ name: "Alice", age: 30 }, { name: " Bob", age: 25 }];
const run = (input: Record<string, unknown>) => getDirectExecutor("data-quality-check")!({ data, ...input });

describe("data-quality-check rules", () => {
  it("reads rules: null as not given, since the manifest makes rules optional", async () => {
    const { output } = await run({ rules: null });
    expect(output).toEqual((await run({})).output);
    expect(output).toMatchObject({ issue_count: 1, issues: [{ field: "name", issue_type: "whitespace_padding" }] });
  });

  it.each([[null], ["not_empty"], [["name"]]])("refuses a rule that is not an object (%j) instead of crashing or ignoring it", async (rule) => {
    const err = await run({ rules: [{ field: "name", check: "not_empty" }, rule] }).then(() => null, (e: unknown) => e);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect((err as Error).message).toBe("'rules' must be a list of objects, but item 1 is not one.");
  });

  it("applies valid rules as before", async () => {
    const { output } = await run({ rules: [{ field: "age", check: "range", min: 28 }] });
    expect(output).toMatchObject({ invalid_rows: 1, issues: [{ row_index: 1, issue_type: "out_of_range" }] });
  });
});
