import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { exampleFailure } from "../lib/x402-discovery-metadata.js";
import { getExecutor } from "./index.js";
import "./date-parse.js";

const manifest = yaml.load(readFileSync(new URL("../../../../manifests/date-parse.yaml", import.meta.url), "utf8")) as {
  output_schema: { properties: Record<string, unknown>; example: Record<string, unknown> };
  output_field_reliability: Record<string, string>;
};

/** The answer, after checking it against the published schema and levels. */
async function parse(date_string: string, preferred_format?: string): Promise<Record<string, any>> {
  const { output } = await getExecutor("date-parse")!({ date_string, preferred_format });
  const out = JSON.parse(JSON.stringify(output)) as Record<string, any>;
  expect(exampleFailure(manifest.output_schema, out), date_string).toBeUndefined();
  for (const field of Object.keys(out)) expect(manifest.output_field_reliability, field).toHaveProperty(field);
  for (const [field, level] of Object.entries(manifest.output_field_reliability)) if (level !== "rare") expect(out, date_string).toHaveProperty(field);
  return out;
}
const refusal = async (input: Record<string, unknown>): Promise<string> => {
  const error = await getExecutor("date-parse")!(input).then(() => null, (e: Error) => e);
  expect(error, `${JSON.stringify(input)} is answered`).not.toBeNull();
  expect(isCapabilityRefusal(error), String(error)).toBe(true);
  return error!.message;
};

const TWO_DIGITS = "The year has two digits: 00 to 50 is read as 2000 to 2050, 51 to 99 as 1951 to 1999.";
const order = (read: string) => `The order of day and month is not clear; read as ${read}. Send preferred_format to choose.`;
const FIRST_OF_MONTH = "The text gives no day; the first day of the month is given.";

describe("date-parse: one date, all of it in the text", () => {
  it.each([
    // Read right before, and still.
    ["2025-03-04", "2025-03-04"], ["2025-3-4", "2025-03-04"], ["2025/03/04 10:00", "2025-03-04"], ["2025.03.04", "2025-03-04"], ["2025 03 04", "2025-03-04"],
    ["2025-03-04T10:00:00Z", "2025-03-04"], ["2025-03-04 10:00:00.123456", "2025-03-04"], ["2025-03-04+02:00", "2025-03-04"], ["2025-03-04-08:00", "2025-03-04"],
    ["4. mars 2025", "2025-03-04"], ["den 4:e mars 2025", "2025-03-04"], ["1er février 2025", "2025-02-01"], ["4. März 2025", "2025-03-04"], ["4 de marzo de 2025", "2025-03-04"],
    ["March 4, 2025", "2025-03-04"], ["4th of March, 2025", "2025-03-04"], ["Sept 5, 2025", "2025-09-05"], ["2025 Mar 4", "2025-03-04"], ["2025 4 mars", "2025-03-04"], ["Mar 2025 4", "2025-03-04"],
    ["04MAR2025", "2025-03-04"], ["04-Mar-2025", "2025-03-04"], ["4/Mar/2025:10:00:00 +0000", "2025-03-04"], ["2025. augusztus 15.", "2025-08-15"], ["4 Mart 2025", "2025-03-04"],
    ["Published on March 4, 2025 by Jane 12", "2025-03-04"], ["Date: 2025-03-04", "2025-03-04"], ["31/12/2025", "2025-12-31"], ["12/31/2025 10:00", "2025-12-31"],
    ["Tue, 04 Mar 2025 10:00:00 GMT", "2025-03-04"], ["Tue Mar 04 2025 10:00:00 GMT+0100 (Central European Standard Time)", "2025-03-04"], ["2026-W53-7", "2027-01-03"], ["2020-W01-1", "2019-12-30"],
    // A time or another number before or inside the date is not its day or year.
    ["10:00 Feb 28 2025", "2025-02-28"], ["10 am 4 March 2025", "2025-03-04"], ["kl 10 den 4 mars 2025", "2025-03-04"], ["Tue Mar 4 10:00:00 UTC 2025", "2025-03-04"],
    ["Order 4521 from 4 March 2025", "2025-03-04"], ["Invoice 12/2025 dated 4 March 2025", "2025-03-04"], ["Mar.4.2025", "2025-03-04"],
    // Digits only.
    ["20250228", "2025-02-28"], ["20250304T103000Z", "2025-03-04"], ["20250304103000", "2025-03-04"],
    // The day as written, also when the text has its own time zone.
    ["2025-03-04T23:30:00-08:00", "2025-03-04"], ["12/31/2025 23:30 -0800", "2025-12-31"], ["2025/03/04 23:30:00 -0800", "2025-03-04"], ["2025/03/04 00:30 +0200", "2025-03-04"], ["March 4 2025 11:30 PM PST", "2025-03-04"],
    // A weekday, or the same day written twice, settles the order.
    ["Tue 03/04/2025", "2025-03-04"], ["Thu 03/04/2025", "2025-04-03"], ["torsdag 03/04/2025", "2025-04-03"], ["03/04/2025 (3 April 2025)", "2025-04-03"],
    ["02/02/2002", "2002-02-02"], ["0025-03-04", "0025-03-04"],
  ])("%s", async (text, iso_date) => {
    const [year, month, day] = iso_date.split("-").map(Number);
    const day_of_week = new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" }).format(new Date(`${iso_date}T00:00:00Z`));
    expect(await parse(text)).toEqual({ input: text, parsed: true, iso_date, year, month, day, day_of_week, is_ambiguous: false, note: null });
  });
});

describe("date-parse: a text that can be read in more than one way", () => {
  it.each([
    ["03/04/2025", ["2025-04-03 (DMY interpretation)", "2025-03-04 (MDY interpretation)"], order("DMY")],
    ["3/4/25", ["2025-04-03 (DMY interpretation)", "2025-03-04 (MDY interpretation)"], `${TWO_DIGITS} ${order("DMY")}`],
    ["01/02/03", ["2003-02-01 (DMY interpretation)", "2003-01-02 (MDY interpretation)", "2001-02-03 (YMD interpretation)"], `${TWO_DIGITS} ${order("DMY")}`],
    ["25-12-24", ["2024-12-25 (DMY interpretation)", "2025-12-24 (YMD interpretation)"], `${TWO_DIGITS} ${order("DMY")}`],
    ["4.3.2025 10:30", ["2025-03-04 (DMY interpretation)", "2025-04-03 (MDY interpretation)"], order("DMY")],
    // With a time or other text the month still comes first, as it did.
    ["3/4/2025 10:00", ["2025-03-04 (MDY interpretation)", "2025-04-03 (DMY interpretation)"], order("MDY")],
    ["3/4/2025 23:30 -0800", ["2025-03-04 (MDY interpretation)", "2025-04-03 (DMY interpretation)"], order("MDY")],
    ["Due 04/03/2025", ["2025-04-03 (MDY interpretation)", "2025-03-04 (DMY interpretation)"], order("MDY")],
    ["2025-03-04 to 2025-03-10", ["2025-03-04", "2025-03-10 (another date in the text)"], "The text holds more than one date; the first is given."],
    ["Friday 03/04/2025", ["2025-03-04 (MDY interpretation)", "2025-04-03 (DMY interpretation)"], `The text says Friday, which does not fit the date. ${order("MDY")}`],
  ])("%s", async (text, possible_interpretations, note) => {
    const out = await parse(text);
    expect(out).toMatchObject({ parsed: true, is_ambiguous: true, possible_interpretations, note });
    expect(possible_interpretations[0].startsWith(out.iso_date)).toBe(true);
  });

  it.each([
    ["03/04/2025", "DMY", "2025-04-03"], ["03/04/2025", "MDY", "2025-03-04"], ["03/04/2025", "MM/DD/YYYY", "2025-03-04"], ["3/4/2025 10:00", "dmy", "2025-04-03"],
    ["01/02/03", "YMD", "2001-02-03"], ["31/04/25", "YMD", "2031-04-25"],
  ])("%s with %s", async (text, format, iso_date) =>
    expect(await parse(text, format)).toMatchObject({ iso_date, is_ambiguous: false }));

  it("does not force an order that gives no date", async () =>
    expect(await parse("25/03/2025", "MDY")).toMatchObject({ iso_date: "2025-03-25", is_ambiguous: false, note: "Not read as MDY, which does not fit the text; read as DMY." }));
});

describe("date-parse: what had to be assumed", () => {
  it.each([
    ["1735689600", "2025-01-01", "Read as Unix time in seconds; the day is the one in UTC."],
    ["1735689600000", "2025-01-01", "Read as Unix time in milliseconds; the day is the one in UTC."],
    ["2025-W14", "2025-03-31", "The text gives a week and no day; its Monday is given."],
    ["March 2025", "2025-03-01", FIRST_OF_MONTH], ["2025-03", "2025-03-01", FIRST_OF_MONTH], ["12/2025", "2025-12-01", FIRST_OF_MONTH],
    ["Mar '25", "2025-03-01", `${FIRST_OF_MONTH} ${TWO_DIGITS}`],
    ["04-Mar-25", "2025-03-04", TWO_DIGITS], ["99/12/31", "1999-12-31", TWO_DIGITS], ["28 Feb 51", "1951-02-28", TWO_DIGITS],
    ["Monday 4 March 2025", "2025-03-04", "The text says Monday, which does not fit the date."],
  ])("%s", async (text, iso_date, note) => expect(await parse(text)).toMatchObject({ iso_date, is_ambiguous: false, note }));
});

describe("date-parse: refused, not billed", () => {
  it.each(["12/25", "3/4", "Monday 3/4", "March 4th", "Feb 28", "Feb 30", "Mar 31", "4 mars", "Mar 25"])("%s has no year", async (date_string) =>
    expect(await refusal({ date_string })).toMatch(/^'date_string' gives no year\./));

  it.each([
    "hello 5", "hello", "5 out of 10", "maybe 5 2025", "version 2.10.15", "1.2.3", "3/4/5", "192.168.1.10", "555-12-3456", "12 34 56", "2025", "99", "7", "250304", "45720", "999999999", "4102444800",
    "0701234567", "Tuesday", "10:00", "today", "constructor", "11. listopada 2012",
  ])("%s holds no date", async (date_string) =>
    expect(await refusal({ date_string })).toMatch(/^'date_string' holds no date that can be read\./));

  it.each(["4-8 March 2025", "March 4-8, 2025", "March 14-18, 2025", "4 March to 8 March 2025", "Mar 4 - Apr 6, 2025", "between 1 and 4 March 2025"])("%s is a range with one year", async (date_string) =>
    expect(await refusal({ date_string })).toMatch(/^'date_string' holds more than one day, /));

  it("a number, and a document", async () => {
    expect(await refusal({ date_string: 20250304 })).toMatch(/^'date_string' must be text\./);
    expect(await refusal({ date_string: "2025-03-04 ".repeat(1000) })).toMatch(/^'date_string' must be at most 10,000 characters\./);
  });
});

describe("date-parse: a day that does not exist", () => {
  it.each([
    "2025-02-30", "2025-02-30T10:00:00Z", "2025-13-01", "2025-03-041", "31/04/2025", "99/99/9999", "30 February 2025", "February 45, 2025", "2025-W53", "2025-W60", "2025-W14-0",
    "02/30/2025 10:00", "2025 02 30", "02/30/05", "29/02/23", "31/04/25", "Sun 02/30/2025", "20250230", "1900-02-29", "0000-00-00",
  ])("%s", async (text) => {
    const out = await parse(text);
    expect(out).toMatchObject({ input: text, parsed: false, iso_date: null, day: null, month: null, year: null, day_of_week: null, is_ambiguous: null, note: null });
    expect(out.error).toMatch(/^Read as .+, which does not exist in the calendar\.$/);
  });
});

describe("date-parse manifest", () => {
  it("lists every field with its level, and its example is a real answer", async () => {
    expect(Object.keys(manifest.output_field_reliability).sort()).toEqual(Object.keys(manifest.output_schema.properties).sort());
    expect(await parse(manifest.output_schema.example.input as string)).toEqual(manifest.output_schema.example);
  });
});
