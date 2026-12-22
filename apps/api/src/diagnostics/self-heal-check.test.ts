import { describe, it, expect, vi } from "vitest";

// The diagnostic module loads dotenv and imports the DB module at the top;
// check 2 touches neither, so stub both to keep this test offline.
vi.mock("dotenv", () => ({ config: () => ({}) }));
vi.mock("../db/index.js", () => ({ getDb: () => { throw new Error("no DB in this test"); } }));

const { check2 } = await import("./self-heal-check.js");

describe("self-heal diagnostic check 2 (remediation dry-run)", () => {
  it("passes every fixed case against the current classifiers", () => {
    const r = check2();
    const failures = r.details.filter((d) => d.trimStart().startsWith("FAIL"));
    expect(failures).toEqual([]);
    expect(r.passed).toBe(true);
  });

  it("files a required-input rejection as test_design in the adaptive classifier", () => {
    const r = check2();
    expect(r.details).toContain("  OK: Missing input (required field)");
  });
});
