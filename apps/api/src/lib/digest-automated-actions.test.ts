/** The weekly digest reports the automatic fixes the test runner logs, and no stale-date "fixes". */
import { describe, expect, it } from "vitest";
import { summarizeTier1Events } from "./digest-compiler.js";

const event = (rule: string, capabilitySlug: string) => ({
  eventType: "auto_remediation", capabilitySlug, details: { rule },
});

describe("digest tier-1 summary", () => {
  it("counts applied fixes under the event type the test runner writes", () => {
    const summary = summarizeTier1Events([
      event("dead_url", "a"), event("dead_url", "a"), event("field_rename", "b"),
    ]);
    expect(summary).toMatchObject({ deadUrlFixes: ["a"], fieldRenameFixes: ["b"] });
  });

  it("has no stale-date fix metric: that rule only proposes", () => {
    expect(summarizeTier1Events([])).not.toHaveProperty("staleDateFixes");
  });
});
