/**
 * topic-interest on replies recorded from Wikipedia and Wikimedia's page view
 * API on 2027-01-01 (no network). The stub answers only the dates asked for,
 * as the API does: it adds a month up from the days between the two dates, so
 * a request that stops on the 1st gets one day's views for that month.
 */
import { readFileSync } from "node:fs";
import { Ajv } from "ajv";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./topic-interest.js";
import { getExecutor } from "./index.js";
import type { Manifest } from "../lib/capability-manifest-types.js";
import { validateManifest } from "../lib/onboarding-gates.js";
import { LANGUAGES, readQuery } from "./topic-interest.js";
import { GAP_MS, resetWikimediaForTests } from "./lib/wikimedia.js";

type Row = [string, number];
const live = JSON.parse(readFileSync(new URL("./__fixtures__/topic-interest.live.json", import.meta.url), "utf8")) as Record<string, any>;
const daily: Record<string, Row[]> = { Coffee: live.coffee_daily, IKEA: live.ikea_daily };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const calls: { url: URL; at: number; agent: string | null }[] = [];
let intercept: ((url: URL) => Response | undefined) | null = null;

function views(url: URL): Response {
  const [article, granularity, from, to] = decodeURIComponent(url.pathname).split("/").slice(-4);
  const rows = (daily[article] ?? []).filter(([t]) => t >= from && t <= to);
  if (rows.length === 0) return json(live.no_views_404, 404);
  const item = (timestamp: string, count: number) => ({ project: "en.wikipedia", article, granularity, timestamp, access: "all-access", agent: "user", views: count });
  if (granularity === "daily") return json({ items: rows.map(([t, v]) => item(t, v)) });
  const months = new Map<string, number>();
  for (const [t, v] of rows) months.set(`${t.slice(0, 6)}0100`, (months.get(`${t.slice(0, 6)}0100`) ?? 0) + v);
  return json({ items: [...months].map(([t, v]) => item(t, v)) });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T12:00:00Z") });
  resetWikimediaForTests();
  calls.length = 0;
  intercept = null;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, at: performance.now(), agent: new Headers(init?.headers).get("user-agent") });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const other = intercept?.(url);
    if (other) return other;
    if (url.hostname === "wikimedia.org") return views(url);
    if (url.searchParams.get("list") === "search") return json(live.search_nespresso);
    // The recorded lookup, cut down to the titles this call asked for.
    const asked = url.searchParams.get("titles")!.split("|");
    const { normalized, redirects, pages } = live.titles.query;
    const last = (t: string) => [normalized, redirects].reduce((now, steps) => steps.find((s: any) => s.from === now)?.to ?? now, t);
    return json({ query: { normalized, redirects, pages: asked.map((t) => pages.find((p: any) => p.title === last(t)) ?? { ns: 0, title: t, missing: true }) } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const run = async (input: Record<string, unknown>) => (await getExecutor("topic-interest")!(input)) as { output: Record<string, any>; provenance: Record<string, any> };
const failure = async (input: Record<string, unknown>) => {
  const err = await run(input).then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  return { error: err as Error & Record<string, any> };
};
const total = (rows: Row[], from: string, to: string) => rows.filter(([t]) => t >= from && t < `${to}99`).reduce((n, [, v]) => n + v, 0);

describe("topic-interest", () => {
  it("[success] compares two topics day by day, following Wikipedia's own redirects", async () => {
    const { output } = await run({ topics: ["coffee", "ikea"], start_date: "2026-12-18", end_date: "2026-12-31" });
    const [coffee, ikea] = output.topics;
    expect([coffee.article, ikea.article]).toEqual(["Coffee", "IKEA"]);
    expect(ikea.article_url).toBe("https://en.wikipedia.org/wiki/IKEA");
    expect(ikea.views).toHaveLength(14);
    expect(ikea.total_views).toBe(total(daily.IKEA, "20261218", "20261231"));
    expect(ikea.year_before_views).toBe(total(daily.IKEA, "20251219", "20260101"));
    const [first, second] = [total(daily.IKEA, "20261218", "20261224"), total(daily.IKEA, "20261225", "20261231")];
    expect(ikea.change_percent).toBeCloseTo(((second - first) / first) * 100, 1);
    expect(coffee.share_percent + ikea.share_percent).toBeCloseTo(100, 0);
    expect(output).toMatchObject({ start: "2026-12-18", data_through: "2026-12-31", measures: "Readership of Wikipedia articles, not search volume" });
    expect(output.summary).toMatch(/^Most read of 2: "Coffee" had [\d,]+ views in the English Wikipedia/);
  });

  it("[success] counts the whole of the last month", async () => {
    vi.setSystemTime(new Date("2027-01-04T12:00:00Z"));
    const { output } = await run({ topic: "Coffee", granularity: "monthly", start_date: "2026-11", end_date: "2026-12" });
    // As the source itself gave for these whole months on 2027-01-01.
    expect(output.topics[0].views).toEqual([{ date: "2026-11", views: 56621 }, { date: "2026-12", views: 117475 }]);
    expect(output.topics[0].peak).toEqual({ date: "2026-12", views: 117475 });
    expect(output.topics[0].share_percent).toBeNull();
    expect(calls.some((c) => /\/monthly\/2025110100\/2026123100$/.test(c.url.pathname))).toBe(true);
  });

  it("[not-found] never swaps in a near match: it says what it could not place and offers titles", async () => {
    const { output } = await run({ topics: ["Coffee", "Mercury", "Qzxv nonsense topic"], start_date: "2026-12-25" });
    expect(output.topics.map((t: any) => t.status)).toEqual(["ok", "ambiguous", "no_article"]);
    expect(output.topics[2]).toMatchObject({ article: null, total_views: null, views: [], did_you_mean: ["Nespresso", "Single-serve coffee container", "Keurig"] });
  });

  it("[not-found] refuses, uncharged, when no topic has an article", async () => {
    const { error } = await failure({ topics: ["Qzxv nonsense topic"] });
    expect(error.message).toMatch(/^'topics' must each be the title of one article in the English Wikipedia/);
    expect(error.details.fix).toBe('Send \'topics\' with an exact title, for example: "Nespresso", "Single-serve coffee container", "Keurig".');
    expect(calls).toHaveLength(2);
  });

  it("[not-found] does not count another article when the title leads to a section of it", async () => {
    intercept = (url) => (url.searchParams.has("titles") ? json(live.titles_sections) : undefined);
    const { output } = await run({ topics: ["Coffee", "Twitter Blue", "Claude Code", "Q: Into the Storm"], start_date: "2026-12-25" });
    expect(output.topics.map((t: any) => [t.status, t.article, t.did_you_mean[0]])).toEqual([
      ["ok", "Coffee", undefined],
      ["no_article", null, "X (social network)"],
      ["no_article", null, "Claude (AI)"],
      // "Q:" leads to another wiki, which has no page here.
      ["no_article", null, "Nespresso"],
    ]);
  });

  it("[not-found] refuses, uncharged, a title that leads to another wiki, rather than blaming the source", async () => {
    const { batchcomplete, query: { normalized, interwiki } } = live.titles_sections;
    intercept = (url) => (url.searchParams.has("titles") ? json({ batchcomplete, query: { normalized, interwiki } }) : undefined);
    expect((await failure({ topic: "Q: Into the Storm" })).error.details.field).toBe("topics");
  });

  it("still answers for the other topics when Wikipedia's search is busy, and says so with null", async () => {
    intercept = (url) => (url.searchParams.get("list") === "search" ? json({ error: { code: "cirrussearch-too-busy-error", info: "Search is currently too busy." } }) : undefined);
    const { output } = await run({ topics: ["Coffee", "Mercury"], start_date: "2026-12-25" });
    expect(output.topics[1].did_you_mean).toBeNull();
    expect(output.topics[0].total_views).toBeGreaterThan(0);
  });

  it("leaves off newest days that are not in yet, and does not call them zero", async () => {
    intercept = (url) => {
      if (url.hostname !== "wikimedia.org") return undefined;
      const late = new URL(url.href.replace("2026123100", "2026122900"));
      return views(late);
    };
    const { output } = await run({ topic: "Coffee", start_date: "2026-12-20" });
    expect(output.data_through).toBe("2026-12-29");
    expect(output.topics[0].views.at(-1).views).toBeGreaterThan(0);
  });

  /** The source as it is when its figures stop after `last`. */
  const lateAfter = (last: string) => (url: URL) => {
    if (url.hostname !== "wikimedia.org") return undefined;
    const to = url.pathname.slice(-10);
    return views(new URL(url.href.slice(0, -10) + (to < last ? to : last)));
  };

  it.each([4, 6, 10])("leaves off %i late days, and does not call them a fall", async (days) => {
    const last = new Date(Date.UTC(2026, 11, 31 - days)).toISOString().slice(0, 10);
    intercept = (url) => {
      if (url.hostname !== "wikimedia.org") return undefined;
      const items = [];
      for (let t = Date.UTC(2026, 11, 1); t <= Date.parse(last); t += 86_400_000) items.push({ article: "Coffee", granularity: "daily", timestamp: `${new Date(t).toISOString().slice(0, 10).replaceAll("-", "")}00`, views: 1000 });
      return json({ items });
    };
    const { output } = await run({ topic: "Coffee", start_date: "2026-12-18" });
    expect(output.data_through).toBe(last);
    expect(output.topics[0]).toMatchObject({ average_views: 1000, change_percent: 0, direction: "steady" });
  });

  it("[upstream-failure] blames the source, not the dates, when all the days asked for are late", async () => {
    intercept = lateAfter("2026122600");
    const { error } = await failure({ topic: "Coffee", start_date: "2026-12-28" });
    expect(error.name).toBe("UpstreamUnavailableError");
    expect(error.retryable).toBe(false);
  });

  it("[not-found] does not call the figures late when nobody read the article in the older days either", async () => {
    // The question about the newest days gets its usual answer.
    intercept = (url) => (url.hostname === "wikimedia.org" && !url.pathname.includes("/2026121800/") ? json({ items: [{ article: "Coffee", granularity: "daily", timestamp: "2025120100", views: 8 }] }) : undefined);
    expect((await failure({ topic: "Coffee", start_date: "2026-11-01" })).error.details.field).toBe("start_date");
  });

  it("counts the last month of a little-read article that nobody opened on its last day", async () => {
    vi.setSystemTime(new Date("2027-01-04T12:00:00Z"));
    daily.Rarely = [["2026110300", 2], ["2026122000", 5]];
    intercept = (url) => (url.searchParams.has("titles") ? json({ query: { pages: [{ ns: 0, title: "Rarely" }] } }) : undefined);
    const { output } = await run({ topic: "Rarely", granularity: "monthly", start_date: "2026-11" });
    expect(output.data_through).toBe("2026-12");
    expect(output.topics[0].views).toEqual([{ date: "2026-11", views: 2 }, { date: "2026-12", views: 5 }]);
    // By day as well: days without readers are none, not late.
    expect((await run({ topic: "Rarely", start_date: "2026-12-18", end_date: "2026-12-31" })).output.data_through).toBe("2026-12-31");
  });

  it("[not-found] does not tell the caller to try again tomorrow when the days are in and nobody read the article", async () => {
    daily.Rarely = [["2026122000", 5]];
    intercept = (url) => (url.searchParams.has("titles") ? json({ query: { pages: [{ ns: 0, title: "Rarely" }] } }) : undefined);
    expect((await failure({ topic: "Rarely", start_date: "2026-12-28" })).error.details.field).toBe("start_date");
  });

  it("does not count days as empty from a reply kept since before they came in", async () => {
    const input = { start_date: "2026-12-20" };
    intercept = lateAfter("2026122900");
    await run({ ...input, topic: "Coffee" });
    vi.setSystemTime(new Date("2027-01-01T12:30:00Z"));
    expect((await run({ ...input, topic: "IKEA" })).output.data_through).toBe("2026-12-29");
    intercept = null;
    vi.setSystemTime(new Date("2027-01-01T13:01:00Z"));
    const { output } = await run({ ...input, topic: "IKEA" });
    expect(output.data_through).toBe("2026-12-31");
    expect(output.topics[0].views.at(-1).views).toBeGreaterThan(0);
  });

  it("does not pass off Wikimedia's filter of May 2020 as a loss of readers", async () => {
    const months = (from: string, to: string) => run({ topic: "Coffee", granularity: "monthly", start_date: from, end_date: to });
    intercept = (url) => (url.hostname === "wikimedia.org" ? json({ items: ["20190100", "20200300", "20200400", "20200500", "20200600", "20210100", "20240100"].map((t, i) => ({ article: "Coffee", granularity: "monthly", timestamp: `${t.slice(0, 6)}0100`, views: 900 - i * 100 })) }) : undefined);
    const across = (await months("2020-03", "2020-06")).output;
    expect(across.note).toMatch(/May 2020.*automated/);
    expect(across.summary).toMatch(/Part of that change can be a filter .* May 2020/);
    // The year it is compared with is the one before the filter.
    const after = (await months("2021-01", "2021-03")).output;
    expect(after.note).toBe(across.note);
    expect(after.summary).not.toContain("filter");
    const today = (await months("2024-01", "2024-03")).output;
    expect(today.note).toBeNull();
    for (const o of [across, today]) expect(o.source).toContain("since May 2020 other automated traffic");
  });

  it("leaves off a month whose last day is not in yet, instead of adding up part of it", async () => {
    vi.setSystemTime(new Date("2027-01-04T12:00:00Z"));
    intercept = lateAfter("2026122600");
    const { output } = await run({ topic: "Coffee", granularity: "monthly", start_date: "2026-11" });
    expect(output.data_through).toBe("2026-11");
    expect(output.topics[0].views).toEqual([{ date: "2026-11", views: 56621 }]);
  });

  it("counts empty days at the end of an older period as days without readers", async () => {
    intercept = (url) => (url.hostname === "wikimedia.org" ? json({ items: [{ article: "Coffee", granularity: "daily", timestamp: "2026100100", views: 8 }] }) : undefined);
    const { output } = await run({ topic: "Coffee", start_date: "2026-10-01", end_date: "2026-10-08" });
    expect(output.topics[0].views).toHaveLength(8);
  });

  it("counts a day without a row as no views", async () => {
    intercept = (url) => (url.hostname === "wikimedia.org" ? json({ items: [["2026122500", 4], ["2026123100", 6]].map(([timestamp, n]) => ({ article: "Coffee", granularity: "daily", timestamp, views: n })) }) : undefined);
    const { output } = await run({ topic: "Coffee", start_date: "2026-12-25" });
    expect(output.topics[0]).toMatchObject({ total_views: 10, year_before_views: 0, change_from_year_before_percent: null });
    expect(output.topics[0].views).toHaveLength(7);
    expect(output.topics[0].views[1]).toEqual({ date: "2026-12-26", views: 0 });
  });

  it("has nothing to compare with in the first year of figures", async () => {
    intercept = (url) => (url.hostname === "wikimedia.org" ? json({ items: [{ article: "Coffee", granularity: "daily", timestamp: "2015080100", views: 9 }] }) : undefined);
    const { output } = await run({ topic: "Coffee", start_date: "2015-08-01", end_date: "2015-08-04" });
    expect(output.topics[0]).toMatchObject({ year_before_views: null, change_from_year_before_percent: null });
    expect(calls.at(-1)!.url.pathname).toContain("/2015080100/2015080400");
  });

  it("refuses dates before the article was written", async () => {
    intercept = (url) => (url.hostname === "wikimedia.org" ? json(live.no_views_404, 404) : undefined);
    expect((await failure({ topic: "Coffee" })).error.details.field).toBe("start_date");
  });

  it.each([
    ["an HTTP error", () => json({}, 503)],
    ["an error inside a 200", () => json({ error: { code: "internal_api_error", info: "x" } })],
    ["a page instead of JSON", () => new Response("<html>")],
    ["figures for another article", () => json({ items: [{ article: "Tea", granularity: "daily", timestamp: "2026122500", views: 5 }] })],
  ])("[upstream-failure] gives no answer on %s", async (_, reply) => {
    intercept = (url) => (url.hostname === "wikimedia.org" ? reply() : undefined);
    const { error } = await failure({ topic: "Coffee" });
    expect(error.name).toBe("UpstreamUnavailableError");
    expect(error.message).not.toMatch(/not found|invalid|missing|required/i);
  });

  it("[upstream-failure] stops asking for as long as Wikimedia says", async () => {
    intercept = () => json({}, 429, { "retry-after": "25" });
    expect((await failure({ topic: "Coffee" })).error).toMatchObject({ code: "HTTP 429", retryable: false });
    intercept = null;
    expect((await failure({ topic: "Coffee" })).error).toMatchObject({ ownBudget: true });
    expect(calls).toHaveLength(1);
    vi.setSystemTime(new Date("2027-01-01T12:00:26Z"));
    await run({ topic: "Coffee", start_date: "2026-12-25" });
  });

  it.each([
    ["a 503", () => json({}, 503)],
    ["a search that is too busy, told with status 200", () => json({ error: { code: "cirrussearch-too-busy-error", info: "x" } })],
  ])("[upstream-failure] waits at least five seconds after %s, and does not repeat it within the call", async (_, reply) => {
    intercept = reply;
    expect((await failure({ topic: "Coffee" })).error.retryable).toBe(false);
    intercept = null;
    expect((await failure({ topic: "Coffee" })).error).toMatchObject({ ownBudget: true });
    expect(calls).toHaveLength(1);
    vi.setSystemTime(new Date("2027-01-01T12:00:06Z"));
    await run({ topic: "Coffee", start_date: "2026-12-25" });
  });

  it("waits five seconds even when Wikimedia says one", async () => {
    intercept = () => json({}, 429, { "retry-after": "1" });
    await failure({ topic: "Coffee" });
    vi.setSystemTime(new Date("2027-01-01T12:00:04Z"));
    expect((await failure({ topic: "Coffee" })).error).toMatchObject({ ownBudget: true });
    expect(calls).toHaveLength(1);
  });

  it("asks once for the same thing wanted by several calls at the same time", async () => {
    const input = { topic: "Coffee", start_date: "2026-12-01", end_date: "2026-12-10" };
    const answers = await Promise.all([run(input), run(input), run(input)]);
    expect(calls).toHaveLength(2);
    expect(answers[2].output).toEqual(answers[0].output);
  });

  it("waits as long as a 503 says", async () => {
    intercept = () => json({}, 503, { "retry-after": "40" });
    await failure({ topic: "Coffee" });
    vi.setSystemTime(new Date("2027-01-01T12:00:39Z"));
    await failure({ topic: "Coffee" });
    expect(calls).toHaveLength(1);
  });

  it("keeps an answer for an hour and says when it was read, and keeps no failure", async () => {
    const input = { topic: "Coffee", start_date: "2026-12-25", end_date: "2026-12-31" };
    intercept = (url) => (url.hostname === "wikimedia.org" ? json({}, 500) : undefined);
    await failure(input);
    intercept = null;
    const first = await run(input);
    // The title; how far the figures go, twice; the figures.
    expect(calls).toHaveLength(4);
    vi.setSystemTime(new Date("2027-01-01T12:50:00Z"));
    const again = await run(input);
    expect(calls).toHaveLength(4);
    expect(again).toEqual(first);
    expect(again.provenance.fetched_at).toMatch(/^2027-01-01T12:00/);
    vi.setSystemTime(new Date("2027-01-01T13:01:00Z"));
    await run(input);
    expect(calls).toHaveLength(7);
  });

  it("names itself, and asks one question at a time however many calls there are", async () => {
    vi.useRealTimers();
    let open = 0;
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
      expect(++open).toBe(1);
      await new Promise((r) => setTimeout(r, 5));
      return answer(...args).finally(() => open--);
    });
    await Promise.all([run({ topic: "Coffee", start_date: "2026-12-01", end_date: "2026-12-02" }), run({ topic: "IKEA", start_date: "2026-12-01", end_date: "2026-12-02" })]);
    expect(calls).toHaveLength(4);
    for (let i = 1; i < 4; i++) expect(calls[i].at - calls[i - 1].at).toBeGreaterThan(GAP_MS * 0.9);
    expect(calls.every((c) => c.agent === "Strale/1.0 (+https://strale.io)")).toBe(true);
  });
});

describe("what a call may ask", () => {
  const now = Date.parse("2027-01-01T12:00:00Z");
  it("defaults to the last 90 whole days, or 12 whole months once the last one is complete", () => {
    expect(readQuery({ topic: "x" }, now)).toMatchObject({ start: "2026-10-03", end: "2026-12-31", language: "en" });
    expect(readQuery({ topic: "x", granularity: "monthly" }, now)).toMatchObject({ start: "2025-12", end: "2026-11" });
    expect(readQuery({ topic: "x", granularity: "monthly" }, now + 3 * 86_400_000)).toMatchObject({ end: "2026-12" });
    expect(readQuery({ topic: "x", end_date: "2030-01-01" }, now).end).toBe("2026-12-31");
  });

  it.each([
    [{}, "topics"],
    [{ topics: ["a", "b", "c", "d", "e", "f"] }, "topics"],
    [{ topics: ["a", 5] }, "topics"],
    [{ topics: ["Coffee|Tea"] }, "topics"],
    [{ topics: ["C#"] }, "topics"],
    [{ topic: "x", language: "en.evil.example/" }, "language"],
    [{ topic: "x", granularity: "hourly" }, "granularity"],
    [{ topic: "x", start_date: "2026-02-30" }, "start_date"],
    [{ topic: "x", end_date: "2026-10" }, "end_date"],
    [{ topic: "x", start_date: "2014-01-01" }, "start_date"],
    [{ topic: "x", start_date: "2026-12-20", end_date: "2026-12-10" }, "start_date"],
    [{ topic: "x", start_date: "2024-01-01" }, "start_date"],
  ])("refuses %j", (input, field) => {
    let error: any;
    try { readQuery(input, now); } catch (e) { error = e; }
    expect(error?.details).toMatchObject({ field });
    expect(error.message).toMatch(new RegExp(`^'${field}' `));
    expect(error.details.fix).toMatch(new RegExp(`^Send '${field}' `));
  });
});

describe("manifest", () => {
  const manifest = yaml.load(readFileSync(new URL("../../../../manifests/topic-interest.yaml", import.meta.url), "utf8")) as Manifest & Record<string, any>;

  it("[success] passes the onboarding checks, and its example and a real answer fit the schema", async () => {
    expect(validateManifest(manifest, false)).toEqual([]);
    const { example, ...schema } = manifest.output_schema as any;
    const fits = new Ajv({ strict: false }).compile(schema);
    expect(fits(example), JSON.stringify(fits.errors)).toBe(true);
    const { output } = await run({ topics: ["Coffee", "Mercury"], start_date: "2026-12-25" });
    expect(fits(output), JSON.stringify(fits.errors)).toBe(true);
    for (const fields of [schema.properties, example, manifest.output_field_reliability]) expect(Object.keys(fields).sort()).toEqual(Object.keys(output).sort());
    expect(manifest.upstream_note).toContain(`list of ${LANGUAGES.length} language codes`);
  });
});
