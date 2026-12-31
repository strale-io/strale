import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { getDirectExecutor } from "./index.js";
import { REGISTRY_STATUS_PHRASES } from "./risk-narrative-generate.js";
import { withIdentifier } from "../test-helpers/register-answers.js";
import "./polish-company-data.js";
import "./norwegian-company-data.js";
import "./cz-company-data.js";
import "./finnish-company-data.js";
import "./greek-company-data.js";
import "./singapore-company-data.js";
import "./irish-company-data.js";
import "./brazilian-company-data.js";
import "./au-company-data.js";
import "./canadian-company-data.js";
import "./hong-kong-company-data.js";
import { parseCompany } from "./providers/swiss-company-data.js";

const { messageCreate } = vi.hoisted(() => ({ messageCreate: vi.fn(async () => { throw new Error("No network in registry consumer tests"); }) }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: messageCreate }; } }));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
describe("registry lifecycle consumers in KYB and invoice narratives", () => {
  // Independent expected cases: use emitted values, not upstream statusMap keys.
  const deadStatuses: Record<string, string[]> = {
    "norwegian-company-data": ["deleted", "bankrupt", "compulsory_dissolution", "dissolving"],
    "polish-company-data": ["deregistered"],
    "cz-company-data": ["dissolved", "insolvency", "liquidation"],
    "finnish-company-data": ["inactive", "bankrupt", "liquidation", "restructuring"],
    "greek-company-data": ["inactive", "bankrupt", "liquidation", "dissolved"],
    "danish-company-data": ["ceased"],
    "french-company-data": ["closed"],
    "german-company-data": ["terminated", "inactive", "bankrupt", "liquidation", "restructuring"],
    "swedish-company-data": ["deregistered"],
    "uk-company-data": ["dissolved", "in_liquidation", "receivership", "closed", "voluntary_arrangement", "insolvency", "administration", "removed"],
    "estonian-company-data": ["in_liquidation", "deleted", "in_bankruptcy"],
    "lithuanian-company-data": ["Išregistruotas", "Likviduotas", "Bankrutavęs", "Bankrutuojantis", "Likviduojamas dėl bankroto",
      "Likviduojamas", "Inicijuojamas likvidavimas", "Restruktūrizuojamas", "Nepersiregistravęs"],
    "irish-company-data": ["Dissolved", "Dissolved-20 years", "Dissolved PostMerger", "Dissolved by Divis", "Struck Off", "Liquidation", "Liquidation(Receivership)", "Liquidation stayed", "Liquidation (UK)", "Strike Off Listed", "Ceased", "Ceased IRL", "Administration", "Administration (UK)", "Examinership", "Deleted CB Merger", "Deleted per SE merge", "Deleted as per SE Tr", "Deleted CB Conversion", "De-Registered ICAV", "De-Registered Investment Company", "InActive", "Conv. to IndProvSoc",
      "Normal (Form E8 (Notice of Appointment of Receiver) Per S436 CA 2014 has been filed with the CRO in respect of part or all of the property of the company, which property may or may not be beneficially owned by the company. Please refer to the relevant E8 form(s) for further information)"],
    "brazilian-company-data": ["BAIXADA", "INAPTA", "SUSPENSA", "NULA"],
    "au-company-data": ["Cancelled"],
    "singapore-company-data": ["Deregistered"],
    "swiss-company-data": ["CANCELLED", "BEING_CANCELLED"],
    "canadian-company-data": ["Dissolved", "Inactive - Amalgamated", "Inactive - Discontinued",
      "Active - intent to dissolve filed", "Active - dissolution pending (non-compliance)", "Active - discontinuance pending",
      "Active - Intent To Dissolve Filed"], // letter case does not matter
    "latvian-company-data": ["Likvidēts", "Slēgts", "bankrupt", "liquidation", "restructuring", "suspended", "unknown"],
    "croatian-company-data": ["inactive"],
    "slovak-company-data": ["inactive", "bankrupt", "liquidation", "restructuring", "dissolved", "unknown"],
    "austrian-company-data": ["dissolved"],
    "spanish-company-data": ["inactive"],
    "belgian-company-data": ["inactive", "stopped", "deleted"],
    "bulgarian-company-data": ["inactive", "dissolved", "bankrupt", "liquidation", "restructuring"],
    "cypriot-company-data": ["inactive", "dissolved", "bankrupt", "liquidation", "restructuring"],
    "dutch-company-data": ["inactive", "dissolved", "bankrupt", "liquidation", "restructuring"],
    "hungarian-company-data": ["inactive", "dissolved", "bankrupt", "liquidation", "restructuring"],
    "italian-company-data": ["inactive", "dissolved", "bankrupt", "liquidation", "restructuring"],
    "luxembourgish-company-data": ["inactive", "dissolved", "bankrupt", "liquidation", "restructuring"],
    "maltese-company-data": ["inactive", "dissolved", "bankrupt", "liquidation", "restructuring"],
    "portuguese-company-data": ["inactive", "dissolved", "bankrupt", "liquidation", "restructuring"],
    "romanian-company-data": ["inactive", "dissolved", "bankrupt", "liquidation", "restructuring"],
    "australian-company-data": ["inactive", "dissolved"],
    "japanese-company-data": ["inactive", "dissolved", "closed"],
  };
  it.each(Object.entries(deadStatuses).flatMap(([slug, statuses]) => statuses.map(status => [slug, status])))(
    "%s %s is not a passed company check", async (slug, status) => {
      vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-no-network-key");
      for (const context of ["kyb", "invoice_fraud"]) {
        const { output } = await getDirectExecutor("risk-narrative-generate")!({
          check_results: { [slug]: { company_name: "Synthetic company", status } }, context,
        });
        expect(messageCreate).not.toHaveBeenCalled();
        expect(output.passed_checks).toEqual([]);
        const terminal = ["stopped", "Likviduotas", "deleted", "deregistered", "dissolved", "ceased", "closed", "terminated", "Išregistruotas", "Likvidēts", "Slēgts", "Cancelled", "BAIXADA", "NULA", "Dissolved", "Dissolved-20 years", "Dissolved PostMerger", "Dissolved by Divis", "Struck Off", "Struck Off - Early Dissolution", "Dissolved - Members Voluntary Winding Up", "Dissolved - Creditors Voluntary Winding Up", "Dissolved - Compulsory Winding Up (Insolvency)", "Ceased", "Deregistered", "CANCELLED", "Terminated", "Deleted CB Merger", "Deleted per SE merge", "Deleted as per SE Tr", "Deleted CB Conversion", "De-Registered ICAV", "De-Registered Investment Company"].includes(status);
        expect(output.risk_level).toBe(terminal ? "critical" : "high");
        expect(output.risk_score).toBeGreaterThanOrEqual(terminal ? 90 : 75);
        expect(output.flags).toEqual([expect.objectContaining({ source_check: slug, severity: terminal ? "critical" : "high" })]);
        const finding = (output.flags as any[])[0].finding;
        expect(finding).toMatch(/^The .+ company registry lists this company as /);
        expect(finding).not.toMatch(/company-data|_|\b(?:SE|CB|ICAV|Tr|Divis)\b/i);
        // A bare state noun after "as" is ungrammatical ("lists this company as receivership").
        expect(finding).not.toMatch(/lists this company as (?:receivership|insolvency|liquidation|administration|examinership|restructuring|bankruptcy|liquidation stayed)\./i);
        expect(output.summary).not.toContain("All 1 automated checks passed");
      }
    },
  );

  function record(name: string): any {
    return JSON.parse(readFileSync(new URL(`./__fixtures__/registry-status/${name}.json`, import.meta.url), "utf8")).response;
  }
  async function assertNarrativeFlag(slug: string, result: Record<string, unknown>, expected: string) {
    expect(result.status).toBe(expected);
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-no-network-key");
    for (const context of ["kyb", "invoice_fraud"]) {
      const { output } = await getDirectExecutor("risk-narrative-generate")!({ check_results: { [slug]: result }, context });
      expect(output.flags).toEqual([expect.objectContaining({ source_check: slug })]);
      expect(output.passed_checks).toEqual([]);
    }
    expect(messageCreate).not.toHaveBeenCalled();
  }
  it.each([
    ["norwegian-company-data", "no-deleted", { org_number: "994387057" }, "deleted"],
    ["polish-company-data", "pl-deleted", { krs_number: "0000106150" }, "deregistered"],
    ["cz-company-data", "cz-liquidation", { ico: "01485377" }, "liquidation"],
    ["finnish-company-data", "fi-distress", { business_id: "0112038-9" }, "liquidation"],
    ["greek-company-data", "gr-distress", { gemi_number: "000237954001" }, "liquidation"],
    ["singapore-company-data", "sg-dead", { uen: "201201936C" }, "Deregistered"],
    ["irish-company-data", "ie-dead", { cro_number: "279457" }, "Dissolved"],
    ["brazilian-company-data", "br-dead", { cnpj: "92772821003007" }, "BAIXADA"],
    ["au-company-data", "au-dead", { abn: "38111203993" }, "Cancelled"],
    ["canadian-company-data", "ca-dissolved", { corporation_number: "12875063" }, "Dissolved"],
    ["canadian-company-data", "ca-amalgamated", { corporation_number: "346420" }, "Inactive - Amalgamated"],
    ["canadian-company-data", "ca-discontinued", { corporation_number: "1098845" }, "Inactive - Discontinued"],
  ] as const)("%s recorded/synthetic source %s reaches the narrative through its executor", async (slug, file, input, expected) => {
    vi.stubEnv("GEMI_API_KEY", "synthetic-test-key");
    vi.stubEnv("ABN_LOOKUP_GUID", "synthetic-test-guid");
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      if (String(url).endsWith("/roller")) return Response.json({ rollegrupper: [] });
      const body = withIdentifier(slug, record(String(url).includes("subjekty-vr/") ? "cz-vr-liquidation" : file));
      // The capture leaves identities out. The register always returns the UEN
      // it was asked for, and the tool now refuses a record without it.
      if ("uen" in input) body.result.records[0].uen = input.uen;
      return typeof body === "string" ? new Response(body) : Response.json(body);
    }));
    const { output } = await getDirectExecutor(slug)!(input);
    await assertNarrativeFlag(slug, output, expected);
  });
  it.each(record("ch-status-vocabulary").enum.filter((status: string) => status !== "ACTIVE"))(
    "Zefix documented %s reaches narrative through the production provider parser", async status => {
      await assertNarrativeFlag("swiss-company-data", parseCompany({ uid: "CHE999999999", status }), status);
    },
  );
  it.each(Object.entries(REGISTRY_STATUS_PHRASES))("renders the mapped phrase for %s", async (status, phrase) => {
    const slug = Object.keys(deadStatuses).find(key => deadStatuses[key].includes(status)) ??
      Object.keys(deadStatuses).find(key => deadStatuses[key].some(value => value.toLowerCase() === status.toLowerCase()));
    const emittedStatus = deadStatuses[slug!]?.find(value => value.toLowerCase() === status.toLowerCase());
    expect(slug, `uncovered mapped status ${status}`).toBeDefined();
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { output } = await getDirectExecutor("risk-narrative-generate")!({ check_results: { [slug!]: { status: emittedStatus } }, context: "kyb" });
    expect((output.flags as any[])[0].finding).toContain(`lists this company as ${phrase}.`);
    if (["insolvency", "liquidation", "administration", "examinership", "restructuring"].includes(status.toLowerCase())) {
      expect(phrase).not.toBe(status.toLowerCase());
    }
  });

  // Prefer recorded outputs; fall back to checked-in manifest examples for
  // AU's legacy browser path, CA and DK. Project only status, never personal data.
  // PL's old tier-coverage record/example is MARTOM: use live ORLEN's recorded
  // response and the mapping regression in registry-status.test.ts:45-48.
  const recordedGerman = JSON.parse(readFileSync(new URL("../../../../archive/sessions/bosch-kyb-response-final.json", import.meta.url), "utf8"));
  const fixtureStatuses: Record<string, { status: string | undefined; evidence: string }> = {
    "german-company-data": { status: recordedGerman.result.steps["german-company-data"].status, evidence: "archive/sessions/bosch-kyb-response-final.json result.steps.german-company-data.status" },
  };
  // Registers whose output has no status field at all.
  const withoutStatus = ["hong-kong-company-data", "slovenian-company-data"];
  const companyFiles = readdirSync(import.meta.dirname).filter(f => f.endsWith("-company-data.ts")).sort();
  const living = companyFiles.map(file => {
    const slug = file.slice(0, -3);
    const manifest = parse(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8"));
    const fixture = manifest.test_fixtures.known_answer?.input ?? manifest.test_fixtures.health_check_input;
    const recordUrl = new URL(`../../test/fixtures/tier-coverage/${slug}.json`, import.meta.url);
    const status = fixtureStatuses[slug] ?? (existsSync(recordUrl) ? {
      status: JSON.parse(readFileSync(recordUrl, "utf8")).status,
      evidence: `apps/api/test/fixtures/tier-coverage/${slug}.json`,
    } : {
      status: manifest.output_schema.example?.status,
      evidence: `manifests/${slug}.yaml output_schema.example for ${JSON.stringify(fixture)}`,
    });
    return { slug, fixture, outputs: Object.keys(manifest.output_schema.properties), ...status };
  });
  it("covers every company-data executor with a fixture and a sourced living status (or absent status)", () => {
    expect(living).toHaveLength(companyFiles.length);
    expect(living.length).toBeGreaterThan(30);
    for (const row of living) {
      expect(row.fixture, row.slug).toBeDefined();
      if (withoutStatus.includes(row.slug)) {
        expect(row.status, row.evidence).toBeUndefined();
        expect(row.outputs, row.slug).not.toContain("status");
      } else expect(row.status, row.evidence).toBeTypeOf("string");
    }
  });
  it.each(living)("$slug living fixture status $status retains both narrative routes", async ({ slug, status }) => {
    if (slug === "polish-company-data") {
      const record = JSON.parse(readFileSync(new URL("./__fixtures__/registry-status/pl-orlen.json", import.meta.url), "utf8"));
      vi.stubGlobal("fetch", vi.fn(async () => Response.json(withIdentifier(slug, record.response))));
      const result = await getDirectExecutor(slug)!({ krs_number: "0000028860" });
      status = result.output.status as string;
      expect(status).toBe("active");
    }
    const checkResults = { [slug]: { company_name: "Synthetic company", status } };
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const fallback = await getDirectExecutor("risk-narrative-generate")!({ check_results: checkResults, context: "kyb" });
    expect(fallback.output.risk_level).toBe("none");
    expect(fallback.output.flags).toEqual([]);
    expect(fallback.output.passed_checks).toEqual([slug.replace(/-/g, " ")]);
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-no-network-key");
    messageCreate.mockResolvedValueOnce({ content: [{ type: "text", text: JSON.stringify({ risk_level: "none", risk_score: 0, summary: "No risk indicators found in the sources consulted.", flags: [], passed_checks: [] }) }], model: "synthetic" } as never);
    const ai = await getDirectExecutor("risk-narrative-generate")!({ check_results: checkResults, context: "kyb" });
    expect(messageCreate).toHaveBeenCalledOnce();
    expect(ai.provenance.source).toBe("claude-sonnet");
  });
  it.each([
    ["greek-company-data", "unrecognised registry description"],
    ["finnish-company-data", "pending"], ["finnish-company-data", "unknown"],
    ["singapore-company-data", "Live Company"], ["singapore-company-data", "Registered"], ["austrian-company-data", "aufrecht"],
    ["estonian-company-data", "R"], ["norwegian-company-data", "unfamiliar"],
    ["unknown-company-data", "deleted"], ["dns-lookup", "deleted"], ["toString", "deleted"],
  ])("%s unfamiliar/non-distress %s does not trigger registry review", async (slug, status) => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { output } = await getDirectExecutor("risk-narrative-generate")!({ check_results: { [slug]: { status } }, context: "kyb" });
    expect(output.flags).toEqual([]);
    expect(output.risk_level).toBe("none");
  });
  it("a Hong Kong record, which has no status, is read as neither active nor inactive", async () => {
    const [clp] = JSON.parse(readFileSync(new URL("./__fixtures__/hong-kong-company-data/local.json", import.meta.url), "utf8"));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([clp])));
    const record = (await getDirectExecutor("hong-kong-company-data")!({ business_registration_number: "21318567" })).output;
    expect(record).not.toHaveProperty("status");
    const says = "gives no company status, so that record does not show whether the company is active or inactive.";
    const narrate = (check_results: Record<string, unknown>) =>
      getDirectExecutor("risk-narrative-generate")!({ check_results, context: "kyb" });
    const model = () => messageCreate.mockResolvedValueOnce({ content: [{ type: "text", text: JSON.stringify({ risk_level: "none", risk_score: 0, summary: "No risk indicators found in the sources consulted.", flags: [], passed_checks: [] }) }], model: "synthetic" } as never);
    const prompt = () => (messageCreate.mock.lastCall as unknown as [{ system: string }])[0].system;

    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const fallback = await narrate({ "hong-kong-company-data": record });
    expect(fallback.output).toMatchObject({ risk_level: "none", flags: [], summary: expect.stringContaining(says) });
    // Another result can show it. The sentence is about this one record, and must stay true beside it.
    const beside = await narrate({ "hong-kong-company-data": record, "uk-company-data": { company_status: "dissolved", status: "dissolved" } });
    expect(beside.output.summary).toContain(says);
    expect(beside.output.summary).not.toMatch(/these results do not/);
    const failed = await narrate({ "hong-kong-company-data": { error: "Upstream unavailable" } });
    expect(failed.output.summary).not.toContain(says);

    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-no-network-key");
    model();
    const ai = await narrate({ "hong-kong-company-data": record });
    expect(ai.provenance.source).toBe("claude-sonnet");
    expect(ai.output.summary).toContain(says);
    expect(prompt()).toContain(says);
    expect(prompt()).toContain("Do not call the company active, inactive or dissolved on the strength of hong-kong-company-data");
    model();
    const other = await narrate({ "finnish-company-data": { status: "active" } });
    expect(other.output.summary).not.toContain("no company status");
    expect(prompt()).not.toContain("hong-kong-company-data");
    expect(other.provenance.prompt_sha256).not.toBe(ai.provenance.prompt_sha256);
  });
  it("a pending end of registration in Canada is reviewed at high, not reported as ended", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { output } = await getDirectExecutor("risk-narrative-generate")!({
      check_results: { "canadian-company-data": { status: "Active - Dissolution Pending (Non-compliance)" } }, context: "kyb",
    });
    expect(output.flags).toEqual([expect.objectContaining({ severity: "high", finding: expect.stringContaining("dissolution pending for non-compliance") })]);
  });
  it("a model safety decline falls back to the algorithmic assessment, recorded as llm_refusal", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-no-network-key");
    messageCreate.mockResolvedValueOnce({ content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: "general_harms" }, model: "synthetic" } as never);
    const { output, provenance } = await getDirectExecutor("risk-narrative-generate")!({
      check_results: { "irish-company-data": { status: "unrecognised" } }, context: "kyb",
    });
    expect(messageCreate).toHaveBeenCalledOnce();
    expect(provenance).toMatchObject({ source: "algorithmic-fallback", fallback_reason: "llm_refusal" });
    expect(output.risk_level).toBe("none");
  });
  it("unrecognised registry statuses still reach AI synthesis when a key is available", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-no-network-key");
    messageCreate.mockResolvedValueOnce({ content: [{ type: "text", text: JSON.stringify({ risk_level: "none", risk_score: 0, summary: "No risk indicators found in the sources consulted.", flags: [], passed_checks: [] }) }], model: "synthetic" } as never);
    const { provenance } = await getDirectExecutor("risk-narrative-generate")!({
      check_results: { "irish-company-data": { status: "unrecognised" } }, context: "kyb",
    });
    expect(messageCreate).toHaveBeenCalledOnce();
    expect(provenance.source).toBe("claude-sonnet");
  });
  it.each([
    { is_deleted: true, has_any_distress_signal: false, has_bankruptcy_filing: false },
    { is_deleted: false, has_any_distress_signal: true, has_bankruptcy_filing: false },
  ])("Norway distress is not a passed bankruptcy check: %j", async result => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { output } = await getDirectExecutor("risk-narrative-generate")!({
      check_results: { "no-bankruptcy-check": result }, context: "kyb",
    });
    expect(output.passed_checks).toEqual([]);
    expect(output.flags).toEqual([expect.objectContaining({ source_check: "no-bankruptcy-check" })]);
  });
  it("preserves sanctions flag severity and cites every mixed-result finding", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-no-network-key");
    const { output, provenance } = await getDirectExecutor("risk-narrative-generate")!({
      check_results: {
        "norwegian-company-data": { status: "dissolving" },
        "sanctions-check": { is_sanctioned: true },
        "pep-check": { is_pep: true },
      }, context: "kyb",
    });
    expect(messageCreate).not.toHaveBeenCalled();
    expect(output.risk_level).toBe("critical");
    expect(output.risk_score).toBeGreaterThanOrEqual(90);
    expect(output.flags).toEqual([
      expect.objectContaining({ source_check: "norwegian-company-data" }),
      expect.objectContaining({ source_check: "sanctions-check", severity: "critical" }),
      expect.objectContaining({ source_check: "pep-check" }),
    ]);
    expect(output.note).toBe("Registry lifecycle findings preserved by deterministic assessment");
    expect(output.data_sources_consulted).toEqual(["norwegian-company-data", "sanctions-check", "pep-check"]);
    expect(provenance.fallback_reason).toBe("registry_status_preservation");
  });
  it("uses plain language for deletion and explains a pending strike-off notice", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-no-network-key");
    const deleted = await getDirectExecutor("risk-narrative-generate")!({
      check_results: { "norwegian-company-data": { status: "deleted" } }, context: "kyb",
    });
    expect(deleted.output.flags).toEqual([expect.objectContaining({
      finding: "The Norwegian company registry lists this company as deleted.", severity: "critical",
    })]);
    const pending = await getDirectExecutor("risk-narrative-generate")!({
      check_results: { "irish-company-data": { status: "Strike Off Listed" } }, context: "kyb",
    });
    expect(pending.output.risk_level).toBe("high");
    expect((pending.output.flags as any[])[0].finding).toContain("pending notice");
  });
  it("preserves critical input flags on the forced deterministic path", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-no-network-key");
    const { output } = await getDirectExecutor("risk-narrative-generate")!({
      check_results: { "finnish-company-data": { status: "liquidation" }, "other-check": { risk_level: "critical" } }, context: "kyb",
    });
    expect(output.risk_level).toBe("critical");
    expect(output.risk_score).toBeGreaterThanOrEqual(90);
  });
  it("a sanctions match alone is critical in the fallback", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { output } = await getDirectExecutor("risk-narrative-generate")!({
      check_results: { "sanctions-check": { is_sanctioned: true } }, context: "kyb",
    });
    expect(output.risk_level).toBe("critical");
    expect(output.risk_score).toBe(90);
    expect(output.flags).toEqual([expect.objectContaining({ severity: "critical", source_check: "sanctions-check" })]);
    expect(output.data_sources_consulted).toEqual(["sanctions-check"]);
  });
  it("active companies still pass; unrelated status values are not company lifecycle", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { output } = await getDirectExecutor("risk-narrative-generate")!({
      check_results: { "finnish-company-data": { status: "active" }, "dns-lookup": { status: "NOERROR" } }, context: "kyb",
    });
    expect(output.risk_level).toBe("none");
    expect(output.passed_checks).toHaveLength(2);
  });
});
