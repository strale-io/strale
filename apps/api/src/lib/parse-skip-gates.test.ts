/**
 * Cluster 2 Phase 2: parseSkipGates CLI helper tests (scripts/onboard.ts).
 */

import { describe, it, expect } from "vitest";
import { parseSkipGates } from "../../scripts/onboard.js";

describe("parseSkipGates (CLI parse for --skip-gates)", () => {
  it("returns empty array when input is undefined", () => {
    expect(parseSkipGates(undefined)).toEqual([]);
  });

  it("parses a single gate with reason", () => {
    expect(parseSkipGates("gate1_manifest:testing hotfix")).toEqual([
      { gate: "gate1_manifest", reason: "testing hotfix" },
    ]);
  });

  it("parses multiple gates separated by comma", () => {
    const result = parseSkipGates("gate1_manifest:r1,gate3_schema:r2");
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ gate: "gate1_manifest", reason: "r1" });
    expect(result[1]).toEqual({ gate: "gate3_schema", reason: "r2" });
  });

  it("preserves colons within the reason string", () => {
    // gate:reason split is on first colon only; extra colons are part of reason
    expect(parseSkipGates("gate1_manifest:see ticket AB:123")).toEqual([
      { gate: "gate1_manifest", reason: "see ticket AB:123" },
    ]);
  });

  it("trims whitespace around the gate name", () => {
    expect(parseSkipGates("  gate1_manifest  :reason")).toEqual([
      { gate: "gate1_manifest", reason: "reason" },
    ]);
  });

  it("throws on malformed entry (missing reason)", () => {
    expect(() => parseSkipGates("gate1_manifest")).toThrow(/Invalid --skip-gates entry/);
  });

  it("throws on malformed entry (missing gate)", () => {
    expect(() => parseSkipGates(":just a reason")).toThrow(/Invalid --skip-gates entry/);
  });

  it("throws on malformed entry within a multi-entry string", () => {
    expect(() => parseSkipGates("gate1:reason,bad_entry")).toThrow(/Invalid --skip-gates entry/);
  });
});
