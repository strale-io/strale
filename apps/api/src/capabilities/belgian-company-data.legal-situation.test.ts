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
import { belgianLegalSituation } from "./lib/belgian-legal-situation.js";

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

const flag = (output: Record<string, unknown>) => (output.flags as Array<{ severity: string; finding: string; recommendation: string }>)[0]!;

async function narrate(company: Record<string, unknown>, context = "kyb", others: Record<string, unknown> = {}) {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  return await getDirectExecutor("risk-narrative-generate")!({
    context, check_results: { "belgian-company-data": company, "vat-validate": { valid: true }, ...others },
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

// Every code, written out, so that none can drift to "normal" unnoticed.
const CATEGORY_BY_CODE: Record<string, string[]> = {
  normal: ["000", "001", "002", "090", "100"],
  bankruptcy: ["048", "049", "050"],
  bankruptcy_closed: ["051", "052", "053"],
  liquidation: ["010", "012", "013", "112"],
  dissolution: ["014"],
  reorganisation: ["030", "031", "040", "041", "091"],
  ceased: ["006", "011", "015", "016", "018", "019", "111"],
  other: ["003", "017", "020", "021", "022", "023", "024", "025", "026", "042", "043", "999"],
};
const STATUS_BY_CATEGORY: Record<string, string> = {
  normal: "active", bankruptcy: "bankrupt", bankruptcy_closed: "unknown", liquidation: "liquidation",
  dissolution: "dissolved", reorganisation: "restructuring", ceased: "inactive", other: "unknown", unknown: "unknown",
};

it("pins the category and status of every code from 000 to 999", () => {
  const expected = new Map(Object.entries(CATEGORY_BY_CODE).flatMap(([category, codes]) => codes.map((code) => [code, category] as const)));
  for (let n = 0; n <= 999; n++) {
    const code = String(n).padStart(3, "0");
    const category = expected.get(code) ?? "unknown";
    expect(belgianLegalSituation({ status: "active", juridical_situation_code: code }), code)
      .toMatchObject({ legal_situation_category: category, status: STATUS_BY_CATEGORY[category] });
  }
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
    expect(flag(output).finding).toContain("The Belgian register shows the legal situation");
  });

  // An active registration whose legal situation settles nothing: say both facts.
  it.each([
    ["an unlisted code", { juridical_situation: "Situation inédite", juridical_situation_code: "777" }, '"Situation inédite" (code 777)', "high"],
    ["an unlisted code without a label", { juridical_situation_code: "777" }, "code 777", "high"],
    ["a label without a code", { juridical_situation: "Faillissement", juridical_situation_code: null }, '"Faillissement"', "high"],
    ["a merger", { juridical_situation_code: "021" }, '"merger by absorption" (code 021)', "high"],
    ["a revoked suspension", { juridical_situation_code: "042" }, '"revocation of the suspension of payments" (code 042)', "high"],
    ["a closed bankruptcy", { juridical_situation_code: "053" }, '"closure of bankruptcy" (code 053)', "high"],
    ["all shares held by one person", { juridical_situation_code: "020" }, '"all shares held by one person" (code 020)', "medium"],
    ["the end of a suspension", { juridical_situation_code: "043" }, '"end of the suspension of payments" (code 043)', "medium"],
  ])("%s is reported without contradicting the active registration", async (_name, over, shown, severity) => {
    const { output } = await narrate(await lookup(over));
    expect(output.risk_level).toBe(severity);
    expect(flag(output)).toMatchObject({
      severity,
      finding: `The Belgian register lists the registration as active, with the legal situation ${shown}, which does not settle whether the company still trades.`,
    });
    expect(flag(output).recommendation).not.toContain("does not establish an active company");
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it.each([{}, { juridical_situation: null, juridical_situation_code: null }])("a missing legal situation is medium, not high (%j)", async (over) => {
    const { output } = await narrate(await lookup(over));
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50 });
    expect(output.passed_checks).not.toContain("belgian company data");
    expect(flag(output)).toMatchObject({
      severity: "medium",
      finding: "The Belgian register lists the registration as active, but the record gave no legal situation, so it does not settle whether the company still trades.",
    });
  });

  it("a medium register finding does not lower a sanctions match", async () => {
    const { output } = await narrate(await lookup({}), "kyb", { "sanctions-check": { is_sanctioned: true } });
    expect(output.risk_level).toBe("critical");
  });

  it("a medium register finding does not lower a failed validation", async () => {
    const { output } = await narrate(await lookup({}), "kyb", { "iban-validate": { valid: false } });
    expect(output.risk_level).toBe("high");
  });

  it.each([["stopped", "053", "closure of bankruptcy"], ["deleted", "050", "opening of bankruptcy"], ["stopped", "021", "merger by absorption"]])(
    "a %s registration with code %s keeps both facts", async (status, code, label) => {
      const { output } = await narrate(await lookup({ status, juridical_situation_code: code }));
      expect(["high", "critical"]).toContain(flag(output).severity);
      expect(flag(output).finding).toBe(`The Belgian register lists the registration as ${status}, with the legal situation "${label}" (code ${code}).`);
    });

  it.each([
    ["stopped", "an ordinary", { juridical_situation_code: "000" }],
    ["stopped", "a merger", { juridical_situation_code: "021" }],
    ["stopped", "a missing", {}],
    ["deleted", "an ordinary", { juridical_situation_code: "000" }],
    ["deleted", "a merger", { juridical_situation_code: "021" }],
    ["deleted", "a missing", {}],
  ])("a %s registration with %s legal situation is never passed", async (status, _name, over) => {
    const { output } = await narrate(await lookup({ status, ...over }));
    expect(output.risk_level).toBe("critical");
    expect(output.passed_checks).not.toContain("belgian company data");
    expect(flag(output)).toMatchObject({ severity: "critical", finding: expect.stringContaining(status) });
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("a healthy company raises no flag and goes to the model as before", async () => {
    const { output } = await narrate(await lookup({ juridical_situation: "Situation normale", juridical_situation_code: "000" }));
    expect(output).toMatchObject({ risk_level: "none", flags: [] });
    expect(messageCreate).toHaveBeenCalled();
  });
});
