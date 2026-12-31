/**
 * The EU VAT rules bind sellers in the EU. Every number here is made up; the
 * Australian one is the tax office's published example.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getExecutor } from "./index.js";
import "./invoice-validate.js";
import "./risk-narrative-generate.js";

type Json = Record<string, any>;
const run = async (invoice: Json) => (await getExecutor("invoice-validate")!({ invoice })).output as Json;

const invoice = (over: Json = {}): Json => ({
  invoice_number: "INV-1", invoice_date: "2026-12-01", due_date: "2026-12-31", currency: "USD",
  vendor_name: "Example Seller", vendor_address: "1 Example Street", buyer_name: "Example Buyer", buyer_address: "2 Example Street",
  line_items: [{ description: "Work", quantity: 1, unit_price: 100, line_total: 100 }],
  amounts: { subtotal: 100, tax_rate: 0.1, tax_amount: 10, total: 110 },
  ...over,
});
const country = async (over: Json) => (await run(invoice(over))).seller_country;
const issues = (list: { field: string; issue: string }[], field: string) => list.filter((x) => x.field === field).map((x) => x.issue);

const CORRECT: [string, Json][] = [
  ["SG", { currency: "SGD", vendor_address: "1 Example Road, Singapore 048616", vendor_vat: "M90000001A", amounts: { subtotal: 100, tax_rate: 0.09, tax_amount: 9, total: 109 } }],
  ["US", { vendor_address: "1 Example Street, Austin, TX 78701, USA", amounts: { subtotal: 100, total: 100 } }],
  ["CA", { currency: "CAD", vendor_address: "1 Example Street, Toronto, ON M5V 2T6, Canada", vendor_vat: "123456789 RT0001", amounts: { subtotal: 100, tax_rate: 0.13, tax_amount: 13, total: 113 } }],
  ["AU", { currency: "AUD", vendor_address: "1 Example Street, Sydney NSW 2000, Australia", vendor_vat: "51 824 753 556" }],
];

describe("a correct invoice from outside the EU", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(CORRECT)("from %s is valid, and the answer names the EU rules it left out", async (code, over) => {
    const out = await run(invoice(over));
    expect(out).toMatchObject({ valid: true, errors: [], seller_country: code, eu_compliant: null });
    expect(out.skipped_rules).toHaveLength(3);
    for (const { rule, reason } of out.skipped_rules) {
      expect(rule).toMatch(/EU|2006\/112\/EC|226/);
      expect(reason).toContain("not in the EU");
    }
    expect(JSON.stringify(out.warnings)).not.toMatch(/EU compliance|reverse charge/);
  });

  it.each(CORRECT)("from %s raises no flag in the bundle's own rules", async (_code, over) => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const check_results = { "invoice-validate": await run(invoice(over)) };
    const out = (await getExecutor("risk-narrative-generate")!({ context: "invoice_fraud", check_results })).output as Json;
    expect(out).toMatchObject({ risk_level: "none", flags: [], passed_checks: ["invoice validate"] });
  });

  it("without a tax number, seller address or buyer is told so, but not called invalid", async () => {
    const bare = invoice({ vendor_country: "US", vendor_address: undefined, buyer_name: "", buyer_address: null });
    const out = await run(bare);
    expect(out).toMatchObject({ valid: true, errors: [] });
    expect(out.warnings.map((w: Json) => w.field)).toEqual(["vendor_vat", "vendor_address", "buyer_name", "buyer_address"]);
    expect(issues(out.warnings, "vendor_vat")[0]).toBe(
      "Field 'vendor_vat' is missing. It is required on an invoice from a seller in the EU. The seller's country is United States, which is not in the EU.",
    );
  });

  it("still needs the basic fields and sums that add up", async () => {
    const out = await run(invoice({ vendor_country: "SG", invoice_number: "", invoice_date: null, vendor_name: undefined, line_items: undefined, amounts: undefined }));
    expect(out.valid).toBe(false);
    expect(out.errors.map((e: Json) => e.field)).toEqual(["invoice_number", "invoice_date", "vendor_name", "line_items", "amounts"]);
    const sums = await run(invoice({ vendor_country: "SG", amounts: { subtotal: 100, tax_rate: 0.09, tax_amount: 19, total: 119 } }));
    expect(sums).toMatchObject({ valid: false, tax_calculation_check: { pass: false } });
  });

  it.each([
    ["GB", "GB12", "Expected the UK format"], ["CH", "CHE-123.456.789", "Expected the Swiss format"], ["NO", "NO 12345 MVA", "Expected the Norwegian format"],
    // These use the numbers of a country that has the form: Monaco and Réunion French ones.
    ["MC", "FR1234", "Expected the French format"], ["RE", "FR1234", "Expected the French format"],
    ["IM", "GB12", "Expected the UK format"], ["AX", "FI12", "Expected the Finnish format"],
  ])("a %s number is held against its own country's format", async (vendor_country, vendor_vat, expected) => {
    const out = await run(invoice({ vendor_country, vendor_vat }));
    expect(out.valid).toBe(false);
    expect(issues(out.errors, "vendor_vat")[0]).toContain(expected);
  });

  it.each([["GB", "GB123456789"], ["CH", "CHE-123.456.789 MWST"], ["NO", "NO 123 456 789 MVA"], ["GB", "XI123456789"], ["NO", "123456789"],
    ["MC", "FRXX123456789"], ["RE", "FR12345678901"], ["IM", "GB123456789"], ["AX", "FI12345678"]])(
    "%s: %s is not an error", async (vendor_country, vendor_vat) => {
      expect(await run(invoice({ vendor_country, vendor_vat }))).toMatchObject({ valid: true, eu_compliant: null });
    },
  );

  it.each([["1 avenue Example, 98000 Monaco", "MC"], ["1 rue Example, 97400 Saint-Denis, La Réunion", "RE"]])(
    "a malformed French number at %j is an error", async (vendor_address, code) => {
      const out = await run(invoice({ vendor_address, vendor_vat: "FR123" }));
      expect(out).toMatchObject({ valid: false, eu_compliant: null, seller_country: code });
      expect(issues(out.errors, "vendor_vat")[0]).toContain("Expected the French format");
    },
  );

  it("the buyer's number is not held against an EU format either", async () => {
    const out = await run(invoice({ vendor_country: "SG", vendor_vat: "M90000001A", buyer_vat: "DE12", buyer_country: "DE" }));
    expect(out.valid).toBe(true);
    expect(issues(out.warnings, "buyer_vat")[0]).toContain("was not checked");
  });
});

describe("an invoice from a seller in the EU", () => {
  const EU = { currency: "EUR", vendor_address: "Hauptstr. 1, 10115 Berlin, Germany", vendor_vat: "DE123456789", buyer_address: "2 Example Street, Vienna, Austria" };

  it("is held against every EU rule", async () => {
    expect(await run(invoice(EU))).toMatchObject({ valid: true, eu_compliant: true, seller_country: "DE", skipped_rules: [], errors: [] });
    const missing = await run(invoice({ ...EU, vendor_vat: undefined, buyer_name: undefined }));
    expect(missing).toMatchObject({ valid: false, eu_compliant: false });
    expect(missing.errors.map((e: Json) => e.field)).toEqual(["vendor_vat", "buyer_name"]);
  });

  it.each(["DE12", "12345", "M90000001A", "US123456789"])("fails with the VAT number %s", async (vendor_vat) => {
    const out = await run(invoice({ ...EU, vendor_vat }));
    expect(out).toMatchObject({ valid: false, eu_compliant: false });
    expect(issues(out.errors, "vendor_vat")).toEqual([`Invalid VAT number format: '${vendor_vat}'. Expected EU format with 2-letter country prefix.`]);
  });

  it("fails with a bad VAT number for a buyer in the EU, and does not judge one elsewhere", async () => {
    expect(issues((await run(invoice({ ...EU, buyer_vat: "ATU1" }))).errors, "buyer_vat")).toHaveLength(1);
    const abroad = await run(invoice({ ...EU, buyer_address: "1 Example Road, Singapore", buyer_vat: "M90000001A" }));
    expect(abroad).toMatchObject({ valid: true, eu_compliant: true });
    expect(issues(abroad.warnings, "buyer_vat")[0]).toBe(
      "The format of 'M90000001A' was not checked: the buyer's country is Singapore, which is not in the EU.",
    );
    const unknown = await run(invoice({ ...EU, buyer_address: "2 Example Street", buyer_vat: "M90000001A" }));
    expect(issues(unknown.warnings, "buyer_vat")[0]).toContain("we could not tell which country the buyer is in");
  });

  it.each([
    ["ESB1234567", "Calle Example 1, 28001 Madrid", "ES"], ["FRAB12345678", "1 rue Example, 75001 Paris", "FR"],
    ["GR123456789", "Example 1, Athens", "GR"],
  ])("fails with %s beside %j: the prefix names the country although the number is malformed", async (vendor_vat, vendor_address, code) => {
    const out = await run(invoice({ vendor_vat, vendor_address }));
    expect(out).toMatchObject({ valid: false, eu_compliant: false, seller_country: code });
    expect(issues(out.errors, "vendor_vat")[0]).toContain("Invalid VAT number format");
  });
});

describe("which country the seller is in", () => {
  it("is said to be unknown when the invoice does not show it", async () => {
    const out = await run(invoice({ vendor_vat: "12-3456789" }));
    expect(out).toMatchObject({ valid: true, seller_country: null, eu_compliant: null });
    expect(out.skipped_rules[0].reason).toBe(
      "We could not tell which country the seller is in. If it is in the EU, send 'vendor_country' and these rules are applied.",
    );
  });

  it.each<[Json, string]>([
    [{ vendor_country: "de" }, "DE"],
    [{ vendor_country_code: "SGP" }, "SG"],
    [{ seller_country: "Sverige" }, "SE"],
    [{ supplier_country: "Georgia" }, "GE"],
    [{ vendor_address: { street: "1 Example Street", country: "Canada" } }, "CA"],
    [{ vendor_address: { street: "1 Example Street", country_code: "AU" } }, "AU"],
    [{ vendor_country: "nowhere", vendor_address: "Example Street, Sweden" }, "SE"],
    [{ vendor_country: "EL" }, "GR"],
    [{ vendor_country: "Germany (DE)" }, "DE"],
    [{ vendorCountry: "DE" }, "DE"],
    [{ vendorCountryCode: "DE" }, "DE"],
    [{ sellerCountry: "France" }, "FR"],
    [{ vendor_address: { street: "Example 1", countryCode: "AT" } }, "AT"],
    // A stated country goes before the address, and the address before the number.
    [{ vendor_country: "SG", vendor_address: "Example Street, Sweden" }, "SG"],
    [{ vendor_address: "Example Road, Singapore", vendor_vat: "DE123456789" }, "SG"],
  ])("a country field or address part: %j", async (over, code) => expect(await country(over)).toBe(code));

  it.each([
    ["1 Example Road Singapore 048616", "SG"], ["1 Example Road, 048616, Singapore", "SG"], ["1 Example Road, Singapore, 048616", "SG"],
    ["Example 1\n10115 Berlin\nDeutschland", "DE"], ["Example 1, 1010 Wien, Österreich", "AT"], ["1 Example Street, The Netherlands", "NL"],
    ["Example 1, 10115 Berlin Germany", "DE"], ["Example 1 10115 Berlin Germany", "DE"], ["1 Example Street London United Kingdom", "GB"],
    ["Example 1, 10115 Berlin, Germany (DE)", "DE"], ["Example 1, 10115 Berlin (Germany)", "DE"], ["Example 1, 10115 Berlin, Germany, DE", "DE"],
    ["1 Example Street, London (UK)", "GB"], ["1 Example Street, Austin, TX 78701 (USA)", "US"],
    ["Example 1, 10115 Berlin, Germany, +49 30 1234567", "DE"], ["Example 1, 10115 Berlin, Germany Tel. +49 (0)30 123 45 67", "DE"],
    ["Example 1, 10115 Berlin, Germany\nPhone: 030 1234567\nEmail: billing@example.com", "DE"], ["Example 1, 10115 Berlin, Germany www.example.com", "DE"],
    ["Example 1, 105 64 Athens, Hellas", "GR"], ["Example 1, 105 64 Αθήνα, Ελλάς", "GR"],
    ["Example 1, 1000 Bruxelles, Belgique/België", "BE"], ["Example 1, 1000 Bruxelles Belgique / België", "BE"],
    ["Example 1, Wien, Austria | office@example.com", "AT"],
    ["Example 1, DE-10115 Berlin", "DE"], ["DE-10115 Berlin", "DE"], ["Example 1, SE-111 22 Stockholm", "SE"], ["Example 1, Riga, LV-1050", "LV"],
    ["1 Example Street, London, U.K.", "GB"], ["Rua Example 1, Vitória, ES, 29010-000, Brasil", "BR"], ["1 Example Street, Austin, TX 78701, United States of America", "US"],
  ])("the end of the address %j", async (vendor_address, code) => expect(await country({ vendor_address })).toBe(code));

  it.each([
    ["Carrer Example 1, 08001 Barcelona, ES", "ES"], ["Barcelona, ES", "ES"], ["Example 1, Athens, EL", "GR"], ["Example 1, 8001 Zürich, CH", "CH"],
    ["Example 1, 0150 Oslo, NO", "NO"], ["Example 1, 010011 București, RO", "RO"], ["Example 1, Paris, FR, Tel: +33 1 23 45 67 89", "FR"],
    ["Example 1, Paris, FR, Tel: 01 23 45 67 89", "FR"], ["Example 1, Paris, FR, +33 1 23 45 67 89", "FR"],
    // A code that is also a state needs the country's own postcode.
    ["Example 1, 10115 Berlin, DE", "DE"], ["10115 Berlin, DE", "DE"], ["Example 1, 1012 AB Amsterdam, NL", "NL"],
    ["Example 1, 811 01 Bratislava, SK", "SK"], ["1 Example Street, Valletta VLT 1117, MT", "MT"],
  ])("a two-letter code at the end of %j", async (vendor_address, code) => expect(await country({ vendor_address })).toBe(code));

  it("a two-letter code that is also a state is settled by the VAT number, and gives way to an Italian one", async () => {
    expect(await country({ vendor_address: "Berlin, DE", vendor_vat: "DE12" })).toBe("DE");
    expect(await country({ vendor_address: "Berlin, DE" })).toBeNull();
    expect(await country({ vendor_address: "Via Example 1, Firenze, FI", vendor_vat: "IT12345678901" })).toBe("IT");
    expect(await country({ vendor_address: "Zürich, CH", vendor_vat: "DE123456789" })).toBe("CH");
  });

  it.each([
    // The same two letters, or the same name, in another country's address.
    "1 Example Street, Lewes, DE", "19958 Example Highway, DE", "Wilmington, DE-19801", "CA-90210 Beverly Hills", "Los Angeles, CA", "New Orleans, LA",
    "St. John's, NL A1C 5S7", "Regina, SK", "Example Road, Gurgaon, HR 122001", "Example Road, 122001 Gurgaon, HR", "Rua Example 1, 29010-000 Vitória, ES",
    "28100 Novara, NO", "Via Example 1, 28100 Novara (NO)", "1 Example Street, Newark New Jersey", "Santa Fe New Mexico", "Atlanta Georgia",
    "Lima, Avenida Italia 100", "Rosario, Avenida Italia", "1 Corso Italia", "Suite NO-1234", "1 Example Street, NO-1234", "Rosario, Calle Nueva Italia 100", "Example 1, Austria/Germany", "1 Example Street, Springfield\nAttn: Kathy Ireland", "billing@example.de", "Tel. +49 30 1234567", "ES",
    "Wilmington, DE 19801", "San Diego, CA 92101", "Chicago, IL", "Indianapolis, IN 46201", "Atlanta, Georgia 30301",
    "Newark, New Jersey", "Paris, TX 75460", "1 Germany Street, Springfield", "Hauptstr. 1, 10115 Berlin", "",
  ])("%j names no country", async (vendor_address) => expect(await country({ vendor_address })).toBeNull());

  it.each([
    ["DE12", "DE"], ["ATU12345678", "AT"], ["EL123456789", "GR"], ["FRXX123456789", "FR"], ["ESB12345678", "ES"], ["GB123456789", "GB"],
    ["CHE-123.456.789 MWST", "CH"], ["NO123456789MVA", "NO"], ["ESB1234567", "ES"], ["FRAB12345678", "FR"], ["FR1", "FR"],
    ["GR123456789", "GR"], ["XI123456789", "GB"],
  ])("the VAT number %s", async (vendor_vat, code) => expect(await country({ vendor_vat })).toBe(code));

  it.each(["No. 123456789", "SEM950215S98", "ESA950215AB1", "FRAB950215AB1", "DEX12345678", "ES", "FRANCE", "M90000001A", "51824753556", "123456789RT0001", "XX123456789"])(
    "the tax number %s names no country", async (vendor_vat) => expect(await country({ vendor_vat })).toBeNull(),
  );

  it.each(["12.345.678/0001-90", "29ABCDE1234F1Z5"])("the Brazilian or Indian tax number %s keeps a code from being a country", async (vendor_vat) =>
    expect(await country({ vendor_address: "Example 1, Example Town, ES", vendor_vat })).toBeNull(),
  );

  it("a very long address is read in reasonable time", async () => {
    for (const unit of ["a", "Tel ", "+4 ", "( ", "DE-", "1 "]) expect(await country({ vendor_address: unit.repeat(200_000) })).toBeNull();
  }, 5_000);
});
