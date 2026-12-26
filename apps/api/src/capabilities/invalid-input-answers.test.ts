/**
 * What these tools answer for input that is not a valid number, date or code:
 * every field the manifest guarantees is there, null where nothing is known,
 * and the answer fits the published schema. Input for which there is no
 * verdict at all is refused, unbilled. Real executors, run with the access
 * method production uses; only the flight source is a stub.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { withAcquisitionMethod, type AcquisitionMethod } from "../lib/data-access.js";
import { CAPABILITY_OUTPUT_CONTRACTS } from "../lib/capability-output-contracts.js";
import { assertBillableOutput, outcomeFromError } from "../lib/execution-outcome.js";
import { checkGuaranteedFieldsPresent } from "../lib/guaranteed-fields-sentinel.js";
import { exampleFailure } from "../lib/x402-discovery-metadata.js";
import { loadManifest } from "../test-helpers/known-answer-contract.js";
import "./age-verify.js";
import "./container-track.js";
import "./credit-score-band.js";
import "./cz-bank-account-validate.js";
import "./cz-birth-number-validate.js";
import "./cz-ico-validate.js";
import "./date-parse.js";
import "./email-reputation-score.js";
import "./eori-validate.js";
import "./flight-status.js";
import "./incoterms-explain.js";
import "./phone-normalize.js";
import "./phone-type-detect.js";
import "./phone-validate.js";
import "./vat-format-validate.js";

interface Published {
  output_schema: Record<string, unknown>;
  output_field_reliability: Record<string, string>;
  /** flight-status, not on sale, has none. */
  data_access?: { acquisition_method: AcquisitionMethod };
}

const manifestOf = (slug: string) => loadManifest(slug) as unknown as Published;
const run = (slug: string, input: Record<string, unknown>) =>
  withAcquisitionMethod(manifestOf(slug).data_access?.acquisition_method ?? "direct_api", () => getDirectExecutor(slug)!(input));

/** The answer, after checking it against what the manifest promises. */
async function answer(slug: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const manifest = manifestOf(slug);
  const { output } = await run(slug, input);
  const reliability = CAPABILITY_OUTPUT_CONTRACTS[slug]?.reliability ?? manifest.output_field_reliability;
  expect(checkGuaranteedFieldsPresent(output, reliability)).toEqual({ passed: true });
  expect(exampleFailure(manifest.output_schema, JSON.parse(JSON.stringify(output)))).toBeUndefined();
  expect(() => assertBillableOutput(slug, output)).not.toThrow();
  return output as Record<string, unknown>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("an answer about input that is not valid", () => {
  const noAge = { date_of_birth_valid: false, age_years: null, age_months: null, age_days: null, meets_minimum: null, days_until_minimum: null };
  const noFlags = { phone_type: "unknown", is_mobile: null, is_landline: null, is_voip: null, sms_capable: null, is_toll_free: null, is_premium: null };

  it.each<[string, string, Record<string, unknown>, Record<string, unknown>]>([
    ["age-verify", "not a date", { date_of_birth: "garbage", minimum_age: 21, reference_date: "2026-01-02" }, { ...noAge, minimum_age_checked: 21, reference_date: "2026-01-02" }],
    ["age-verify", "a birth after the reference date", { date_of_birth: "2030-01-01", reference_date: "2026-01-02" }, { ...noAge, minimum_age_checked: 18, reference_date: "2026-01-02" }],
    ["container-track", "not a container number", { container_number: "garbage" }, { valid_format: false, status: null, carrier: "unknown", tracking_status: "Container number format is invalid. Cannot track." }],
    ["container-track", "a number without its last digit", { container_number: "MSCU123456" }, { valid_format: false, status: null }],
    ["cz-bank-account-validate", "not an account", { account: "garbage" },
      { is_valid: false, prefix: null, account: null, bank_code: null, prefix_checksum_ok: null, account_checksum_ok: null, checksum_algorithm: expect.stringContaining("mod-11") }],
    ["cz-birth-number-validate", "not a birth number", { birth_number: "garbage" },
      { is_valid: false, normalized: null, birth_year: null, birth_month: null, birth_day: null, gender: null, date_valid: null, has_check_digit: null, checksum_ok: null }],
    ["cz-ico-validate", "not a company number", { ico: "garbage" }, { is_valid: false, normalized: null, checksum_algorithm: expect.stringContaining("mod-11") }],
    ["date-parse", "a day that does not exist", { date: "2025-02-30" },
      { parsed: false, iso_date: null, day: null, month: null, year: null, day_of_week: null, is_ambiguous: null, error: "Read as 2025-02-30, which does not exist in the calendar." }],
    ["email-reputation-score", "not an address", { email: "garbage" }, { email_valid: false, risk_level: "critical", domain: null, provider_type: null }],
    ["eori-validate", "too long", { eori: "DE12345678901234567890" }, { valid: false, country_code: "DE", trader_name: null, trader_address: null, country: null }],
    ["eori-validate", "no country letters", { eori: "123" }, { valid: false, country_code: null, trader_name: null }],
    ["phone-normalize", "a number outside the plan", { phone_string: "+4612345" }, { valid: false, e164: "+4612345", country_code: "SE", type: null }],
    ["phone-validate", "a number outside the plan", { phone_number: "+4612345" }, { valid: false, e164: "+4612345", country_code: "SE", phone_type: "unknown" }],
    ["phone-validate", "a local number of the wrong length", { phone_number: "070123", country_code: "SE" }, { valid: false, country_code: "SE" }],
    ["phone-type-detect", "a number the plan gives no type for", { phone_number: "+4612345" }, { ...noFlags, country_code: "SE" }],
    ["vat-format-validate", "no country code", { vat_number: "123456789" }, { valid: false, format_valid: false, country_code: null, country_name: null }],
  ])("%s: %s", async (slug, _name, input, expected) => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network call expected"); }));
    expect(await answer(slug, input)).toMatchObject(expected);
  });
});

describe("a valid answer still fits the schema", () => {
  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ["age-verify", { date_of_birth: "2010-01-01", reference_date: "2026-01-02" }, { age_years: 16, meets_minimum: false, reference_date: "2026-01-02" }],
    ["credit-score-band", { score: 750 }, { system_name: expect.any(String), band: expect.any(String), points_to_next: expect.any(Number) }],
    ["credit-score-band", { score: 850 }, { next_band_threshold: null, points_to_next: 0 }],
    ["cz-bank-account-validate", { account: "123456/0100" }, { prefix: null, account: "123456", prefix_checksum_ok: true }],
    ["cz-birth-number-validate", { birth_number: "750519/0110" }, { is_valid: true, gender: "male" }],
    ["cz-ico-validate", { ico: "177041" }, { is_valid: true, normalized: "00177041" }],
    ["date-parse", { date_string: "4 March 2025" }, { iso_date: "2025-03-04", is_ambiguous: false }],
    ["incoterms-explain", { incoterm: "free on board" }, { incoterm: expect.objectContaining({ code: "FOB" }) }],
    ["phone-type-detect", { phone_number: "+18005551234" }, { is_toll_free: true, is_mobile: false }],
    ["vat-format-validate", { vat_number: "SE12" }, { valid: false, country_code: "SE", country_name: "Sweden", format_valid: false }],
  ])("%s %j", async (slug, input, expected) => {
    expect(await answer(slug, input)).toMatchObject(expected);
  });

  // The small number set knows no type for most mobiles and calls numbers
  // outside every range valid.
  it("phone-normalize gives the type, and calls a number outside the plan not valid", async () => {
    expect(await answer("phone-normalize", { phone_string: "+46701234567" })).toMatchObject({ valid: true, type: "MOBILE" });
    expect(await answer("phone-normalize", { phone_string: "+46999999999" })).toMatchObject({ valid: false, type: null, is_possible: true });
  });

  // Ranges that package 1.12.38 did not know, or knew as another type.
  it.each([
    ["+46787908686", "MOBILE"], ["+905567143443", "MOBILE"], ["+923968424572", "MOBILE"], ["+4768419845", "FIXED_LINE"],
    ["+221791838839", "MOBILE"], ["+5925103007", "FIXED_LINE"],
  ])("the phone tools know the range of %s, and agree that it is %s", async (number, type) => {
    expect(await answer("phone-normalize", { phone_string: number })).toMatchObject({ valid: true, type });
    expect(await answer("phone-validate", { phone_number: number })).toMatchObject({ valid: true, phone_type: type });
    expect(await answer("phone-type-detect", { phone_number: number })).toMatchObject({ phone_type: type.toLowerCase() });
  });

  // +800 numbers belong to no country.
  it.each(["+46999999999", "+46701234567", "+18005551234", "+4612345", "+80012345678"])("phone-validate and phone-normalize agree on %s", async (number) => {
    const { valid, type } = await answer("phone-normalize", { phone_string: number });
    expect(await answer("phone-validate", { phone_number: number })).toMatchObject({ valid, phone_type: type ?? "unknown" });
  });

  it("the phone tools give no country for a number that has none", async () => {
    expect(await answer("phone-normalize", { phone_string: "+80012345678" })).toMatchObject({ valid: true, country_code: null });
    expect(await answer("phone-validate", { phone_number: "+80012345678" })).toMatchObject({ valid: true, country_code: null, country_name: null });
    expect(await answer("phone-type-detect", { phone_number: "+80012345678" })).toMatchObject({ is_toll_free: true, country_code: null });
  });

  it("phone-validate's schema names every field of an answer", async () => {
    const output = await answer("phone-validate", { phone_number: "+13055550150" });
    expect(Object.keys((manifestOf("phone-validate").output_schema as { properties: object }).properties).sort()).toEqual(Object.keys(output).sort());
  });

  it.each(["SE", "se", " SE "])("the phone tools read a local number with the country %j", async (country) => {
    expect(await answer("phone-normalize", { phone_string: "0701234567", default_country: country })).toMatchObject({ valid: true, e164: "+46701234567" });
    expect(await answer("phone-validate", { phone_number: "0701234567", country_code: country })).toMatchObject({ valid: true, e164: "+46701234567" });
    expect(await answer("phone-type-detect", { phone_number: "0701234567", country_code: country })).toMatchObject({ is_mobile: true });
  });

  it("an unknown country does not matter for a number with its calling code", async () => {
    expect(await answer("phone-normalize", { phone_string: "+442079460958", default_country: "UK" })).toMatchObject({ valid: true, country_code: "GB" });
  });
});

describe("input without a verdict is refused, unbilled", () => {
  it.each<[string, Record<string, unknown>, string, RegExp]>([
    ["credit-score-band", { score: 700, system: "schufa" }, "system", /^'system' must be one of the scoring systems /],
    ["credit-score-band", { score: 700, system: "constructor" }, "system", /^'system' must be one of the scoring systems /],
    ["credit-score-band", { score: 739.5 }, "score", /^'score' must be a whole number\.$/],
    ["credit-score-band", { score: 720.5 }, "score", /^'score' must be a whole number\.$/],
    ["credit-score-band", { score: 900 }, "score", /^'score' must be between 300 and 850 for /],
    ["incoterms-explain", { incoterm: "XYZ" }, "incoterm", /^'incoterm' must be one of the 11 Incoterms 2020 rules\.$/],
    ["age-verify", { date_of_birth: "1990-01-01", reference_date: "garbage" }, "reference_date", /^'reference_date' must be a date written YYYY-MM-DD\.$/],
    ["age-verify", { date_of_birth: "garbage", reference_date: "garbage" }, "reference_date", /^'reference_date' must be a date written YYYY-MM-DD\.$/],
    ...([["phone-normalize", "phone_string", "default_country"], ["phone-validate", "phone_number", "country_code"], ["phone-type-detect", "phone_number", "country_code"]] as const)
      .flatMap(([slug, number, country]): Array<[string, Record<string, unknown>, string, RegExp]> => [
        [slug, { [number]: "garbage" }, number, new RegExp(`^'${number}' must be a phone number that can be read\\.$`)],
        [slug, { [number]: "0701234567" }, number, new RegExp(`^'${number}' must be a phone number that can be read\\.$`)],
        [slug, { [number]: "12", [country]: "" }, number, new RegExp(`^'${number}' must be a phone number that can be read\\.$`)],
        [slug, { [number]: "020 7946 0958", [country]: "UK" }, country, new RegExp(`^'${country}' must be a two-letter country code\\.$`)],
        [slug, { [number]: "070-123 45 67", [country]: "Sweden" }, country, new RegExp(`^'${country}' must be a two-letter country code\\.$`)],
      ]),
    ["date-parse", { date_string: "garbage" }, "date_string", /^'date_string' holds no date that can be read\.$/],
    ["vat-format-validate", { vat_number: "LI123456789" }, "vat_number", /^'vat_number' must be from a country /],
  ])("%s %j", async (slug, input, field, message) => {
    const err = await run(slug, input).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(message);
    expect(err).toMatchObject({ details: { field, fix: expect.stringMatching(/^Send .*\.$/) } });
    const { fix } = (err as { details: { fix: string } }).details;
    expect(fix).toContain(`'${field}'`);
    const inputs = (manifestOf(slug) as unknown as { input_schema: { properties: object } }).input_schema.properties;
    for (const [, name] of fix.matchAll(/'([a-z][a-z0-9_]*)'/g)) expect(inputs).toHaveProperty(name!);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, counts_against_capability: false });
  });
});

describe("the values a refusal names", () => {
  const named = async (slug: string, input: Record<string, unknown>, pattern: RegExp) => {
    const err = await run(slug, input).then(() => undefined, (e: unknown) => e as { details: { fix: string } });
    return [...err!.details.fix.matchAll(pattern)].map((m) => m[0]);
  };
  it("are all accepted", async () => {
    const terms = await named("incoterms-explain", { incoterm: "XYZ" }, /\b[A-Z]{3}\b/g);
    expect(terms).toHaveLength(11);
    for (const incoterm of terms) expect(await answer("incoterms-explain", { incoterm })).toMatchObject({ incoterm: { code: incoterm } });
    const systems = await named("credit-score-band", { score: 700, system: "schufa" }, /\b(?:fico|vantagescore|experian|equifax)\b/g);
    expect(new Set(systems).size).toBe(4);
    for (const system of systems) await answer("credit-score-band", { score: 600, system });
    const prefixes = (await named("vat-format-validate", { vat_number: "LI123456789" }, /prefixes: [^(]+/g))[0]!.match(/\b[A-Z]{2}\b/g)!;
    expect(prefixes).toHaveLength(31);
    for (const prefix of prefixes) expect(await answer("vat-format-validate", { vat_number: `${prefix}1` })).toMatchObject({ country_code: prefix, valid: false });
  });
});

describe("flight-status", () => {
  const from = (flight: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [flight] }))));

  it("gives null for what the source leaves out", async () => {
    vi.stubEnv("AVIATIONSTACK_API_KEY", "test");
    from({ airline: { name: "Lufthansa" }, departure: { airport: "Frankfurt" } });
    expect(await answer("flight-status", { flight: "LH400" })).toMatchObject({
      flight_number: "LH400", status: null, flight_date: null,
      airline: { name: "Lufthansa", iata: null, icao: null },
      departure: { airport: "Frankfurt", scheduled: null, delay_minutes: null },
      arrival: { airport: null, scheduled: null },
    });
  });

  it("does not sell a flight status without a source", async () => {
    vi.stubEnv("AVIATIONSTACK_API_KEY", "");
    const err = await run("flight-status", { flight: "LH400" }).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(outcomeFromError(err)).toMatchObject({ billable: false });
  });
});
