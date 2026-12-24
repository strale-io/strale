/**
 * Which company a register tool asks for. A number of another register, or one
 * with a digit too many, must never be cut down to another company's number.
 * It is refused before any call, so nothing is charged. The numbers below are
 * made up, or belong to large companies in the wrong country's tool.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { getChain } from "../lib/data-provider.js";
import { readRegisterNumber } from "../lib/register-number.js";
import { readUkCompanyNumber } from "../lib/uk-company-number.js";
import { getDirectExecutor, type CapabilityInput } from "./index.js";
import "./australian-company-data.js";
import "./canadian-company-data.js";
import "./danish-company-data.js";
import "./estonian-company-data.js";
import "./finnish-company-data.js";
import "./french-company-data.js";
import "./irish-company-data.js";
import "./latvian-company-data.js";
import "./lithuanian-company-data.js";
import "./polish-company-data.js";
import "./providers/swiss-company-data.js";
import "./slovenian-company-data.js";
import "./uk-companies-house-officers.js";
import "./uk-company-data.js";

let asked: string[] = [];
vi.mock("../db/index.js", () => ({ getDb: () => { throw new Error("no database in this test"); } }));
vi.mock("./lib/browserless-extract.js", async (original) => ({
  ...(await original<object>()),
  fetchRenderedHtml: async (url: string) => { asked.push(url); throw new Error("stop after the first request"); },
  extractCompanyName: async (text: string) => { asked.push(`name: ${text}`); throw new Error("stop after the first request"); },
}));
beforeEach(() => {
  asked = [];
  vi.stubEnv("COMPANIES_HOUSE_API_KEY", "synthetic-test-key");
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
    asked.push(decodeURIComponent(String(url)));
    throw new Error("stop after the first request");
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function ask(slug: string, input: CapabilityInput) {
  const error = await getDirectExecutor(slug)!(input).then(() => null, (e: unknown) => e);
  return { asked, refused: isCapabilityRefusal(error), message: error instanceof Error ? error.message : "" };
}

interface Tool {
  field: string;
  /** What is sent, and the number that the register must be asked for. */
  reads: Array<[string, string]>;
  /** Sent, and refused before any call. */
  refuses: string[];
}

const TOOLS: Record<string, Tool> = {
  "irish-company-data": {
    field: "cro_number",
    reads: [["999999", "999999"], ["99999", "99999"], ["IE999999", "999999"], ["CRO 999999", "999999"], ["Example Ltd, no. 999999, Dublin", "999999"], ["999 999", "999999"], ["999 999.", "999999"], ["nº 999999", "999999"], ["nº999999", "999999"]],
    refuses: ["556703-7485", "DE129273398", "923609016", "9999997", "IE6388047V", "999999-1234", "FR14542051180", "+46701234567", "RCS Luxembourg B 123456"],
  },
  "estonian-company-data": {
    field: "registry_code",
    reads: [["99999994", "99999994"], ["EE99999994", "99999994"], ["Example OÜ (99999994), Tallinn", "99999994"], ["Example SE, registrikood 99999994", "99999994"], ["9999 9994", "99999994"], ["org nr 99999994", "99999994"], ["Example OÜ, org.nr. 99999994", "99999994"], ["nº99999994", "99999994"]],
    refuses: ["EE100366327", "999999947", "99999992", "556703-7485", "FI01120389", "542051180"],
  },
  "finnish-company-data": {
    field: "business_id",
    reads: [["0999997-3", "0999997-3"], ["09999973", "0999997-3"], ["FI09999973", "0999997-3"], ["FI 09999973", "0999997-3"], ["Example Oy, Y-tunnus 0999997-3, Helsinki", "0999997-3"], ["Example Oy 0999997–3", "0999997-3"], ["org nr 09999973", "0999997-3"], ["orgnr 0999997-3", "0999997-3"], ["0999997-3.", "0999997-3"], ["nº0999997-3", "0999997-3"]],
    refuses: ["0999997-31", "0999997-5", "556703-7485", "DE129273398", "2026-12-24", "FR14542051180"],
  },
  "polish-company-data": {
    field: "krs_number",
    reads: [["0009999999", "0009999999"], ["KRS 0009999999", "0009999999"], ["KRS: 0009999999, Warszawa", "0009999999"], ["PL0009999999", "0009999999"], ["0009.999.999", "0009999999"], ["nr0009999999", "0009999999"], ["org nr 0009999999", "0009999999"], ["nº0009999999", "0009999999"]],
    refuses: ["00099999994", "PL7740001454", "5567037485", "61018820100000"],
  },
  "latvian-company-data": {
    field: "reg_number",
    reads: [["49999999994", "49999999994"], ["LV49999999994", "49999999994"], ["reg. nr. 49999999994, Riga", "49999999994"], ["Reģ.nr49999999994", "49999999994"], ["org.nr 49999999994", "49999999994"], ["nº49999999994", "49999999994"]],
    refuses: ["499999999941", "49999999996", "SE556703748501", "010190-10006", "54205118000066"],
  },
  "slovenian-company-data": {
    field: "reg_number",
    reads: [["9999990", "9999990000"], ["9999990000", "9999990000"], ["9999990001", "9999990001"], ["9999990-000", "9999990000"], ["SI9999990", "9999990000"], ["matična številka 9999990, Ljubljana", "9999990000"], ["nº9999990000", "9999990000"]],
    refuses: ["99999900001", "9999991", "0999.999.000", "999-99-99000", "5567037485", "SI80267432", "SE556703748501"],
  },
  "danish-company-data": {
    field: "cvr_number",
    reads: [["99999993", "99999993"], ["DK99999993", "99999993"], ["DK 99 99 99 93", "99999993"], ["Example A/S, CVR-nr. 99999993", "99999993"], ["Example A/S, CVR 99 99 99 93, Aarhus", "99999993"], ["99999994", "99999994"], ["org nr 99999993", "99999993"], ["CVRnr99999993", "99999993"], ["99 99 99 93.", "99999993"], ["nº99999993", "99999993"]],
    refuses: ["999999931", "SE556703748501", "923609016", "0112038-9", "DE129273398"],
  },
  "french-company-data": {
    field: "siren",
    reads: [["999999998", "999999998"], ["999 999 998", "999999998"], ["99999999800017", "999999998"], ["999 999 998 00017", "999999998"], ["FR40999999998", "999999998"], ["TVA FR 40 999999998, Paris", "999999998"], ["Example SA, SIREN 999 999 998, Paris", "999999998"], ["RCS Paris B 999 999 998", "999999998"], ["SIRET 999999998 00017", "999999998"], ["Example SA, SIRET 999999998 00017, Paris", "999999998"], ["FR\u00a040\u00a0999\u00a0999\u00a0998", "999999998"], ["FR 40 999 999 998", "999999998"], ["nº999999998", "999999998"], ["SIREN nº 999999998", "999999998"], ["999 999 998.", "999999998"]],
    refuses: ["9999999981", "999999997", "5567037485", "DE129273398", "GB220430231", "53004085616"],
  },
  "lithuanian-company-data": {
    field: "company_code",
    reads: [["999999995", "999999995"], ["999 999 995", "999999995"], ["9999999", "9999999"], ["įmonės kodas 999999995, Vilnius", "999999995"], ["nº999999995", "999999995"]],
    refuses: ["NO923609016", "org nr 999999995", "SIREN nº 999999995", "9999999951", "999999996", "LT100538411", "DK 24256790", "FR 542051180", "556703-7485", "LV40003032949"],
  },
  "australian-company-data": {
    field: "abn",
    reads: [["53 004 085 616", "53004085616"], ["53004085616", "53004085616"], ["ACN 004 085 616", "004085616"], ["Example Pty Ltd, ABN 53 004 085 616, Sydney", "53004085616"], ["nº53004085616", "53004085616"]],
    refuses: ["530040856161", "53004085617", "556703-7485", "SE556703748501"],
  },
  "canadian-company-data": {
    field: "corporation_number",
    reads: [["9999999", "9999999"], ["9999", "9999"], ["999999999", "999999999"], ["Example Inc. 9999999, Ottawa", "9999999"], ["9999999-9", "99999999"], ["999999-9", "9999999"], ["Example Inc., 9999999-9, Ottawa", "99999999"], ["nº9999999", "9999999"]],
    refuses: ["9999999-1234", "94-2404110", "2026-12-24", "5567037485"],
  },
};

describe.each(Object.entries(TOOLS))("%s", (slug, tool) => {
  it.each(tool.reads)("reads %j", async (sent, number) => {
    const result = await ask(slug, { [tool.field]: sent });
    expect(result.asked.join("\n"), result.message).toMatch(new RegExp(`(?<![\\d-])${number}(?![\\d-])`));
  });

  it.each(tool.refuses)("refuses %j before any call and names the format", async (sent) => {
    const result = await ask(slug, { [tool.field]: sent });
    expect(result.asked).toEqual([]);
    expect(result.refused).toBe(true);
    expect(result.message).toMatch(new RegExp(`^'${tool.field}' must be an? .+, and ".+" (is not one|holds more than that)`));
  });
});

describe.each(["uk-company-data", "uk-companies-house-officers"])("%s", (slug) => {
  it.each([
    ["09999999", "09999999"], ["9999999", "09999999"], ["999999", "00999999"], ["0999 9999", "09999999"], ["09 999 999", "09999999"], ["09 999999", "09999999"], ["GB09999999", "09999999"], ["GB9999999", "09999999"],
    ["SC999999", "SC999999"], ["sc999999", "SC999999"], ["SC 999999", "SC999999"], ["OE999999", "OE999999"], ["R0999999", "R0999999"], ["No. 09999999", "09999999"],
    ["Example Ltd, company number 09999999, London", "09999999"], ["Example Ltd (SC999999), Glasgow", "SC999999"], ["Example Ltd SC-999999, Glasgow", "SC999999"], ["Example Ltd, number: sc 999999", "SC999999"], ["Example Ltd (SC no. 999999)", "SC999999"],
    ["SC 99 99 99", "SC999999"], ["S.C. 999999", "SC999999"], ["Example Society IP-99999R", "IP99999R"], ["EXAMPLE LTD COMPANY NO. 999999", "00999999"], ["Example Ltd, UK 09999999", "09999999"], ["Example Ltd 9999999", "09999999"],
    ["nº999999", "00999999"], ["nr9999999", "09999999"], ["Example Ltd, nº 09999999", "09999999"], ["999 999", "00999999"], ["9 999 999", "09999999"], ["09 99 99 99", "09999999"], ["0999 9999.", "09999999"], ["999 999.", "00999999"], ["FC 999999", "FC999999"],
    ...["FC", "PC", "IP", "NI", "SC", "GS", "EN", "SE", "NO"].map((prefix): [string, string] => [`Example ${prefix} 09999999`, "09999999"]), ["SC 09999999", "09999999"],
  ])("reads %j", async (sent, number) => {
    const result = await ask(slug, { company_number: sent });
    expect(result.asked[0], result.message).toMatch(new RegExp(`/company/${number}(?![\\w-])`));
  });

  it.each([
    "556703-7485", "556703 7485", "5567037485", "SE556703748501", "GB220430231", "GB 220 4302 31", "+44 20 7946 0958", "020 7946 0958", "2026-12-24", "24/12/2026",
    "HRB 126158", "DE129273398", "0112038-9", "09999999-1", "099999994", "0999.9999", "0999-9999", "09-999-999", "09.999.999", "09-999999", "XX999999", "Example SE 999999", "Example FC 999999", "99 99 99 99", "org nr 99999993", "KVK nº 33011433", "ES 99999999",
    "DK 24256790", "Example ApS, DK-24256790, Aarhus", "KVK-nummer 33011433", "RCS Luxembourg B 123456", "ATU 33864707", "Example AB (556703-7485), Stockholm",
  ])("refuses %j before any call", async (sent) => {
    const result = await ask(slug, { company_number: sent });
    expect(result.asked).toEqual([]);
    expect(result.refused).toBe(true);
    expect(result.message).toMatch(/^'company_number' must be (a UK company number, and ".+" is not one\. Only UK company numbers work here|a UK company number alone, and ".+" holds more than that\.$|one number, and ".+" and ".+" could each be a UK company number\.$)/);
  });

  it.each([{ country_code: "DK" }, { country: "Denmark" }, { jurisdiction: "dk" }])("refuses eight digits sent with %j", async (country) => {
    const result = await ask(slug, { company_number: "99999993", ...country });
    expect(result.asked).toEqual([]);
    expect(result.message).toContain("Only UK company numbers work here.");
  });

  it.each([{ country_code: "GB" }, { country: "United Kingdom" }, { jurisdiction: "england-wales" }, { country: "" }])("reads eight digits sent with %j", async (country) => {
    const result = await ask(slug, { company_number: "09999999", ...country });
    expect(result.asked[0]).toContain("/company/09999999");
  });

  it("reads an overseas company's UK number sent with its own country", async () => {
    expect((await ask(slug, { company_number: "FC999999", country_code: "US" })).asked[0]).toContain("/company/FC999999");
  });
});

describe("swiss-company-data", () => {
  const askSwiss = async (uid: string) => {
    vi.stubEnv("ZEFIX_USERNAME", "synthetic");
    vi.stubEnv("ZEFIX_PASSWORD", "synthetic");
    await getChain("swiss-company-data")!.providers[0].fetch({ uid }).catch(() => null);
    return asked;
  };

  it.each(["CHE-999.999.999", "CHE999999999", "Example AG, CHE-999.999.999 MWST, Basel"])("reads the UID in %j", async (uid) => {
    expect((await askSwiss(uid))[0]).toMatch(/\/company\/uid\/CHE-?999\.?999\.?999$/);
  });

  it.each(["CHE-999.999.9991", "CHE-999.999.999-12"])("does not look up a UID cut out of %j", async (uid) => {
    expect((await askSwiss(uid)).join()).not.toContain("/company/uid/");
  });
});

describe.each([...Object.entries(TOOLS).map(([slug, tool]) => [slug, tool.field, tool.reads[0][0]]), ["uk-company-data", "company_number", "09999999"]])("long text sent to %s", (slug, field, number) => {
  it.each([
    ["letters", `${"a".repeat(100_000)} ${number}`],
    ["the number first", `${number} ${"a".repeat(100_000)}`],
    ["spaces", `Example${" ".repeat(100_000)}${number}`],
    ["short groups of digits", "12 34 ".repeat(20_000) + number],
    ["digits", "9".repeat(100_000)],
  ])("%s: is refused at once, and no number is taken out of it", async (_, text) => {
    const start = performance.now();
    const result = await ask(slug, { [field]: text });
    expect(performance.now() - start).toBeLessThan(500);
    expect(result.asked).toEqual([]);
    expect(result.refused).toBe(true);
    expect(result.message.length).toBeLessThan(400);
  });

  it("reads the number in a long address", async () => {
    const result = await ask(slug, { [field]: `Example, ${"Long Street, ".repeat(30)}${number}` });
    expect(result.asked[0], result.message).toMatch(/^http/);
  });
});

describe("the two readers", () => {
  const spec = { lengths: [8], labels: ["DK"], groups: ["4-4"] };

  it("read a text without digits as a name, whatever its length", () => {
    const text = "a".repeat(100_000);
    expect(readRegisterNumber(text, spec)).toEqual({ kind: "none" });
    expect(readUkCompanyNumber(text)).toEqual({ kind: "none" });
  });

  it.each([499, 500, 501, 700])("give the whole number or none at %i characters", (length) => {
    const text = `${"a".repeat(length - 9)} 09999999`;
    const expected = length <= 500 ? { kind: "number", value: "09999999" } : { kind: "not_ours", found: text, fits: true };
    expect(readRegisterNumber(text, spec)).toEqual(expected);
    expect(readUkCompanyNumber(text)).toEqual(expected);
  });

  it("see a label before a run of spaces or dots", () => {
    for (const gap of [" ".repeat(60), ` ${".".repeat(60)} `]) {
      expect(readUkCompanyNumber(`Example, CVR${gap}24256790`).kind).toBe("not_ours");
    }
  });
});
