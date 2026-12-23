import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describeCheck, diffChecks, expectedFieldsToChecks, isCheckEnforced, runKnownAnswerCheck } from "./known-answer-checks.js";

describe("expectedFieldsToChecks", () => {
  it("copies field, operator, value and values, and drops reliability", () => {
    expect(expectedFieldsToChecks([
      { field: "cik", operator: "equals", value: "0000320193", reliability: "guaranteed" },
      { field: "status", operator: "one_of", values: ["a", "b"], reliability: "common" },
      { field: "studies", operator: "type", value: "array" },
      { field: "paper", operator: "not_null" },
    ])).toEqual([
      { field: "cik", operator: "equals", value: "0000320193" },
      { field: "status", operator: "one_of", values: ["a", "b"] },
      { field: "studies", operator: "type", value: "array" },
      { field: "paper", operator: "not_null" },
    ]);
  });
  it("keeps falsy values — false and 0 are answers, not absences", () => {
    expect(expectedFieldsToChecks([
      { field: "breached", operator: "equals", value: false },
      { field: "count", operator: "equals", value: 0 },
    ])).toEqual([
      { field: "breached", operator: "equals", value: false },
      { field: "count", operator: "equals", value: 0 },
    ]);
  });
});

describe("diffChecks", () => {
  const next = expectedFieldsToChecks([
    { field: "resolved_id", operator: "equals", value: "W2159974629" },
    { field: "citations", operator: "type", value: "array" },
  ]);
  it("names the fields a resync stops asserting, and the new ones", () => {
    const d = diffChecks({ checks: [
      { field: "resolved_id", operator: "equals", value: "W2159974629" },
      { field: "citations_unavailable", operator: "equals", value: false },
    ] }, next);
    expect(d.removed).toEqual(["citations_unavailable equals false"]);
    expect(d.added).toEqual(["citations type \"array\""]);
    expect(d.changed).toEqual([]);
    expect(d.kept).toBe(1);
  });
  it("reports a field checked differently as changed, not as a drop", () => {
    const d = diffChecks({ checks: [
      { field: "resolved_id", operator: "equals", value: "W1" },
      { field: "citations", operator: "not_null" },
    ] }, next);
    expect(d.removed).toEqual([]);
    expect(d.added).toEqual([]);
    expect(d.changed).toEqual([
      { field: "resolved_id", from: ["resolved_id equals \"W1\""], to: ["resolved_id equals \"W2159974629\""] },
      { field: "citations", from: ["citations not_null"], to: ["citations type \"array\""] },
    ]);
    expect(d.kept).toBe(0);
  });
  it("reads any current shape without throwing", () => {
    for (const cur of [null, undefined, {}, { checks: null }, { checks: [null, 3, { operator: "x" }] }]) {
      expect(diffChecks(cur, next)).toEqual({ removed: [], added: next.map(describeCheck), changed: [], kept: 0 });
    }
  });
});

describe("one mapping, both writers", () => {
  const API = resolve(import.meta.dirname, "../..");
  const WRITERS = ["src/lib/onboarding-pipeline.ts", "scripts/sync-known-answer-fixtures.ts"];
  for (const rel of WRITERS) {
    it(`${rel} calls the shared mapping and keeps no private copy`, () => {
      const src = readFileSync(resolve(API, rel), "utf8");
      expect(src).toMatch(/\bexpectedFieldsToChecks\s*\(/);
      // The retired copies both read `.expected_fields.map(`.
      expect(src).not.toMatch(/expected_fields\.map\s*\(/);
    });
  }
});

describe("isCheckEnforced on a field that may be absent", () => {
  const reliability = { entity: "common", note: "rare", id: "guaranteed" };
  const known = (field: string, operator: string, value?: unknown) =>
    isCheckEnforced({ field, operator, value }, reliability, "known_answer");

  it("holds the known answer to checks by value, on common and rare fields alike", () => {
    expect(known("entity.lei", "equals", "X")).toBe(true);
    expect(known("note", "contains", "X")).toBe(true);
    expect(known("entity.active", "is_true")).toBe(true);
    expect(known("entity.count", "gte", 1)).toBe(true);
  });

  it("still excuses presence, type and clock-stamp checks there", () => {
    expect(known("entity", "not_null")).toBe(false);
    expect(known("entity", "type", "object")).toBe(false);
    expect(known("entity.as_of", "equals", "2026-10-30T09:46:31.924Z")).toBe(false);
  });

  it("keeps other suite types lenient, and guaranteed or unannotated fields strict", () => {
    for (const type of ["schema_check", "edge_case", "piggyback", "dependency_health"]) {
      expect(isCheckEnforced({ field: "entity.lei", operator: "equals", value: "X" }, reliability, type)).toBe(false);
      expect(isCheckEnforced({ field: "id", operator: "not_null" }, reliability, type)).toBe(true);
      expect(isCheckEnforced({ field: "other", operator: "not_null" }, reliability, type)).toBe(true);
    }
    expect(isCheckEnforced({ field: "entity.lei", operator: "not_null" }, null, "known_answer")).toBe(true);
  });
});

describe("runKnownAnswerCheck: frozen clock values (floor alert 2026-12-21)", () => {
  it("holds a frozen vendor release stamp to presence, not to its old value", () => {
    const check = { field: "overture_release", operator: "equals", value: "2026-10-21.0" } as const;
    expect(runKnownAnswerCheck(check, { overture_release: "2026-12-16.0" }).passed).toBe(true);
    expect(runKnownAnswerCheck(check, {}).passed).toBe(false);
  });

  it("does the same for a frozen as_of / accessed_at / updated stamp", () => {
    for (const field of ["as_of", "accessed_at", "updated"]) {
      const check = { field, operator: "equals", value: "2026-10-30T09:46:31.924Z" } as const;
      expect(runKnownAnswerCheck(check, { [field]: "2026-12-21T01:00:00.000Z" }).passed).toBe(true);
    }
  });

  it("still enforces a fixed ISO timestamp on a non-clock field (certificate dates)", () => {
    const check = { field: "registration_date", operator: "equals", value: "2018-03-15T14:26:04.877" } as const;
    expect(runKnownAnswerCheck(check, { registration_date: "2019-01-01T00:00:00" }).passed).toBe(false);
  });

  it("still enforces equals on ordinary fields, plain dates included", () => {
    expect(runKnownAnswerCheck({ field: "status", operator: "equals", value: "active" }, { status: "closed" }).passed).toBe(false);
    expect(runKnownAnswerCheck({ field: "date", operator: "equals", value: "2024-03-01" }, { date: "2024-03-02" }).passed).toBe(false);
  });
});
