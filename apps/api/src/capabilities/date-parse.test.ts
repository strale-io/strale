import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { isCapabilityRefusal, type CapabilityRefusalError } from "../lib/capability-refusal.js";
import { exampleFailure } from "../lib/x402-discovery-metadata.js";
import { getExecutor } from "./index.js";
import "./date-parse.js";

const manifest = yaml.load(readFileSync(new URL("../../../../manifests/date-parse.yaml", import.meta.url), "utf8")) as {
  output_schema: { properties: Record<string, unknown>; example: Record<string, unknown> };
  output_field_reliability: Record<string, string>;
  limitations: { title: string; text: string }[];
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
/** The refusal's text, after checking that it names the field to change and says what to send. */
const refusal = async (input: Record<string, unknown>, field = "date_string"): Promise<string> => {
  const error = await getExecutor("date-parse")!(input).then(() => null, (e: Error) => e);
  expect(error, `${JSON.stringify(input)} is answered`).not.toBeNull();
  expect(isCapabilityRefusal(error), String(error)).toBe(true);
  const { details, message } = error as CapabilityRefusalError;
  expect(details?.field).toBe(field);
  expect(details?.fix).toMatch(new RegExp(`^Send '${field}' (?:as|with) .{10,}\\.$`));
  return message;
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
    ["Tue 03/04/2025", "2025-03-04"], ["Thu 03/04/2025", "2025-04-03"], ["torsdag 03/04/2025", "2025-04-03"], ["lørdag 03/05/2025", "2025-05-03"], ["03/04/2025 (3 April 2025)", "2025-04-03"],
    // An underscore stands for a space.
    ["05_April_2025", "2025-04-05"], ["2025_Apr_05", "2025-04-05"], ["minutes_5_April_2025.docx", "2025-04-05"],
    // Letters behind the year or a number are not "before year 1".
    ["4 mars 2025 av J. Svensson", "2025-03-04"], ["4 March 2025 BC Hydro", "2025-03-04"], ["3 April 2025, gate 7 BCN", "2025-04-03"],
    // A part, a week or a chapter in front is not another day.
    ["Page 1/2 - 3 April 2025", "2025-04-03"], ["Pages 3-5, 5 April 2025", "2025-04-05"], ["Week 10, 3 March 2025", "2025-03-03"], ["vecka 10, 3 mars 2025", "2025-03-03"], ["Chapter 4, 3 March 2025", "2025-03-03"],
    ["02/02/2002", "2002-02-02"], ["0025-03-04", "0025-03-04"], ["0001-01-01", "0001-01-01"],
    // The day written out, with a sign or with a space in it.
    ["this 3rd day of April, 2025", "2025-04-03"], ["3rd day of the month of April 2025", "2025-04-03"], ["3° aprile 2025", "2025-04-03"], ["3 rd April 2025", "2025-04-03"], ["3:rd april 2025", "2025-04-03"],
    ["April 2025 (3rd)", "2025-04-03"], ["April 2025, day 3", "2025-04-03"], ["April 3 rd 2025", "2025-04-03"], ["dated as of the 3rd day of April, 2025 (the \"Date\")", "2025-04-03"],
    // A weekday, a time or a small word between the day and the year.
    ["3 April (Thursday) 2025", "2025-04-03"], ["April 3 (Thu), 2025", "2025-04-03"], ["3 April Thursday 2025", "2025-04-03"], ["April 3 (2025)", "2025-04-03"], ["3 April, in 2025", "2025-04-03"],
    ["den 3 april år 2025", "2025-04-03"], ["3 de abril del año 2025", "2025-04-03"], ["April 3 @ 10:00, 2025", "2025-04-03"], ["10:00 (3 April 2025)", "2025-04-03"], ["10:00 (Tue) 03/04/2025", "2025-03-04"],
    ...["CET", "SAST", "PKT", "WIB", "BRT", "GST", "ART", "UTC", "AM CET"].map((zone) => [`Thu Apr 3 10:00:00 ${zone} 2025`, "2025-04-03"]),
    ["10:00 (Central European Time) 3 April 2025", "2025-04-03"], ["10:00 [Europe/Stockholm] 3 April 2025", "2025-04-03"], ["2025-04-03T10:00:00+02:00[Europe/Stockholm]", "2025-04-03"],
    ["10 Uhr, 3. April 2025", "2025-04-03"], ["10:00 Sat 5 April 2025", "2025-04-05"], ["10:00 Oct 3 2025", "2025-10-03"], ["2025-04-03_10-30-00.log", "2025-04-03"],
    ["+002025-04-03", "2025-04-03"], ["202504031030", "2025-04-03"],
    // Numbers that belong to something else.
    ["Invoice 12 due 3 April 2025", "2025-04-03"], ["Room 5, 3 April 2025", "2025-04-03"], ["Article 5 of 3 April 2025", "2025-04-03"], ["at 5 on 3 April 2025", "2025-04-03"], ["2 weeks before 2025-04-03", "2025-04-03"], ["A4 3 April 2025", "2025-04-03"], ["Meeting 2 on 3 April 2025", "2025-04-03"], ["3 April 2025 (the 3 April meeting)", "2025-04-03"],
    ["Apr 3, 2025 - 5 min read", "2025-04-03"], ["3 April 2025 -05", "2025-04-03"], ["3 April 2025, 45", "2025-04-03"],
    // Other dashes, and quotes.
    ["2025‑04‑03", "2025-04-03"], ["2025−04−03", "2025-04-03"], ["“3 April 2025”", "2025-04-03"], ["3 abr 2025", "2025-04-03"], ["3 kwi 2025", "2025-04-03"], ["3 ago 2025", "2025-08-03"], ["3 ott 2025", "2025-10-03"], ["3 dic 2025", "2025-12-03"], ["3 ene 2025", "2025-01-03"],
  ])("%s", async (text, iso_date) => {
    const [year, month, day] = iso_date.split("-").map(Number);
    const day_of_week = new Intl.DateTimeFormat("en", { weekday: "long", timeZone: "UTC" }).format(new Date(`${iso_date}T00:00:00Z`));
    expect(await parse(text)).toEqual({ input: text, parsed: true, iso_date, year, month, day, day_of_week, is_ambiguous: false, note: null });
  });
});

describe("date-parse: the month in the languages the manifest names", () => {
  const LANGUAGES = {
    English: "en-US", Swedish: "sv", German: "de", French: "fr", Spanish: "es", Italian: "it", Portuguese: "pt", Dutch: "nl", Danish: "da", Norwegian: "nb", Polish: "pl",
    Romanian: "ro", Latvian: "lv", Slovenian: "sl", Slovak: "sk", Hungarian: "hu", Turkish: "tr", Indonesian: "id",
  };
  it("names them all, and no other", () =>
    expect(manifest.limitations[0].text).toContain(`Full month names are read in ${Object.keys(LANGUAGES).join(", ").replace(/, (\w+)$/, " and $1")}, and many of the short ones.`));

  // The dates as the Unicode locale data writes them, not as our own table does.
  it.each(Object.entries(LANGUAGES))("%s", async (_, locale) => {
    for (const dateStyle of ["long", "full"] as const) {
      const written = new Intl.DateTimeFormat(locale, { dateStyle, timeZone: "UTC" });
      for (let month = 0; month < 12; month++) {
        const day = new Date(Date.UTC(2025, month, 23));
        const text = written.format(day);
        expect((await parse(text)).iso_date, text).toBe(day.toISOString().slice(0, 10));
      }
    }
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
    ["01/02/2025 - 02/01/2025", ["2025-01-02 (MDY interpretation)", "2025-02-01 (DMY interpretation)"], `${order("MDY")} The text holds more than one date; the first is given.`],
    ["2025-04-03/2025-04-05", ["2025-04-03", "2025-04-05 (another date in the text)"], "The text holds more than one date; the first is given."],
    ["3rd day of May 2025 and 5 June 2025", ["2025-05-03", "2025-06-05 (another date in the text)"], "The text holds more than one date; the first is given."],
    // In the order of the text, also when the second is written in a way that is looked for first.
    ["2025-04-03 and 5 May 2025", ["2025-04-03", "2025-05-05 (another date in the text)"], "The text holds more than one date; the first is given."],
    // A number beside the date that may be a day.
    ...["del 3 al 5 de abril de 2025", "3 tot 5 april 2025", "3 do 5 kwietnia 2025", "3 of 5 april 2025", "3 t/m 5 april 2025", "3 bis zum 5. April 2025", "3; 5 April 2025", "3 → 5 April 2025", "3 à 5 avril 2025", "3, 5 April 2025"].map((text): [string, string[], string] =>
      [text, ["2025-04-05", "2025-04-03 (if 3 is a day too)"], "The number 3 beside the date may be another day."]),
    ["2025-04-03/05", ["2025-04-03", "2025-04-05 (if 05 is a day too)"], "The number 05 beside the date may be another day."],
    ["3 April 2025 to 5", ["2025-04-03", "2025-04-05 (if 5 is a day too)"], "The number 5 beside the date may be another day."],
    ["3 April 2024/2025", ["2024-04-03", "2025-04-03 (with the year 2025)"], "The text gives a second year, 2025."],
    // Quotes and punctuation are not other text, and three bare numbers are a date.
    ...["3/4/2025,", '"3/4/2025"', "(3/4/2025)", "3 4 2025"].map((text): [string, string[], string] =>
      [text, ["2025-04-03 (DMY interpretation)", "2025-03-04 (MDY interpretation)"], order("DMY")]),
    ["due 3.4.25", ["2025-04-03 (DMY interpretation)", "2025-03-04 (MDY interpretation)"], `${TWO_DIGITS} ${order("DMY")}`],
    ["due 5-12-24", ["2024-05-12 (MDY interpretation)", "2024-12-05 (DMY interpretation)"], `${TWO_DIGITS} ${order("MDY")}`],
    ["2025040310", ["2025-04-03", "2034-03-03 (as Unix time in seconds)"], "Read as a date and an hour; the number can also be Unix time in seconds."],
    ["3 listopada 2025", ["2025-11-03", "2025-10-03 (if the month is Croatian)"], "'listopada' is read as Polish, November; in Croatian it is October."],
    ["listopad 2025", ["2025-11-01", "2025-10-01 (if the month is Croatian)"], `${FIRST_OF_MONTH} 'listopad' is read as Polish, November; in Croatian it is October.`],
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

  it("reads every date in the order that was asked for", async () => {
    expect((await parse("01/02/2025 - 02/01/2025", "MDY")).possible_interpretations).toEqual(["2025-01-02 (MDY interpretation)", "2025-02-01 (another date in the text)"]);
    expect((await parse("01/04/2025 - 05/04/2025", "DMY")).possible_interpretations).toEqual(["2025-04-01 (DMY interpretation)", "2025-04-05 (another date in the text)"]);
    expect((await parse("3 a 5/4/2025", "DMY")).possible_interpretations).toEqual(["2025-04-05 (DMY interpretation)", "2025-04-03 (if 3 is a day too)"]);
  });

  it("does not advise what was already sent", async () =>
    expect(await parse("03/04/2025", "YMD")).toMatchObject({ iso_date: "2025-04-03", is_ambiguous: true, note: "Not read as YMD, which does not fit the text. The order of day and month is not clear; read as DMY." }));

  it.each(["US", "en-GB", "DD/MM", "YDM", 5, true, {}])("preferred_format %j is refused", async (preferred_format) =>
    expect(await refusal({ date_string: "03/04/2025", preferred_format }, "preferred_format")).toBe("'preferred_format' must be DMY, MDY or YMD."));
  it.each([null, ""])("preferred_format %j is none", async (preferred_format) =>
    expect((await getExecutor("date-parse")!({ date_string: "03/04/2025", preferred_format })).output).toMatchObject({ iso_date: "2025-04-03", is_ambiguous: true }));

  it("does not force an order that gives no date", async () =>
    expect(await parse("25/03/2025", "MDY")).toMatchObject({ iso_date: "2025-03-25", is_ambiguous: false, note: "Not read as MDY, which does not fit the text; read as DMY." }));
});

describe("date-parse: what had to be assumed", () => {
  it.each([
    ["1735689600", "2025-01-01", "Read as Unix time in seconds; the day is the one in UTC."],
    ["1735689600000", "2025-01-01", "Read as Unix time in milliseconds; the day is the one in UTC."],
    ["2025040325", "2034-03-03", "Read as Unix time in seconds; the day is the one in UTC."],
    ["2025-W14", "2025-03-31", "The text gives a week and no day; its Monday is given."],
    ["March 2025", "2025-03-01", FIRST_OF_MONTH], ["2025-03", "2025-03-01", FIRST_OF_MONTH], ["12/2025", "2025-12-01", FIRST_OF_MONTH],
    ["Mar '25", "2025-03-01", `${FIRST_OF_MONTH} ${TWO_DIGITS}`],
    ["04-Mar-25", "2025-03-04", TWO_DIGITS], ["Invoice 12 March 4 25", "2025-03-04", TWO_DIGITS], ["99/12/31", "1999-12-31", TWO_DIGITS], ["28 Feb 51", "1951-02-28", TWO_DIGITS],
    ["Monday 4 March 2025", "2025-03-04", "The text says Monday, which does not fit the date."],
    ["Mon 3 April 2025", "2025-04-03", "The text says Monday, which does not fit the date."], ["3 April 2025 (Mon)", "2025-04-03", "The text says Monday, which does not fit the date."],
    ["28 Feb 50", "2050-02-28", TWO_DIGITS], ["00/01/01", "2000-01-01", TWO_DIGITS], ["00-12-25", "2000-12-25", TWO_DIGITS], ["12-JAN-25 09.15.30.000000 PM", "2025-01-12", TWO_DIGITS], ["12-JAN-25 09.15.30 PM", "2025-01-12", TWO_DIGITS],
    ...["2025.04", "2025 04", "04.2025", "Invoice 2025-04", "Expires 04/2025", "month of April 2025", "It may be April 2025", "April 2025, invoice 12"].map((text) => [text, "2025-04-01", FIRST_OF_MONTH]),
    // A day that does not exist beside one that does.
    ["Feb 29 2025 or Feb 28 2025", "2025-02-28", "The text also holds 2025-02-29, which does not exist in the calendar."],
    ["13/03/2025, 30/02/2025, 31/04/2025", "2025-03-13", "The text also holds 2025-02-30, 2025-04-31, which do not exist in the calendar."],
    ["30/02/2025 and 13/03/2025", "2025-03-13", "The text also holds 2025-02-30, which does not exist in the calendar."],
  ])("%s", async (text, iso_date, note) => expect(await parse(text)).toMatchObject({ iso_date, is_ambiguous: false, note }));
});

describe("date-parse: refused, not billed", () => {
  it.each(["12/25", "3/4", "Monday 3/4", "March 4th", "Feb 28", "Feb 30", "Mar 31", "4 mars", "Mar 25",
    // Behind the day comes a time, a part or an amount, not a year.
    "4 mars 10h", "4 mars 18.30", "4 March 25/26", "April 10th-12th", "March 4 50% off", "4 March 50 % off", "April 5 12kg"])("%s has no year", async (date_string) =>
    expect(await refusal({ date_string })).toMatch(/^'date_string' gives no year\./));

  it.each([
    "hello 5", "hello", "5 out of 10", "maybe 5 2025", "version 2.10.15", "1.2.3", "3/4/5", "192.168.1.10", "555-12-3456", "12 34 56", "2025", "99", "7", "250304", "45720", "999999999", "4102444800",
    "0701234567", "Tuesday", "10:00", "today", "constructor", "v3.4.25", "release 2.10.15", "+010000-01-01",
    // A quarter, a half-year or a week is not a month.
    "Q3/2025", "Q3-2025", "H1/2025", "Quarter 3/2025", "KW 10/2025", "KW10/2025", "KW 2025/10", "week 10/2025", "week: 10/2025", "vecka 10/2025", "v. 10/2025", "W10-2025",
  ])("%s holds no date", async (date_string) =>
    expect(await refusal({ date_string })).toMatch(/^'date_string' holds no date that can be read\./));

  it("a short weekday name that is a word in the text is not held against the date", async () =>
    expect(await parse("We sat down on 3 April 2025")).toMatchObject({ iso_date: "2025-04-03", note: null }));

  it("an invoice number is not the first day of a year", async () => expect(await refusal({ date_string: "2026-001" })).toMatch(/ holds no date that can be read\./));

  it.each(["15 March 44 BC", "March 15, 44 B.C.", "3 April 500 BCE", "15 mars 44 f.Kr.", "15. März 44 v. Chr.", "15 mars 44 av. J.-C.", "15 marzo 44 a.C.", "-0001-01-01", "0000-01-01", "0000-00-00 00:00:00"])("%s is before year 1", async (date_string) =>
    expect(await refusal({ date_string })).toBe("'date_string' holds a date before year 1, which is not supported."));

  it.each(["April-May 2025", "April/May 2025", "April to May 2025", "April 2025 - May 2025"])("%s is several months", async (date_string) =>
    expect(await refusal({ date_string })).toBe("'date_string' holds more than one month and no day."));

  it.each(["Issue 4 (April 2025)", "12 items March 2025", "Today is April 2025, day 3", "April 2025 3rd edition", "On the third of April 2025", "twenty-fifth of April 2025"])("%s may give a day", async (date_string) =>
    expect(await refusal({ date_string })).toBe("'date_string' holds a month and a year, and something that may be the day but cannot be read as one."));

  it.each(["march 5 miles in 2025", "Apr 3 10:00:00 host app[2025]: started"])("%s has a year that may be another number", async (date_string) =>
    expect(await refusal({ date_string })).toBe("'date_string' has other text between the day and the year."));

  it.each(["3 or 4 April 2025", "3 & 4 April 2025", "3/4 April 2025", "3+4 April 2025", "3~5 April 2025", "3 ... 5 April 2025", "April 3 & 4, 2025", "April 3 through 5, 2025", "4-8 March 2025", "March 4-8, 2025", "March 14-18, 2025", "4 March to 8 March 2025", "Mar 4 - Apr 6, 2025", "between 1 and 4 March 2025",
    "3 till 5 april 2025", "3 och 5 april 2025", "3 au 5 avril 2025", "3 et 5 avril 2025", "3. bis 5. April 2025",
    "24 t.o.m. 31 december 2025", "den 24 - den 31 december 2025", "24:e och 31:a december 2025", "24 -> 31 december 2025", "the 24th - the 31st of December 2025",
    // The first day with its month, in digits.
    "03.03. bis 25.03.2025", "03.03.-25.03.2025", "03/03 - 25/03/2025", "03/03 to 25/03/2025", "du 03/03 au 25/03/2025", "dal 3/3 al 25/3/2025", "vom 03.03. bis zum 25.03.2025", "3/3 t.o.m. 25/3 2025", "3/3 to 25 March 2025", "3/13 - 3/25/2025", "03.04.-05.04.2025",
    // The second day is not a year of two digits.
    "December 10th - 12th, 2025", "April 10-12th, 2025", "April 10th, 12th and 14th, 2025", "4 mars 18-20 2025"])("%s is a range with one year", async (date_string) =>
    expect(await refusal({ date_string })).toMatch(/^'date_string' holds more than one day, /));

  it.each(["date", "task"])("reads the date under its other name, %s", async (name) =>
    expect((await getExecutor("date-parse")!({ [name]: "2025-03-04" })).output).toMatchObject({ iso_date: "2025-03-04" }));

  // These take some milliseconds; the limit is wide so that a busy machine does not fail the test.
  it.each(["★", "。", "_", ".", "3/3 "])("long input is bounded: %s", async (filler) => {
    const started = performance.now();
    await getExecutor("date-parse")!({ date_string: `3 ${filler.repeat(Math.floor(9900 / filler.length))} April 2025` }).catch((error: unknown) => expect(isCapabilityRefusal(error)).toBe(true));
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("a long list of dates in reasonable time", async () => {
    const started = performance.now();
    expect(await parse("2025-03-04/".repeat(900))).toMatchObject({ iso_date: "2025-03-04", is_ambiguous: false });
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("a number, and a document", async () => {
    expect(await refusal({})).toBe("'date_string' is required.");
    expect(await refusal({ date_string: 20250304 })).toMatch(/^'date_string' must be text\./);
    expect(await parse("2025-03-04".padEnd(10_000, "."))).toMatchObject({ iso_date: "2025-03-04" });
    expect(await refusal({ date_string: "2025-03-04".padEnd(10_001, ".") })).toMatch(/^'date_string' must be at most 10,000 characters\./);
  });
});

describe("date-parse: a day that does not exist", () => {
  it.each([
    "2025-02-30", "2025-02-30T10:00:00Z", "2025-13-01", "2025-03-041", "31/04/2025", "99/99/9999", "30 February 2025", "February 45, 2025", "2025-W53", "2025-W60", "2025-W14-0",
    "02/30/2025 10:00", "2025 02 30", "02/30/05", "29/02/23", "31/04/25", "Sun 02/30/2025", "20250230", "1900-02-29", "2025-W14-8",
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
