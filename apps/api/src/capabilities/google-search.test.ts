/** google-search: what reaches the paid search for each input, and what comes back. No real search is made. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";
import { getDirectExecutor } from "./index.js";
import "./google-search.js";

const fetchMock = vi.fn();
const SEARCH = {
  searchParameters: { q: "x", gl: "us", hl: "en" },
  organic: [
    { title: "A", link: "https://www.example.com/a", snippet: "a", date: "Jan 1, 2027" },
    { title: "B", link: "https://docs.example.org/b", snippet: "b", sitelinks: [{ title: "S", link: "https://docs.example.org/s" }] },
  ],
  relatedSearches: [{ query: "more x" }, {}, { query: "" }],
};

beforeEach(() => {
  vi.stubEnv("SERPER_API_KEY", "test-key");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify(SEARCH)));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const search = async (input: object) => (await getDirectExecutor("google-search")!(input)).output as Record<string, any>;
/** The body of the one search request a call makes. */
async function sent(input: object) {
  fetchMock.mockClear();
  await search(input);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  return JSON.parse(fetchMock.mock.calls[0]![1].body);
}

describe("google-search requests", () => {
  it("sends the same request as before for the inputs it had", async () => {
    expect(await sent({ query: " crm " })).toEqual({ q: "crm", num: 10 });
    expect(await sent({ q: "crm", num_results: 5, country: "Sweden", language: "sv" })).toEqual({ q: "crm", num: 5, hl: "sv", gl: "se" });
    expect(await sent({ search: "crm", num_results: 50 })).toEqual({ q: "crm", num: 20 });
  });

  it("knows the other names callers use, and a number sent as text", async () => {
    expect(await sent({ task: "crm", max_results: "3" })).toEqual({ q: "crm", num: 3 });
    for (const name of ["limit", "num", "count"]) expect(await sent({ query: "crm", [name]: 7 })).toEqual({ q: "crm", num: 7 });
    expect(await sent({ query: "crm", num_results: 4, limit: 9 })).toEqual({ q: "crm", num: 4 });
    for (const odd of [0, -1, "many", null]) expect(await sent({ query: "crm", num_results: odd })).toEqual({ q: "crm", num: 10 });
  });

  it.each([["example.com"], ["https://Example.com/"], [" example.com "]])("searches within the site %j", async (site) => {
    expect(await sent({ query: "crm", site })).toEqual({ q: "crm site:example.com", num: 10 });
  });

  it("limits how old results may be", async () => {
    expect(await sent({ query: "crm", time_range: "Week" })).toEqual({ q: "crm", num: 10, tbs: "qdr:w" });
  });

  it.each([
    { site: "example" }, { site: "example.com/blog" }, { site: "https://example.com/?x=1" }, { site: "example.com:8080" }, { site: "a.com OR b.com" }, { site: "site:a.com" }, { site: 5 }, { site: "127.0.0.1" },
    { time_range: "decade" }, { time_range: "constructor" }, { time_range: 7 },
  ])("refuses %j before the paid search", async (input) => {
    await expect(search({ query: "crm", ...input })).rejects.toBeInstanceOf(CapabilityRefusalError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("google-search answers", () => {
  it("gives every result's website, the related searches and the filters used", async () => {
    const output = await search({ query: "crm", site: "example.com", time_range: "day" });
    expect(output).toMatchObject({
      query: "crm",
      result_count: 2,
      related_searches: ["more x"],
      search_parameters: { language: "en", country: "us", site: "example.com", time_range: "day" },
    });
    expect(output.results[0]).toEqual({
      position: 1, title: "A", url: "https://www.example.com/a", domain: "example.com", url_unresolved: false, snippet: "a", date: "Jan 1, 2027", sitelinks: null,
    });
    expect(output.results[1].domain).toBe("docs.example.org");
  });

  it("gives no website for an address that could not be read", async () => {
    fetchMock.mockImplementation(async (url: string) => String(url).includes("/resolve")
      ? new Response("down", { status: 503 })
      : new Response(JSON.stringify({ organic: [{ title: "C", link: "https://www.google.com/goto?url=CAESdwHrOzAV1", snippet: "c" }] })));
    const output = await search({ query: "crm" });
    expect(output.results[0]).toMatchObject({ url: null, url_unresolved: true, domain: null });
    expect(output.related_searches).toEqual([]);
    expect(output.search_parameters).toEqual({ language: null, country: null, site: null, time_range: null });
  });
});
