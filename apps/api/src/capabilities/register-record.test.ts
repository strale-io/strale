/**
 * A register that answers HTTP 200 without a record (`{}`, `[]`, a maintenance
 * message) has not found a company. Every register tool must fail then, so that
 * nothing is charged. No tool may answer with "", "Unknown", "active" or the
 * number the buyer typed in place of what the register did not send.
 *
 * All fetches are stubbed; no network and no real keys.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { autoRegisterCapabilities } from "./auto-register.js";
import { getDirectExecutor, getExecutor } from "./index.js";
import { registerIdentifier } from "./lib/register-record.js";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { classifyTransactionFailure, countsAgainstCapability } from "../lib/transaction-failure-taxonomy.js";

type Body = unknown;
interface Tool {
  input: Record<string, string>;
  /** Puts an answer in the envelope this register uses. */
  wrap?: (record: Body) => Body;
  /** Answers to earlier requests that only find the record, by a part of their address. */
  before?: Record<string, Body>;
}
const openapi = (vat_number: string): Tool => ({ input: { vat_number }, wrap: (r) => ({ success: true, data: [r] }) });
const ckan = (input: Record<string, string>): Tool => ({ input, wrap: (r) => ({ success: true, result: { records: [r] } }) });

/** Every register tool that a bundle starts with, and the other active ones that read a register by number. */
const TOOLS: Record<string, Tool> = {
  "au-company-data": { input: { abn: "53004085616" }, wrap: () => "<response><businessEntity201408></businessEntity201408></response>" },
  "belgian-company-data": { input: { enterprise_number: "0404.616.494" }, wrap: (data) => ({ data }) },
  "canadian-company-data": { input: { corporation_number: "1007" }, wrap: (r) => [r] },
  "croatian-company-data": { input: { oib: "00000000001" } },
  "cz-company-data": { input: { ico: "00177041" } },
  "danish-company-data": { input: { cvr_number: "10150817" } },
  "dutch-company-data": openapi("NL803441526B01"),
  "estonian-company-data": { input: { registry_code: "10238429" }, wrap: (r) => ({ status: "OK", data: [r] }) },
  "finnish-company-data": { input: { business_id: "0112038-9" }, wrap: (r) => ({ companies: [r] }) },
  "french-company-data": { input: { siren: "542051180" }, wrap: (r) => ({ results: [r] }) },
  "german-company-data": { input: { company_id: "DE-HRB-F1103-267645" } },
  "greek-company-data": { input: { gemi_number: "000000000001" } },
  "irish-company-data": ckan({ cro_number: "104547" }),
  "italian-company-data": openapi("00484960588"),
  "latvian-company-data": ckan({ reg_number: "40003032949" }),
  "lithuanian-company-data": { input: { company_code: "110053842" }, wrap: (r) => ({ _data: [r] }) },
  "norwegian-company-data": { input: { org_number: "923609016" }, before: { "/roller": { rollegrupper: [] } } },
  "polish-company-data": { input: { krs_number: "0000028860" }, wrap: (odpis) => ({ odpis }) },
  "portuguese-company-data": openapi("504499777"),
  "singapore-company-data": ckan({ uen: "196800306E" }),
  "slovak-company-data": { input: { ico: "00151653" }, before: { "/search": { results: [{ id: 1 }] } } },
  "slovenian-company-data": ckan({ reg_number: "5025796000" }),
  "spanish-company-data": { input: { nif: "A28015865" }, before: { "/search": { items: [{ slug: "example", cif: "A28015865" }] } }, wrap: (company) => ({ company }) },
  "swedish-company-data": { input: { org_number: "556703-7485" }, wrap: (r) => ({ organisationer: [r] }) },
  "swiss-company-data": { input: { uid: "CHE-105.805.977" } },
  "uk-company-data": { input: { company_number: "00000001" } },
  "us-company-data": { input: { cik: "0000000001" } },
};
const KEYS = [
  "ABN_LOOKUP_GUID", "CBEAPI_KEY", "SUDREG_CLIENT_ID", "SUDREG_CLIENT_SECRET", "OPENREGISTER_API_KEY", "GEMI_API_KEY",
  "OPENAPI_COM_EMAIL", "OPENAPI_COM_API_TOKEN_PROD", "BOLAGSVERKET_CLIENT_ID", "BOLAGSVERKET_CLIENT_SECRET",
  "ZEFIX_USERNAME", "ZEFIX_PASSWORD", "COMPANIES_HOUSE_API_KEY",
];
function stubKeys() {
  for (const key of KEYS) vi.stubEnv(key, "test");
  vi.stubEnv("OPENAPI_ENABLED", "true");
}

beforeAll(async () => {
  stubKeys(); // the Swiss tool is only registered when it has its keys
  await autoRegisterCapabilities();
  await import("./lithuanian-company-data.js"); // off sale, so not registered
}, 120_000);
beforeEach(stubKeys);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Runs a tool against a register that gives this answer. The record as sold, or what the buyer reads instead. */
async function lookUp(slug: string, answer: Body): Promise<{ output?: Record<string, unknown>; error?: string; asked: number }> {
  const { input, before = {} } = TOOLS[slug];
  let asked = 0;
  vi.stubGlobal("fetch", vi.fn(async (request: unknown) => {
    const url = String(request);
    if (/token/i.test(url)) return Response.json({ access_token: "test", token: "test", success: true, expires_in: 3600 });
    const earlier = Object.entries(before).find(([part]) => url.includes(part));
    if (earlier) return Response.json(earlier[1]);
    asked += 1;
    return typeof answer === "string" ? new Response(answer) : Response.json(answer);
  }));
  try {
    // The Swiss tool only has a provider, which getExecutor reaches.
    const run = slug === "swiss-company-data" ? getExecutor(slug)! : getDirectExecutor(slug)!;
    const { output } = await run(input);
    return { output: output as Record<string, unknown>, asked };
  } catch (error) {
    return { error: (error as Error).message, asked };
  }
}

const EMPTY: Array<[string, (tool: Tool) => Body]> = [
  ["{}", () => ({})],
  ["[]", () => []],
  ["[{}]", () => [{}]],
  ["a maintenance message", () => ({ message: "The service is closed for maintenance." })],
  ["its own envelope around an empty record", (t) => (t.wrap ?? ((r) => r))({})],
  ["its own envelope around a maintenance message", (t) => (t.wrap ?? ((r) => r))({ message: "The service is closed for maintenance." })],
];

describe.each(Object.entries(TOOLS))("%s", (slug, tool) => {
  it.each(EMPTY)("sells nothing when the register answers %s", async (_label, answer) => {
    const { output, error, asked } = await lookUp(slug, answer(tool));
    expect(asked, `the register was asked: ${error}`).toBeGreaterThan(0);
    expect(output).toBeUndefined();
    expect(error).not.toMatch(/not a function|cannot read|undefined/i);
  });
});

describe("a record with little more than its number", () => {
  it.each([
    ["au-company-data", "abn", "<response><businessEntity201408><ABN><identifierValue>11111111111</identifierValue></ABN></businessEntity201408></response>", "11111111111"],
    ["canadian-company-data", "registration_number", [{ corporationId: "2000001" }], "2000001"],
    ["danish-company-data", "cvr_number", { vat: 11111111 }, "11111111"],
    ["finnish-company-data", "business_id", { companies: [{ businessId: { value: "1111111-1" } }] }, "1111111-1"],
    ["greek-company-data", "org_number", { arGemi: "111111111111" }, "111111111111"],
    ["norwegian-company-data", "org_number", { organisasjonsnummer: "111111111" }, "111111111"],
    ["polish-company-data", "krs_number", { odpis: { naglowekP: { numerKRS: "0000000001" } } }, "0000000001"],
    ["portuguese-company-data", "registration_number", { success: true, data: [{ taxCode: "111111111" }] }, "111111111"],
    ["uk-company-data", "company_number", { company_number: "11111111" }, "11111111"],
    ["us-company-data", "cik", { cik: "0000000002" }, "0000000002"],
  ])("%s gives the register's own number and no invented name", async (slug, field, answer, sent) => {
    const { output } = await lookUp(slug, answer);
    expect(output).toMatchObject({ [field]: sent, company_name: null });
  });
});

describe("a record with a name and no number", () => {
  it.each([
    ["au-company-data", "abn", "<response><businessEntity201408><mainName><organisationName>Example</organisationName></mainName></businessEntity201408></response>"],
    ["canadian-company-data", "registration_number", [{ corporationNames: [{ CorporationName: { name: "Example", current: true } }], status: "Active" }]],
    ["croatian-company-data", "mbs", { tvrtka: { ime: "Example" } }],
    ["cz-company-data", "ico", { obchodniJmeno: "Example" }],
    ["danish-company-data", "cvr_number", { name: "Example" }],
    ["dutch-company-data", "registration_number", { success: true, data: [{ companyName: "Example", companyNumber: "" }] }],
    ["estonian-company-data", "registry_code", { status: "OK", data: [{ name: "Example" }] }],
    ["finnish-company-data", "business_id", { companies: [{ names: [{ type: "1", name: "Example" }] }] }],
    ["french-company-data", "siren", { results: [{ nom_complet: "Example" }] }],
    ["italian-company-data", "registration_number", { success: true, data: [{ companyName: "Example" }] }],
    ["norwegian-company-data", "org_number", { navn: "Example" }],
    ["polish-company-data", "krs_number", { odpis: { dane: { dzial1: { danePodmiotu: { nazwa: "Example" } } } } }],
    ["portuguese-company-data", "registration_number", { success: true, data: [{ companyName: "Example", taxCode: " " }] }],
    ["uk-company-data", "company_number", { company_name: "Example" }],
    ["us-company-data", "cik", { name: "Example" }],
  ])("%s is given, with null and not the number the buyer typed", async (slug, field, answer) => {
    const { output, error } = await lookUp(slug, answer);
    expect(error).toBeUndefined();
    expect(output).toMatchObject({ company_name: "Example", [field]: null });
  });

  it("is refused in Latvia, where the insolvency entries are looked up by that number", async () => {
    const { output, error } = await lookUp("latvian-company-data", { success: true, result: { records: [{ name: "Example" }] } });
    expect(output).toBeUndefined();
    expect(error).toContain("gave no registration number for this company");
    expect(isUserInputError(error!)).toBe(false);
  });
});

describe("registerIdentifier", () => {
  it("gives what the register sent, as text", () => {
    expect(registerIdentifier(" 12 ", "The register", null)).toBe("12");
    expect(registerIdentifier(12, "The register", "Example")).toBe("12");
  });

  it("is null when the register names the company but gives no number", () => {
    expect(registerIdentifier(" ", "The register", "Example")).toBeNull();
  });

  it.each([[undefined], [null], [""], [" \n"], [{}], [[]], [false]])("fails on %j, as the register's failure and not the buyer's", (value) => {
    let message = "";
    try {
      registerIdentifier(value, "The register", value);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe("The register answered without a company record. It may be unavailable; please try again later.");
    expect(isUserInputError(message)).toBe(false);
    expect(countsAgainstCapability(classifyTransactionFailure(message))).toBe(true);
  });
});
