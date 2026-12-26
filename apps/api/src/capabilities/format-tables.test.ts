/** Reference tables behind the small format tools, checked against their published source. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import yaml from "js-yaml";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { ALL_ISO_IDENTIFIERS } from "./lib/iso-3166.js";
import { TAX_FORMATS } from "../lib/tax-id-formats.js";
import { validVat } from "./lib/entity-identifier.js";
import { parseInvoiceInput } from "../lib/invoice-counterparty/input.js";
import "./swift-validate.js";
import "./swift-message-parse.js";
import "./tax-id-validate.js";
import "./sec-filing-events.js";
import "./credit-score-band.js";
import "./vat-format-validate.js";
import "./shipping-track.js";
import "./timezone-lookup.js";
import "./company-id-detect.js";

const run = async (slug: string, input: Record<string, unknown>) =>
  (await getExecutor(slug)!(input)).output as Record<string, any>;

describe("manifests", () => {
  const mt = "{1:F01BCITITMMAXXX0012000123}{2:I103VBOEATWWXXXXN}{4:\n:20:1\n:32A:010605GBP45000,\n-}";
  it.each<[string, Record<string, unknown>[]]>([
    ["shipping-track", [{ tracking_number: "RR473124829SE" }, { tracking_number: "123456789" }]],
    ["timezone-lookup", [{ query: "SE" }, { query: "US" }, { query: "CN" }, { query: "CET" }, { query: "UTC+5:45" }]],
    ["company-id-detect", [{ id: "559395-7979" }, { id: "24256790" }]],
    ["swift-message-parse", [{ message: mt }, { message: "{4:\n:20:1\n-}" }]],
    ["swift-validate", [{ swift: "DEUTDEFF500" }, { swift: "BANKZZ22" }, { swift: "X" }]],
    ["tax-id-validate", [{ tax_id: "SE556703748501" }, { tax_id: "556703748501", country_code: "SE" }, { tax_id: "SE1" }]],
    ["credit-score-band", [{ score: 720 }, { score: 700, system: "experian" }]],
    ["vat-format-validate", [{ vat_number: "SE556703748501" }, { vat_number: "SE1" }, { vat_number: "123" }]],
  ])("declares every field %s returns, with a level and the right type", async (slug, inputs) => {
    const manifest = yaml.load(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8")) as {
      output_schema: { properties: Record<string, { type: string | string[] }> }; output_field_reliability: Record<string, string>;
    };
    const { properties } = manifest.output_schema;
    const levels = manifest.output_field_reliability;
    expect(Object.keys(levels).sort()).toEqual(Object.keys(properties).sort());
    for (const input of inputs) {
      const out = Object.entries(await run(slug, input)).filter(([, value]) => value !== undefined);
      for (const [field, value] of out) {
        const kind = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
        const types = [properties[field]?.type ?? []].flat().map((type) => (type === "integer" ? "number" : type));
        expect(types, `${field} for ${JSON.stringify(input)}`).toContain(kind);
      }
      const missing = Object.keys(levels).filter((field) => levels[field] === "guaranteed" && !out.some(([name]) => name === field));
      expect(missing, JSON.stringify(input)).toEqual([]);
    }
  });
});

describe("swift-validate", () => {
  it("accepts a BIC from every ISO country, and from Kosovo", async () => {
    const refused: string[] = [];
    for (const code of [...ALL_ISO_IDENTIFIERS.map((c) => c.alpha_2), "XK"]) {
      if (!(await run("swift-validate", { swift: `BANK${code}22` })).valid) refused.push(code);
    }
    expect(refused).toEqual([]);
  });
  it("refuses, unbilled, a missing code", async () => {
    for (const input of [{}, { swift: " " }]) await expect(run("swift-validate", input)).rejects.toSatisfy(isCapabilityRefusal);
  });
  it("still rejects a country that does not exist", async () => {
    expect((await run("swift-validate", { swift: "BANKZZ22" })).valid).toBe(false);
  });
});

describe("swift-message-parse", () => {
  const text = "{4:\n:20:1234567890\n:32A:010605GBP45000,\n-}";
  // Both headers are Microsoft's published sample (Sample Message Presentation).
  const block1 = "{1:F01BCITITMMAXXX0012000123}";

  it("reads an input message: block 1 is the sender", async () => {
    const out = await run("swift-message-parse", { message: `${block1}{2:I103VBOEATWWXXXXN}${text}` });
    expect(out).toMatchObject({ direction: "input", message_type: "MT103", sender_bic: "BCITITMM", receiver_bic: "VBOEATWW", amount: 45000 });
  });
  it("reads an output message: block 1 is the receiver, the sender is in the input reference", async () => {
    const out = await run("swift-message-parse", { message: `${block1}{2:O1030840010605BNPAFRPPAXXX00120078960106051051U}${text}` });
    expect(out).toMatchObject({ direction: "output", message_type: "MT103", sender_bic: "BNPAFRPP", receiver_bic: "BCITITMM" });
  });
  it("leaves the terminal letter out of the BIC and keeps the branch", async () => {
    const out = await run("swift-message-parse", { message: `{1:F01DEUTDEFFAXXX0000000000}{2:I103BNPAFRPPACAMN}${text}` });
    expect(out).toMatchObject({ sender_bic: "DEUTDEFF", receiver_bic: "BNPAFRPPCAM" });
  });
  it("does not say who the sender is without block 2", async () => {
    const out = await run("swift-message-parse", { message: `${block1}${text}` });
    expect(out).toMatchObject({ sender_bic: null, receiver_bic: null, block1_bic: "BCITITMM", direction: null });
  });
  it("refuses, unbilled, text that is not an MT message", async () => {
    for (const message of ["test", "<Document><CdtTrfTxInf/></Document>"]) await expect(run("swift-message-parse", { message })).rejects.toSatisfy(isCapabilityRefusal);
  });
});

describe("tax-id-validate", () => {
  it.each([
    // Receita Federal's own example of a CNPJ with letters.
    ["12.ABC.345/01DE-35", "BR"], ["33.000.167/0001-01", "BR"],
    ["T08GB0001A", "SG"], ["201812927R", "SG"], ["53312345X", "SG"], ["M90312345X", "SG"],
    ["XI123456789", undefined], ["BE 0404.616.494", undefined], ["0404.616.494", "BE"],
    ["EL123456789", "EL"], ["123456789", "GR"], ["SE556703748501", undefined],
  ])("accepts %s (%s)", async (tax_id, country_code) => {
    expect((await run("tax-id-validate", { tax_id, country_code })).valid).toBe(true);
  });
  it.each([["12.ABC.345/01DE-3A", "BR"], ["XI12345", "XI"], ["T08GB001A", "SG"]])("rejects %s (%s)", async (tax_id, country_code) => {
    expect((await run("tax-id-validate", { tax_id, country_code })).valid).toBe(false);
  });
  it.each([
    // Grouped like a social security number, by month and day, or in places no register uses.
    ["123-45-6789", "US"], ["12/34/56789", "US"], ["12.3456789", "US"], ["12-34-567890", "KR"], ["123/45/67890", "KR"], ["123-456-789", "CA"],
  ])("does not regroup %s (%s) into a valid number", async (tax_id, country_code) => {
    expect((await run("tax-id-validate", { tax_id, country_code })).valid).toBe(false);
  });
  it.each([["12-3456789", "US"], ["123456789", "US"], ["123-45-67890", "KR"], ["1234567890", "KR"], ["123456789 RT 0001", "CA"]])("still accepts %s (%s)", async (tax_id, country_code) => {
    expect((await run("tax-id-validate", { tax_id, country_code })).valid).toBe(true);
  });
  // The shortest form each country has, without its VAT prefix.
  const SHORTEST: Record<string, string> = {
    SE: "556703748501", FI: "01120389", NO: "923609016", DK: "24256790", DE: "129273398", FR: "83404833048", GB: "GD123",
    NL: "004495445B01", BE: "0404616494", AT: "U14189108", IT: "00905811006", ES: "A28015865", PT: "500299698", PL: "5260250995",
    CZ: "45274649", IE: "6388047V", HU: "10773381", RO: "12", BG: "831902088", HR: "27759560625", EE: "100366327", LV: "40003000642",
    LT: "107552415", SI: "82155135", SK: "2020273893", MT: "10271622", CY: "10111176Z", LU: "26375245", GR: "094019245", CH: "116281710MWST",
    US: "123456789", CA: "123456789", AU: "51824753556", IN: "27AAPFU0939F1ZV", BR: "33000167000101", MX: "ABC850101XYZ",
    JP: "1234567890123", KR: "2208162517", SG: "12345678A",
  };
  it("never lets the country code fill a gap in a number", async () => {
    expect(Object.keys(SHORTEST).sort()).toEqual(Object.keys(TAX_FORMATS).sort());
    const wrong: string[] = [];
    const valid = async (tax_id: string, country_code: string) => (await run("tax-id-validate", { tax_id, country_code })).valid;
    const invoice = (tax_id: string, country: string) => { try { return parseInvoiceInput({ tax_id, country, company_name: "Example" }).taxId; } catch { return null; } };
    for (const [country, number] of Object.entries(SHORTEST)) {
      if (!(await valid(number, country))) wrong.push(`${country} ${number} refused`);
      const cut = country === "GR" ? 2 : country === "CH" ? 3 : country.length;
      for (const short of [number.slice(cut), number.slice(0, -cut), country + number.slice(cut), country + number.slice(0, -cut)]) {
        // An RFC may itself start with MX ("MXC850101XYZ"), so only the bare cut number counts there.
        if (!short || (country === "MX" && short.startsWith("MX"))) continue;
        if (await valid(short, country)) wrong.push(`tax-id-validate ${country} ${short}`);
        if (invoice(short, country)) wrong.push(`invoice ${country} ${short}`);
      }
    }
    expect(wrong).toEqual([]);
  });
  it("answers as vat-format-validate does, and as the invoice tools do", async () => {
    for (const vat of ["ES123456789", "FROI123456789", "ESA28015865", "ES12345678Z", "FR83404833048", "FRXX404833048"]) {
      const { valid } = await run("vat-format-validate", { vat_number: vat });
      expect((await run("tax-id-validate", { tax_id: vat })).valid, vat).toBe(valid);
      expect(validVat(vat), vat).toBe(valid);
    }
  });
  it("names every country it has a format for", async () => {
    const refusal = await run("tax-id-validate", { tax_id: "1", country_code: "AR" }).catch((e) => e);
    for (const code of [...Object.keys(TAX_FORMATS), "XI"]) expect(refusal.details.fix).toContain(code);
  });
  it("refuses, unbilled, a country it has no format for instead of calling the number invalid", async () => {
    for (const country_code of ["AR", "ZZ", "constructor"]) await expect(run("tax-id-validate", { tax_id: "20123456789", country_code })).rejects.toSatisfy(isCapabilityRefusal);
    await expect(run("tax-id-validate", { tax_id: "20123456789" })).rejects.toSatisfy(isCapabilityRefusal);
  });
});

describe("sec-filing-events", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("knows the cybersecurity item and the asset-backed securities items", async () => {
    const codes = ["1.05", "6.01", "6.02", "6.03", "6.04", "6.05", "6.06"];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      name: "Example Corp", filings: { recent: { form: ["8-K"], filingDate: ["2026-01-02"], accessionNumber: ["0000000000-26-000001"], primaryDocument: ["a.htm"], items: [codes.join(",")] } },
    }))));
    const [event] = (await run("sec-filing-events", { cik: "1" })).events;
    expect(event.items.filter((i: { description: string }) => /unknown/i.test(i.description))).toEqual([]);
    expect(event.items[0]).toEqual({ code: "1.05", description: "Material cybersecurity incidents" });
    expect(event.event_categories).toEqual(["cybersecurity_incident"]);
  });
});

describe("credit-score-band", () => {
  // The first and last score of every band, from the publishers' own pages.
  it.each([
    ["experian", [["Low", 0, 640], ["Fair", 641, 860], ["Good", 861, 1000], ["Very Good", 1001, 1120], ["Excellent", 1121, 1250]]],
    ["equifax", [["Poor", 0, 438], ["Fair", 439, 530], ["Good", 531, 670], ["Very Good", 671, 810], ["Excellent", 811, 1000]]],
    ["fico", [["Poor", 300, 579], ["Fair", 580, 669], ["Good", 670, 739], ["Very Good", 740, 799], ["Exceptional", 800, 850]]],
  ] as [string, [string, number, number][]][])("bands %s as its publisher does", async (system, bands) => {
    for (const [band, min, max] of bands) for (const score of [min, max]) {
      expect(await run("credit-score-band", { score, system }), `${system} ${score}`).toMatchObject({ band, score_range: { min: bands[0]![1], max: bands.at(-1)![2] } });
    }
  });
  it("gives a percentile only where the share of people is published", async () => {
    expect((await run("credit-score-band", { score: 700, system: "fico" })).percentile_estimate).toBe("30-50th");
    for (const system of ["vantagescore", "experian", "equifax"]) expect((await run("credit-score-band", { score: 700, system })).percentile_estimate).toBeNull();
  });
  it("refuses, unbilled, a score off the scale and a system it does not know", async () => {
    for (const input of [{ score: 1251, system: "experian" }, { score: 1001, system: "equifax" }, { score: 900 }, { score: 739.5 }, { score: 700, system: "schufa" }, {}, { score: "700" }]) {
      await expect(run("credit-score-band", input)).rejects.toSatisfy(isCapabilityRefusal);
    }
  });
});

describe("vat-format-validate", () => {
  it.each(["XI123456789", "XI123456789012", "XIGD123", "XIHA500"])("accepts the Northern Ireland number %s", async (vat_number) => {
    expect(await run("vat-format-validate", { vat_number })).toMatchObject({ valid: true, country_code: "XI", country_name: "Northern Ireland" });
  });
  it.each(["XI12345", "ES123456789", "FROI123456789"])("rejects %s", async (vat_number) => {
    expect((await run("vat-format-validate", { vat_number })).valid).toBe(false);
  });
  it.each(["ESA12345678", "ES12345678A", "FRXX123456789", "FR12123456789"])("still accepts %s", async (vat_number) => {
    expect((await run("vat-format-validate", { vat_number })).valid).toBe(true);
  });
  it("refuses, unbilled, a missing number", async () => {
    await expect(run("vat-format-validate", {})).rejects.toSatisfy(isCapabilityRefusal);
  });
  it("refuses, unbilled, a prefix it has no format for", async () => {
    await expect(run("vat-format-validate", { vat_number: "LI123456789" })).rejects.toSatisfy(isCapabilityRefusal);
  });
});
