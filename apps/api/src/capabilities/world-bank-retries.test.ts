/**
 * country-trade-data and country-economic-indicators when the World Bank
 * hangs, fails or has no figure. `fetch` goes to a local server, so real
 * connections and bodies are cut off; AbortSignal.timeout runs 20 times
 * faster. The server answers from the recording in
 * __fixtures__/country-trade-data.live.json.
 */
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { setCostDeadline, withCallCost } from "../lib/call-cost.js";
import { isCapabilityRefusal, refusalDetails } from "../lib/capability-refusal.js";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { executeWithTransientRetry } from "../lib/retry.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import "./country-trade-data.js";
import "./country-economic-indicators.js";

type Row = { indicator: { id: string }; country: { id: string }; countryiso3code: string; date: string; value: number | null };
type Behaviour = "answer" | "hang" | "body hangs" | "connection drops" | number;
type Meta = Record<string, unknown>;
const live = JSON.parse(readFileSync(new URL("./__fixtures__/country-trade-data.live.json", import.meta.url), "utf8")) as {
  answers: Record<string, { body: [Meta, Row[] | null] }>;
};

let server: Server;
let asked: string[];
let limits: number[];
/** Requests the tool closed before the server had answered them. */
let cutOff: number;
/** What the server does with each request, in order; the last one repeats. */
let plan: Behaviour[];
let rowsToServe: (row: Row) => boolean;
/** What to send with a 200 for this URL, when not `answer(url)`. */
let altered: (url: URL, normal: [Meta, Row[]]) => unknown;

/** The recorded rows this URL asks for; the indicators tool's (another series, no recording) get one figure for Sweden. */
function answer(url: URL): [Meta, Row[]] {
  const [, , , country, , ids] = url.pathname.split("/");
  const date = url.searchParams.get("date");
  if (!date) return [{ page: 1, pages: 1 }, [{ indicator: { id: ids }, country: { id: "SE" }, countryiso3code: "SWE", date: "2025", value: 42 }]];
  const [from, to = from] = date.split(":").map(Number);
  const [meta, rows] = live.answers[country].body;
  return [meta, rows && rows.filter((r) => ids.includes(r.indicator.id) && Number(r.date) >= from && Number(r.date) <= to && rowsToServe(r))] as [Meta, Row[]];
}

function respond(res: ServerResponse, url: URL, how: Behaviour): void {
  if (how === "hang") return;
  if (how === "connection drops") return void res.destroy();
  if (typeof how === "number") return void res.writeHead(how).end("no");
  res.writeHead(200, { "content-type": "application/json" });
  if (how === "body hangs") return void res.write('[{"page":1},');
  res.end(JSON.stringify(altered(url, answer(url))));
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url!, "http://local");
    asked.push(`${url.pathname}${url.search}`);
    res.on("close", () => { if (!res.writableFinished) cutOff++; });
    respond(res, url, plan[Math.min(asked.length, plan.length) - 1]);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const realFetch = globalThis.fetch;
const realTimeout = AbortSignal.timeout.bind(AbortSignal);
beforeEach(() => {
  asked = [];
  limits = [];
  cutOff = 0;
  plan = ["answer"];
  rowsToServe = () => true;
  altered = (_url, normal) => normal;
  const { port } = server.address() as AddressInfo;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => realFetch(url.replace("https://api.worldbank.org", `http://127.0.0.1:${port}`), init));
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    limits.push(ms);
    return realTimeout(Math.ceil(ms / 20));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const run = async (slug: string, input: Record<string, unknown>) => (await getDirectExecutor(slug)!(input)).output as Record<string, any>;
const failure = (promise: Promise<unknown>) =>
  promise.then((out) => { throw new Error(`expected a throw, got ${JSON.stringify(out)}`); }, (err: unknown) => err as Error & { code?: string });
/** Uncharged, the provider's fault, and never worded or filed as "no data". */
function expectOutage(err: Error) {
  expect(outcomeFromError(err)).toMatchObject({ billable: false, failure_class: "provider_unavailable", fault: "provider", counts_against_capability: true });
  expect(isCapabilityRefusal(err)).toBe(false);
  expect(err.message).not.toMatch(/no trade data|no World Bank data/i);
}

const TOOLS: [string, Record<string, unknown>, Record<string, unknown>][] = [
  ["country-trade-data", { country_code: "SE", year: 2025 }, { totals_year: 2025, total_exports_usd: 356601256935, total_imports_usd: 339447907168 }],
  ["country-economic-indicators", { country_code: "SE", indicators: ["gdp_usd"] }, { indicators: { gdp_usd: { value: 42, year: "2025" } } }],
];

describe.each(TOOLS)("%s when the World Bank hangs or fails", (slug, input, expected) => {
  it.each<[string, Behaviour[]]>([
    ["a hang", ["hang", "answer"]],
    ["a body that never ends", ["body hangs", "answer"]],
    ["a 5xx", [503, "answer"]],
    ["a dropped connection", ["connection drops", "answer"]],
    ["a hang and a 5xx", ["hang", 502, "answer"]],
  ])("answers on another try after %s", async (_label, behaviour) => {
    plan = behaviour;
    expect(await run(slug, input)).toMatchObject(expected);
    expect(asked).toHaveLength(behaviour.length);
    expect(new Set(asked).size).toBe(1);
  });

  it.each<[string, Behaviour]>([["hangs", "hang"], ["never ends the body", "body hangs"], ["answers 503", 503]])(
    "gives up after three tries when every one %s, inside 10 seconds",
    async (_label, how) => {
      plan = [how];
      expectOutage(await failure(run(slug, input)));
      expect(asked).toHaveLength(3);
      expect(Math.max(...limits)).toBeLessThanOrEqual(4_000);
      expect(limits.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(10_000);
    },
  );

  // Not 407: Node's fetch reports one as a dropped connection.
  it.each([401, 403, 429])("asks once after HTTP %d, the rail's own retry included", async (status) => {
    plan = [status];
    const err = await failure(executeWithTransientRetry(getDirectExecutor(slug)!, input, { slug, capabilityType: "stable_api" }));
    expectOutage(err);
    expect(err.message).toContain(`HTTP ${status}`);
    expect(asked).toHaveLength(1);
  });

  it("stops at a block met on a second try", async () => {
    plan = ["hang", 429, "answer"];
    expect((await failure(run(slug, input))).message).toContain("HTTP 429");
    expect(asked).toHaveLength(2);
  });

  it("keeps to the time the caller has left", async () => {
    plan = ["hang"];
    const err = await failure(withCallCost(async () => {
      setCostDeadline(700);
      return run(slug, input);
    }, 1));
    expectOutage(err);
    expect(asked).toHaveLength(1);
    expect(limits[0]).toBeLessThanOrEqual(700);
  });
});

const REJECTED = [{ message: [{ id: "175", key: "Invalid format", value: "The indicator was not found." }] }];
const UNKNOWN_VALUE = [{ message: [{ id: "120", key: "Invalid value", value: "The provided parameter value is not valid" }] }];
type Alter = (normal: [Meta, Row[]]) => unknown;
const eachRow = (change: (row: Row, i: number) => object): Alter => ([meta, rows]) => [meta, rows.map((row, i) => ({ ...row, ...change(row, i) }))];
/** Answers with status 200 that are not an answer to the request. */
const BAD_ANSWERS: [string, Alter][] = [
  ["{}", () => ({})],
  ["null", () => null],
  ["a rejection that is not 'Invalid value'", () => REJECTED],
  ["another country's rows", eachRow(() => ({ country: { id: "NO" } }))],
  ["another indicator's rows", eachRow(() => ({ indicator: { id: "SP.POP.0014.TO" } }))],
  ["a figure written as text", eachRow(() => ({ value: "42" }))],
  ["a row without a value", eachRow(() => ({ value: undefined }))],
];

describe.each(TOOLS)("%s and an answer with status 200 that is not one", (slug, input) => {
  it.each(BAD_ANSWERS)("fails as the World Bank's fault on %s", async (_label, alter) => {
    altered = (_url, normal) => alter(normal);
    expectOutage(await failure(run(slug, input)));
    expect(asked).toHaveLength(1);
  });

  it("fails as the World Bank's fault on an answer over the size limit", async () => {
    altered = (_url, [meta, rows]) => [{ ...meta, padding: "x".repeat(4 * 1024 * 1024) }, rows];
    const err = await failure(run(slug, input));
    expectOutage(err);
    expect(err.code).toBe("too_large");
    expect(asked).toHaveLength(1);
  });
});

describe.each(TOOLS)("%s and a code for several countries", (slug, input) => {
  it.each(["all", "ALL", "All", "SE;NO", "SE;", "a;b", "SE,NO", ".."])("refuses '%s' as the caller's input, before asking", async (country_code) => {
    const err = await failure(run(slug, { ...input, country_code }));
    expect(outcomeFromError(err)).toMatchObject({ billable: false, failure_class: "capability_refused", fault: "caller", counts_against_capability: false });
    expect(isUserInputError(err.message)).toBe(true);
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    expect(refusalDetails(err)).toMatchObject({ field: "country_code", retryable: false, fix: expect.stringMatching(/^Send 'country_code' /) });
    expect(asked).toHaveLength(0);
  });
});

describe("country-economic-indicators with several indicators", () => {
  const isGdp = (url: URL) => url.pathname.includes("NY.GDP.MKTP.CD");

  it.each(BAD_ANSWERS)("says the source failed for the one it answered with %s, and gives the others", async (_label, alter) => {
    altered = (url, normal) => (isGdp(url) ? alter(normal) : normal);
    const { indicators } = await run("country-economic-indicators", { country_code: "SE", indicators: ["gdp_usd", "population"] });
    expect(indicators).toEqual({
      gdp_usd: { value: null, year: null, unavailable_reason: expect.stringContaining("World Bank API failed") },
      population: { value: 42, year: "2025" },
    });
    expect(indicators.gdp_usd.unavailable_reason).not.toMatch(/no data|no observation/i);
  });

  it("does not blame the country code when one answer could not be read and the other had no figure", async () => {
    altered = (url) => (isGdp(url) ? UNKNOWN_VALUE : {});
    expectOutage(await failure(run("country-economic-indicators", { country_code: "SE", indicators: ["gdp_usd", "population"] })));
  });

  it("still blames the country code when every answer says it is unknown", async () => {
    altered = () => UNKNOWN_VALUE;
    expect((await failure(run("country-economic-indicators", { country_code: "SE" }))).message).toMatch(/Verify the ISO country code/);
  });

  it.each([["SWE", true], ["", true], ["NOR", false]])("for SWE, takes rows with the alpha-3 code '%s': %s", async (countryiso3code, taken) => {
    altered = (_url, normal) => eachRow(() => ({ countryiso3code }))(normal);
    const call = run("country-economic-indicators", { country_code: "swe", indicators: ["gdp_usd"] });
    if (taken) expect((await call).indicators.gdp_usd.value).toBe(42);
    else expectOutage(await failure(call));
  });

  it("asks once per indicator, however often it is named, in the caller's order", async () => {
    const out = await run("country-economic-indicators", { country_code: "SE", indicators: ["population", ...Array(200).fill("gdp_usd"), "population"] });
    expect(asked).toHaveLength(2);
    expect(Object.keys(out.indicators)).toEqual(["population", "gdp_usd"]);
  });

  it("refuses a key that every object has, before asking", async () => {
    expect((await failure(run("country-economic-indicators", { country_code: "SE", indicators: ["constructor"] }))).message).toMatch(/^Unknown indicator key/);
    expect(asked).toHaveLength(0);
  });

  it("closes the requests still open when one fails", async () => {
    // No time limit in this test, so only the failure can close them.
    vi.mocked(AbortSignal.timeout).mockImplementation(() => new AbortController().signal);
    plan = ["hang", "hang", "hang", "hang", 403];
    expectOutage(await failure(run("country-economic-indicators", { country_code: "SE" })));
    await expect.poll(() => cutOff).toBe(4);
  });

  it("repeats only the one that hung", async () => {
    plan = ["answer", "hang", "answer"];
    const out = await run("country-economic-indicators", { country_code: "SE" });
    expect(Object.values(out.indicators as Record<string, { value: number }>).map((i) => i.value)).toEqual([42, 42, 42, 42, 42]);
    expect(asked).toHaveLength(6);
  });

  it("stops the others once one has failed", async () => {
    plan = [403, "hang"];
    expectOutage(await failure(run("country-economic-indicators", { country_code: "SE" })));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(asked).toHaveLength(5);
  });
});

describe("country-trade-data asks once and reads what is missing", () => {
  it("gets both totals and the five earlier years in one request", async () => {
    await run("country-trade-data", { country_code: "SE", year: 2025 });
    expect(asked).toEqual(["/v2/country/SE/indicator/NE.EXP.GNFS.CD;NE.IMP.GNFS.CD?source=2&date=2020:2025&format=json"]);
  });

  it("uses the newest year with both totals when the asked year has no rows", async () => {
    expect(await run("country-trade-data", { country_code: "ZW", year: 2026 })).toMatchObject({
      year: 2026, totals_year: 2025, total_exports_usd: 9232545228, total_imports_usd: 9698160331, trade_balance_usd: -465615103,
      note: expect.stringContaining("no totals for 2026, so they are for 2025"),
    });
    expect(asked).toHaveLength(1);
  });

  it.each<[string, Meta]>([["a second page", { pages: 2 }], ["no page count", { pages: undefined }]])(
    "fails as the World Bank's fault on an answer with %s",
    async (_label, change) => {
      altered = (_url, [meta, rows]) => [{ ...meta, ...change }, rows];
      expectOutage(await failure(run("country-trade-data", { country_code: "SE", year: 2025 })));
    },
  );

  it("still uses the fifth year back", async () => {
    rowsToServe = (row) => row.date === "2020";
    const [exports, imports] = ["NE.EXP.GNFS.CD", "NE.IMP.GNFS.CD"].map((id) =>
      Math.round(live.answers.SE.body[1]!.find((row) => row.indicator.id === id && row.date === "2020")!.value!));
    expect(await run("country-trade-data", { country_code: "SE", year: 2025 })).toMatchObject({
      totals_year: 2020, total_exports_usd: exports, total_imports_usd: imports,
    });
  });

  it.each<[string, Partial<Row> | { indicator: { id: string } }]>([
    ["another indicator", { indicator: { id: "SP.POP.TOTL" } }],
    ["another country", { country: { id: "NO" } }],
    ["a figure written as text", { value: "42" as unknown as number }],
  ])("fails as the World Bank's fault when one row among good ones has %s", async (_label, change) => {
    altered = (_url, normal) => eachRow((_row, i) => (i === 1 ? change : {}))(normal);
    expectOutage(await failure(run("country-trade-data", { country_code: "SE", year: 2025 })));
  });

  it("returns one total beside a null when the other indicator has no rows", async () => {
    rowsToServe = (row) => row.indicator.id === "NE.EXP.GNFS.CD";
    expect(await run("country-trade-data", { country_code: "ZW", year: 2025 })).toMatchObject({
      totals_year: 2025, total_exports_usd: 9232545228, total_imports_usd: null, trade_balance_usd: null,
      note: expect.stringContaining("does not have both totals"),
    });
  });

  it.each([["KP", "empty figures"], ["XX", "no rows"]])("refuses %s (%s), uncharged and not as the tool failing", async (country_code) => {
    const err = await failure(run("country-trade-data", { country_code, year: 2023 }));
    expect(outcomeFromError(err)).toMatchObject({ billable: false, failure_class: "capability_refused", fault: "caller", counts_against_capability: false });
    // The rails that keep only the text must read it the same way.
    expect(isUserInputError(err.message)).toBe(true);
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    expect(refusalDetails(err)).toMatchObject({ field: "country_code", retryable: false, fix: expect.stringMatching(/^Send 'country_code' .*'year'/) });
    expect(asked).toHaveLength(1);
  });
});
