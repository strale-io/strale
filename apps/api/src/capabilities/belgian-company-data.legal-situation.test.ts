/**
 * In KBO data a bankrupt or liquidating company stays "active" until it is
 * formally closed; only the legal situation tells them apart. The tool dropped
 * that field, so such a company read as active and a KYB narrative passed it.
 * Payload shape: https://cbeapi.be/docs/api.json. All companies are made up.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./belgian-company-data.js";
import "./risk-narrative-generate.js";

const { messageCreate } = vi.hoisted(() => ({ messageCreate: vi.fn(async () => { throw new Error("no network in tests"); }) }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: messageCreate }; } }));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const record = (over: Record<string, unknown>) => ({
  cbe_number: "0999999999", cbe_number_formatted: "0999.999.999",
  denomination: "Voorbeeld Test BV", denomination_with_legal_form: "Voorbeeld Test BV",
  abbreviation: null, commercial_name: null, juridical_form: "Besloten vennootschap",
  address: { full_address: "Teststraat 1 1000 Brussel BE" }, activities: [], establishments: [],
  start_date: "2010-01-04", status: "active", ...over,
});

async function lookup(over: Record<string, unknown>, input: Record<string, unknown> = { enterprise_number: "0999999999" }) {
  vi.stubEnv("CBEAPI_KEY", "test");
  const data = record(over);
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => new Response(
    JSON.stringify({ data: String(url).includes("/search") ? [data] : data }),
    { headers: { "X-Data-As-Of": "2026-12-01" } },
  )));
  return (await getDirectExecutor("belgian-company-data")!(input)).output as Record<string, unknown>;
}

async function narrate(company: Record<string, unknown>, context = "kyb") {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  return await getDirectExecutor("risk-narrative-generate")!({
    context, check_results: { "belgian-company-data": company, "vat-validate": { valid: true } },
  });
}

describe("belgian-company-data status follows the legal situation", () => {
  it.each([
    ["050", "Ouverture de faillite", "bankrupt", "bankruptcy"],
    ["012", "Dissolution anticipée - Liquidation", "liquidation", "liquidation"],
    ["013", "Dissolution judiciaire ou nullité", "liquidation", "liquidation"],
    ["014", "Clôture de liquidation", "dissolved", "dissolution"],
    ["091", "Sursis - réorganisation judiciaire", "restructuring", "reorganisation"],
    ["018", "Cessation d'identification", "inactive", "ceased"],
  ])("code %s does not read as active", async (code, label, status, category) => {
    const output = await lookup({ juridical_situation: label, juridical_situation_code: code });
    expect(output).toMatchObject({
      status, registration_status: "active", legal_situation: label,
      legal_situation_code: code, legal_situation_category: category, data_as_of: "2026-12-01",
    });
  });

  it("a healthy company stays active", async () => {
    expect(await lookup({ juridical_situation: "Situation normale", juridical_situation_code: "000" })).toMatchObject({
      status: "active", registration_status: "active", legal_situation: "Situation normale",
      legal_situation_code: "000", legal_situation_description: "normal situation", legal_situation_category: "normal",
    });
  });

  it.each([
    ["an unlisted code", { juridical_situation: "Situation inédite", juridical_situation_code: "777" }],
    ["a label without a code", { juridical_situation: "Situation normale", juridical_situation_code: null }],
    ["a missing legal situation", {}],
    ["a merger", { juridical_situation: "Fusion par absorption", juridical_situation_code: "021" }],
  ])("%s reads as unknown, not active", async (_name, over) => {
    expect((await lookup(over)).status).toBe("unknown");
  });

  it("reads a code sent as a number, and the search route", async () => {
    const output = await lookup({ juridical_situation: "Faillissement", juridical_situation_code: 50 }, { company_name: "Voorbeeld Test" });
    expect(output).toMatchObject({ status: "bankrupt", legal_situation_code: "050" });
  });

  it("keeps a closed registration closed, whatever the legal situation", async () => {
    expect((await lookup({ status: "stopped", juridical_situation_code: "000" })).status).toBe("stopped");
    expect((await lookup({ status: "deleted", juridical_situation_code: "053" })).status).toBe("deleted");
  });
});

describe("the KYB and invoice narratives see the legal situation", () => {
  it.each(["kyb", "invoice_fraud"])("a bankrupt company is flagged in %s without asking a model", async (context) => {
    const company = await lookup({ juridical_situation: "Ouverture de faillite", juridical_situation_code: "050" });
    const { output } = await narrate(company, context);
    expect(output.risk_level).toBe("high");
    expect(output.passed_checks).not.toContain("belgian company data");
    expect(output.flags).toEqual([expect.objectContaining({
      source_check: "belgian-company-data",
      finding: 'The Belgian register shows the legal situation "opening of bankruptcy" (code 050) for this company.',
    })]);
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("a liquidating company is flagged", async () => {
    const { output } = await narrate(await lookup({ juridical_situation: "Vereffening", juridical_situation_code: "012" }));
    expect((output.flags as Array<{ finding: string }>)[0]?.finding).toContain("The Belgian register shows the legal situation");
  });

  it("an unlisted code is reported as not confirmed active", async () => {
    const { output } = await narrate(await lookup({ juridical_situation: "Situation inédite", juridical_situation_code: "777" }));
    expect(output.risk_level).not.toBe("none");
    expect((output.flags as Array<{ finding: string }>)[0]?.finding)
      .toBe('The Belgian register shows the legal situation "Situation inédite" (code 777) for this company, which does not confirm that it is active.');
  });

  it("a missing legal situation is reported as not confirmed active", async () => {
    const { output } = await narrate(await lookup({}));
    expect((output.flags as Array<{ finding: string }>)[0]?.finding).toContain("gave no legal situation");
  });

  it("a healthy company raises no flag and goes to the model as before", async () => {
    const { output } = await narrate(await lookup({ juridical_situation: "Situation normale", juridical_situation_code: "000" }));
    expect(output).toMatchObject({ risk_level: "none", flags: [] });
    expect(messageCreate).toHaveBeenCalled();
  });
});
