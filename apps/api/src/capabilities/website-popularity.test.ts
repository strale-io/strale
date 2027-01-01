/**
 * website-popularity on small copies of its two lists (no network): real rows
 * read from the published files on 2027-01-01, then made-up names up to the
 * length a real list has.
 */
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { Ajv } from "ajv";
import yaml from "js-yaml";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "./website-popularity.js";
import { getExecutor } from "./index.js";
import type { Manifest } from "../lib/capability-manifest-types.js";
import { validateManifest } from "../lib/onboarding-gates.js";
import { MIN_ROWS, NameTable, forgetListsForTests, monthsBefore } from "./lib/popularity-lists.js";

const CHROME_ROWS = [
  "https://en.wikipedia.org,1000", "https://fi.wikipedia.org,5000", "https://www.wikipedia.org,50000",
  "https://www.bbc.co.uk,1000", "http://www.bbc.co.uk,500000", "https://videyfreez.blogspot.com,50000", "https://shop.example-shop.de:8443,1000000",
  "https://www.gov.uk,1000", "https://www.nhs.uk,5000", "https://www.ncbi.nlm.nih.gov,5000", "https://www.gov.scot,500000",
  // Made up: another body's site under the same shared ending.
  "https://busy.nhs.uk,1000",
];
const MAJESTIC_ROWS = [
  "12,1,wikipedia.org,org,219461,646324,wikipedia.org,org,12,1,219502,647295",
  "19,3,en.wikipedia.org,org,180810,487297,en.wikipedia.org,org,19,3,180811,487984",
  "114,1,bbc.co.uk,uk,57636,143205,bbc.co.uk,uk,113,1,57599,143099",
  // Real rows: some names are listed with www., some both ways.
  "85,2,www.ncbi.nlm.nih.gov,gov,68755,170083,www.ncbi.nlm.nih.gov,gov,85,2,68807,170158",
  "122,2,www.gov.uk,uk,55808,148734,www.gov.uk,uk,121,2,55715,148241",
  "377,9,www.nhs.uk,uk,26822,73831,www.nhs.uk,uk,382,9,26721,73437",
  "3674,1,www.gov.scot,scot,6001,12940,www.gov.scot,scot,3682,1,5986,12904",
  "7937,205,gov.uk,uk,3586,7451,gov.uk,uk,7873,205,3603,7437",
  "490958,59,gov.scot,scot,292,349,gov.scot,scot,519270,62,279,338",
  "404,54,iana.org,org,25683,43382,iana.org,org,406,55,25717,43359",
];
const fill = (make: (n: number) => string, have: number, upTo = MIN_ROWS) => Array.from({ length: upTo - have }, (_, n) => make(n));
const pack = (lines: string[]) => gzipSync(`${lines.join("\n")}\n`, { level: 1 });
const MAJESTIC_HEAD = "GlobalRank,TldRank,Domain,TLD,RefSubNets,RefIPs,IDN_Domain,IDN_TLD,PrevGlobalRank,PrevTldRank,PrevRefSubNets,PrevRefIPs";

let chromeFile: Buffer;
let majesticFile: Buffer;
beforeAll(() => {
  chromeFile = pack(["origin,rank", ...CHROME_ROWS, ...fill((n) => `https://site${n}.test,1000000`, CHROME_ROWS.length)]);
  majesticFile = pack([MAJESTIC_HEAD, ...MAJESTIC_ROWS, ...fill((n) => `${n + 1000},1,site${n}.test,test,1,1,,,,,,`, MAJESTIC_ROWS.length)]);
}, 60_000);

const manifest = yaml.load(readFileSync(new URL("../../../../manifests/website-popularity.yaml", import.meta.url), "utf8")) as Manifest & Record<string, any>;
const NOW = new Date("2027-01-01T12:00:00Z");
const calls: string[] = [];
let answer: (url: string) => Response | Promise<Response>;
const file = (body: Buffer, headers: Record<string, string> = {}) => new Response(new Uint8Array(body), { headers });
const gone = () => new Response("404: Not Found", { status: 404 });
const majestic = () => file(majesticFile, { "last-modified": "Fri, 01 Jan 2027 04:10:00 GMT" });
/** As it was on the day: the December list was not out yet. */
const normal = (url: string) => (url.includes("majestic") ? majestic() : url.includes("202611") ? file(chromeFile) : gone());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  forgetListsForTests();
  calls.length = 0;
  answer = normal;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push(url);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    return answer(url);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const run = async (input: Record<string, unknown>) => (await getExecutor("website-popularity")!(input)) as { output: Record<string, any>; provenance: Record<string, any> };
const failure = async (input: Record<string, unknown>) => {
  const err = await run(input).then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  return { error: err as Error & Record<string, any> };
};

describe("website-popularity", () => {
  it("[success] gives both measures for each site, with each list's own date and licence", async () => {
    const { output } = await run({ domains: ["https://www.wikipedia.org/wiki/Main_Page", "en.wikipedia.org", "BBC.co.uk"] });
    expect(output.results.map((r: any) => [r.domain, r.status, r.chrome_visits.band, r.chrome_visits.own_address_band, r.majestic_links.rank, r.majestic_links.band])).toEqual([
      // The site's own front page is less visited than its language editions: both are told.
      ["wikipedia.org", "listed", "top 1,000", "10,001 to 50,000", 12, "top 1,000"],
      ["en.wikipedia.org", "listed", "top 1,000", "top 1,000", 19, "top 1,000"],
      // Listed with http as well, lower down: the better of the two counts.
      ["bbc.co.uk", "listed", "top 1,000", "top 1,000", 114, "top 1,000"],
    ]);
    expect(output.sources.map((s: any) => [s.name, s.as_of, s.licence_url])).toEqual([
      ["Chrome UX Report", "2026-11", "https://creativecommons.org/licenses/by/4.0/"],
      ["Majestic Million", "2027-01-01", "https://creativecommons.org/licenses/by/3.0/"],
    ]);
    expect(output.results[2].summary).toBe("bbc.co.uk is among the top 1,000 websites by visits in Chrome, and is number 114 by links from other networks.");
  });

  it("[success] tells a site that is in one list only, and one listed only for an address below it", async () => {
    const { output } = await run({ domains: ["iana.org", "blogspot.com", "example-shop.de"] });
    expect(output.results[0]).toMatchObject({ status: "listed", chrome_visits: { listed: false, band: null }, majestic_links: { listed: true, rank: 404 } });
    expect(output.results[1]).toMatchObject({ status: "listed", chrome_visits: { band: "10,001 to 50,000", within_top: 50_000, own_address_band: null }, majestic_links: { listed: false, rank: null } });
    expect(output.results[2].chrome_visits.band).toBe("500,001 to 1,000,000");
  });

  it("[not-found] answers 'not in the top million' for an unlisted site, and sets aside what is no website", async () => {
    const { output } = await run({ domains: ["strale.io", "bücher.example", "co.uk", "192.0.2.1", "iana.org"] });
    expect(output).toMatchObject({ listed_count: 1, not_listed_count: 2, not_a_domain_count: 2 });
    expect(output.results[0]).toMatchObject({ status: "not_listed", chrome_visits: { listed: false }, majestic_links: { listed: false } });
    expect(output.results[0].summary).toBe("strale.io is not in the top 1,000,000 by visits in Chrome, and is not in the top 900,000 by links from other networks.");
    expect(output.results[1].domain).toBe("xn--bcher-kva.example");
    expect(output.results[2]).toMatchObject({ domain: null, status: "not_a_domain", chrome_visits: null });
  });

  it("[success] answers for a site whose name without www. is a shared ending, from its own address only", async () => {
    const { output } = await run({ domains: ["www.gov.uk", "https://www.gov.uk/browse", "WWW.nhs.uk:443", "gov.uk"] });
    expect(output.results.map((r: any) => [r.domain, r.chrome_visits?.band, r.chrome_visits?.own_address_band, r.majestic_links?.rank])).toEqual([
      ["www.gov.uk", "top 1,000", "top 1,000", 122],
      ["www.gov.uk", "top 1,000", "top 1,000", 122],
      // Not the busiest of all the hospitals' sites that end in nhs.uk.
      ["www.nhs.uk", "1,001 to 5,000", "1,001 to 5,000", 377],
      [null, undefined, undefined, undefined],
    ]);
    expect(output.results[0].summary).toMatch(/^www\.gov\.uk is among the top 1,000 websites/);
    expect(output.results[3].summary).toContain("with www.");
    expect((await run({ domain: "www.gov.uk" })).output.listed_count).toBe(1);
  });

  it.each([["gov.uk"], ["https://gov.uk/browse"], ["nhs.uk"]])("[not-found] tells a caller who sends only %s to send it with www.", async (domain) => {
    const { error } = await failure({ domains: [domain] });
    expect(error.details).toEqual(expect.objectContaining({ field: "domains", fix: expect.stringMatching(/^Send 'domains' with www\. in front/) }));
    expect(calls).toHaveLength(0);
  });

  it("says when the lists were read, not when they were looked in", async () => {
    await run({ domain: "iana.org" });
    vi.setSystemTime(new Date("2027-01-01T20:00:00Z"));
    expect((await run({ domain: "iana.org" })).provenance.fetched_at).toMatch(/^2027-01-01T12:0/);
  });

  it("[success] finds the rank of a name that Majestic lists with www., and the better one of two", async () => {
    const { output } = await run({ domains: ["www.ncbi.nlm.nih.gov", "ncbi.nlm.nih.gov", "www.gov.scot"] });
    expect(output.results.map((r: any) => r.majestic_links.rank)).toEqual([85, 85, 3674]);
    expect(output.sources[1].credit).toContain("with and without www.");
  });

  it("names the copy the Chrome list is read from, and links to Google's own page", async () => {
    const { output, provenance } = await run({ domain: "iana.org" });
    for (const text of [output.sources[0].credit, provenance.source, provenance.attribution, manifest.data_source]) expect(text).toContain("github.com/zakird/crux-top-lists");
    expect(output.sources[0].credit).toContain("developer.chrome.com/docs/crux");
  });

  it("reads each list once, however many calls and sites there are", async () => {
    await Promise.all([run({ domains: Array.from({ length: 50 }, (_, n) => `site${n}.test.com`) }), run({ domain: "iana.org" })]);
    await run({ domains: "iana.org, bbc.co.uk" });
    expect(calls).toHaveLength(3);
    expect(calls.filter((u) => u.includes("crux-top-lists")).map((u) => u.slice(-13))).toEqual(["202612.csv.gz", "202611.csv.gz"]);
  });

  it("looks for a newer list in the background and answers from the one it has", async () => {
    await run({ domain: "iana.org" });
    vi.setSystemTime(new Date("2027-01-02T13:00:00Z"));
    answer = () => new Response("", { status: 503 });
    expect((await run({ domain: "iana.org" })).output.results[0].majestic_links.rank).toBe(404);
    await vi.waitFor(() => expect(calls).toHaveLength(4));
    // Ten days of failed refreshes: the month-old answer is not sold as today's.
    vi.setSystemTime(new Date("2027-01-12T13:00:00Z"));
    expect((await failure({ domain: "iana.org" })).error.name).toBe("UpstreamUnavailableError");
  });

  it.each([
    ["the source is down", () => new Response("", { status: 503 })],
    ["the file is cut short", (url: string) => (url.includes("majestic") ? file(pack([MAJESTIC_HEAD, ...MAJESTIC_ROWS]), { "last-modified": "Fri, 01 Jan 2027 04:10:00 GMT" }) : normal(url))],
    ["the columns changed", (url: string) => (url.includes("202611") ? file(pack(["rank,origin", "1000,https://a.test"])) : normal(url))],
    ["a page came instead of a file", (url: string) => (url.includes("majestic") ? new Response("<html>", { headers: { "last-modified": "Fri, 01 Jan 2027 04:10:00 GMT" } }) : normal(url))],
    ["the file is months old", (url: string) => (url.includes("majestic") ? file(majesticFile, { "last-modified": "Thu, 01 Oct 2026 04:10:00 GMT" }) : normal(url))],
    ["no month has a list", (url: string) => (url.includes("crux") ? gone() : normal(url))],
  ])("[upstream-failure] does not answer from one list when %s", async (_, reply) => {
    answer = reply;
    const { error } = await failure({ domain: "bbc.co.uk" });
    expect(error.message).toMatch(/^Upstream unavailable: (Chrome UX Report|Majestic Million)/);
    expect(error.message).not.toMatch(/not found|invalid|missing|required/i);
    expect(error.name).toBe("UpstreamUnavailableError");
    // The next caller is told when to come back, and the source is left alone.
    const before = calls.length;
    await vi.waitFor(async () => expect((await failure({ domain: "bbc.co.uk" })).error.ownBudget).toBe(true));
    expect(calls.length).toBe(before);
  });

  it.each([
    [{}, /'domains' is required/],
    [{ domains: [] }, /'domains' is required/],
    [{ domains: Array(51).fill("a.com") }, /'domains' must be at most 50/],
    [{ domains: ["a.com", 7] }, /'domains' must be a list of texts/],
    [{ domains: ["localhost", "10.0.0.1"] }, /none of these is one/],
  ])("refuses %j before reading anything", async (input, message) => {
    const { error } = await failure(input);
    expect(error.message).toMatch(message);
    expect(error.details.fix).toMatch(/^Send 'domains'/);
    expect(calls).toHaveLength(0);
  });
});

describe("the lists in memory", () => {
  it("keeps every name apart from every other", () => {
    const table = new NameTable(new Uint32Array(1 << 21));
    for (let n = 1; n <= 300_000; n++) table.put(`site${n}.test`, n);
    expect(table.size).toBe(300_000);
    for (let n = 1; n <= 300_000; n += 37) if (table.get(`site${n}.test`) !== n) throw new Error(`site${n}`);
    expect(table.get("site0.test")).toBe(0);
  });

  it("counts months back over the end of a year", () => {
    expect(monthsBefore(new Date("2027-01-31T23:00:00Z"), 3)).toEqual(["2026-12", "2026-11", "2026-10"]);
  });
});

describe("manifest", () => {
  it("[success] passes the onboarding checks, and its example and a real answer fit the schema", async () => {
    expect(validateManifest(manifest, false)).toEqual([]);
    const { example, ...schema } = manifest.output_schema as any;
    const fits = new Ajv({ strict: false }).compile(schema);
    expect(fits(example), JSON.stringify(fits.errors)).toBe(true);
    const { output } = await run({ domains: ["bbc.co.uk", "strale.io", "co.uk"] });
    expect(fits(output), JSON.stringify(fits.errors)).toBe(true);
    for (const fields of [schema.properties, example, manifest.output_field_reliability]) expect(Object.keys(fields).sort()).toEqual(Object.keys(output).sort());
  });
});
