import { afterEach, describe, expect, it, vi } from "vitest";
import "../../capabilities/singapore-company-data.js";
import { getExecutor } from "../../capabilities/index.js";
import { runCompanyStatusCheck, type ComposeDeps } from "./compose.js";
import { getRoute } from "./routing.js";

/**
 * company-status-check asks the real Singapore register tool. The register is
 * stubbed: a UEN returns the record with that UEN, a name search returns
 * whatever company it likes best.
 */
const deps: ComposeDeps = { getExecutor, isCircuitOpen: async () => false, now: () => new Date("2026-12-23T00:00:00Z") };
const check = (identifier: string) => runCompanyStatusCheck({ country: "SG", identifier }, deps);

function register(entity_name: string, uen: string, uen_status_desc: string) {
  const fetcher = vi.fn(async (url: unknown) => {
    const filters = new URL(String(url)).searchParams.get("filters");
    const records = filters && JSON.parse(filters).uen !== uen ? [] : [{ uen, entity_name, uen_status_desc }];
    return new Response(JSON.stringify({ success: true, result: { records, total: records.length } }));
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
afterEach(() => vi.unstubAllGlobals());

describe("company-status-check in Singapore", () => {
  it.each([
    ["Microsoft", "MICROSOFT GAMES PTE. LTD.", "Deregistered"], ["Starbucks", "STARBUCKS COFFEE SINGAPORE PTE LTD", "Registered"],
    ["1972000789", "OTHER PTE LTD", "Registered"], ["F1234567A", "OTHER PTE LTD", "Registered"],
  ])("refuses %s, which is not a UEN, and reports no other company's status", async (identifier, found, status) => {
    const fetcher = register(found, "200000001A", status);
    await expect(check(identifier)).rejects.toMatchObject({ name: "CapabilityRefusalError", message: expect.stringMatching(/^'identifier' must be/) });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(["197200078R", "1972 00078-r", "UEN 197200078R"])("reports the status of the company with the UEN %s", async (identifier) => {
    register("SINGAPORE AIRLINES LIMITED", "197200078R", "Registered");
    expect((await check(identifier)).output).toMatchObject({ company_name: "SINGAPORE AIRLINES LIMITED", identifier: "197200078R", status: "active" });
  });

  it("does not report another company's status when the register does not know the UEN", async () => {
    register("OTHER PTE LTD", "200000001A", "Registered");
    await expect(check("197200078R")).rejects.toThrow(/not found/);
  });

  it("accepts the UEN formats ACRA issues, and no other text", () => {
    const { normalise_identifier } = getRoute("SG")!;
    for (const uen of ["12345678A", "197200078R", "T08LL1234A", "S99FC1234B", "F12345678A"]) expect(normalise_identifier(uen), uen).toBe(uen);
    for (const text of ["Microsoft", "Starbucks", "197200078", "1972000789", "F1234567A", "197200078RX", "UENISON123"]) expect(normalise_identifier(text), text).toBeNull();
  });
});
