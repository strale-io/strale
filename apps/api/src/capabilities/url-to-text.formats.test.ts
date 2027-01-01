/**
 * url-to-text's formats, its parts and the characters it reads. What it
 * returned before 2027-01-01 for a caller who sends only 'url' is the first
 * case; the corrections to that text are the second.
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

import { CapabilityRefusalError } from "../lib/capability-refusal.js";
import { getDirectExecutor } from "./index.js";
import "./url-to-text.js";

const PAGE = '<html lang="en"><head><title>T</title></head><body><div class="menu"><a href="/">Home</a></div><div hidden>later</div><h1>Head</h1><p>See <a href="/x">this</a>.</p></body></html>';

const serve = (body: string | Uint8Array, type = "text/html; charset=utf-8") =>
  safeFetchMock.mockImplementation(async () => new Response(body, { headers: { "content-type": type } }));
const read = async (input: object = {}) =>
  (await getDirectExecutor("url-to-text")!({ url: "https://example.com/a/b", ...input })).output as Record<string, any>;

beforeEach(() => safeFetchMock.mockReset());

describe("url-to-text formats", () => {
  it("returns the whole page to a caller who sends only 'url', as before", async () => {
    serve(PAGE);
    const whole = await read();
    expect(whole).toEqual({
      text: "T \n Home \nlater\nHead\nSee this .", title: "T", meta_description: null, language: "en", url: "https://example.com/a/b",
      truncated: false, total_characters: 31, next_start: null,
    });
    expect(await read({ format: "text", start: 0 })).toEqual(whole);
    expect(await read({ format: "", start: null })).toEqual(whole);
  });

  it("returns the main content as text or as Markdown", async () => {
    serve(PAGE);
    expect((await read({ format: "main_text" })).text).toBe("Head\nSee this.");
    for (const format of ["markdown", "md", " Markdown "]) {
      expect((await read({ format })).text).toBe("# Head\n\nSee [this](https://example.com/x).");
    }
  });

  it("returns a file that is not a web page as it stands", async () => {
    serve("# Title\n\n<b>a</b> < b &amp; c\n", "text/plain");
    expect((await read({ format: "markdown" })).text).toBe("# Title\n\n<b>a</b> < b &amp; c");
  });

  it.each([{ format: "pdf" }, { format: 1 }, { start: -1 }, { start: 1.5 }, { start: "x" }])("refuses %j before it reads the page", async (input) => {
    await expect(read(input)).rejects.toBeInstanceOf(CapabilityRefusalError);
    expect(safeFetchMock).not.toHaveBeenCalled();
  });
});

describe("url-to-text in parts", () => {
  it.each(["text", "markdown"])("gives a long page whole over several calls, as %s", async (format) => {
    const long = `${"a".repeat(49_999)}😀${"b".repeat(60_000)}`;
    serve(`<p>${long}</p>`);
    const parts: Record<string, any>[] = [];
    for (let start: number | null = 0; start !== null; start = parts.at(-1)!.next_start) parts.push(await read({ format, start }));
    expect(parts.map((p) => p.text).join("")).toBe(long);
    expect(parts.map((p) => [p.truncated, p.next_start])).toEqual([[true, 49_999], [true, 99_999], [false, null]]);
    expect(parts[0].total_characters).toBe(110_001);
  });

  it("refuses a start past the end, and any start for a PDF", async () => {
    serve(PAGE);
    await expect(read({ start: 31 })).rejects.toThrow(/has 31 characters/);
    serve("%PDF-1.7", "application/pdf");
    await expect(read({ start: 10 })).rejects.toThrow(/returns a PDF/);
  });
});

describe("url-to-text characters", () => {
  it("decodes every character reference, once, and leaves addresses alone", async () => {
    serve("<title>It&#x27;s</title><p>&copy; 2027 &mdash; caf&eacute; &#128512; &#55357;&#56832; &amp;lt; ?a=1&copy=2&#xfeff;&#8217;</p>");
    const { title, text } = await read();
    expect(title).toBe("It's");
    expect(text).toContain("© 2027 — café 😀 😀 &lt; ?a=1&copy=2’");
  });

  it("reads a page in its own character set, from the header or the page", async () => {
    serve(Buffer.from("<p>Malm\xf6</p>", "latin1"), "text/html; charset=ISO-8859-1");
    expect((await read()).text).toBe("Malmö");
    serve(Buffer.from('<meta charset="windows-1252"><p>Malm\xf6 \x96 5</p>', "latin1"), "text/html");
    expect((await read()).text).toBe("Malmö – 5");
  });
});
