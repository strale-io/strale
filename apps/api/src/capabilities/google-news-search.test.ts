import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./google-news-search.js";
import { CapabilityRefusalError, isCapabilityRefusal } from "../lib/capability-refusal.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

const exec = getDirectExecutor("google-news-search")!;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const NEWS = [
  { title: "Central bank holds rates", link: "https://news.example/rates", source: "Example News", date: "2 hours ago", snippet: "The bank kept its rate.", imageUrl: "https://news.example/rates.jpg", position: 1 },
  { title: "Chip maker opens plant", link: "https://paper.example/chips", source: "Example Paper", date: "1 day ago", position: 2 },
  { title: "Third story", link: "https://third.example/story", source: "Third", date: "3 days ago", position: 3 },
];

describe("google-news-search", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const originalKey = process.env.SERPER_API_KEY;
  beforeEach(() => {
    process.env.SERPER_API_KEY = "test-key";
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalKey === undefined) delete process.env.SERPER_API_KEY;
    else process.env.SERPER_API_KEY = originalKey;
  });

  it("[success] sends the mapped search and returns the articles in order", async () => {
    fetchMock.mockImplementation(async () => json({ news: NEWS }));
    const { output, provenance } = await exec({ query: " interest rates ", num_results: 2, time_range: "Week", country: "se", language: "sv" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://google.serper.dev/news");
    expect(JSON.parse(init.body)).toEqual({ q: "interest rates", num: 2, hl: "sv", gl: "se", tbs: "qdr:w" });

    expect(output).toEqual({
      query: "interest rates", time_range: "week", country: "SE", result_count: 2,
      unresolved_url_count: 0, link_resolution_attempted: false,
      results: [
        { position: 1, title: "Central bank holds rates", url: "https://news.example/rates", url_unresolved: false, source: "Example News", published: "2 hours ago", snippet: "The bank kept its rate." },
        { position: 2, title: "Chip maker opens plant", url: "https://paper.example/chips", url_unresolved: false, source: "Example Paper", published: "1 day ago", snippet: null },
      ],
    });
    expect(provenance).toMatchObject({ acquisition_method: "vendor_api", upstream_vendor: "serper" });
  });

  it("[not-found] refuses, uncharged, when no article matches", async () => {
    fetchMock.mockImplementation(async () => json({ news: [] }));
    for (const input of [{ query: "zzzz no such story" }, { query: "zzzz no such story", time_range: "hour" }]) {
      const error = await exec(input).catch((e) => e);
      expect(error).toBeInstanceOf(CapabilityRefusalError);
      expect(error.message).toMatch(/^'query' must be a search Google News has articles for/);
      expect(isCapabilityRefusal(error.message)).toBe(true);
    }
  });

  it.each([
    ["an empty object", "{}"], ["an error object", JSON.stringify({ error: { message: "quota" }, news: [] })],
    ["news that is not a list", JSON.stringify({ news: null })], ["a page instead of JSON", "<html></html>"], ["null", "null"],
  ])("[upstream-failure] fails on HTTP 200 with %s", async (_label, body) => {
    fetchMock.mockImplementation(async () => new Response(body, { status: 200 }));
    await expect(exec({ query: "interest rates" })).rejects.toBeInstanceOf(UpstreamUnavailableError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports a redirect link that could not be opened instead of returning it", async () => {
    const wrapped = "https://www.google.com/goto?url=opaque";
    fetchMock.mockImplementation(async (url: string) => String(url).endsWith("/resolve")
      ? json({ organic: [{ link: wrapped }] })
      : json({ news: [NEWS[0], { ...NEWS[1], link: wrapped }] }));
    const { output } = await exec({ query: "interest rates" });
    expect(output).toMatchObject({
      result_count: 2, unresolved_url_count: 1, link_resolution_attempted: true,
      results: [{ url: "https://news.example/rates", url_unresolved: false }, { url: null, url_unresolved: true, title: "Chip maker opens plant" }],
    });
    expect(JSON.stringify(output)).not.toContain("goto");
  });

  it.each([429, 500, 503])("[upstream-failure] fails instead of reporting no news on HTTP %s", async (status) => {
    fetchMock.mockImplementation(async () => json({ message: "unavailable" }, status));
    await expect(exec({ query: "interest rates" })).rejects.toThrow(`Serper API error: HTTP ${status}`);
  });

  it.each([
    [{}, /'query' is required/],
    [{ query: "a" }, /'query' must be at least 2 characters/],
    [{ query: 5 }, /'query' must be a string/],
    [{ query: "rates", num_results: 0 }, /'num_results' must be an integer/],
    [{ query: "rates", num_results: Number.NaN }, /'num_results' must be an integer/],
    [{ query: "rates", time_range: "decade" }, /'time_range' must be one of/],
    [{ query: "rates", country: "Atlantis" }, /country/],
  ])("refuses bad input before spending a search: %j", async (input, message) => {
    await expect(exec(input)).rejects.toThrow(message);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says so when the search key is missing", async () => {
    delete process.env.SERPER_API_KEY;
    await expect(exec({ query: "interest rates" })).rejects.toThrow("SERPER_API_KEY is not set");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
