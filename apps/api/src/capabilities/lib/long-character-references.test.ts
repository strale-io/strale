/**
 * parse5 throws "Invalid code point NaN" on a character reference of hundreds
 * of digits, and every reader of web pages here goes through it. One such
 * reference must not cost the page.
 */
import { describe, expect, it } from "vitest";
import { parse } from "parse5";
import { extractStructuredCompanyMetadata } from "../../lib/company-enrich/structured-metadata.js";
import { prepareHtmlForParse } from "./html-parse-bound.js";
import { HEADINGS, livePage, openTags } from "./html-tags.js";
import { readPageLinks } from "./page-links.js";
import { convertHtmlToMarkdownSync } from "./readability-convert-sync.js";

const A = `&#x${"0".repeat(400)}41;`;
const NONE = `&#${"9".repeat(400)};`;

describe("a character reference of hundreds of digits", () => {
  it("in an attribute read by html-tags", () => {
    const [meta, h1] = openTags(livePage(`<meta content="x${A} ${NONE}"><h1 title='${A}"b"'>T</h1>`), "meta", ...HEADINGS);
    expect(meta!.attr("content")).toBe("xA \ufffd");
    expect(h1!.attr("title")).toBe('A"b"');
  });

  it("in an address and in a link's text", () => {
    expect(readPageLinks(`<a href="/${A}?a=1&b=2">${A}${NONE}</a><a href="/next">Next</a>`).links)
      .toMatchObject([{ href: "/A?a=1&b=2", text: "A\ufffd" }, { href: "/next", text: "Next" }]);
  });

  it("in a page turned into Markdown", () => {
    const words = "This page explains how the example works, step by step. ".repeat(10);
    const { markdown } = convertHtmlToMarkdownSync(`<html><body><article><h1>Title</h1><p>${words}${A}${NONE}</p></article></body></html>`, "https://example.com/");
    expect(markdown).toContain("step by step. A\ufffd");
  });

  it("made by the bound itself, when it drops the tag between \"&#x\" and the digits", () => {
    const deep = `<body>${"<div>".repeat(3000)}&#x<div>${"0".repeat(400)}41; text`;
    expect(() => parse(prepareHtmlForParse(deep))).not.toThrow();
    expect(prepareHtmlForParse(deep)).toContain("&#x41; text");
  });

  it("in a company's JSON-LD, where it is plain text and stays as written", () => {
    const name = `Example &#1234567890; ${A}`;
    const html = `<html><head><script type="application/ld+json">${JSON.stringify({ "@type": "Organization", name })}</script></head></html>`;
    expect(extractStructuredCompanyMetadata(html, "https://example.com/").company_name).toBe(name);
  });

  it("in a company's own page details", () => {
    expect(extractStructuredCompanyMetadata(`<html><head><title>Example ${A}</title><meta property="og:description" content="Made by ${A}"></head><body></body></html>`, "https://example.com/"))
      .toMatchObject({ description: "Made by A" });
  });
});
