import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseGateCondition, gateTrips, evaluateGates, markSkippedByGate } from "./solution-executor.js";
import { COMPANY_RECORD_FIELD } from "../db/kyb-solution-builders.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";

/**
 * Gate conditions let a bundle stop early and refund.
 *
 * The gap they close: the platform refunds only when EVERY step fails, so a
 * bundle whose first step legitimately reports "there is nothing here"
 * succeeded — and one success was enough to bill in full for the wasted steps
 * behind it. `page-seo-check` on an unreachable URL is the worked example:
 * `url-health-check` returns `is_up: false` (a true answer), the other three
 * fail, the caller pays €0.30.
 *
 * Both directions matter. A gate that never trips leaves the billing bug in
 * place; a gate that trips too easily refunds work we actually did.
 */

describe("parseGateCondition", () => {
  it("accepts the documented shape", () => {
    expect(parseGateCondition({ field: "is_up", equals: false })).toEqual({
      field: "is_up", equals: false, reason: undefined,
    });
    expect(parseGateCondition({ field: "is_up", equals: false, reason: "down" })?.reason).toBe("down");
  });

  it("accepts it as persisted JSON text", () => {
    expect(parseGateCondition('{"field":"is_up","equals":false}')?.field).toBe("is_up");
  });

  it.each([
    [null, "absent"],
    [undefined, "absent"],
    ["not json", "unparseable"],
    [{}, "no field"],
    [{ field: "is_up" }, "no equals — would otherwise match every output"],
    [{ field: "", equals: false }, "empty field"],
    [{ equals: false }, "no field"],
    [[{ field: "is_up", equals: false }], "an array, not an object"],
    // `equals` must be a JSON scalar. A structured value is accepted-looking
    // but useless: the persisted JSONB and the step output are deserialized
    // separately, so === between two structurally-equal objects is always
    // false. Such a gate would protect nothing while looking like protection.
    [{ field: "state", equals: { reachable: false } }, "object equals"],
    [{ field: "codes", equals: [1, 2] }, "array equals"],
  ])("treats %s as no gate (%s)", (raw) => {
    // A malformed gate must read as ABSENT, never as "trips". A gate that
    // fails open leaves one bundle billing wrongly; a gate that fails closed
    // silently stops every call to a working bundle and refunds all of it.
    expect(parseGateCondition(raw)).toBeNull();
  });
});

describe("gateTrips", () => {
  const gate = { field: "is_up", equals: false };

  it("trips on an exact match", () => {
    expect(gateTrips({ is_up: false, status_code: 0 }, gate)).toBe(true);
  });

  it("does not trip when the page is up — the ordinary case", () => {
    expect(gateTrips({ is_up: true, status_code: 200 }, gate)).toBe(false);
  });

  it("does not trip on a missing field", () => {
    // The step errored, or returned a different shape. That is a failure for
    // the normal path to handle, not a precondition result.
    expect(gateTrips({ status_code: 500 }, gate)).toBe(false);
    expect(gateTrips({ error: "boom" }, gate)).toBe(false);
  });

  it("compares strictly — falsy is not false", () => {
    // `undefined == false` and `0 == false` under loose equality. A step
    // returning is_up: 0 or omitting it must not refund the caller.
    expect(gateTrips({ is_up: 0 }, gate)).toBe(false);
    expect(gateTrips({ is_up: null }, gate)).toBe(false);
    expect(gateTrips({ is_up: undefined }, gate)).toBe(false);
    expect(gateTrips({ is_up: "false" }, gate)).toBe(false);
  });

  it("a gate on null trips when the step gave no value or blank text, and on nothing else", () => {
    const record = { field: "org_number", equals: null };
    expect(gateTrips({ error: "The register is not answering." }, record)).toBe(true);
    expect(gateTrips({ skipped: true, reason: "All required inputs were not provided" }, record)).toBe(true);
    expect(gateTrips({ company_name: "Example AB", org_number: null }, record)).toBe(true);
    for (const org_number of ["", " ", "\n\t"]) {
      expect(gateTrips({ company_name: "Example AB", org_number }, record)).toBe(true);
    }
    expect(gateTrips({ is_up: "" }, gate)).toBe(false);
    for (const org_number of ["556703-7485", 0, false]) {
      expect(gateTrips({ company_name: null, org_number }, record)).toBe(false);
    }
  });

  it("a gate on null trips when the output is no record at all", () => {
    const record = { field: "org_number", equals: null };
    for (const out of [null, undefined, "string", 42, [], [{ org_number: "556703-7485" }]]) {
      expect(gateTrips(out, record), JSON.stringify(out)).toBe(true);
    }
  });

  it("a gate on null asks for a value: missing, null and blank text trip it, any other value does not", () => {
    const named = { field: "name", equals: null };
    for (const out of [{}, { name: null }, { name: "" }, { name: "  " }]) expect(gateTrips(out, named)).toBe(true);
    for (const name of ["Jane Smith", 0, false, []]) expect(gateTrips({ name }, named)).toBe(false);
  });

  it("handles non-object outputs without throwing", () => {
    for (const out of [null, undefined, "string", 42, [1, 2]]) {
      expect(gateTrips(out, gate)).toBe(false);
    }
  });
});

describe("the catalogue's use of gates", () => {
  it("gates page-seo-check and website-launch-check on reachability, hr-candidate-screen on a name, and every other gate is on a company record", () => {
    // The company-record gates are held in db/company-record-gate.test.ts.
    const gated = SOLUTIONS.filter((s) => s.steps.some((st) => st.gateCondition && !(st.capabilitySlug in COMPANY_RECORD_FIELD)));
    expect(gated.map((s) => s.slug)).toEqual(["hr-candidate-screen", "page-seo-check", "website-launch-check"]);

    const step = SOLUTIONS.find((s) => s.slug === "page-seo-check")!.steps
      .find((st) => st.gateCondition)!;
    expect(step.capabilitySlug).toBe("url-health-check");
    expect(step.gateCondition).toMatchObject({ field: "is_up", equals: false });

    // Its first step only, uptime-check, which answers status "down" when no
    // HTTP response came back at all.
    const launch = SOLUTIONS.find((s) => s.slug === "website-launch-check")!.steps
      .filter((st) => st.gateCondition);
    expect(launch).toHaveLength(1);
    expect(launch[0].capabilitySlug).toBe("uptime-check");
    expect(launch[0].stepOrder).toBe(1);
    expect(launch[0].gateCondition).toMatchObject({ field: "status", equals: "down" });
  });

  it("only ever gates on a step that runs before the ones it protects", () => {
    for (const sol of SOLUTIONS) {
      const ordered = [...sol.steps].sort((a, b) => a.stepOrder - b.stepOrder);
      ordered.forEach((step, i) => {
        if (!step.gateCondition) return;
        // A gate on the last step protects nothing, and a gate sharing a
        // parallel group with the steps behind it cannot stop them in time.
        expect(i, `${sol.slug}: gate on the final step protects nothing`).toBeLessThan(ordered.length - 1);
        expect(step.parallelGroup, `${sol.slug}: a gate step must not share a parallel group`).toBeNull();
      });
    }
  });

  it("declares a caller-facing reason wherever it gates", () => {
    for (const sol of SOLUTIONS) {
      for (const step of sol.steps) {
        if (!step.gateCondition) continue;
        expect(step.gateCondition.reason, `${sol.slug} gate reason`).toBeTruthy();
        // The caller's first question is whether they paid.
        expect(step.gateCondition.reason!.toLowerCase()).toContain("not charged");
      }
    }
  });
});

describe("the refund path, structurally", () => {
  // No route-level harness exists (CLAUDE.md test-harness exemption), so this
  // pins the property that actually broke: the late "transaction could not be
  // finalized" refund guards on `allFailed`, and a GATED run has
  // allFailed === false because the gate step succeeded. Guarding on
  // `allFailed` there refunds a gated caller twice.
  const src = readFileSync(
    new URL("../routes/solution-execute.ts", import.meta.url), "utf8");

  it("guards the late refund on refundRequired, not allFailed", () => {
    expect(src).toContain("if (!refundRequired) {");
    expect(src).not.toMatch(/if \(!allFailed\) \{\s*\n\s*await refundWallet/);
  });
});

describe("evaluateGates — enforcement, not just comparison", () => {
  const gate = { field: "is_up", equals: false, reason: "down. You were not charged." };

  it("returns the tripped gate with what it observed", () => {
    const g = evaluateGates([
      { capabilitySlug: "url-health-check", gateCondition: gate, output: { is_up: false, status_code: 0 } },
    ]);
    expect(g).toMatchObject({ capabilitySlug: "url-health-check", field: "is_up", observed: false });
    expect(g!.reason).toContain("not charged");
  });

  it("returns null when nothing trips — the ordinary path", () => {
    expect(evaluateGates([
      { capabilitySlug: "url-health-check", gateCondition: gate, output: { is_up: true } },
    ])).toBeNull();
    expect(evaluateGates([
      { capabilitySlug: "meta-extract", gateCondition: null, output: { title: "x" } },
    ])).toBeNull();
  });

  // Changed on purpose on 2026-12-23: a gate step that errored used to count as
  // "not tripped", so the other steps ran and the bundle was charged in full.
  it.each([
    ["errored", { error: "The register is closed." }, "The register is closed"],
    ["was skipped", { skipped: true, reason: "nothing to look up" }, "nothing to look up"],
    ["was withheld", { unavailable: true, platform_withheld: true, reason: "capability is not currently servable" }, "capability is not currently servable"],
    ["gave no reason", { unavailable: true }, "it returned no result"],
  ])("stops the run, uncharged, when the gate step %s", (_name, output, failed) => {
    expect(evaluateGates([{ capabilitySlug: "url-health-check", gateCondition: gate, output }])).toEqual({
      capabilitySlug: "url-health-check", field: "is_up", observed: null, failed,
      reason: `url-health-check gave no result (${failed}), so the remaining checks were not run. You were not charged.`,
    });
  });

  it("ignores a failed step that carries no gate, and one that never ran", () => {
    expect(evaluateGates([{ capabilitySlug: "meta-extract", gateCondition: null, output: { error: "boom" } }])).toBeNull();
    expect(evaluateGates([{ capabilitySlug: "url-health-check", gateCondition: gate, output: null }])).toBeNull();
  });

  it("does not repeat an internal error in the reason", () => {
    const g = evaluateGates([{ capabilitySlug: "url-health-check", gateCondition: gate, output: { error: "getaddrinfo ENOTFOUND site.test" } }]);
    expect(g!.reason).toContain("Service temporarily unreachable");
    expect(g!.reason).not.toContain("getaddrinfo");
  });

  it("trips a gate on null when the step returned null or a list, and reports nothing observed", () => {
    for (const output of [null, [] as unknown as Record<string, unknown>]) {
      const g = evaluateGates([{ capabilitySlug: "register", gateCondition: { field: "id", equals: null }, output }]);
      expect(g).toMatchObject({ capabilitySlug: "register", field: "id" });
      expect(g!.observed ?? null).toBeNull();
    }
  });

  it("lets a step without an input pass only when the gate says what the answer then lacks", () => {
    const record = { field: "id", equals: null };
    const optional = { ...record, without_input: "No number was sent." };
    const trips = (gateCondition: unknown, hadNoInput: boolean) =>
      evaluateGates([{ capabilitySlug: "register", gateCondition, output: {}, hadNoInput }]) !== null;
    expect(trips(optional, true)).toBe(false);
    expect(trips(optional, false)).toBe(true);
    expect(trips(record, true)).toBe(true);
    expect(trips({ ...record, without_input: "" }, true)).toBe(true);
  });

  it("returns the FIRST trip when a group carries two gates", () => {
    const g = evaluateGates([
      { capabilitySlug: "a", gateCondition: { field: "ok", equals: false }, output: { ok: false } },
      { capabilitySlug: "b", gateCondition: { field: "ok", equals: false }, output: { ok: false } },
    ]);
    expect(g!.capabilitySlug).toBe("a");
  });

  it("synthesises a reason when the definition omits one", () => {
    const g = evaluateGates([
      { capabilitySlug: "url-health-check", gateCondition: { field: "is_up", equals: false }, output: { is_up: false } },
    ]);
    expect(g!.reason).toContain("url-health-check");
    expect(g!.reason).toContain("is_up");
  });
});

describe("markSkippedByGate", () => {
  it("fills only the steps that never ran", () => {
    const results: Record<string, unknown> = { "url-health-check": { is_up: false } };
    markSkippedByGate(["url-health-check", "meta-extract", "og-image-check"], results, "page is down");
    expect(results["url-health-check"]).toEqual({ is_up: false });   // untouched
    expect(results["meta-extract"]).toEqual({ skipped: true, reason: "Not run — page is down" });
    expect(results["og-image-check"]).toEqual({ skipped: true, reason: "Not run — page is down" });
  });

  it("never overwrites a result that already exists, even a failed one", () => {
    // A gate stops what is left; it does not rewrite history. Overwriting a
    // recorded error would hide a real failure behind a skip marker.
    const results: Record<string, unknown> = { a: { error: "real failure" } };
    markSkippedByGate(["a", "b"], results, "stopped");
    expect(results.a).toEqual({ error: "real failure" });
  });

  it("accounts for every step, so an audit trail claiming N steps lists N", () => {
    const results: Record<string, unknown> = {};
    const slugs = ["a", "b", "c", "d"];
    markSkippedByGate(slugs, results, "stopped");
    expect(Object.keys(results).sort()).toEqual(slugs);
  });
});
