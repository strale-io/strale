/**
 * official-economic-indicators against saved live replies (no network).
 *
 * Expected values are the ones in the publishers' own releases, read by hand on
 * 2026-12-23: ONS bulletins of 15, 16 and 22 December 2026, the Canadian agency's
 * daily releases of 30 November, 4 and 14 December 2026, the Bank of Canada's
 * July 2024 rate cut, and the Treasury's own debt feed.
 */
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import saved from "./__fixtures__/official-economic-indicators.live.json" with { type: "json" };
import { getExecutor } from "./index.js";
import { SERIES, clearSourcePauses, readRequest } from "./official-economic-indicators.js";
import { isCapabilityRefusal, refusalDetails } from "../lib/capability-refusal.js";
import { getKnownAnswerFixtures, type Manifest } from "../lib/capability-manifest-types.js";
import { runKnownAnswerCheck } from "../lib/known-answer-checks.js";
import { validateCapabilityStructure, validateManifest } from "../lib/onboarding-gates.js";
import { createKeywordIndex, type SearchItem } from "../lib/search/keyword.js";
import catalogue from "../lib/search/__fixtures__/catalog-2026-10-26.json" with { type: "json" };
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

const SLUG = "official-economic-indicators";
const replies = saved as Record<string, any>;
const manifestText = readFileSync(new URL(`../../../../manifests/${SLUG}.yaml`, import.meta.url), "utf8");
const manifest = yaml.load(manifestText) as Manifest & Record<string, any>;

/** The agency whose licence bars its name from anything about our product. */
const BARRED_NAME = /statistics canada|statcan|statistique canada/i;

let calls: { url: URL; init: RequestInit }[] = [];
let override: ((url: URL) => Response | Error | undefined) | null = null;

/** Answers as each source does: the two that take a date range return only that range. */
function answer(url: URL): unknown {
  const q = url.searchParams;
  if (url.hostname === "api.beta.ons.gov.uk") return replies[`ons ${q.get("uri")!.split("/").slice(-2).join("/")}`];
  if (url.hostname === "www150.statcan.gc.ca") {
    const reply = structuredClone(replies[`vector ${q.get("vectorIds")!.replace(/"/g, "")}`]);
    reply[0].object.vectorDataPoint = reply[0].object.vectorDataPoint.filter(
      (p: any) => p.refPer >= q.get("startRefPeriod")! && p.refPer <= q.get("endReferencePeriod")!,
    );
    return reply;
  }
  if (url.hostname === "www.bankofcanada.ca") {
    const reply = structuredClone(replies[`valet ${q.get("end_date")}`]);
    reply.observations = reply.observations.filter((o: any) => o.d >= q.get("start_date")!);
    return reply;
  }
  if (url.hostname === "api.fiscaldata.treasury.gov") {
    const latest = q.get("filter")!.match(/record_date:lte:(\S+)$/)![1]!;
    // The tool's own known answer: the debt on the last day of 2024.
    const rows = latest === "2024-12-31"
      ? [{ record_date: "2024-12-31", tot_pub_debt_out_amt: "36218605311689.91" }]
      : replies[`fiscal ${url.pathname.split("/").pop()}`].data;
    return { data: rows.slice(0, Number(q.get("page[size]"))) };
  }
  throw new Error(`unexpected request: ${url}`);
}

beforeEach(() => {
  calls = [];
  override = null;
  clearSourcePauses();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T12:00:00Z") });
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, init });
    const other = override?.(url);
    if (other instanceof Error) throw other;
    return other ?? Response.json(answer(url));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const run = async (input: Record<string, unknown>) => (await getExecutor(SLUG)!(input)) as { output: any; provenance: any };
const failure = (input: Record<string, unknown>) => run(input).then(() => { throw new Error("it answered"); }, (e: Error) => e);

/** Every series, with the two newest figures the publisher released. */
const RELEASED: [string, string, [string, number], [string, number], string | null][] = [
  ["GB", "inflation", ["2026-11", 3.6], ["2026-10", 3.6], "2026-12-16"],
  ["GB", "unemployment", ["2026-08/2026-10", 4.7], ["2026-07/2026-09", 4.6], "2026-12-15"],
  ["GB", "gdp_growth", ["2026-Q3", 0.6], ["2026-Q2", 0.5], "2026-12-22"],
  ["GB", "public_debt", ["2026-11", 95.8], ["2026-10", 95.4], "2026-12-22"],
  ["CA", "inflation", ["2026-11", 2.4], ["2026-10", 3.1], "2026-12-14"],
  ["CA", "unemployment", ["2026-11", 6.4], ["2026-10", 6.7], "2026-12-04"],
  ["CA", "gdp_growth", ["2026-Q3", 0.5], ["2026-Q2", 1.0], "2026-11-30"],
  ["CA", "policy_rate", ["2026-12-22", 2.75], ["2026-12-21", 2.75], null],
  ["US", "public_debt", ["2026-12-21", 40866811799353.39], ["2026-12-18", 40858694366824.34], null],
  ["US", "average_debt_interest_rate", ["2026-11", 3.625], ["2026-10", 3.57], null],
];

describe("published figures", () => {
  it.each(RELEASED)("[success] %s %s matches the publisher's release", async (country, indicator, newest, before, released) => {
    const { output } = await run({ country, indicator, periods: 2 });
    expect([output.period, output.value]).toEqual(newest);
    expect(output.observations.map((o: any) => [o.period, o.value])).toEqual([newest, before]);
    expect(output.released_on).toBe(released);
    expect(output.older_than_expected).toBe(false);
  });

  it("[success] covers every series the tool offers", () => {
    const offered = Object.entries(SERIES).flatMap(([c, s]) => Object.keys(s).map((i) => `${c} ${i}`));
    expect(RELEASED.map(([c, i]) => `${c} ${i}`).sort()).toEqual(offered.sort());
  });

  it("[success] every known answer in the manifest holds on the saved replies", async () => {
    // Values that will not be revised: a past policy rate, UK and Canadian CPI, a past day's debt.
    const cases = getKnownAnswerFixtures(manifest);
    expect(cases.length).toBeGreaterThanOrEqual(3);
    for (const c of cases) {
      const { output } = await run(c.input as Record<string, unknown>);
      expect(c.expected_fields!.some((f: any) => f.operator === "equals" && f.field === "value")).toBe(true);
      for (const check of c.expected_fields!) expect(runKnownAnswerCheck(check as any, output)).toEqual({ passed: true, reason: "" });
    }
  });

  it("[success] the July 2024 rate cut shows on the right day", async () => {
    const { output } = await run({ country: "CA", indicator: "policy_rate", periods: 2, up_to: "2024-07-25" });
    expect(output.observations.map((o: any) => [o.period, o.value])).toEqual([["2024-07-25", 4.5], ["2024-07-24", 4.75]]);
    expect(output.older_than_expected).toBeNull();
  });

  it("[success] UK GDP growth comes from whichever dataset was released last", async () => {
    expect((await run({ country: "GB", indicator: "gdp_growth", periods: 1 })).output).toMatchObject({ value: 0.6, dataset: "QNA" });
    // In February the first estimate of the new quarter is in the other dataset.
    override = (url) => {
      if (!url.href.endsWith("/pn2")) return undefined;
      const reply = structuredClone(replies["ons ihyq/pn2"]);
      reply.description.releaseDate = "2027-02-12T00:00:00.000Z";
      return Response.json(reply);
    };
    expect((await run({ country: "GB", indicator: "gdp_growth", periods: 1 })).output).toMatchObject({ value: 0.7, dataset: "PN2" });
  });

  it("[success] Canadian inflation is worked out from the index twelve months earlier", async () => {
    const { output } = await run({ country: "CA", indicator: "inflation" });
    expect(output.observations).toHaveLength(12);
    expect(output.definition).toContain("worked out here");
    const rows = replies["vector 41690973"][0].object.vectorDataPoint;
    const at = (month: string) => rows.find((r: any) => r.refPer === `${month}-01`).value;
    const oldest = output.observations[11];
    expect(oldest.period).toBe("2025-12");
    expect(oldest.value).toBeCloseTo((at("2025-12") / at("2024-12") - 1) * 100, 0.9);
  });

  it("[success] up_to leaves out a period that had not ended", async () => {
    expect((await run({ country: "GB", indicator: "inflation", periods: 1, up_to: "2026-11-29" })).output.period).toBe("2026-10");
    expect((await run({ country: "GB", indicator: "gdp_growth", periods: 1, up_to: "2026-Q2" })).output.period).toBe("2026-Q2");
  });

  it("[success] identifies itself, sets a timeout and asks only the named source", async () => {
    await run({ country: "US", indicator: "average_debt_interest_rate", periods: 3 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.searchParams.get("filter")).toBe("security_desc:eq:Total Marketable,record_date:lte:2026-12-23");
    expect(calls[0]!.init.headers).toMatchObject({ "User-Agent": expect.stringContaining("strale.io") });
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("stale data", () => {
  it("[success] a source that stops publishing shows through its dates", async () => {
    vi.setSystemTime(new Date("2027-04-03T12:00:00Z"));
    // Twice the normal wait is the last day it is still answered. A month that is still running asks for the latest too.
    for (const up_to of [undefined, "2027-04"]) {
      const { output } = await run({ country: "GB", indicator: "inflation", periods: 1, up_to });
      expect(output).toMatchObject({ period: "2026-11", released_on: "2026-12-16", days_since_period_end: 124, older_than_expected: true });
    }
  });

  it("[upstream-failure] a source well past its normal wait fails the call instead of selling an old figure as the latest", async () => {
    vi.setSystemTime(new Date("2027-04-04T12:00:00Z"));
    for (const up_to of [undefined, "2027-04", "2027-Q2", "2027-04-04"]) {
      const err = await failure({ country: "GB", indicator: "inflation", up_to });
      expect(err).toMatchObject({ name: "UpstreamUnavailableError", code: "stale_data", retryable: false });
      expect(err.message).toContain("newest figure is for 2026-11, 125 days old");
    }
    // A past period is still answered: the caller asked for that one.
    expect((await run({ country: "GB", indicator: "inflation", periods: 1, up_to: "2022-10" })).output).toMatchObject({ value: 11.1, older_than_expected: null });
  });

  const blankOns = (list: string, count = 1) => (url: URL) => {
    const reply = structuredClone(answer(url)) as any;
    for (const row of reply[list].slice(-count)) row.value = "";
    return Response.json(reply);
  };
  const blankVector = (url: URL) => {
    const reply = answer(url) as any;
    reply[0].object.vectorDataPoint.at(-1).value = null;
    return Response.json(reply);
  };
  it.each([
    ["GB", "inflation", blankOns("months"), "2026-11", "2026-10"],
    ["GB", "unemployment", blankOns("months"), "2026-08/2026-10", "2026-07/2026-09"],
    ["GB", "gdp_growth", blankOns("quarters"), "2026-Q3", "2026-Q2"],
    ["CA", "inflation", blankVector, "2026-11", "2026-10"],
    ["CA", "unemployment", blankVector, "2026-11", "2026-10"],
    ["CA", "gdp_growth", blankVector, "2026-Q3", "2026-Q2"],
  ] as const)("[success] %s %s says so when the newest period is listed without a figure", async (country, indicator, blank, missing, used) => {
    expect((await run({ country, indicator, periods: 1 })).output).toMatchObject({ newer_period_without_figure: null, note: null });
    override = blank;
    const { output } = await run({ country, indicator, periods: 1 });
    expect(output).toMatchObject({
      period: used,
      newer_period_without_figure: missing,
      note: `The publisher lists ${missing} without a figure, so value is for ${used}.`,
    });
  });

  it("[success] the Canadian policy rate says that a change shows a day late", async () => {
    // Announced on 24 July 2024; the series has it from the 25th.
    const { output } = await run({ country: "CA", indicator: "policy_rate", periods: 2, up_to: "2024-07-25" });
    expect(output.observations.map((o: any) => o.value)).toEqual([4.5, 4.75]);
    expect(output.definition).toContain("from the business day after it is announced");
    expect(output.note).toContain("from the business day after the Bank of Canada announces it");
    expect(manifest.limitations!.some((l: any) => /from the business day after the Bank of Canada announces it/.test(l.text.replace(/\s+/g, " ")))).toBe(true);
  });

  it("[success] the longest normal wait for a new figure is not called old", async () => {
    // The day before the next scheduled release, the newest figure is still the current one.
    for (const [indicator, day] of [["inflation", "2027-01-19"], ["unemployment", "2027-01-18"], ["gdp_growth", "2027-02-11"], ["public_debt", "2027-01-21"]]) {
      vi.setSystemTime(new Date(`${day}T12:00:00Z`));
      expect((await run({ country: "GB", indicator, periods: 1 })).output.older_than_expected).toBe(false);
    }
  });
});

describe("requests that are refused before any source is asked", () => {
  it.each([
    ["an indicator nobody offers", { country: "GB", indicator: "house_prices" }, "'indicator' must be one of: inflation"],
    ["an indicator this country does not have", { country: "US", indicator: "inflation" }, "public_debt, average_debt_interest_rate"],
    ["a UK policy rate", { country: "UK", indicator: "policy_rate" }, "no policy_rate series for GB"],
  ])("[not-found] %s is refused and lists what there is", async (_, input, text) => {
    const err = await failure(input);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err.message).toContain(text);
    // The advice is written out in full, so hold it to the series the code has.
    for (const [c, s] of Object.entries(SERIES)) {
      expect(refusalDetails(err)!.fix).toMatch(new RegExp(`${Object.keys(s).join("(, | or )")} for ${c}`));
    }
    expect(calls).toHaveLength(0);
  });

  it.each([
    [{}, "country"],
    [{ country: "SE", indicator: "inflation" }, "country"],
    [{ country: "constructor", indicator: "inflation" }, "country"],
    [{ country: "GB" }, "indicator"],
    [{ country: "GB", indicator: "constructor" }, "indicator"],
    [{ country: "GB", indicator: "inflation", periods: 0 }, "periods"],
    [{ country: "GB", indicator: "inflation", periods: 61 }, "periods"],
    [{ country: "GB", indicator: "inflation", periods: 2.5 }, "periods"],
    [{ country: "GB", indicator: "inflation", periods: "many" }, "periods"],
    [{ country: "GB", indicator: "inflation", up_to: "2026-13" }, "up_to"],
    [{ country: "GB", indicator: "inflation", up_to: "2026-02-30" }, "up_to"],
    [{ country: "GB", indicator: "inflation", up_to: "last year" }, "up_to"],
    [{ country: "GB", indicator: "inflation", up_to: "2099-12" }, "up_to"],
    [{ country: "GB", indicator: "inflation", up_to: "2027-01" }, "up_to"],
    [{ country: "GB", indicator: "gdp_growth", up_to: "2027-Q1" }, "up_to"],
    [{ country: "GB", indicator: "inflation", up_to: "2026-12-24" }, "up_to"],
    [{ country: "GB", indicator: "GDP" }, "indicator"],
    [{ country_code: "SWE", indicator: "inflation" }, "country"],
    [{ country: "CA", indicator: "policy_rate", up_to: "2008-10" }, "up_to"],
  ])("[bad-input] %j names %s", async (input, field) => {
    const err = await failure(input);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err.message.startsWith(`'${field}' must`)).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("ways to write a request", () => {
  it.each([
    [{ country: "USA", indicator: "public_debt" }, "US", "public_debt"],
    [{ country: "U.S.", indicator: "National debt" }, "US", "public_debt"],
    [{ country: "the United States", indicator: "public-debt" }, "US", "public_debt"],
    [{ country: "GBR", indicator: "GDP growth" }, "GB", "gdp_growth"],
    [{ country: "United Kingdom", indicator: "gdp-growth" }, "GB", "gdp_growth"],
    [{ country: "united-kingdom", indicator: "CPI" }, "GB", "inflation"],
    [{ country: "Canada", indicator: "Unemployment Rate" }, "CA", "unemployment"],
    [{ country_code: "can", indicator: "Policy Rate" }, "CA", "policy_rate"],
    [{ country: "", country_code: "UK", indicator: "INFLATION" }, "GB", "inflation"],
  ])("[success] %j", (input, country, indicator) => {
    expect(readRequest(input)).toMatchObject({ country, indicator });
    // Input checks may be enforced before the tool runs, so the schema must take what the tool takes.
    expect(new Ajv({ strict: false }).validate(manifest.input_schema as object, input)).toBe(true);
  });
});

describe("search", () => {
  const listed = (slug: string) => {
    const m = yaml.load(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8")) as any;
    return { type: "capability" as const, slug, name: m.name, description: m.description, category: m.category, geography: m.geography ?? "global", search_tags: m.search_tags ?? [] };
  };
  const SIBLING = "country-economic-indicators";
  const others = (catalogue.items as SearchItem[]).filter((i) => i.slug !== SIBLING);
  const index = createKeywordIndex([...others, listed(SIBLING), listed(SLUG)]);
  const ranked = (query: string) => index.search(query).map((h) => h.item.slug);

  it.each(["US inflation", "US CPI", "US GDP growth", "US unemployment rate", "GDP per capita Kenya", "Kenya inflation"])(
    "[success] %s finds country-economic-indicators first",
    (query) => expect(ranked(query)[0]).toBe(SIBLING),
  );
  it.each([
    "UK inflation", "UK CPI", "UK unemployment rate", "UK GDP growth", "UK public debt",
    "Canada inflation", "Canada CPI", "Canada unemployment rate", "Canada GDP growth", "Bank of Canada policy rate", "government debt figures",
  ])("[success] %s finds this tool first", (query) => expect(ranked(query)[0]).toBe(SLUG));
  it("[success] US national debt finds this tool among the first three", () => {
    // Not first: naming the US in the title would, but would also pull the four US queries above here.
    expect(ranked("US national debt").slice(0, 3)).toContain(SLUG);
  });
});

describe("a source that fails is never an answer", () => {
  const ONE_EACH = [
    ["GB", "inflation"],
    ["CA", "unemployment"],
    ["CA", "policy_rate"],
    ["US", "public_debt"],
  ] as const;

  it.each(ONE_EACH)("[upstream-failure] %s %s throws on an error status, a timeout and a page that is not JSON", async (country, indicator) => {
    const bad: (() => Response | Error)[] = [
      () => new Response("down", { status: 503 }),
      () => new DOMException("The operation was aborted due to timeout", "TimeoutError") as Error,
      () => new Response("<html>maintenance</html>"),
      () => Response.json({}),
      () => Response.json([]),
      () => Response.json(null),
    ];
    for (const reply of bad) {
      override = reply;
      const err = await failure({ country, indicator });
      expect(err).toBeInstanceOf(UpstreamUnavailableError);
      expect(err.message).not.toMatch(BARRED_NAME);
    }
  });

  it.each([
    ["GB", "inflation", (r: any) => (r.description.cdid = "L55O")],
    ["GB", "inflation", (r: any) => (r.description.datasetId = "DRSI")],
    ["CA", "gdp_growth", (r: any) => (r[0].object.vectorId = 1)],
    ["CA", "gdp_growth", (r: any) => (r[0].object.productId = 36100103)],
    ["CA", "gdp_growth", (r: any) => (r[0].status = "FAILED")],
    ["CA", "policy_rate", (r: any) => (r.seriesDetail.V39079.label = "Bank rate")],
    ["US", "average_debt_interest_rate", (r: any) => (r.data[0].security_desc = "Treasury Bills")],
  ])("[upstream-failure] %s %s throws when the source answers with another series", async (country, indicator, change) => {
    override = (url) => {
      const reply = structuredClone(answer(url)) as any;
      change(reply);
      return Response.json(reply);
    };
    expect(await failure({ country, indicator })).toMatchObject({ name: "UpstreamUnavailableError", code: "unexpected_series" });
  });

  it("[upstream-failure] one of the two UK GDP datasets failing fails the call", async () => {
    override = (url) => (url.href.endsWith("/qna") ? new Response("down", { status: 500 }) : undefined);
    expect(await failure({ country: "GB", indicator: "gdp_growth" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it("[upstream-failure] an error status throws even when figures come with it", async () => {
    for (const status of [409, 500]) {
      override = (url) => Response.json(answer(url), { status });
      expect(await failure({ country: "CA", indicator: "unemployment" })).toMatchObject({ name: "UpstreamUnavailableError", code: `HTTP ${status}` });
    }
  });

  it("[upstream-failure] blank figures are skipped, and nothing but blanks throws", async () => {
    const blank = (count: number) => (url: URL) => {
      const reply = answer(url) as any;
      for (const p of reply[0].object.vectorDataPoint.slice(-count)) p.value = null;
      return Response.json(reply);
    };
    override = blank(1);
    expect((await run({ country: "CA", indicator: "unemployment", periods: 1 })).output.period).toBe("2026-10");
    override = blank(99);
    expect(await failure({ country: "CA", indicator: "unemployment", periods: 1 })).toMatchObject({ code: "no_figures" });
  });

  it("[upstream-failure] a gap a year earlier throws instead of passing an older month off as the latest", async () => {
    override = (url) => {
      const reply = answer(url) as any;
      reply[0].object.vectorDataPoint.find((p: any) => p.refPer === "2025-11-01").value = null;
      return Response.json(reply);
    };
    expect(await failure({ country: "CA", indicator: "inflation", periods: 1 })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it("[upstream-failure] after a 429 the source is left alone for as long as it asked", async () => {
    override = () => new Response("slow down", { status: 429, headers: { "Retry-After": "120" } });
    expect(await failure({ country: "GB", indicator: "inflation" })).toBeInstanceOf(UpstreamUnavailableError);
    override = null;
    const paused = await failure({ country: "GB", indicator: "public_debt" });
    expect(paused.message).toContain("retry in 120 seconds");
    expect(paused).toMatchObject({ retryable: false, ownBudget: true });
    expect(calls).toHaveLength(1);
    // Other sources go on, and this one is asked again once the pause is over.
    await run({ country: "US", indicator: "public_debt" });
    vi.setSystemTime(Date.now() + 121_000);
    expect((await run({ country: "GB", indicator: "inflation" })).output.value).toBe(3.6);
  });
});

describe("what the sources' terms ask for", () => {
  it("[success] every answer carries its source's notice", async () => {
    const notice = async (country: string, indicator: string) => {
      const { output, provenance } = await run({ country, indicator, periods: 1 });
      expect(provenance.attribution).toBe(output.source_notice);
      return output.source_notice as string;
    };
    expect(await notice("GB", "inflation")).toContain("Office for National Statistics licensed under the Open Government Licence v.3.0");
    expect(await notice("CA", "policy_rate")).toContain("bankofcanada.ca, where it is available free of charge");
    expect(await notice("US", "public_debt")).toContain("U.S. Department of the Treasury");
    expect(await notice("CA", "unemployment")).toBe(
      "Source: Statistics Canada, Labour force characteristics, monthly, seasonally adjusted and trend-cycle, table 14-10-0287-01, 2026-11. " +
        'Reproduced and distributed on an "as is" basis with the permission of Statistics Canada.',
    );
    expect(await notice("CA", "inflation")).toBe(
      "Adapted from Statistics Canada, Consumer Price Index, monthly, not seasonally adjusted, table 18-10-0004-01, 2026-11. " +
        "This does not constitute an endorsement by Statistics Canada of this product.",
    );
  });

  it("[success] the Canadian agency is named in its notice and nowhere else", async () => {
    for (const indicator of Object.keys(SERIES.CA)) {
      const { output, provenance } = await run({ country: "CA", indicator, periods: 1 });
      const { source_notice: _notice, ...rest } = output;
      const { attribution: _attribution, ...origin } = provenance;
      expect(JSON.stringify([rest, origin])).not.toMatch(BARRED_NAME);
    }
    expect(manifestText).not.toMatch(BARRED_NAME);
  });

  it("[success] a buyer reads before paying that Bank of Canada data is free at bankofcanada.ca", () => {
    expect(manifest.description).toMatch(/bankofcanada\.ca/);
    expect(manifest.description).toMatch(/\bfree\b/);
    expect(manifest.description!.length).toBeLessThanOrEqual(160);
  });
});

describe("manifest", () => {
  it("[success] passes the onboarding checks and lists what the code offers", () => {
    expect(validateManifest(manifest, false)).toEqual([]);
    expect(validateCapabilityStructure({
      slug: manifest.slug, name: manifest.name, description: manifest.description, category: manifest.category,
      priceCents: manifest.price_cents, isFreeTier: manifest.is_free_tier ?? false,
      inputSchema: manifest.input_schema, outputSchema: manifest.output_schema, dataSource: manifest.data_source,
      dataClassification: manifest.data_source_type, transparencyTag: manifest.transparency_tag ?? null,
      maintenanceClass: manifest.maintenance_class ?? null, processesPersonalData: manifest.processes_personal_data,
      gdprArt22Classification: "data_lookup",
    })).toEqual([]);
    const offered = new Set(Object.values(SERIES).flatMap((s) => Object.keys(s)));
    const listedInSchema = (manifest.input_schema as any).properties.indicator.description as string;
    for (const indicator of offered) expect(listedInSchema).toContain(indicator);
  });

  it("[success] the example and a real answer fit the output schema", async () => {
    const { example, ...schema } = manifest.output_schema as any;
    const check = new Ajv({ strict: false }).compile(schema);
    expect(check(example), JSON.stringify(check.errors)).toBe(true);
    for (const [country, indicator] of RELEASED) {
      const { output } = await run({ country, indicator, periods: 1 });
      expect(check(output), JSON.stringify(check.errors)).toBe(true);
      expect(Object.keys(schema.properties).sort()).toEqual(Object.keys(output).sort());
    }
  });
});
