/**
 * us-company-data and lithuanian-company-data must not call a company active on
 * evidence that does not say so.
 *
 * US: `status` was "active" for every record with an SEC entity type. SEC keeps
 * "operating" for companies that were merged away or went bankrupt. The filings
 * below are the real form types and dates of each company, read from
 * data.sec.gov on 2026-12-23 and cut to the entries that matter here.
 *
 * Lithuania: `is_active` only looked at the removal date, so a bankrupt company
 * that was still registered got `is_active: true` beside a bankrupt `status`.
 */

import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { STATUSAS_SNAPSHOT } from "./lib/lithuanian-classifiers.js";
import type { CapabilityExecutor } from "./index.js";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const manifest = (slug: string) =>
  parse(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8"));

async function load(slug: string): Promise<CapabilityExecutor> {
  vi.resetModules();
  const { getDirectExecutor } = await import("./index.js");
  await import(`./${slug}.ts`);
  return getDirectExecutor(slug)!;
}

/** The rule-based part of the narrative used by KYB Complete and Invoice Verify; no model key, so no model. */
async function narrative(slug: string, output: Record<string, unknown>, context: string) {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  const exec = await load("risk-narrative-generate");
  return (await exec({ check_results: { [slug]: output }, context })).output as Record<string, any>;
}

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network in tests"); })); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("us-company-data gives no legal status", () => {
  type Filing = [form: string, date: string];
  async function lookup(name: string, filings: Filing[] | null, extra: Record<string, unknown> = {}) {
    const recent = filings && { form: filings.map(([f]) => f), filingDate: filings.map(([, d]) => d) };
    vi.stubGlobal("fetch", vi.fn(async () => json({
      name, cik: "0000000001", entityType: "operating", tickers: [], exchanges: [],
      ...(recent ? { filings: { recent } } : {}), ...extra,
    })));
    return (await (await load("us-company-data"))({ cik: "1" })).output as Record<string, any>;
  }

  const APPLE: Filing[] = [["4", "2026-12-17"], ["25-NSE", "2026-11-09"], ["10-K", "2026-11-03"], ["10-Q", "2026-07-31"], ["25-NSE", "2025-11-14"]];
  const cases: Array<[string, Filing[], string | null, string | null, string | null, string | null]> = [
    ["Twitter, merged away in 2022", [["4", "2022-12-02"], ["15-12G", "2022-11-07"], ["25-NSE", "2022-10-28"], ["10-Q", "2022-07-26"]],
      "10-Q", "2022-07-26", "15-12G", "2022-11-07"],
    ["Bed Bath & Beyond, bankrupt", [["SEC STAFF ACTION", "2023-12-04"], ["15-12G", "2023-09-29"], ["8-K", "2023-09-29"], ["25-NSE", "2023-07-10"], ["10-K", "2023-06-14"]],
      "10-K", "2023-06-14", "15-12G", "2023-09-29"],
    ["Apple, healthy, with a Form 25 for bonds", APPLE, "10-K", "2026-11-03", null, null],
    ["Spirit, reporting again after a Form 15", [["10-K/A", "2026-04-30"], ["10-K", "2026-03-16"], ["15-15D", "2026-03-12"]],
      "10-K", "2026-03-16", null, null],
    ["an amendment after the notice is not a new report", [["10-K/A", "2026-04-30"], ["15-12B", "2026-03-12"], ["10-K", "2026-03-01"]],
      "10-K", "2026-03-01", "15-12B", "2026-03-12"],
    ["a foreign company leaving", [["15F-12B", "2026-05-01"], ["20-F", "2026-04-01"]], "20-F", "2026-04-01", "15F-12B", "2026-05-01"],
    ["a later amendment does not move the end of reporting", [["15-12G/A", "2024-02-01"], ["15-12G", "2023-09-29"], ["10-K", "2023-06-14"]],
      "10-K", "2023-06-14", "15-12G", "2023-09-29"],
    ["order in the file does not matter", [["10-Q", "2020-01-01"], ["10-K", "2026-01-01"], ["15-12G", "2021-01-01"]], "10-K", "2026-01-01", null, null],
  ];
  it.each(cases)("%s", async (name, filings, form, date, noticeForm, noticeDate) => {
    const output = await lookup(name, filings);
    expect(output.status).toBe("unknown");
    expect(output.status_reason).toMatch(/does not record whether a company legally exists/);
    expect(output).toMatchObject({
      latest_periodic_report_form: form, latest_periodic_report_date: date,
      reporting_end_notice_form: noticeForm, reporting_end_notice_date: noticeDate,
    });
  });

  it("a listing is not a legal status either", async () => {
    expect((await lookup("Listed", APPLE, { tickers: ["AAPL"], exchanges: ["Nasdaq"] })).status).toBe("unknown");
  });

  it("answers without the filings block", async () => {
    expect(await lookup("Bare", null)).toMatchObject({
      status: "unknown", latest_periodic_report_date: null, reporting_end_notice_date: null,
    });
  });

  // Nobody checked the legal status, so neither company may read as a pass.
  it.each(["kyb", "invoice_fraud"])("a healthy company in a %s narrative: legal status not checked, low", async (context) => {
    const result = await narrative("us-company-data", await lookup("Apple Inc.", APPLE), context);
    expect(result.flags).toEqual([expect.objectContaining({ severity: "low", finding: expect.stringMatching(/^Legal status not checked: /) })]);
    expect(result.risk_level).toBe("low");
    expect(result.passed_checks).toEqual([]);
    expect(result.summary).toMatch(/legal status was not checked/);
    expect(result.summary).not.toMatch(/passed|No risk indicators/);
  });

  it.each(["kyb", "invoice_fraud"])("a company that ended its SEC reporting in a %s narrative: medium, with the date", async (context) => {
    const result = await narrative("us-company-data", await lookup("Bed Bath & Beyond", cases[1][1]), context);
    expect(result.flags).toEqual([expect.objectContaining({
      severity: "medium", finding: expect.stringMatching(/^Legal status not checked: .*\(Form 15-12G\) on 2023-09-29/),
    })]);
    expect(result.flags[0].finding).not.toMatch(/does not exist|closed|bankrupt company/);
    expect(result.risk_level).toBe("medium");
    expect(result.passed_checks).toEqual([]);
    expect(result.summary).not.toMatch(/passed|No risk indicators/);
  });

  it("the manifest promises exactly that", () => {
    const m = manifest("us-company-data");
    expect(m.output_schema.properties.status.enum).toEqual(["unknown"]);
    expect(m.output_schema.example.status).toBe("unknown");
    expect(m.output_schema.properties.reporting_end_notice_form.description).toMatch(/one class of securities while the company goes on reporting/);
  });
});

describe("lithuanian-company-data: is_active follows status", () => {
  const FORMA_ID = "3ea86c95-ee10-4167-a22b-30d7c1ffa670";
  async function lookup(statusId: string | null, removed: string | null = null) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("formos_statusai")
      ? json({}, 500) // use the bundled labels
      : json({ _data: [{
          _id: "x", ja_kodas: 304151376, ja_pavadinimas: "UAB Pavyzdys", pilnas_adresas: null, reg_data: "2015-12-11",
          isreg_data: removed, forma: { _id: FORMA_ID }, statusas: statusId ? { _id: statusId } : null, stat_data: "2020-01-01",
        }] })));
    return (await (await load("lithuanian-company-data"))({ company_code: "304151376" })).output as Record<string, any>;
  }
  const NOT_ACTIVE = ["Restruktūrizuojamas", "Bankrutuojantis", "Bankrutavęs", "Likviduojamas", "Likviduojamas dėl bankroto", "Likviduotas", "Išregistruotas"];
  const UNSETTLED = ["Inicijuojamas likvidavimas", "Nepersiregistravęs"];
  const expected = (label: string) => (NOT_ACTIVE.includes(label) ? false : UNSETTLED.includes(label) ? null : true);

  it.each(Object.entries(STATUSAS_SNAPSHOT).map(([id, s]) => [s.pavadinimas, s.name, id, expected(s.pavadinimas)] as const))(
    "%s (%s)", async (label, _english, id, active) => {
      const output = await lookup(id);
      expect(output.status).toBe(label);
      expect(output.is_active).toBe(active);
    });

  it("a status the register's own list does not explain is not active", async () => {
    expect(await lookup("00000000-0000-0000-0000-000000000000")).toMatchObject({ status: null, is_active: null });
    expect(await lookup(null)).toMatchObject({ status: null, is_active: null });
  });

  it("a removed company is not active, whatever its last status says", async () => {
    expect(await lookup("5ef6b364-a5ff-47fb-8600-ff859214ef85", "2024-01-01")).toMatchObject({ status: "Išregistruotas", is_active: false });
  });

  it("the narrative rules still flag a bankrupt company", async () => {
    const output = await lookup("57e62cce-e84c-4b3d-a1af-8d84b1b8e3f2");
    const result = await narrative("lithuanian-company-data", output, "kyb");
    expect(result.flags).toEqual([expect.objectContaining({ severity: "high", finding: expect.stringContaining("bankrupt") })]);
    expect(output.is_active).toBe(false);
  });

  it("the manifest allows null", () => {
    expect(manifest("lithuanian-company-data").output_schema.properties.is_active.type).toEqual(["boolean", "null"]);
  });
});
