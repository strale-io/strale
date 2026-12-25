/**
 * url-to-text and web-extract read pages the caller points them at. The work
 * must grow with the size of the page, whatever its markup looks like.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

const { safeFetchMock, fetchRenderedHtml } = vi.hoisted(() => ({
  safeFetchMock: vi.fn(),
  fetchRenderedHtml: vi.fn(),
}));

vi.mock("../../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/safe-fetch.js")>()),
  safeFetch: safeFetchMock,
}));
vi.mock("../../lib/url-validator.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/url-validator.js")>()),
  validateUrl: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./browserless-extract.js", () => ({ fetchRenderedHtml }));
vi.mock("./llm-extract.js", () => ({ extractJsonWithLlm: vi.fn(async () => ({})) }));

import { getDirectExecutor } from "../index.js";
import "../url-to-text.js";
import "../web-extract.js";

beforeAll(() => {
  process.env.BROWSERLESS_URL = "https://chromium.test";
  process.env.BROWSERLESS_API_KEY = "test-token";
  process.env.ANTHROPIC_API_KEY = "test-key";
});

const SIZE = 256 * 1024;
const fill = (piece: string) => piece.repeat(Math.ceil(SIZE / piece.length));

const PAGES: Array<[string, string]> = [
  ["many '<' with no '>'", fill("<a")],
  ["many block tags with no '>'", fill("<p")],
  ["many cell tags with no '>'", fill("<td")],
  ["script tags that are never closed", fill("<script>")],
  ["style tags that are never closed", fill("<style>")],
  ["nav tags that are never closed", fill("<nav>")],
  ["footer tags that are never closed", fill("<footer>")],
  ["svg tags that are never closed", fill("<svg>")],
  ["'<script' many times, then one close", `${fill("<script")}></script>`],
  ["title tags that are never closed", fill("<title>")],
  ["'<title' with no '>'", fill("<title")],
  ["title tags followed by other tags", fill("<title><b>")],
  ["'<meta' with no '>'", fill("<meta")],
  ["'<html' with no '>'", fill("<html")],
  ["meta tags that name a description and give none", `${fill('<meta name="description" ')}`],
  ["one meta tag with a very long run of names", `<meta ${fill('name="description" ')}>`],
  ["one meta tag with a very long run of values", `<meta ${fill('content="x" ')}>`],
  ["one html tag with a very long run of attributes", `<html ${fill("lang= ")}>`],
  ["'<br' before a very long run of spaces", `<br${" ".repeat(SIZE)}`],
];

/** CPU milliseconds, so a loaded CI machine does not change the result. */
async function cpuMs(work: () => Promise<unknown>): Promise<number> {
  const since = process.cpuUsage();
  await work();
  const d = process.cpuUsage(since);
  return (d.user + d.system) / 1000;
}

describe("url-to-text on unfinished markup", () => {
  it.each(PAGES)("%s", async (_name, html) => {
    safeFetchMock.mockResolvedValueOnce(new Response(html, { headers: { "content-type": "text/html" } }));
    expect(await cpuMs(() => getDirectExecutor("url-to-text")!({ url: "https://example.test/a" }))).toBeLessThan(1_500);
  }, 60_000);
});

describe("web-extract on unfinished markup", () => {
  it.each(PAGES)("%s", async (_name, html) => {
    fetchRenderedHtml.mockResolvedValueOnce(html);
    expect(await cpuMs(() => getDirectExecutor("web-extract")!({ url: "https://example.com/a" }))).toBeLessThan(1_500);
  }, 60_000);
});
