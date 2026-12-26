import { describe, it, expect } from "vitest";
import { resolveInputRef, parsePath, walkPath } from "./solution-executor.js";

describe("resolveInputRef", () => {
  // ── $input.<field> pattern ──────────────────────────────────────────────

  it("resolves $input.<field> to caller inputs", () => {
    const result = resolveInputRef(
      "$input.org_number",
      { org_number: "5567037485" },
      [],
      {},
    );
    expect(result).toBe("5567037485");
  });

  it("resolves $input.<field> with nested field name", () => {
    const result = resolveInputRef(
      "$input.contact_email",
      { contact_email: "test@example.com" },
      [],
      {},
    );
    expect(result).toBe("test@example.com");
  });

  // ── $steps[N].<field> pattern ───────────────────────────────────────────

  it("resolves $steps[0].<field> to first step output", () => {
    const completedSteps = [{ vat_number: "SE556703748501", company_name: "Spotify AB" }];
    const result = resolveInputRef(
      "$steps[0].vat_number",
      {},
      completedSteps,
      {},
    );
    expect(result).toBe("SE556703748501");
  });

  it("returns null for $steps[N].<field> when field is missing from output", () => {
    const completedSteps = [{ company_name: "Spotify AB" }];
    const result = resolveInputRef(
      "$steps[0].nonexistent_field",
      {},
      completedSteps,
      {},
    );
    expect(result).toBeNull();
  });

  it("throws when $steps[N] references an out-of-range step", () => {
    // F-B-016: preallocation means this error is now phrased as "out of
    // range" — completedSteps.length equals steps.length from the start,
    // so the idx-bounds check only fires for indices beyond the solution's
    // authored step count, not for "authored but not yet completed" (which
    // falls through to the $input fallback via the null-slot branch).
    expect(() =>
      resolveInputRef("$steps[5].field", {}, [], {}),
    ).toThrow("step 5 is out of range");
  });

  it("treats not-yet-completed slots (null) as 'fall through to $input'", () => {
    // Previously this case threw. Post-F-B-016, a null slot at an in-range
    // index means "that authored step hasn't completed yet" — resolution
    // falls through to the $input fallback path. Out-of-range still throws.
    const completedSteps = [{ a: 1 }, null];
    expect(
      resolveInputRef("$steps[1].field", { field: "fallback" }, completedSteps, {}),
    ).toBe("fallback");
  });

  // ── $all_results pattern ────────────────────────────────────────────────

  it("resolves $all_results to aggregate of all step results", () => {
    const stepResults = {
      "swedish-company-data": { company_name: "Spotify AB" },
      "vat-validate": { valid: true },
    };
    const result = resolveInputRef("$all_results", {}, [], stepResults);
    expect(result).toEqual({
      "swedish-company-data": { company_name: "Spotify AB" },
      "vat-validate": { valid: true },
    });
  });

  // ── Literal pass-through ────────────────────────────────────────────────

  it("passes through literal string values unchanged", () => {
    expect(resolveInputRef("kyb", {}, [], {})).toBe("kyb");
    expect(resolveInputRef("invoice_fraud", {}, [], {})).toBe("invoice_fraud");
    expect(resolveInputRef("hello world", {}, [], {})).toBe("hello world");
  });

  it("passes through empty string as literal", () => {
    expect(resolveInputRef("", {}, [], {})).toBe("");
  });

  // ── Nested path resolution ────────────────────────────────────────────

  it("resolves two-level nested: $steps[0].license.spdx", () => {
    const steps = [{ license: { spdx: "MIT" } }];
    expect(resolveInputRef("$steps[0].license.spdx", {}, steps, {})).toBe("MIT");
  });

  it("resolves four-level nested: $steps[0].a.b.c.d", () => {
    const steps = [{ a: { b: { c: { d: 42 } } } }];
    expect(resolveInputRef("$steps[0].a.b.c.d", {}, steps, {})).toBe(42);
  });

  it("resolves array index: $steps[0].items[0]", () => {
    const steps = [{ items: ["first", "second"] }];
    expect(resolveInputRef("$steps[0].items[0]", {}, steps, {})).toBe("first");
  });

  it("resolves mixed dot and bracket: $steps[0].items[2].name", () => {
    const steps = [{ items: [{ name: "a" }, { name: "b" }, { name: "c" }] }];
    expect(resolveInputRef("$steps[0].items[2].name", {}, steps, {})).toBe("c");
  });

  it("resolves $input nested: $input.company.name", () => {
    expect(resolveInputRef("$input.company.name", { company: { name: "Stripe" } }, [], {})).toBe("Stripe");
  });

  it("throws on wildcards: $steps[0].items[*]", () => {
    expect(() => resolveInputRef("$steps[0].items[*]", {}, [{ items: [1] }], {}))
      .toThrow("wildcards not supported");
  });

  it("resolves the dependency-risk-check pattern: $steps[0].license.spdx", () => {
    const steps = [{
      name: "express",
      version: "4.18.2",
      license: { spdx: "MIT", is_osi_approved: true, is_copyleft: false },
      risk_score: 94,
    }];
    expect(resolveInputRef("$steps[0].license.spdx", {}, steps, {})).toBe("MIT");
  });
});

// ── Money-integrity 2026-08-12: the billing boundary ─────────────────────────
// The wallet path billed `step_count - errors.length`, counting SKIPPED and
// UNAVAILABLE steps as successes — a solution whose step 1 failed (starving
// downstream inputs) charged full price for ZERO executed checks. Both rails
// now share isSuccessfulStepOutput. Review H-1 refinement: only the
// executor's own markers are non-success — a capability's soft verdict
// ({valid:false, error:"…"} alongside other fields) IS the purchased answer.

import { isSuccessfulStepOutput } from "./solution-executor.js";

describe("isSuccessfulStepOutput (the billing boundary)", () => {
  it("real output counts, including soft negative verdicts", () => {
    expect(isSuccessfulStepOutput({ company_name: "LEGO A/S", status: "active" })).toBe(true);
    // iban-validate's checksum-failure answer is a SUCCESSFUL execution:
    expect(isSuccessfulStepOutput({ valid: false, error: "Invalid IBAN checksum", country: "DE" })).toBe(true);
    // uptime-check reporting a site down is the deliverable, not a failure:
    expect(isSuccessfulStepOutput({ status: "down", error: "timeout" })).toBe(true);
    expect(isSuccessfulStepOutput({})).toBe(true);
  });

  it("the executor's own failure marker (exactly {error: string}) does NOT count", () => {
    expect(isSuccessfulStepOutput({ error: "HTTP 503 from registry" })).toBe(false);
  });

  it("input-starved skips do NOT count — the charge-for-nothing case", () => {
    expect(isSuccessfulStepOutput({ skipped: true, reason: "All required inputs were not provided" })).toBe(false);
  });

  it("unavailable (deactivated) steps do NOT count and are no longer invisible", () => {
    expect(isSuccessfulStepOutput({ unavailable: true, reason: "capability unavailable" })).toBe(false);
  });

  it("non-objects do not count", () => {
    expect(isSuccessfulStepOutput(null)).toBe(false);
    expect(isSuccessfulStepOutput(undefined)).toBe(false);
    expect(isSuccessfulStepOutput("string")).toBe(false);
  });

  it("the all-steps-starved scenario bills nothing", () => {
    const steps = {
      "danish-company-data": { error: "cvrapi.dk quota exhausted" },
      "vat-validate": { skipped: true, reason: "All required inputs were not provided" },
      "sanctions-check": { skipped: true, reason: "All required inputs were not provided" },
    };
    expect(Object.values(steps).some(isSuccessfulStepOutput)).toBe(false);
  });
});
