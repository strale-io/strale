import { describe, expect, it } from "vitest";
import { pageText } from "./head-values.js";
import { withoutBreaks } from "./breaks.js";
import { ALTERNATE_LIMIT, codeIssues, HREFLANG_TAG_LIMIT, readBase, readHreflang } from "./hreflang.js";
import { ISO_15924, ISO_3166_1, ISO_639_1 } from "./language-codes.js";

const PAGE = "https://example.com/en/";
const link = (code: string, href: string) => `<link rel="alternate" hreflang="${code}" href="${href}">`;
const readPage = (html: string, address = PAGE, limits: string[] = []) => {
  const page = pageText(html);
  return withoutBreaks(readHreflang(page, address, withoutBreaks(readBase(page, address)), limits));
};
const read = (head: string, { page = PAGE, limits = [] as string[] } = {}) =>
  readPage(`<html><head>${head}</head><body></body></html>`, page, limits);

describe("the code lists", () => {
  it("have the size of their sources and hold known codes", () => {
    expect([ISO_639_1.size, ISO_15924.size, ISO_3166_1.size]).toEqual([183, 226, 249]);
    expect(["en", "sv", "he", "nb"].every((c) => ISO_639_1.has(c))).toBe(true);
    expect(["latn", "hans", "hant"].every((c) => ISO_15924.has(c))).toBe(true);
    // Withdrawn or never assigned.
    expect(["iw", "in", "sh", "jp"].some((c) => ISO_639_1.has(c))).toBe(false);
    expect(["uk", "eu", "en", "xk"].some((c) => ISO_3166_1.has(c))).toBe(false);
  });
});

describe("codeIssues", () => {
  it.each([
    ["en", []], ["EN-gb", []], ["zh-Hant", []], ["zh-Hant-TW", []], ["x-default", []], ["X-Default", []],
    ["en-UK", ["region_not_iso_3166_1"]], ["es-419", ["region_not_iso_3166_1"]], ["en-EU", ["region_not_iso_3166_1"]],
    ["jp", ["language_not_iso_639_1"]], ["eng", ["language_not_iso_639_1"]], ["zz-ZZ", ["language_not_iso_639_1", "region_not_iso_3166_1"]],
    ["zh-Abcd", ["script_not_iso_15924"]], ["en_US", ["format_not_supported"]], ["en-US-x", ["format_not_supported"]],
    ["en-", ["format_not_supported"]], ["en-GB-Latn", ["format_not_supported"]], ["", ["code_missing"]],
  ])("%s → %j", (code, issues) => {
    expect(codeIssues(code)).toEqual(issues);
  });
});

describe("readHreflang", () => {
  it("lists every alternate with a self-reference and x-default", () => {
    const report = read(link("en", PAGE) + link("sv", "https://example.com/sv/?a=1&amp;b=2") + link("x-default", "https://example.com/"));
    expect(report).toMatchObject({
      count: 3, alternates_with_issues: 0, x_default: true, duplicates: [],
      self_reference: { found: true, matches: "page_address" },
      alternates: [
        { language: "en", url: PAGE, issues: [] },
        { language: "sv", url: "https://example.com/sv/?a=1&b=2", issues: [] },
        { language: "x-default", url: "https://example.com/", issues: [] },
      ],
    });
    expect(report.not_checked).toMatch(/HTTP Link header and the sitemap.*not read.*links back is not checked/);
  });

  it("says nothing about a self-reference when the page has no alternates", () => {
    expect(read("<title>x</title>")).toMatchObject({ count: 0, alternates: [], x_default: false, self_reference: null });
  });

  it("reports a missing self-reference, and one that matches only the canonical address", () => {
    const only = link("sv", "https://example.com/sv/");
    expect(read(only).self_reference).toEqual({ found: false, matches: null });
    expect(read(`${only}<link rel="canonical" href="https://example.com/sv/#top">`).self_reference).toEqual({ found: true, matches: "canonical_url" });
  });

  it.each(["&amp;", "&#038;", "&#38;", "&#x26;", "&"])("finds the page's own address written with %s", (and) => {
    const report = read(link("en", `https://example.com/?a=1${and}b=2`), { page: "https://example.com/?a=1&b=2" });
    expect(report.self_reference).toEqual({ found: true, matches: "page_address" });
    expect(report.alternates[0]!.url).toBe("https://example.com/?a=1&b=2");
  });

  it.each([
    `<link href="https://example.com/?p=1&#038;q=2" rel="canonical">`,
    `<link rel=canonical href=https://example.com/?p=1&amp;q=2>`,
    `<LINK REL='Canonical' HREF='/?p=1&q=2'>`,
  ])("reads the canonical address however it is written: %s", (canonical) => {
    expect(read(link("en", "https://example.com/?p=1&amp;q=2") + canonical).self_reference).toEqual({ found: true, matches: "canonical_url" });
  });

  it("reports duplicates without regard to case, and how many addresses they give", () => {
    const report = read(link("en-GB", "https://a.example/1") + link("en-gb", "https://a.example/2") + link("sv", "https://a.example/s") + link("sv", "https://a.example/s"));
    expect(report.duplicates).toEqual([
      { language: "en-GB", times: 2, distinct_addresses: 2 },
      { language: "sv", times: 2, distinct_addresses: 1 },
    ]);
  });

  it("marks addresses that are relative, without a scheme or missing, and resolves them against the base for the self-reference", () => {
    const report = read(`<base href="/en/">${link("en", "./")}${link("sv", "//example.com/sv/")}<link rel=alternate hreflang=da>`);
    expect(report.alternates).toEqual([
      { language: "en", url: "./", issues: ["address_not_absolute"] },
      { language: "sv", url: "//example.com/sv/", issues: ["address_not_absolute"] },
      { language: "da", url: null, issues: ["address_missing"] },
    ]);
    expect(report.self_reference).toEqual({ found: true, matches: "page_address" });
  });

  it("marks a tag after the head", () => {
    const page = `<head>${link("en", PAGE)}</head><body>${link("sv", "https://example.com/sv/")}</body>`;
    expect(readPage(page).alternates.map((a) => a.issues)).toEqual([[], ["outside_head"]]);
  });

  it("reads other quoting and attribute orders, and leaves feeds and other links out", () => {
    const report = read(
      `<LINK HREFLANG='de' HREF='https://example.com/de/?q=>' REL='Alternate'>` +
      `<link rel="alternate" type="application/rss+xml" hreflang="fr" href="https://example.com/feed">` +
      `<link rel="stylesheet" hreflang="it" href="https://example.com/x.css"><link rel="canonical" href="${PAGE}">`);
    expect(report.alternates).toEqual([{ language: "de", url: "https://example.com/de/?q=>", issues: [] }]);
  });

  it("caps what is returned and what is read, and says so", () => {
    const limits: string[] = [];
    const some = read(link("en", PAGE).repeat(ALTERNATE_LIMIT + 1), { limits });
    expect([some.count, some.alternates.length, limits.length]).toEqual([ALTERNATE_LIMIT + 1, ALTERNATE_LIMIT, 1]);
    limits.length = 0;
    expect(read(link("en", PAGE).repeat(HREFLANG_TAG_LIMIT + 5), { limits }).count).toBe(HREFLANG_TAG_LIMIT);
    expect(limits.join()).toContain("only the first 5,000 tags are read");
  });

  it("says when a code was cut and when a tag was too long to read", () => {
    const limits: string[] = [];
    expect(read(link("e".repeat(101), PAGE), { limits }).alternates[0]!.language).toHaveLength(100);
    expect(limits).toEqual(["hreflang: a language code was cut to 100 characters."]);
    limits.length = 0;
    expect(read(link("en", `${PAGE}?${"a".repeat(8_200)}`) + link("sv", PAGE), { limits }).count).toBe(1);
    expect(limits).toEqual(["hreflang: a link tag that does not end within 8,192 characters was not read."]);
    limits.length = 0;
    // hreflang comes after the long part; an icon written out in the page has none.
    read(`<link rel="alternate" href="${PAGE}?${"a".repeat(8_200)}" hreflang="en">`, { limits });
    expect(limits).toHaveLength(1);
    limits.length = 0;
    read(`<link rel="icon" href="data:image/png;base64,${"a".repeat(20_000)}">${link("en", PAGE)}`, { limits });
    expect(limits).toEqual([]);
  });
});
