import { describe, expect, it } from "vitest";
import { NO_COMPANY_NAME, NO_PEOPLE, NO_TYPED_NAME, missingNameGate, registerGap } from "./register-gap.js";
import { readsRegisterNumber } from "./typed-register-number.js";

const NUMBER_ONLY = { properties: { org_number: {} } };
const check = (over: Partial<Parameters<typeof registerGap>[0]> = {}) =>
  registerGap({
    slug: "sanctions-check",
    inputMap: { name: "$steps[0].company_name" },
    stepInput: { name: null },
    steps: ["swedish-company-data", "sanctions-check"],
    answerOf: () => ({ org_number: "1" }),
    bundleSchema: NUMBER_ONLY,
    ...over,
  });
const NO_NAME = "The company register gave no company name, so this check did not run. If you know it, run sanctions-check with it";

describe("registerGap", () => {
  it.each([
    ["no name", {}, NO_NAME],
    ["a name of spaces", { stepInput: { name: "  " } }, NO_NAME],
    ["no VAT number", { slug: "vat-validate", inputMap: { vat_number: "$steps[0].vat_number" }, stepInput: { vat_number: null } },
      "The company register gave no VAT number, so this check did not run. If you know the VAT number, run vat-validate with it"],
    ["an empty list of directors", { slug: "officer-pep-screen", inputMap: { officers: "$steps[0].directors" }, stepInput: { officers: [] } }, NO_PEOPLE],
    ["no representatives", { slug: "officer-pep-screen", inputMap: { officers: "$steps[0].legal_representatives" }, stepInput: { officers: null } }, NO_PEOPLE],
    ["another value", { slug: "x", inputMap: { a: "$steps[0].legal_form" }, stepInput: { a: null } },
      "The company register gave no legal form, so this check did not run. If you know it, run x with it"],
    ["no name, beside a country that the check still has", { inputMap: { country: "$input.country", name: "$steps[0].company_name" }, stepInput: { country: "SE", name: null } }, NO_NAME],
    ["no name, in a bundle without a schema", { bundleSchema: null }, NO_NAME],
  ])("names the register when it gave %s", (_label, over, reason) => {
    expect(check(over)).toEqual({ step: 0, reason });
  });

  it("says that the list of people was unavailable when the register's own answer says so", () => {
    const people = { slug: "officer-pep-screen", steps: ["spanish-company-data", "officer-pep-screen"], inputMap: { officers: "$steps[0].legal_representatives" }, stepInput: { officers: null } };
    const reasonFor = (answer: Record<string, unknown>) => check({ ...people, answerOf: () => answer })?.reason;
    expect(reasonFor({ legal_representatives: null, tier_2_available: false })).toBe(
      "The register's list of the people who run the company was temporarily unavailable, so none of them was screened. Look up the company again later with spanish-company-data, and check each person with pep-check",
    );
    expect(reasonFor({ legal_representatives: [], tier_2_available: false })).toBe(NO_PEOPLE);
    expect(reasonFor({ legal_representatives: null, tier_2_available: true })).toBe(NO_PEOPLE);
  });

  it("points to the register step, wherever it stands", () => {
    const steps = ["vat-validate", "uk-company-data", "sanctions-check"];
    expect(check({ steps, inputMap: { name: "$steps[1].company_name" } })?.step).toBe(1);
  });

  it.each([
    ["the check has the value", { stepInput: { name: "Example AB" } }],
    ["the buyer could have sent it", { bundleSchema: { properties: { company_name: {} } } }],
    ["the register did not answer, which is listed itself", { answerOf: () => null }],
    ["the earlier step is not a company register", { steps: ["resume-parse", "sanctions-check"], inputMap: { name: "$steps[0].name" } }],
    ["the value was to come from the buyer", { inputMap: { name: "$input.contact_name" } }],
    ["the step does not exist", { inputMap: { name: "$steps[7].company_name" } }],
  ])("is silent when %s", (_label, over) => {
    expect(check(over)).toBeNull();
  });
});

describe("missingNameGate", () => {
  const REGISTER = { capabilitySlug: "swedish-company-data", inputMap: { org_number: "$input.org_number" } };
  const SANCTIONS = { capabilitySlug: "sanctions-check", inputMap: { name: "$steps[0].company_name" } };
  const run = (over: Partial<Parameters<typeof missingNameGate>[0]> = {}) =>
    missingNameGate({ steps: [REGISTER, SANCTIONS], settled: [0], answerOf: () => ({ org_number: "1" }), notAsked: () => false, valueOf: () => null, ...over });
  const stop = { capabilitySlug: "swedish-company-data", field: "company_name", observed: null, reason: NO_COMPANY_NAME };

  it.each([["null", null], ["an empty text", ""], ["a blank text", "  "], ["nothing", undefined]])("stops at the register when the name is %s", (_label, name) => {
    expect(run({ answerOf: () => ({ org_number: "1", company_name: name }), valueOf: () => name })).toEqual({ ...stop, observed: name ?? null });
  });

  it("finds the register wherever it stands, and asks for the name that the sanctions check reads", () => {
    const asked: string[] = [];
    const steps: Parameters<typeof missingNameGate>[0]["steps"] = [{ capabilitySlug: "vat-validate", inputMap: {} }, REGISTER, { ...SANCTIONS, inputMap: { country: "$input.country", name: "$steps[1].company_name" } }];
    expect(run({ steps, settled: [0, 1], valueOf: (ref) => { asked.push(ref); return null; } })).toEqual(stop);
    expect(asked).toEqual(["$steps[1].company_name"]);
  });

  describe("with the caller's text as the name", () => {
    readsRegisterNumber("swedish-company-data", (text) => /^\d+$/.test(text));
    const FROM_CALLER = { ...SANCTIONS, inputMap: { name: "$input.company_name" } };

    it.each<[string, Parameters<typeof run>[0]]>([
      ["what the check falls back on is a register number", { valueOf: () => "12345" }],
      ["the check takes the name from the caller, who sent a register number", { steps: [REGISTER, FROM_CALLER], valueOf: () => " 12345 " }],
      ["the check takes the name from the caller, who sent none", { steps: [REGISTER, FROM_CALLER], valueOf: () => " " }],
      ["the caller sent the number as a JSON number", { valueOf: () => 12345 }],
      ["a JSON number lost the zeros it opens with", { steps: [{ ...REGISTER, capabilitySlug: "norwegian-company-data" }, SANCTIONS], valueOf: () => 1 }],
    ])("stops when %s", (_label, over) => {
      expect(run(over)).toEqual({ ...stop, capabilitySlug: over!.steps?.[0]!.capabilitySlug ?? stop.capabilitySlug });
    });

    describe("when the caller sent no number, so the register was not asked", () => {
      // Like the real rules, this one also finds a number beside a word.
      readsRegisterNumber("uk-company-data", (text) => /\d{6,}/.test(text));
      const ASKED = { capabilitySlug: "uk-company-data", inputMap: { company_number: "$input.company_number" } };
      const typed = (name: unknown) => run({ steps: [ASKED, SANCTIONS], answerOf: () => null, notAsked: () => true, valueOf: () => name });

      it.each([["a number", "01234567"], ["a number with a prefix", "SC 123456"], ["a number with a check letter", "IP123456R"], ["a labelled number", "CRN: 01234567"],
        ["a JSON number", 1234567], ["a blank text", " "], ["nothing", null]])("stops on %s for a name", (_label, name) => {
        expect(typed(name)).toEqual({ capabilitySlug: "uk-company-data", field: "company_name", observed: null, reason: NO_TYPED_NAME });
      });

      it.each(["Example Ltd", "1234567 Ontario Inc.", "01234567 Limited", "1234567 BV", "Studio 5000000", "3M", "1664"])("goes on with %s", (name) => {
        expect(typed(name)).toBeNull();
      });
    });

    it.each<[string, Parameters<typeof run>[0]]>([
      ["it is a name with digits in it", { valueOf: () => "12345 Example AB" }],
      ["it is a name, in a check that takes it from the caller", { steps: [REGISTER, FROM_CALLER], valueOf: () => "Studio 54 AB" }],
      ["the register gives a name that is a number", { answerOf: () => ({ company_name: "12345" }), valueOf: () => "12345" }],
      ["the register gives the name", { steps: [REGISTER, FROM_CALLER], answerOf: () => ({ company_name: "Example AB" }), valueOf: () => "12345" }],
      ["the register did not run", { steps: [REGISTER, FROM_CALLER], answerOf: () => null, valueOf: () => "12345" }],
      ["the tool has not said how it tells a number from a name", { steps: [{ ...REGISTER, capabilitySlug: "norwegian-company-data" }, SANCTIONS], valueOf: () => "12345" }],
    ])("goes on when %s", (_label, over) => {
      expect(run(over)).toBeNull();
    });
  });

  it.each<[string, Parameters<typeof run>[0]]>([
    ["the check has a name, from the register or from the caller", { valueOf: () => "Example AB" }],
    ["the register did not answer", { answerOf: () => null }],
    ["the register step has not settled", { settled: [] }],
    ["the sanctions check has already run", { settled: [0, 1] }],
    ["the sanctions check screens a person that the caller named", { steps: [REGISTER, { ...SANCTIONS, inputMap: { name: "$input.contact_name" } }] }],
    ["the sanctions check takes it from another step", { steps: [REGISTER, { ...SANCTIONS, inputMap: { name: "$steps[1].company_name" } }] }],
    ["the sanctions check screens another field", { steps: [REGISTER, { ...SANCTIONS, inputMap: { name: "$steps[0].company_name_history" } }] }],
    ["only another check needs the name", { steps: [REGISTER, { ...SANCTIONS, capabilitySlug: "adverse-media-check" }] }],
    ["the step is not a company register", { steps: [{ ...REGISTER, capabilitySlug: "resume-parse" }, SANCTIONS] }],
  ])("lets the run go on when %s", (_label, over) => {
    expect(run(over)).toBeNull();
  });
});
