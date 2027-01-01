/**
 * The supplier check people copy into n8n (apps/web/public/n8n/supplier-check.json), run on the
 * answers of the real IBAN and VAT tools. Both tools read one number out of a longer text, so a
 * field with two numbers must never end in "Pay". The register behind the VAT tool is a stand-in;
 * the company register's answer is made up. Names and numbers are examples.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import "./iban-validate.js";
import "./vat-validate.js";
import { getExecutor } from "./index.js";

const { nodes } = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../web/public/n8n/supplier-check.json"), "utf8")) as {
  nodes: { name: string; parameters: { jsCode?: string } }[];
};
const items = (...list: unknown[]) => ({ isExecuted: true, first: () => ({ json: list[0] }), all: () => list.map((json) => ({ json })) });
function runNode(name: string, input: unknown, earlier: Record<string, unknown> = {}) {
  const code = nodes.find((node) => node.name === name)!.parameters.jsCode!;
  return new Function("$input", "$", code)(items(input), (node: string) => items(earlier[node]))[0].json;
}

/** What a check node hands on: the tool's answer, or the message of its refusal. */
async function call(slug: string, inputs: Record<string, unknown>) {
  try {
    const { output } = await getExecutor(slug)!(inputs);
    return { result: { status: "completed", output, price_cents: 0 } };
  } catch (error) {
    return { message: (error as Error).message };
  }
}

const IBAN = "FI21 1234 5600 0007 85";
const VAT = "FI12345678";
async function suggestion(iban: string, vat: string) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("<valid>true</valid><name>Example Pumps Oy</name><address>Example 1</address>")));
  const prepared = runNode("Prepare Supplier Details", {
    "Invoice number": "1", "Supplier name on the invoice": "Example Pumps Oy", "Supplier country": "Finland",
    "Company registration number": "1234567-8", "VAT number": vat, "IBAN on the invoice": iban, max_price_cents: 10, hold_if_bank_abroad: false,
  });
  return runNode("Suggest Pay or Hold", {}, {
    "Prepare Supplier Details": prepared,
    "Check IBAN": await call("iban-validate", { iban: prepared.iban }),
    "Check VAT Number": await call("vat-validate", { vat_number: prepared.vat_number }),
    // No VAT number, as in registers that give none: nothing else catches a second one.
    "Look Up Company Status": { result: { status: "completed", price_cents: 0, output: { company_name: "Example Pumps Oy", business_id: "1234567-8", status: "active" } } },
  }) as { suggestion: string; reasons: string[] };
}
const twoValues = (a: string, b: string) => [`${a} / ${b}`, `${a}, ${b}`, `${a} ${b}`, `${a} (old) new: ${b}`, `${a}\n${b}`, `${a}\r\n${b}`, `${a} (old)`, `new: ${a}`];

afterEach(() => vi.unstubAllGlobals());

describe("the n8n supplier check on real tool answers", () => {
  it.each([[IBAN, VAT], ["fi2112345600000785", "fi 1234 5678"], ["FI21-1234-5600-0007-85", "FI.123.456-78"]])("one IBAN and one VAT number get Pay: %j, %j", async (iban, vat) => {
    expect(await suggestion(iban, vat)).toMatchObject({ suggestion: "Pay", reasons: [] });
  });

  it.each([
    ...twoValues(IBAN, "LT12 1000 0111 0100 1000"), ...twoValues("FI2112345600000785", "DE89370400440532013000"), ...twoValues("FI2112345600000785", "FI2112345600000785"),
  ])("an IBAN field with more than one IBAN holds: %j", async (iban) => {
    const result = await suggestion(iban, VAT);
    expect(result.suggestion).toBe("Hold");
    expect(result.reasons.join(" ")).toMatch(/IBAN/);
  });

  it.each([...twoValues(VAT, "FI87654321"), ...twoValues("FI12345678", "EE999999999")])("a VAT field with more than one number holds: %j", async (vat) => {
    const result = await suggestion(IBAN, vat);
    expect(result.suggestion).toBe("Hold");
    expect(result.reasons.join(" ")).toMatch(/VAT number/);
  });
});
