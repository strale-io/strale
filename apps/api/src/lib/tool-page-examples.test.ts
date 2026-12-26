import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { getExecutor } from "../capabilities/index.js";
import "../capabilities/aml-risk-score.js";

// The API CI job does not install Astro. Load this dependency-free content
// module without resolving the website's Astro-based tsconfig.
const source = readFileSync(new URL("../../../web/src/content/tool-pages.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const content = { exports: {} as { toolPages: Record<string, { example: { input: Record<string, unknown>; output: Record<string, unknown> } }> } };
runInNewContext(compiled.outputText, content);
const { toolPages } = content.exports;

vi.mock("./metered-vendor-fetch.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("./metered-vendor-fetch.js")>()), meteredVendorFetch: vi.fn(async () => new Response(JSON.stringify({ found_records: [] }), { status: 200 })) }));
import "../capabilities/sanctions-check.js";
import "../capabilities/belgian-company-data.js";
import { resetTickerCacheForTests } from "../capabilities/sec-edgar-filings.js";
import "../capabilities/vat-validate.js";
import "../capabilities/singapore-company-data.js";
import "../capabilities/http-to-curl.js";
vi.mock("./robots-txt.js", () => ({ assertRobotsAllowed: vi.fn(async () => {}) }));
const { measureMock } = vi.hoisted(() => ({ measureMock: vi.fn() }));
vi.mock("../capabilities/lib/lighthouse/engine.js", () => ({ measureWithLighthouse: measureMock }));
vi.mock("./url-validator.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("./url-validator.js")>()), validateUrl: vi.fn(async () => {}) }));
vi.mock("../capabilities/lib/web-provider.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../capabilities/lib/web-provider.js")>()), assertPlainPreflightAllowed: vi.fn(async () => {}) }));
import "../capabilities/page-speed-test.js";
import "../capabilities/latvian-company-data.js";
import "../capabilities/protocol-fees-lookup.js";

it("the Latvian example uses an exact register lookup and distinguishes missing officers from failed retrieval", async () => {
  // What data.gov.lv answered for this company on 2026-12-23: its row, nothing in
  // the insolvency, liquidation and suspension datasets, and their sizes, asked for separately.
  // It lists two board members; the names here are made up.
  const record = { regcode: 40003245752, name: "Air Baltic Corporation AS", type: "AS", type_text: "Akciju sabiedrība", registered: "1995-02-08T00:00:00", terminated: null, closed: " " };
  const board = ["Piemērs Jānis", "Piemēra Anna"].map((name) => ({ at_legal_entity_registration_number: 40003245752, name, position: "BOARD_MEMBER", governing_body: "EXECUTIVE_BOARD", entity_type: "NATURAL_PERSON" }));
  const answer = (url: unknown) => {
    const params = new URL(String(url)).searchParams;
    const records = params.get("resource_id") === "25e80bf3-f107-4ab4-89ef-251b5b9374e9" ? [record] : params.get("resource_id")!.startsWith("e665114a") ? board : [];
    const sizes: Record<string, number> = { "8065ad80": 18101, "59e7ec49": 9623, "1a077ff6": 10659, "e665114a": 283770 };
    const datasetSize = params.get("limit") === "0" ? sizes[params.get("resource_id")!.slice(0, 8)] : undefined;
    return new Response(JSON.stringify({ success: true, result: { records, total: datasetSize ?? records.length } }));
  };
  const fetcher = vi.fn(async (url: unknown) => answer(url));
  vi.stubGlobal("fetch", fetcher);
  try {
    const example = toolPages["latvian-company-data"]!.example;
    const result = await getExecutor("latvian-company-data")!(example.input);
    expect(JSON.parse(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get("filters")!)).toEqual({ regcode: "40003245752" });
    expect(result.output).toMatchObject(example.output);
    expect(result.output).toMatchObject({ vat_number: "LV40003245752", total_legal_representatives: 2, tier_2_available: true });
    expect(result.output.legal_representatives).toHaveLength(2);
    fetcher.mockImplementation(async (url: unknown) => String(url).includes("e665114a") ? new Response("unavailable", { status: 503 }) : answer(url));
    const partial = await getExecutor("latvian-company-data")!(example.input);
    // Without the officers an administrator or liquidator is not ruled out, so the status is not settled.
    expect(partial.output).toMatchObject({ ...example.output, status: "unknown", registration_status: "Reģistrēts" });
    expect(partial.output).toMatchObject({ legal_representatives: null, total_legal_representatives: null, tier_2_available: false });
    expect(partial.output.tier_2_available_reason).toContain("query failed");
  } finally { vi.unstubAllGlobals(); }
});

it("the Latvian guide name search picks a source record without a termination date", async () => {
  const guide = readFileSync(new URL("../../../web/src/data/guides/latvian-company-lookup-api.md", import.meta.url), "utf8");
  const input = JSON.parse(guide.match(/`(\{"company_name":[^`]+\})`/)![1]!);
  const fetcher = vi.fn(async (url: unknown) => new Response(JSON.stringify({ success: true, result: {
    records: String(url).includes("e665114a") ? [] : [{ regcode: "00000000001", name: "Synthetic closed company", terminated: "2020-01-01" }, { regcode: "00000000002", name: "Synthetic active company", terminated: null }], total: 0,
  } })));
  vi.stubGlobal("fetch", fetcher);
  try {
    const result = await getExecutor("latvian-company-data")!(input);
    const request = new URL(String(fetcher.mock.calls[0]![0]));
    expect(request.searchParams.get("q")).toBe("Air Baltic");
    expect(request.searchParams.get("limit")).toBe("10");
    expect(request.searchParams.has("filters")).toBe(false);
    expect(result.output.reg_number).toBe("00000000002");
  } finally { vi.unstubAllGlobals(); }
});

it("the protocol fees example preserves USD totals and optional revenue without inventing breakdowns", async () => {
  const data = { name: "Uniswap", defillamaId: "parent#uniswap", total24h: 1564082, total7d: 13435356, total30d: 76015351, totalDataChartBreakdown: ["not exposed"] };
  let revenue: number | null = 183026;
  const fetcher = vi.fn(async (url: unknown) => String(url).includes("dataType=dailyRevenue") ? revenue === null ? new Response("Fees for uniswap not found", { status: 400 }) : new Response(JSON.stringify({ total24h: revenue })) : new Response(JSON.stringify(data)));
  vi.stubGlobal("fetch", fetcher);
  try {
    // Inline: the website page is withdrawn while the tool is paused (block 0189).
    const example = {
      input: { protocol: "uniswap" },
      output: { protocol: "Uniswap", slug: "parent#uniswap", fees_24h_usd: 1564082, fees_7d_usd: 13435356, fees_30d_usd: 76015351, revenue_24h_usd: 183026 },
    };
    const result = await getExecutor("protocol-fees-lookup")!(example.input);
    const totalsOnly = "&excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true";
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([`https://api.llama.fi/summary/fees/uniswap?dataType=dailyFees${totalsOnly}`, `https://api.llama.fi/summary/fees/uniswap?dataType=dailyRevenue${totalsOnly}`]);
    expect(result.output).toMatchObject(example.output);
    expect(result.output).not.toHaveProperty("totalDataChartBreakdown");
    expect(result.output.fees_all_time_usd).toBeNull();
    revenue = 0;
    const zero = await getExecutor("protocol-fees-lookup")!(example.input);
    expect(zero.output.revenue_24h_usd).toBe(0);
    expect(zero.output.revenue_7d_usd).toBeNull();
    revenue = null;
    const untracked = await getExecutor("protocol-fees-lookup")!(example.input);
    expect(untracked.output.revenue_24h_usd).toBeNull();
    fetcher.mockResolvedValueOnce(new Response("Fees for unknown-protocol not found", { status: 400 }));
    await expect(getExecutor("protocol-fees-lookup")!({ protocol: "unknown-protocol" })).rejects.toThrow("not found");
  } finally { vi.unstubAllGlobals(); }
});

it("the Singapore example maps the source record and does not promise missing details", async () => {
  const records = [{ uen: "197200078R", entity_name: "SINGAPORE AIRLINES LIMITED", entity_type_desc: "Local Company", uen_status_desc: "Registered", reg_street_name: "AIRLINE ROAD", reg_postal_code: "819829" }];
  const fetcher = vi.fn(async (_url: unknown) => new Response(JSON.stringify({ success: true, result: { records } })));
  vi.stubGlobal("fetch", fetcher);
  try {
    const example = toolPages["singapore-company-data"]!.example;
    const result = await getExecutor("singapore-company-data")!(example.input);
    const request = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(JSON.parse(request.searchParams.get("filters")!)).toEqual({ uen: "197200078R" });
    expect(result.output).toMatchObject(example.output);
    expect(result.output.company_name).toBe("SINGAPORE AIRLINES LIMITED");
    expect(result.output).not.toHaveProperty("vat_number");
    expect(result.output.uen_issue_date).toBeNull();
    records[0]!.reg_street_name = ""; records[0]!.reg_postal_code = "";
    const missing = await getExecutor("singapore-company-data")!(example.input);
    expect(missing.output.registered_address).toBeNull();
  } finally { vi.unstubAllGlobals(); }
});

it("the page-speed illustration matches lab-score mapping and units from the executor", async () => {
  const audits: Record<string, { numericValue: number; metricSavings: object }> = {
    "largest-contentful-paint": { numericValue: 2400, metricSavings: {} }, "first-contentful-paint": { numericValue: 1400, metricSavings: {} },
    "cumulative-layout-shift": { numericValue: 0.04, metricSavings: {} }, "total-blocking-time": { numericValue: 180, metricSavings: {} },
    "server-response-time": { numericValue: 200, metricSavings: {} }, "speed-index": { numericValue: 2100, metricSavings: {} },
  };
  measureMock.mockImplementation(async () => ({ lighthouseVersion: "13.9.1", chromeVersion: "121", score: 0.82, runtimeErrorCode: null, finalUrl: "https://web.dev/", warnings: [], audits }));
  vi.stubEnv("BROWSERLESS_URL", "http://browser.test:3000");
  vi.stubEnv("BROWSERLESS_API_KEY", "test");
  try {
    const example = toolPages["page-speed-test"]!.example;
    const result = await getExecutor("page-speed-test")!(example.input);
    expect(measureMock.mock.calls[0]?.[0]).toMatchObject({ url: example.input.url, strategy: "mobile" });
    expect(result.output).toMatchObject(example.output);
    expect(result.output).not.toHaveProperty("loadingExperience");
    delete audits["largest-contentful-paint"];
    const missing = await getExecutor("page-speed-test")!(example.input);
    expect((missing.output.metrics as Record<string, unknown>).lcp_ms).toBeNull();
  } finally { vi.unstubAllEnvs(); }
});

it("the documented Singapore name example uses name search, also for a name with a nine-letter word", async () => {
  const guide = readFileSync(new URL("../../../web/src/data/guides/singapore-company-lookup-api.md", import.meta.url), "utf8");
  const nameInput = JSON.parse(guide.match(/`(\{"company_name":[^`]+\})`/)![1]!);
  const fetcher = vi.fn(async (_url: unknown) => new Response(JSON.stringify({ success: true, result: { records: [
    { uen: "000000001A", entity_name: "UNRELATED BANK", uen_status_desc: "Registered" },
    { uen: "000000002B", entity_name: "DBS BANK OLD", uen_status_desc: "Deregistered" },
    { uen: "196800306E", entity_name: "DBS BANK LTD.", uen_status_desc: "Registered" },
  ] } })));
  vi.stubGlobal("fetch", fetcher);
  try {
    const result = await getExecutor("singapore-company-data")!(nameInput);
    const request = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(JSON.parse(request.searchParams.get("q")!)).toEqual({ entity_name: "dbs bank" });
    expect(request.searchParams.has("filters")).toBe(false);
    expect(result.output.uen).toBe("196800306E");
    await expect(getExecutor("singapore-company-data")!({ company_name: "SINGAPORE AIRLINES LIMITED" })).rejects.toThrow("No confident Singapore registry match");
    expect(JSON.parse(new URL(String(fetcher.mock.calls[1]?.[0])).searchParams.get("q")!)).toEqual({ entity_name: "singapore airlines" });
    expect(guide).toContain("looked up as a UEN when all of it is one");
  } finally { vi.unstubAllGlobals(); }
});

it("the HTTP example generates equivalent bodyless GET requests without contacting the target", async () => {
  const network = vi.fn(); vi.stubGlobal("fetch", network);
  try {
    const example = toolPages["http-to-curl"]!.example;
    const result = await getExecutor("http-to-curl")!(structuredClone(example.input));
    expect(network).not.toHaveBeenCalled();
    expect(result.output).toMatchObject(example.output);
    expect(String(result.output.curl_command)).not.toMatch(/ -d |--data|-X POST/);
    const fetchStub = vi.fn(async () => ({}));
    const axiosGet = vi.fn(async () => ({}));
    await runInNewContext(`(async () => { ${result.output.equivalent_fetch} })()`, { fetch: fetchStub });
    await runInNewContext(`(async () => { ${result.output.equivalent_axios} })()`, { axios: { get: axiosGet } });
    for (const generated of [fetchStub, axiosGet]) {
      expect(generated).toHaveBeenCalledWith(example.input.url, { headers: { Accept: "application/json" } });
    }
  } finally { vi.unstubAllGlobals(); }
});

it("the Belgian example preserves the enterprise number and derives the displayed VAT number", async () => {
  vi.stubEnv("CBEAPI_KEY", "unit-test-placeholder");
  const fetcher = vi.fn(async (_url: unknown) => new Response(JSON.stringify({ data: {
    cbe_number: "0417497106", denomination: "ANHEUSER-BUSCH INBEV",
  } }), { status: 200 }));
  vi.stubGlobal("fetch", fetcher);
  try {
    const example = toolPages["belgian-company-data"]!.example;
    const result = await getExecutor("belgian-company-data")!(example.input);
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://cbeapi.be/api/v1/company/0417497106");
    expect(result.output).toMatchObject(example.output);
  } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
});

it("the SEC example filters for the requested form and builds the documented filing link", async () => {
  resetTickerCacheForTests();
  const fetcher = vi.fn(async (url: unknown) => new Response(JSON.stringify(
    String(url).endsWith("company_tickers.json") ? { "0": { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." } } : {
      name: "Apple Inc.", tickers: ["AAPL"], filings: { recent: {
        accessionNumber: ["0000320193-26-000001", "0000320193-25-000079"],
        form: ["10-Q", "10-K"], filingDate: ["2026-02-01", "2025-10-31"],
        reportDate: ["2025-12-31", "2025-09-27"], primaryDocument: ["quarter.htm", "aapl-20250927.htm"],
      } },
    }), { status: 200 }));
  vi.stubGlobal("fetch", fetcher);
  try {
    const example = toolPages["sec-edgar-filings"]!.example;
    const result = await getExecutor("sec-edgar-filings")!(example.input);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://www.sec.gov/files/company_tickers.json", "https://data.sec.gov/submissions/CIK0000320193.json",
    ]);
    expect(result.output).toMatchObject(example.output);
  } finally { vi.unstubAllGlobals(); resetTickerCacheForTests(); }
});

it("the VAT example agrees with the VIES adapter and missing details are empty strings", async () => {
  const fetcher = vi.fn(async (_url: unknown, options?: RequestInit) => {
    const swedish = String(options?.body).includes("<urn:countryCode>SE</urn:countryCode>");
    return new Response(`<checkVatResponse><valid>true</valid><name>${swedish ? "Spotify AB" : "---"}</name><address>${swedish ? "REGERINGSGATAN 19\n111 53 STOCKHOLM" : "---"}</address><requestDate>2026-11-10</requestDate></checkVatResponse>`, { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  try {
    const example = toolPages["vat-validate"]!.example;
    const result = await getExecutor("vat-validate")!(example.input);
    expect(result.output).toMatchObject(example.output);
    expect(String(fetcher.mock.calls[0]?.[1]?.body)).toContain("<urn:vatNumber>556703748501</urn:vatNumber>");
    const missing = await getExecutor("vat-validate")!({ vat_number: "DE811128135" });
    expect(missing.output).toMatchObject({ valid: true, vat_number: "DE811128135", company_name: "", company_address: "" });
  } finally { vi.unstubAllGlobals(); }
});

it("the AML landing-page example is computed by the real scoring rules", async () => {
  const example = toolPages["aml-risk-score"]!.example;
  const result = await getExecutor("aml-risk-score")!(example.input);
  expect(result.output).toMatchObject(example.output);
});

it("the labelled sanctions illustration matches the executor's no-match response", async () => {
  vi.stubEnv("DILISENSE_API_KEY", "unit-test-placeholder");
  try {
    const example = toolPages["sanctions-check"]!.example;
    const result = await getExecutor("sanctions-check")!(example.input);
    expect(result.output).toMatchObject(example.output);
  } finally { vi.unstubAllEnvs(); }
});
