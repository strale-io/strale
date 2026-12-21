import { describe, expect, it } from "vitest";
import { enrichCompanyOutput } from "./enrich-company-output.js";

describe("enrichCompanyOutput vat_number prefix", () => {
  it("gives a bare Italian vatCode its IT prefix (vat-validate refuses a bare number)", () => {
    const out = enrichCompanyOutput("italian-company-data", { registration_number: "00484960588", vat_number: "00905811006" });
    expect(out.vat_number).toBe("IT00905811006");
  });

  it("gives a bare Portuguese vat_number its PT prefix", () => {
    expect(enrichCompanyOutput("portuguese-company-data", { vat_number: "504499777" }).vat_number).toBe("PT504499777");
  });

  it("leaves an already-prefixed value unchanged and never double-prefixes", () => {
    const once = enrichCompanyOutput("italian-company-data", { vat_number: "IT00905811006" });
    expect(once.vat_number).toBe("IT00905811006");
    const bare = enrichCompanyOutput("italian-company-data", { vat_number: "00905811006" });
    expect(enrichCompanyOutput("italian-company-data", bare).vat_number).toBe("IT00905811006");
    expect(enrichCompanyOutput("portuguese-company-data", { vat_number: "pt504499777" }).vat_number).toBe("pt504499777");
  });

  it("still derives a vat_number when the executor set none", () => {
    expect(enrichCompanyOutput("swedish-company-data", { org_number: "5567037485" }).vat_number).toBe("SE556703748501");
  });

  it("leaves non-vat shapes and unmapped capabilities alone", () => {
    expect(enrichCompanyOutput("dutch-company-data", { vat_number: "803441526B01" }).vat_number).toBe("803441526B01");
    expect(enrichCompanyOutput("italian-company-data", { vat_number: 5 as unknown as string }).vat_number).toBe(5);
  });
});
