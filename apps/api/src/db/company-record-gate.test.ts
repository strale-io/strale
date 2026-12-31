/**
 * The gate that stops a company check without a company record: every bundle
 * that starts with a register has it, and the field it reads is one the register
 * tool promises in every record.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { parseGateCondition, SETTING_INPUTS } from "../lib/solution-executor.js";
import { COMPANY_RECORD_FIELD, NO_COMPANY_RECORD, buildAllKybSolutions, companyRecordGate } from "./kyb-solution-builders.js";
import { BUNDLES_WITHOUT_RECORD_GATE, SOLUTIONS } from "./solution-catalogue.js";

const manifest = (slug: string) =>
  parse(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8")) as {
    output_schema: { properties: Record<string, unknown> };
    output_field_reliability: Record<string, string>;
  };

describe("the field that says there is a company record", () => {
  it.each(Object.entries(COMPANY_RECORD_FIELD))("%s promises %s in every record", (slug, field) => {
    const { output_schema, output_field_reliability } = manifest(slug);
    expect(output_schema.properties).toHaveProperty(field);
    expect(output_field_reliability[field]).toBe("guaranteed");
  });

  it("refuses a register it does not know", () => {
    expect(() => companyRecordGate("example-company-data")).toThrow("COMPANY_RECORD_FIELD");
  });
});

describe("bundles that start with a company register", () => {
  const withoutInput = (step: { gateCondition?: { without_input?: string } }) => step.gateCondition?.without_input;
  const bundles = [...SOLUTIONS, ...buildAllKybSolutions()]
    .map((b) => ({ slug: b.slug, inputSchema: b.inputSchema, steps: [...b.steps].sort((x, y) => x.stepOrder - y.stepOrder) }))
    .filter((b) => b.steps[0].capabilitySlug.endsWith("-company-data"));

  it("all stop without a record, but for the ones listed with a reason", () => {
    const without = bundles.filter((b) => !b.steps[0].gateCondition).map((b) => b.slug);
    expect(without.sort()).toEqual([...BUNDLES_WITHOUT_RECORD_GATE.keys()].sort());
  });

  it("may run without a record only where the buyer may leave out what the register needs", () => {
    const optional = bundles.filter(({ inputSchema, steps }) => {
      const { required = [] } = inputSchema as { required?: string[] };
      // A required country does not count: the register needs a number.
      const needed = Object.values(steps[0].inputMap).map((ref) => ref.replace("$input.", "")).filter((field) => !SETTING_INPUTS.has(field));
      return !needed.some((field) => required.includes(field));
    });
    expect(bundles.filter((b) => withoutInput(b.steps[0])).map((b) => b.slug)).toEqual(optional.map((b) => b.slug));
    expect(optional.map((b) => b.slug)).toEqual(["enhanced-due-diligence"]);
  });

  it("carry a gate the executor reads, on a step that runs before all others", () => {
    for (const { slug, steps } of bundles) {
      const [first, ...rest] = steps;
      if (!first.gateCondition) continue;
      expect(parseGateCondition(first.gateCondition), slug).toEqual({
        field: COMPANY_RECORD_FIELD[first.capabilitySlug],
        equals: null,
        // This one takes companies of any country, so it names the register it asks.
        reason: slug === "enhanced-due-diligence" ? expect.stringContaining("in the UK company register only") : NO_COMPANY_RECORD,
        without_input: withoutInput(first),
      });
      expect(first.parallelGroup, slug).toBeNull();
      expect(rest.length, slug).toBeGreaterThan(0);
    }
  });
});
