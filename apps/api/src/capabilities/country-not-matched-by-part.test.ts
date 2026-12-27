/** A country is a code, a whole name or a listed alias, never part of a name. */
import { describe, expect, it } from "vitest";
import { getDirectExecutor } from "./index.js";
import { isCapabilityRefusal, isRefusalMessage } from "../lib/capability-refusal.js";
import "./financial-year-dates.js";
import "./shipping-cost-estimate.js";

const dates = async (country_code: string) =>
  ((await getDirectExecutor("financial-year-dates")!({ country_code })) as { output: { country_code: string } }).output.country_code;

// Every country in the file's own table, by the name it carries there.
const NAMES: Record<string, string> = {
  Sweden: "SE", Norway: "NO", Denmark: "DK", Finland: "FI", Germany: "DE", "United Kingdom": "GB",
  "United States": "US", France: "FR", Netherlands: "NL", Japan: "JP", Australia: "AU", India: "IN",
  Canada: "CA", Ireland: "IE", Spain: "ES", Italy: "IT", Portugal: "PT", Austria: "AT", Switzerland: "CH",
  Belgium: "BE", Poland: "PL", "Czech Republic": "CZ", Hungary: "HU", Romania: "RO", Slovakia: "SK",
  Bulgaria: "BG", Croatia: "HR", Slovenia: "SI", Estonia: "EE", Latvia: "LV", Lithuania: "LT",
  Luxembourg: "LU", Malta: "MT", Cyprus: "CY", Singapore: "SG", "Hong Kong": "HK", "New Zealand": "NZ",
  Brazil: "BR", Mexico: "MX", "South Korea": "KR", China: "CN", "South Africa": "ZA", Israel: "IL",
  "United Arab Emirates": "AE", "Saudi Arabia": "SA", Malaysia: "MY", Thailand: "TH", Indonesia: "ID",
};

describe("financial-year-dates", () => {
  it("covers the whole table", async () => {
    const error = (await dates("Narnia").catch((e: unknown) => e)) as Error;
    const listed = [...error.message.matchAll(/\b([A-Z]{2}) \(([^)]+)\)/g)].map((m) => [m[2], m[1]]);
    expect(Object.fromEntries(listed)).toEqual(NAMES);
  });

  it.each(Object.entries(NAMES))("answers %s by name in any case and by code", async (name, code) => {
    for (const value of [name, name.toUpperCase(), ` ${name.toLowerCase()} `, code, code.toLowerCase()]) {
      expect(await dates(value), value).toBe(code);
    }
  });

  it.each([["UK", "GB"], ["USA", "US"], ["The Netherlands", "NL"], ["Great Britain", "GB"], ["SWE", "SE"],
    ["United States of America", "US"], ["Republic of Ireland", "IE"], ["People's Republic of China", "CN"], ["Kingdom of Sweden", "SE"], ["People’s Republic of China", "CN"],
    ["DE (Germany)", "DE"], ["Germany (DE)", "DE"], ["Netherlands, The", "NL"], ["Republic of Korea", "KR"]])("answers the alias %s", async (alias, code) => {
    expect(await dates(alias)).toBe(code);
  });

  it.each(["Oman", "IS", "Iceland", "IR", "Iran", "NI", "EL", "Korea", "Republic of China", "DE (Oman)", "Sweden AB", "a", "constructor", "toString", "__proto__"])(
    "refuses %s, listing what is supported",
    async (value) => {
      const error = await dates(value).catch((e: unknown) => e);
      expect(isCapabilityRefusal(error), String(error)).toBe(true);
      expect(isRefusalMessage((error as Error).message)).toBe(true);
      expect((error as Error).message).toContain("SE (Sweden)");
    },
  );
});

describe("shipping-cost-estimate", () => {
  const estimate = async (destination_country: string) =>
    ((await getDirectExecutor("shipping-cost-estimate")!({ origin_country: "SE", destination_country, weight_kg: 1 })) as {
      output: { destination: string; zone: string };
    }).output;

  it.each([
    ["Singapore", "SG"], // was SI, Slovenia
    ["South Africa", "ZA"], // was SO, Somalia
    ["Iraq", "IQ"], // was IR, Iran
    ["The Netherlands", "NL"], // was TH, Thailand
    ["SWE", "SE"],
    ["Czech", "CZ"],
    ["UK", "GB"],
    ["de", "DE"],
  ])("reads %s as %s", async (value, code) => {
    expect((await estimate(value)).destination).toBe(code);
  });

  it("still reads an unlisted name by its first two letters, as before", async () => {
    // Refusing it needs the tool's stored health inputs ("test_value") changed first.
    expect((await estimate("Deutschland")).destination).toBe("DE");
  });
});
