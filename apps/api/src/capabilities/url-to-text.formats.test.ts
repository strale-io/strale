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
      truncated: false, total_characters: 31, next_start: null, format: "text",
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

  // Charged as empty answers until the first review of this change (2027-01-01).
  it.each(["main_text", "markdown"])("gives the whole page, and says so, when a page hides its own content, as %s", async (format) => {
    serve('<div style="visibility:hidden"><h1>Price</h1><p>All of it</p></div>');
    expect(await read({ format })).toMatchObject({ text: "Price\nAll of it", format: "text" });
    serve(`<p>We use cookies</p><div style="visibility:hidden"><h1>Price</h1><p>${"All of it. ".repeat(20)}</p></div>`);
    const answer = await read({ format });
    expect(answer.format).toBe("text");
    expect(answer.text).toContain("All of it. All of it.");
    serve(`<p>A page</p><div hidden>later</div>`);
    expect(await read({ format })).toMatchObject({ text: "A page", format });
  });

  it.each(["main_text", "markdown"])("refuses a page without text, uncharged, as %s", async (format) => {
    for (const [body, type] of [["<div id=root></div><script>go()</script>", "text/html"], [" \n", "text/plain"], ["", ""],
      ["<title>App</title><noscript>You need to enable JavaScript to run this app.</noscript><div id=root></div>", "text/html"]]) {
      serve(body, type);
      await expect(read({ format })).rejects.toThrow(/has none as the server sends it/);
    }
  });

  it("names the part for browsers without JavaScript when that is all a page has, and gives it without a format", async () => {
    serve("<title>App</title><noscript><article><h1>Head</h1><p>The whole article.</p></article></noscript>");
    await expect(read({ format: "markdown" })).rejects.toThrow(/or only a title or a part for browsers without JavaScript/);
    expect((await read()).text).toContain("The whole article.");
  });

  it("ends a hidden cell or row without an end tag where the next one begins", async () => {
    serve("<p>Prices</p><table><tr><td>a<td hidden>secret<td>b<tr hidden><td>no<td>no<tr><td>c<td>d</table><p>After</p>");
    const { text } = await read({ format: "markdown" });
    expect(text).not.toMatch(/secret|no/);
    expect(text).toContain("| a | b |");
    expect(text).toContain("| c | d |");
    expect(text).toContain("After");
  });

  it("reads links against the address and the first <base>, and leaves out a script's", async () => {
    serve('<p><a href="?q=1">q</a> <a href="//o.example/x">o</a> <a href="java\nscript:go()">s</a> <a href="b c">b</a> <a href="mailto:a@b.example">m</a></p>');
    expect((await read({ format: "markdown" })).text).toBe("[q](https://example.com/a/b?q=1) [o](https://o.example/x) s [b](https://example.com/a/b%20c) [m](mailto:a@b.example)");
    serve('<base href="/r/?z=1"><base href="/no/"><p><a href="x">x</a> <a href="/y">y</a></p>');
    expect((await read({ format: "markdown" })).text).toBe("[x](https://example.com/r/x) [y](https://example.com/y)");
  });

  it("reads the entries of a feed", async () => {
    serve(`<?xml version="1.0"?><!-- <html> --><rss version="2.0"><channel><title>News &amp;amp; more</title><link>https://example.com/</link><image><title>Logo</title></image>
      <item><title>Feed Rates cut</title><link>https://example.com/1?a=1&amp;b=2</link><pubDate>Fri, 01 Jan 2027</pubDate><description>&lt;p&gt;Body &lt;a href="/x"&gt;one&lt;/a&gt;&lt;script&gt;</description></item>
      <item><title><![CDATA[Storm <now>]]></title><guid>7</guid><description><![CDATA[<p>Two</p>]]></description><content:encoded><![CDATA[<p>All of two</p>]]></content:encoded></item></channel></rss>`, "application/rss+xml");
    expect(await read({ format: "main_text" })).toMatchObject({
      format: "main_text", text: "News & more\nhttps://example.com/\n\nFeed Rates cut\nhttps://example.com/1?a=1&b=2\nFri, 01 Jan 2027\nBody one\n\nStorm <now>\nAll of two",
    });
    expect((await read({ format: "markdown" })).text).toBe([
      "# [News & more](https://example.com/)", "## [Feed Rates cut](https://example.com/1?a=1&b=2)", "Fri, 01 Jan 2027", "Body [one](https://example.com/x)", "## Storm <now>", "All of two",
    ].join("\n\n"));
    serve('<feed xmlns="http://www.w3.org/2005/Atom"><title>F</title><entry><title type="html">A &lt;b&gt;b&lt;/b&gt;</title><link rel="self" href="/s"/><link href="/a"/><updated>2027-01-01</updated><content type="xhtml"><div>Hi</div></content></entry></feed>', "text/xml");
    expect((await read({ format: "markdown" })).text).toBe("# F\n\n## [A b](https://example.com/a)\n\n2027-01-01\n\nHi");
    expect((await read({ format: "main_text" })).text).toBe("F\n\nA b\nhttps://example.com/a\n2027-01-01\nHi");
  });

  it("keeps the title, link and date of a feed entry whose content looks like a page", async () => {
    const entry = (content: string) => `<feed><title>F</title><entry><title data-x="a>b">v2.0</title><link href="https://example.com/2"/><updated>2027-01-01</updated><content type="html"><![CDATA[${content}]]></content></entry></feed>`;
    const long = "All of it. ".repeat(30).trim();
    for (const [content, text, markdown] of [
      ["<h1>Changes</h1><p>Fix</p>", "Changes\nFix", "# Changes\n\nFix"],
      [`<main><p>${long}</p></main>`, long, long],
    ] as const) {
      serve(entry(content), "application/atom+xml");
      expect((await read({ format: "main_text" })).text).toBe(`F\n\nv2.0\nhttps://example.com/2\n2027-01-01\n${text}`);
      expect((await read({ format: "markdown" })).text).toBe(`# F\n\n## [v2.0](https://example.com/2)\n\n2027-01-01\n\n${markdown}`);
    }
  });

  it("gives all the text of any other XML document, and says so", async () => {
    serve("<?xml version='1.0'?><order><title>First</title><total>5</total></order>", "application/xml");
    expect(await read({ format: "markdown" })).toMatchObject({ text: "First 5", format: "text" });
  });

  it("makes main content only of a page it can read quickly, and refuses a larger one uncharged", async () => {
    serve(`<p>a</p>${" ".repeat(4 * 1024 * 1024)}`);
    await expect(read({ format: "markdown" })).rejects.toThrow(/at most 4 MiB/);
    expect((await read()).text).toBe("a");
  });

  it("is not held up by a hostile page of the largest size", async () => {
    const unit = "<a href=/a><h1>x";
    serve(unit.repeat(1024 * 1024));
    const started = process.cpuUsage().user;
    await read({ format: "markdown" }).catch(() => undefined);
    serve(unit.repeat(256 * 1024));
    await read({ format: "markdown" });
    expect((process.cpuUsage().user - started) / 1e6).toBeLessThan(3);
  }, 60_000);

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

  it("reads a blank start as none", async () => {
    serve(PAGE);
    expect((await read({ start: " " })).next_start).toBeNull();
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

  it("reads UTF-8 as UTF-8 whatever the header or the page says", async () => {
    serve("<p>hé</p>", "text/html; charset=iso-8859-1");
    expect((await read()).text).toBe("hé");
    serve('<meta charset="windows-1252"><p>hé</p>', "text/html");
    expect((await read()).text).toBe("hé");
  });
});
