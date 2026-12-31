/**
 * Which bundle steps answer about what the caller sent, read from the step
 * definitions of every seeded bundle. Pure: no database, no network.
 */
import { describe, expect, it, vi } from "vitest";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import type { StepBasis } from "./execution-outcome.js";
import * as log from "./log.js";
import { missingInputReason, resolveInputRef, SETTING_INPUTS, stepBasis, stepsWithoutValue, SUBJECT_INPUTS, takesSubject, warnUnsortedInputs } from "./solution-executor.js";

const BUNDLES = [...SOLUTIONS, ...buildAllKybSolutions()];
type Done = Array<Record<string, unknown> | null>;

const resolved = (map: Record<string, string>, inputs: Record<string, unknown>, done: Done = []) =>
  Object.fromEntries(Object.entries(map).map(([field, ref]) => [field, resolveInputRef(ref, inputs, done, {})]));
const basis = (map: Record<string, string>, inputs: Record<string, unknown>, done: Done = [], of: Array<StepBasis | undefined> = []) =>
  stepBasis(map, resolved(map, inputs, done), done, of);
const skips = (map: Record<string, string>, inputs: Record<string, unknown>, done: Done = []) => missingInputReason(map, resolved(map, inputs, done));

describe("stepBasis", () => {
  const LICENCES = { licenses: "$steps[0].license.spdx_list", use_case: "$input.use_case" };

  it.each<[string, Record<string, string>, Record<string, unknown>, StepBasis]>([
    ["a value the caller sent", { domain: "$input.domain" }, { domain: "example.com" }, "subject"],
    ["one beside a setting", { company_name: "$input.company_name", jurisdiction: "$input.country_code" }, { company_name: "Example AS", country_code: "NO" }, "subject"],
    ["one beside a fixed value", { country_code: "GB", company_number: "$input.company_number" }, { company_number: "00000001" }, "subject"],
    ["part of a value the caller sent", { name: "$input.company.name" }, { company: { name: "Example AS" } }, "subject"],
    ["an input nobody has sorted yet", { x: "$input.something_new" }, { something_new: 1 }, "subject"],
    ["a fixed value", { months: "12" }, { city: "Utrecht" }, "general"],
    ["a setting", { country_code: "$input.country_code" }, { country_code: "SE", url: "https://example.com" }, "general"],
    ["a setting beside a fixed value", { to: "EUR", from: "$input.source_currency" }, { source_currency: "SEK" }, "general"],
    ["a setting beside a value that is missing", { name: "$input.name", version: "$input.version" }, { version: "1.0.0" }, "general"],
    ["the other steps' results", { context: "kyb", check_results: "$all_results" }, {}, "summary"],
  ])("%s", (_label, map, inputs, expected) => {
    expect(basis(map, inputs)).toBe(expected);
  });

  it.each<[string, StepBasis | undefined, StepBasis]>([
    ["is about the subject when that step was", "subject", "subject"],
    ["is general when that step was", "general", "general"],
  ])("a result of an earlier step %s", (_label, of, expected) => {
    expect(basis(LICENCES, { use_case: "saas" }, [{ license: { spdx_list: ["MIT"] } }], [of])).toBe(expected);
  });

  it("the caller's own value in place of a failed step's is about the subject, a setting is not", () => {
    const failed: Done = [{ error: "The register is closed." }];
    expect(basis({ vat_number: "$steps[0].vat_number" }, { vat_number: "NO984851006MVA" }, failed)).toBe("subject");
    expect(basis({ country: "$steps[0].country_code" }, { country_code: "NO" }, failed)).toBe("general");
    expect(basis({ country: "$steps[0].country_code" }, { country_code: "NO" }, [{ country_code: "SE" }], ["subject"])).toBe("subject");
  });
});

describe("takesSubject", () => {
  it("is true when any step takes something to check", () => {
    expect(takesSubject([{ months: "12" }, { country_code: "$input.country_code" }, { city: "$input.city" }])).toBe(true);
  });
  it("is false for a bundle of general information", () => {
    expect(takesSubject([{ months: "12" }, {}, { country_code: "$input.country_code" }])).toBe(false);
  });
  it("is true for every seeded bundle, so none is charged for general information alone", () => {
    expect(BUNDLES.filter((b) => !takesSubject(b.steps.map((s) => s.inputMap))).map((b) => b.slug)).toEqual([]);
  });
});

describe("missingInputReason", () => {
  const CONVERT = { to: "$input.target_currency", from: "$steps[0].currency", amount: "$steps[0].total_amount" };

  it.each<[string, Record<string, unknown>, Record<string, unknown>, string]>([
    ["everything an earlier step was to supply", { target_currency: "SEK" }, { error: "x" }, "An earlier step returned no value for 'from', 'amount'"],
    ["part of it", { target_currency: "SEK" }, { total_amount: 100, currency: null }, "An earlier step returned no value for 'from'"],
    ["every input", {}, { error: "x" }, "All required inputs were not provided"],
  ])("a step without %s is skipped", (_label, inputs, first, reason) => {
    expect(skips(CONVERT, inputs, [first])).toBe(reason);
  });

  const SCREEN = { name: "$input.company_name", dob: "$steps[0].dob" };
  const OF_REGISTER = { name: "$steps[0].company_name", dob: "$steps[0].dob" };
  const COMPANY = { company_name: "Example AS" };
  it.each<[string, Record<string, string>, Record<string, unknown>, Record<string, unknown>]>([
    ["the caller's name when the register answered without the rest", SCREEN, COMPANY, { company_name: "Example AS" }],
    ["the caller's name when the register failed", SCREEN, COMPANY, { error: "x" }],
    ["the register's name", OF_REGISTER, {}, { company_name: "Example AS", dob: null }],
    ["the caller's name in place of the failed register's", OF_REGISTER, COMPANY, { error: "x" }],
  ])("a step that still has %s runs without an optional value", (_label, map, inputs, first) => {
    expect(skips(map, inputs, [first])).toBeNull();
  });

  const AUDIT = { package_json: "$steps[0].package_json", requirements_txt: "$steps[0].requirements_txt" };
  it.each<[string, Record<string, unknown>, string | null]>([
    ["package.json alone", { package_json: "{}", requirements_txt: null }, null],
    ["requirements.txt alone", { package_json: null, requirements_txt: "flask==2.0" }, null],
    ["both", { package_json: "{}", requirements_txt: "flask==2.0" }, null],
    ["neither", { package_json: null, requirements_txt: null }, "All required inputs were not provided"],
  ])("the dependency audit of a repository with %s", (_label, first, reason) => {
    expect(skips(AUDIT, { repo: "example/example" }, [first])).toBe(reason);
    // Neither file is not a gap in the answer: the first step says that there is none.
    expect(stepsWithoutValue(AUDIT, resolved(AUDIT, {}, [first]))).toEqual(reason ? [] : ["package_json", "requirements_txt"].flatMap((f) => (first[f] ? [] : [0])));
  });

  it("a step that is left with a setting or a fixed value is skipped", () => {
    const missing = "An earlier step returned no value for 'dob'";
    expect(skips({ country: "$input.country_code", dob: "$steps[0].dob" }, { country_code: "NO" }, [{}])).toBe(missing);
    expect(skips({ ...SCREEN, country: "$input.country_code" }, { country_code: "NO" }, [{}])).toBe(missing);
    expect(skips({ list: "eu", country: "$steps[0].country_code", dob: "$steps[0].dob" }, {}, [{ country_code: "NO" }])).toBe(missing);
  });

  it("a step whose only values are fixed in the definition is skipped when the caller left out the rest", () => {
    expect(skips({ to: "EUR", from: "$input.source_currency" }, {})).toBe("All required inputs were not provided");
  });

  const UK = { company_number: "$input.company_number", country_code: "$input.country_code" };
  it.each<[string, Record<string, string>, Record<string, unknown>]>([
    ["a country without the number", UK, { country_code: "GB" }],
    ["a country and null for the number", UK, { country_code: "GB", company_number: null }],
  ])("a step that is left with %s is skipped", (_label, map, inputs) => {
    expect(skips(map, inputs)).toBe("All required inputs were not provided");
  });

  it.each<[string, Record<string, string>, Record<string, unknown>]>([
    ["everything it needs", CONVERT, { target_currency: "SEK" }],
    ["a number without the country", UK, { company_number: "00000001" }],
    ["an empty text as the number, which the tool refuses", UK, { country_code: "GB", company_number: "" }],
    ["one of two things to look up", { ...UK, name: "$input.company_name" }, { company_name: "Example Ltd" }],
    ["a setting as its only input", { country_code: "$input.country_code" }, { country_code: "GB" }],
    ["no optional value from the caller", CONVERT, {}],
    ["fixed values only", { months: "12" }, {}],
    ["nothing mapped", {}, {}],
    ["the other steps' results", { context: "kyb", check_results: "$all_results" }, {}],
  ])("a step with %s runs", (_label, map, inputs) => {
    expect(skips(map, inputs, [{ total_amount: 100, currency: "EUR" }])).toBeNull();
  });
});

describe("stepsWithoutValue", () => {
  const MAP = { officers: "$steps[2].officers", name: "$steps[0].company_name", country_code: "$input.country_code", kind: "fixed" };

  it.each<[string, Record<string, unknown>, number[]]>([
    ["names the steps that gave nothing", { country_code: "SE", officers: [], name: null }, [2, 0]],
    ["is empty for a step with no value at all", { officers: [], name: null, country_code: undefined, kind: undefined }, []],
    ["is empty when only the caller left something out", { officers: ["x"], name: "Example AS" }, []],
  ])("%s", (_label, stepInput, expected) => {
    expect(stepsWithoutValue(MAP, stepInput)).toEqual(expected);
  });
});

describe("warnUnsortedInputs", () => {
  it("logs an input on neither list once for each bundle and name", () => {
    const warn = vi.spyOn(log, "logWarn").mockImplementation(() => {});
    const maps: Array<Record<string, string>> = [{ a: "$input.something_new", b: "$input.domain", c: "$input.use_case", d: "$steps[0].other", e: "fixed" }, { a: "$input.something_new.part" }];
    for (const id of ["one", "one", "two"]) warnUnsortedInputs(id, maps);
    expect(warn.mock.calls.map(([label, , details]) => [label, details])).toEqual(["one", "two"].map((id) =>
      ["solution-executor-unsorted-input", { solution_id: id, field: "something_new" }]));
    warn.mockRestore();
  });
});

describe("the seeded bundles", () => {
  it("use no input that is not sorted into something to check or a setting", () => {
    const used = BUNDLES.flatMap((b) => b.steps).flatMap((s) => Object.values(s.inputMap))
      .flatMap((ref) => /^\$input\.([^.[]+)/.exec(ref)?.[1] ?? []);
    expect([...new Set(used)].filter((name) => !SUBJECT_INPUTS.has(name) && !SETTING_INPUTS.has(name))).toEqual([]);
    expect([...SUBJECT_INPUTS].filter((name) => SETTING_INPUTS.has(name))).toEqual([]);
  });

  it("have these steps that mix an earlier result with another value", () => {
    // Such a step is skipped when the earlier result is missing, unless a value
    // it still has names what to check. Before adding one here, check that a
    // screening step cannot be skipped while the caller's own name is there.
    const mixed = BUNDLES.flatMap((b) => b.steps
      .filter(({ inputMap }) => Object.keys(inputMap).length > 1 && Object.values(inputMap).some((ref) => ref.startsWith("$steps")))
      .map((s) => `${b.slug}: ${s.capabilitySlug}(${Object.entries(s.inputMap).map(([field, ref]) => `${field}=${ref}`).sort().join(", ")})`));
    expect(mixed.sort()).toEqual([
      "dependency-risk-check: license-compatibility-check(licenses=$steps[0].license.spdx_list, use_case=$input.use_case)",
      // The name falls back on the one the caller typed, so it runs without a number too.
      "enhanced-due-diligence: beneficial-ownership-lookup(company_name=$steps[0].company_name, company_number=$steps[0].company_number, jurisdiction=$input.country_code)",
      "invoice-process: currency-convert(amount=$steps[0].total_amount, from=$steps[0].currency, to=$input.target_currency)",
      // One of the two files is enough for the audit.
      "repo-health-check: dependency-audit(package_json=$steps[0].package_json, requirements_txt=$steps[0].requirements_txt)",
      "repo-health-check: license-compatibility-check(licenses=$steps[0].licenses, use_case=$input.use_case)",
    ]);
  });

  it("have these steps whose answer is general even when the caller sent everything", () => {
    const general = BUNDLES.flatMap((b) => {
      const inputs = Object.fromEntries(Object.keys((b.inputSchema as { properties: object }).properties).map((name) => [name, "x"]));
      return b.steps
        .filter((s) => Object.values(s.inputMap).every((ref) => !ref.startsWith("$steps") && ref !== "$all_results"))
        .filter((s) => basis(s.inputMap, inputs) === "general")
        .map((s) => `${b.slug}: ${s.capabilitySlug}`);
    });
    expect(general.sort()).toEqual([
      "ai-act-assess: data-protection-authority-lookup",
      "gdpr-audit: data-protection-authority-lookup",
      "nl-property-check: nl-housing-price-index",
      "sepa-readiness: exchange-rate",
      "web3-pre-trade: fear-greed-index",
      "web3-pre-trade: gas-price-check",
      "web3-pre-tx-gate: gas-price-check",
      "web3-protocol-health: stablecoin-flow-check",
    ]);
  });
});
