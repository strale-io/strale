/**
 * Answers that looked right and were not: a day that does not exist, a word
 * taken for a trade term, a charity called registered without the source
 * saying so, a check digit that is not there. Each tool runs the way
 * production runs it, and every group fails on the code it replaced.
 */
import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { getExecutor } from "./index.js";
import { resolveCountryAlpha2 } from "./lib/iso-3166.js";
import "./age-verify.js";
import "./charity-lookup-uk.js";
import "./cz-birth-number-validate.js";
import "./date-parse.js";
import "./incoterms-explain.js";

const run = async (slug: string, input: Record<string, unknown>) =>
  (await getExecutor(slug)!(input)).output as Record<string, any>;
const refusal = async (slug: string, input: Record<string, unknown>) => {
  const error = await getExecutor(slug)!(input).then(() => null, (e: Error) => e);
  expect(error, `${JSON.stringify(input)} is answered`).not.toBeNull();
  expect(isCapabilityRefusal(error), String(error)).toBe(true);
  return error!.message;
};
const manifest = (slug: string) => yaml.load(
  readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8"),
) as { output_schema: { properties: Record<string, any> }; output_field_reliability: Record<string, string> };

beforeEach(() => vi.stubGlobal("fetch", vi.fn(async (url: string) => { throw new Error(`Unexpected request: ${url}`); })));
afterEach(() => vi.unstubAllGlobals());

describe("age-verify", () => {
  const today = "2026-12-24";

  const NO_DAY = "This date does not exist in the calendar.";
  const NO_DATE = "Invalid date format. Use YYYY-MM-DD.";
  it.each([
    ["1990-02-30", NO_DAY], ["1990-02-29", NO_DAY], ["2010-04-31", NO_DAY], ["1900-02-29", NO_DAY], ["1990", NO_DATE], ["1990-02", NO_DATE],
  ])("does not take %s for a date of birth", async (date_of_birth, error) => {
    const out = await run("age-verify", { date_of_birth, reference_date: today });
    expect(out).toMatchObject({
      date_of_birth, date_of_birth_valid: false, meets_minimum: null, age_years: null, age_months: null, age_days: null,
      days_until_minimum: null, minimum_age_checked: 18, reference_date: today, error,
    });
  });

  it.each([["2000-02-29", 26], ["1990-12-31", 35], [" 1990-12-24 ", 36]])("still reads %s", async (date_of_birth, age_years) =>
    expect(await run("age-verify", { date_of_birth, reference_date: today })).toMatchObject({ date_of_birth_valid: true, age_years }));

  it.each([20261224, "2025-02-30", "2025-02", "24/12/2026", true])("refuses reference_date %s", async (reference_date) =>
    expect(await refusal("age-verify", { date_of_birth: "1990-01-15", reference_date })).toMatch(/^'reference_date' must be a date written YYYY-MM-DD\./));

  it.each([null, "", " "])("takes today when reference_date is %j", async (reference_date) =>
    expect(await run("age-verify", { date_of_birth: "1990-01-15", reference_date })).toMatchObject({ reference_date: new Date().toISOString().slice(0, 10) }));

  it("refuses a date of birth sent as a number", async () =>
    expect(await refusal("age-verify", { date_of_birth: 19900115 })).toMatch(/^'date_of_birth' must be a date written YYYY-MM-DD\./));

  it.each([
    ["2000-01-31", "2025-03-01", 25, 1, 0], ["2000-01-31", "2024-03-01", 24, 1, 0], ["2000-01-30", "2025-03-01", 25, 1, 0],
    ["2000-01-28", "2025-03-01", 25, 1, 1], ["2000-01-15", "2025-03-01", 25, 1, 14], ["1999-01-31", "2026-12-24", 27, 10, 23],
  ])("counts years, months and days from %s to %s", async (date_of_birth, reference_date, age_years, age_months, age_days) =>
    expect(await run("age-verify", { date_of_birth, reference_date })).toMatchObject({ age_years, age_months, age_days }));

  it("counts the days to a minimum age sent as text", async () => {
    const asked = { date_of_birth: "2010-02-28", reference_date: today };
    expect(await run("age-verify", { ...asked, minimum_age: "18" })).toEqual(await run("age-verify", { ...asked, minimum_age: 18 }));
  });

  it.each(["adult", 16.5, -1])("refuses minimum_age %s", async (minimum_age) =>
    expect(await refusal("age-verify", { date_of_birth: "1990-01-15", minimum_age })).toMatch(/^'minimum_age' must be a whole number of years\./));
});

describe("date-parse", () => {
  it.each([
    "2025-02-30", "2025-02-30T10:00:00Z", "2025-04-31", "2025-13-01", "2025-00-10", "2025-03-00", "2025-03-041", "2025/02/30",
    "31/04/2025", "99/99/9999", "30 February 2025", "February 45, 2025", "2025-W00", "2025-W53", "2025-W60", "2025-W14-0", "2025-W14-8",
    "02/30/2025 10:00", "2025/02/30 10:00", "2025 02 30", "02/30/05", "04/31/05", "2/29/2025 10:00", "10:15 02/30/2025", "Sun 02/30/2025",
    "Feb 30 2025", "30 Feb 2025 10:00", "2025 Feb 30",
  ])("does not return a date for %s", async (date_string) => {
    const out = await run("date-parse", { date_string });
    expect(out).toMatchObject({ input: date_string, parsed: false, iso_date: null, day: null, month: null, year: null, day_of_week: null, is_ambiguous: null });
    expect(out.error).toMatch(/^Read as .+, which does not exist in the calendar\.$/);
  });

  it.each([
    ["2024-02-29", "2024-02-29", "Thursday"], ["2025-03-04T10:00:00Z", "2025-03-04", "Tuesday"], ["4. mars 2025", "2025-03-04", "Tuesday"],
    ["31/12/2025", "2025-12-31", "Wednesday"], ["2025-W14", "2025-03-31", "Monday"], ["2026-W53-7", "2027-01-03", "Sunday"], ["2020-W01-1", "2019-12-30", "Monday"],
    ["2/29/2024 10:00", "2024-02-29", "Thursday"], ["01/31/05", "2005-01-31", "Monday"], ["01/02/03", "2003-02-01", "Saturday"],
    ["2:30 12/31/2025", "2025-12-31", "Wednesday"], ["2024 02 29", "2024-02-29", "Thursday"], ["28 Feb 2025 10:00", "2025-02-28", "Friday"],
  ])("still reads %s", async (date_string, iso_date, day_of_week) =>
    expect(await run("date-parse", { date_string })).toMatchObject({ parsed: true, iso_date, day_of_week }));

  it.each([["2/30", /gives no year\.$/], ["Feb 30", /gives no year\.$/], ["(5) 2/30", /holds no date that can be read\.$/]])("refuses %s", async (date_string, message) =>
    expect(await refusal("date-parse", { date_string })).toMatch(message));

  it("refuses a date sent as a number", async () =>
    expect(await refusal("date-parse", { date_string: 20250304 })).toMatch(/^'date_string' must be text\./));
});

describe("incoterms-explain", () => {
  const code = async (incoterm: string) => (await run("incoterms-explain", { incoterm })).incoterm.code;

  it.each([
    ["fob", "FOB"], ["C.I.F.", "CIF"], ["Delivered at Place", "DAP"], ["Delivered at Place Unloaded", "DPU"], ["DPU (Delivered at Place Unloaded)", "DPU"],
    ["cost, insurance and freight", "CIF"], ["Cost Insurance and Freight", "CIF"], ["free on board, Shanghai", "FOB"], ["free alongside", "FAS"], ["Carriage paid", "CPT"],
    ["on board", "FOB"], ["duty paid", "DDP"], ["alongside ship", "FAS"], ["insurance paid to", "CIP"], ["Place Unloaded", "DPU"],
    ["FOB Shanghai", "FOB"], ["Incoterms 2020 FOB", "FOB"], ["Carriage and Insurance Paid (CIP)", "CIP"], ["CIF, cif Hamburg", "CIF"],
  ])("reads %s as %s", async (text, expected) => expect(await code(text)).toBe(expected));

  it("refuses a code sent as a number", async () =>
    expect(await refusal("incoterms-explain", { incoterm: 5 })).toMatch(/^'incoterm' must be text\./));

  it.each([
    "free", "Delivered", "delivered at", "paid", "insurance", "to", "a", "ship", "Ex", "free shipping", "carriages paid today",
    "FOB Free Carrier", "Free Carrier or Ex Works", "Delivered at Place or Delivered at Place Unloaded", "DDU", "123",
    "FOB or CIF Shanghai", "Carriage Paid (CIP)", "paid to", "at place", "fobbed off", "ships on board",
  ])("refuses %s, unbilled, with the codes to choose from", async (text) =>
    expect(await refusal("incoterms-explain", { incoterm: text })).toMatch(/^'incoterm' must be one of the 11 Incoterms 2020 rules\./));
});

describe("charity-lookup-uk", () => {
  const status = async (record: Record<string, unknown>, by: "number" | "name") => {
    const charity = { name: "Example", charityNumber: "1038963", ...record };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(by === "name" ? { results: [charity] } : charity)));
    const out = await run("charity-lookup-uk", by === "name" ? { name: "Example" } : { charity_number: "1038963" });
    return by === "name" ? out.charities[0].status : out.status;
  };

  describe.each(["number", "name"] as const)("by %s", (by) => {
    it.each([
      [{ active: true }, "registered"], [{ active: false }, "removed"], [{ dateRemoved: "2020-01-01" }, "removed"],
      [{}, "unknown"], [{ active: null, dateRemoved: null }, "unknown"], [{ active: "no" }, "unknown"],
    ])("%j is %s", async (record, expected) => expect(await status(record, by)).toBe(expected));
  });
});

describe("cz-birth-number-validate", () => {
  const check = (birth_number: string) => run("cz-birth-number-validate", { birth_number });

  it("says that a nine-digit number has no check digit to test", async () => {
    const out = await check("530101/011");
    expect(out).toMatchObject({ is_valid: true, date_valid: true, has_check_digit: false, checksum_ok: null, birth_year: 1953 });
    expect(out.reason).toMatch(/could not be checked/);
  });

  it("does not call nine digits with a later year valid", async () => {
    for (const birth_number of ["750519/011", "540101/011", "790101/011"]) {
      const out = await check(birth_number);
      expect(out).toMatchObject({ is_valid: false, checksum_ok: null });
      expect(out.reason).toMatch(/A digit may be missing/);
    }
  });

  it.each([["991231123", 1899], ["800101/011", 1880]])("reads %s as a birth in %s, and says that a digit may be missing", async (birth_number, birth_year) => {
    const out = await check(birth_number);
    expect(out).toMatchObject({ is_valid: true, date_valid: true, checksum_ok: null, birth_year });
    expect(out.reason).toContain(`either a birth in ${birth_year} or a ten-digit number with a digit missing`);
  });

  it("refuses a birth number sent as a number", async () =>
    expect(await refusal("cz-birth-number-validate", { birth_number: 7505190110 })).toMatch(/^'birth_number' must be text\./));

  it("still tests the check digit of ten digits", async () => {
    expect(await check("750519/0110")).toMatchObject({ is_valid: true, checksum_ok: true, reason: "Birth number is well-formed." });
    expect(await check("750519/0111")).toMatchObject({ is_valid: false, checksum_ok: false });
  });

  it("publishes that checksum_ok can be null", () => {
    const m = manifest("cz-birth-number-validate");
    expect(m.output_schema.properties.checksum_ok.type).toContain("null");
    expect(m.output_field_reliability.checksum_ok).toBe("common");
  });
});

describe("the published fields", () => {
  it.each([["date-parse", "parsed", "guaranteed"], ["date-parse", "error", "rare"], ["age-verify", "error", "rare"]])("%s lists %s", (slug, field, level) => {
    expect(manifest(slug).output_schema.properties).toHaveProperty(field);
    expect(manifest(slug).output_field_reliability[field]).toBe(level);
  });
});

describe("resolveCountryAlpha2", () => {
  it.each(["constructor", "__proto__"])("finds no country named %s", (text) => expect(resolveCountryAlpha2(text)).toBeNull());
  it.each([["uk", "GB"], ["England", "GB"], ["u.s.", "US"], ["Sweden", "SE"]])("still reads %s", (text, code) => expect(resolveCountryAlpha2(text)).toBe(code));
});

describe("VAT number of company lookups that never return one", () => {
  const lookups = ["au-company-data", "lithuanian-company-data", "us-company-data"];

  it.each(lookups)("%s does not list it", (slug) => expect(manifest(slug).output_schema.properties).not.toHaveProperty("vat_number"));

  it("no bundle reads it from them", () => {
    const readers = [...SOLUTIONS, ...buildAllKybSolutions()].flatMap(({ slug, steps }) => steps.flatMap((step) =>
      Object.values(step.inputMap ?? {}).flatMap((source) => {
        const from = /^\$steps\[(\d+)\]\.vat_number$/.exec(String(source));
        return from && lookups.includes(steps[Number(from[1])].capabilitySlug) ? [slug] : [];
      })));
    expect(readers).toEqual([]);
  });
});
