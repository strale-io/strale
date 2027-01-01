/**
 * A relative link is a few characters that stand for the whole address of the
 * page. Until the third review of this change (2027-01-01) a small feed or
 * page of them at a long address came out hundreds of times its own size.
 * These count the characters produced, not the time it takes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetchMock } = vi.hoisted(() => ({ safeFetchMock: vi.fn() }));
vi.mock("../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/safe-fetch.js")>()),
  safeFetch: safeFetchMock,
}));
vi.mock("../lib/url-validator.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/url-validator.js")>()),
  validateUrl: vi.fn().mockResolvedValue(undefined),
}));

import { getDirectExecutor } from "./index.js";
import "./url-to-text.js";

/** What the tool may write, with a little for the marks between its parts. */
const LIMIT = 8 * 1024 * 1024 + 100_000;
const at = (length: number) => `https://example.com/${"d".repeat(length - 21)}/`;

/** `landed` is the address after redirects. */
const serve = (body: string, landed: string, type = "text/html") => safeFetchMock.mockImplementation(async () =>
  Object.defineProperty(new Response(body, { headers: { "content-type": type } }), "url", { value: landed }));
const read = async (input: object) =>
  (await getDirectExecutor("url-to-text")!({ url: "https://example.com/start", ...input })).output as Record<string, any>;
const FEED = (entries: number) => `<feed>${"<entry><link href=a>".repeat(entries)}</feed>`;

beforeEach(() => safeFetchMock.mockReset());

describe("url-to-text writes a bounded text", () => {
  it.each(["main_text", "markdown"])("for a feed of relative links at a long address, as %s", async (format) => {
    const address = at(950);
    serve(FEED(20_000), address, "application/atom+xml");
    const first = await read({ format });
    expect(first.total_characters).toBeLessThan(LIMIT);
    expect(first).toMatchObject({ truncated: true, next_start: 50_000, format });
    // The last part says that the page goes on, and that there is no more to ask for. It ends with a whole address.
    const last = await read({ format, start: first.total_characters - 4_000 });
    expect(last).toMatchObject({ truncated: true, next_start: null });
    expect(last.text.endsWith(`${address}a`) || last.text.endsWith(`](${address}a)`)).toBe(true);
  });

  it.each(["main_text", "markdown"])("for a feed that a redirect took to a longer address, as %s", async (format) => {
    serve(FEED(2_000).replace("</feed>", "<entry><title>T</title><link href=/root></entry></feed>"), at(12_000), "application/atom+xml");
    const answer = await read({ format });
    expect(answer.total_characters).toBeLessThan(100_000);
    // No half address: a link stays as the feed has it, and one that needs only the site is whole.
    expect(answer.text).not.toContain("ddd");
    expect(answer).toMatchObject({ truncated: false, next_start: null });
    expect(answer.text.endsWith(format === "markdown" ? "## [T](https://example.com/root)" : "T\nhttps://example.com/root")).toBe(true);
  });

  it.each([
    ["links", "<a href=a>x</a> "],
    ["links around blocks", "<a href=a><p>x<p>y</a>"],
    ["links in a list", "<li><a href=a>x</a>"],
    ["links in table cells", "<table><tr><td><a href=a>x</a><td>y</table>"],
  ])("for a page of %s at a long address", async (_name, piece) => {
    serve(piece.repeat(20_000), at(950));
    const first = await read({ format: "markdown" });
    expect(first.total_characters).toBeLessThan(LIMIT);
    expect(first).toMatchObject({ truncated: true, format: "markdown" });
    expect(await read({ format: "markdown", start: first.total_characters - 10 })).toMatchObject({ truncated: true, next_start: null });
  });

  it("for a page that a redirect took to a longer address", async () => {
    serve(`<p>Words</p>${"<a href=a>x</a> ".repeat(2_000)}<a href=/root>Root</a> <a href=https://other.example/b>Other</a>`, at(12_000));
    const { text, total_characters, truncated } = await read({ format: "markdown" });
    expect(total_characters).toBeLessThan(5_000);
    expect(truncated).toBe(false);
    expect(text.startsWith("Words\n\nx x x")).toBe(true);
    expect(text.endsWith("x [Root](https://example.com/root) [Other](https://other.example/b)")).toBe(true);
  });

  it("for a page whose <base> is long", async () => {
    serve(`<base href="/${"b".repeat(480)}/">${"<a href=a>x</a> ".repeat(30_000)}`, "https://example.com/");
    const answer = await read({ format: "markdown" });
    expect(answer.total_characters).toBeLessThan(LIMIT);
    expect(answer.truncated).toBe(true);
  });

  it("for a table whose cells span many columns and rows", async () => {
    serve(`<p>Words</p><table>${'<tr><td>a<td colspan=1000 rowspan=1000>b'.repeat(5_000)}</table>`, "https://example.com/");
    expect((await read({ format: "markdown" })).total_characters).toBeLessThan(400_000);
  });

  it("and does not count what it leaves out", async () => {
    const words = "Words ".repeat(4_000).trim();
    // Hidden links that come to more than the whole limit, before the page's own text.
    serve(`${`<div hidden>${"<a href=a>x</a> ".repeat(1_000)}</div>`.repeat(12)}<p>${words}</p>`, at(950));
    expect(await read({ format: "markdown" })).toMatchObject({ text: words, format: "markdown", truncated: false, next_start: null });
  });
});
