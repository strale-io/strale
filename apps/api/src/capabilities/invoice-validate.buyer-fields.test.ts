import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import "./invoice-validate.js";

// Directive 2006/112/EC Art. 226(5): full name and address of the taxable person and of the customer.
// Art. 226(4): customer VAT id only in the reverse-charge / intra-Community cases.
const base = {
  invoice_number: "INV-1", invoice_date: "2026-12-01", vendor_vat: "SE556703748501", vendor_name: "Seller AB",
  vendor_address: "Storgatan 1, Stockholm", due_date: "2026-12-31", currency: "SEK",
  line_items: [{ description: "Work", quantity: 2, unit_price: 50, line_total: 100 }],
  amounts: { subtotal: 100, tax_rate: 0.25, tax_amount: 25, total: 125 },
};
async function run(invoice: Record<string, unknown>) {
  const res = (await getExecutor("invoice-validate")!({ invoice })) as {
    output: { eu_compliant: boolean; valid: boolean; errors: { field: string }[]; warnings: { field: string; issue: string }[] };
  };
  return res.output;
}

describe("invoice-validate customer particulars", () => {
  it("is not eu_compliant without buyer_name and buyer_address", async () => {
    const out = await run({ ...base, buyer_vat: "DE123456789" });
    expect(out.eu_compliant).toBe(false);
    expect(out.errors.map((e) => e.field)).toEqual(expect.arrayContaining(["buyer_name", "buyer_address"]));
  });
  it("is eu_compliant with name and address but no buyer VAT number, which only warns", async () => {
    const out = await run({ ...base, buyer_name: "Buyer GmbH", buyer_address: "Hauptstr. 2, Berlin" });
    expect(out.eu_compliant).toBe(true);
    const w = out.warnings.find((x) => x.field === "buyer_vat");
    expect(w?.issue).toMatch(/Art\. 226\(4\)/);
  });
  it("reads Spanish and French VAT numbers as vat-format-validate does", async () => {
    const fields = async (vendor_vat: string) => (await run({ ...base, vendor_vat })).errors.map((e) => e.field);
    for (const vat of ["ES123456789", "FROI123456789"]) expect(await fields(vat), vat).toContain("vendor_vat");
    for (const vat of ["ESA28015865", "FR83404833048"]) expect(await fields(vat), vat).not.toContain("vendor_vat");
  });
});
