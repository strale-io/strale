/**
 * Which bundle steps answer about what the caller sent, read from the step
 * definitions of every seeded bundle. Pure: no database, no network.
 */
import { describe, expect, it } from "vitest";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import type { StepBasis } from "./execution-outcome.js";
import { missingInputReason, resolveInputRef, SETTING_INPUTS, stepBasis, takesSubject } from "./solution-executor.js";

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

  it("a step whose only values are fixed in the definition is skipped when the caller left out the rest", () => {
    expect(skips({ to: "EUR", from: "$input.source_currency" }, {})).toBe("All required inputs were not provided");
  });

  it.each<[string, Record<string, string>, Record<string, unknown>]>([
    ["everything it needs", CONVERT, { target_currency: "SEK" }],
    ["no optional value from the caller", CONVERT, {}],
    ["fixed values only", { months: "12" }, {}],
    ["nothing mapped", {}, {}],
    ["the other steps' results", { context: "kyb", check_results: "$all_results" }, {}],
  ])("a step with %s runs", (_label, map, inputs) => {
    expect(skips(map, inputs, [{ total_amount: 100, currency: "EUR" }])).toBeNull();
  });
});

describe("the seeded bundles", () => {
  /** Every bundle input that names something to check. A new input goes here or in SETTING_INPUTS. */
  const TO_CHECK = `abn address bic birth_date brand_username business_id city company company_name company_number competitor_url
    contact_email contact_name contract_address cvr_number description domain email enterprise_number entity_name entity_website gemi_number
    huisnummer iban invoice_data keyword krs_number name oib org_number phone_number postcode project_domain protocol protocol_domain
    protocol_name protocol_url resume_text sender_domain sender_email sender_url siren token_id url vat_number wallet_address website`.split(/\s+/);

  it("use no input that is not sorted into something to check or a setting", () => {
    const used = BUNDLES.flatMap((b) => b.steps).flatMap((s) => Object.values(s.inputMap))
      .flatMap((ref) => /^\$input\.([^.[]+)/.exec(ref)?.[1] ?? []);
    expect([...new Set(used)].filter((name) => !TO_CHECK.includes(name) && !SETTING_INPUTS.has(name))).toEqual([]);
    expect(TO_CHECK.filter((name) => SETTING_INPUTS.has(name))).toEqual([]);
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
