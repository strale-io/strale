/**
 * parse5 throws "Invalid code point NaN" on a character reference of hundreds
 * of digits, and every reader of web pages here goes through it. One such
 * reference must not cost the page.
 */
import { describe, expect, it } from "vitest";
import { extractStructuredCompanyMetadata } from "../../lib/company-enrich/structured-metadata.js";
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

  it("in a company's own page details", () => {
    expect(extractStructuredCompanyMetadata(`<html><head><title>Example ${A}</title><meta property="og:description" content="Made by ${A}"></head><body></body></html>`, "https://example.com/"))
      .toMatchObject({ description: "Made by A" });
  });
});
