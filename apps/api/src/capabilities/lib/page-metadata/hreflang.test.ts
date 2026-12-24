import { describe, expect, it } from "vitest";
import { pageText } from "./head-values.js";
import { ALTERNATE_LIMIT, codeIssues, HREFLANG_TAG_LIMIT, readHreflang } from "./hreflang.js";
import { ISO_15924, ISO_3166_1, ISO_639_1 } from "./language-codes.js";

const PAGE = "https://example.com/en/";
const link = (code: string, href: string) => `<link rel="alternate" hreflang="${code}" href="${href}">`;
const read = (head: string, { page = PAGE, canonical = null as string | null, limits = [] as string[] } = {}) =>
  readHreflang(pageText(`<html><head>${head}</head><body></body></html>`), page, canonical, limits);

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
    expect(read(only, { canonical: "https://example.com/sv/#top" }).self_reference).toEqual({ found: true, matches: "canonical_url" });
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
    expect(readHreflang(pageText(page), PAGE, null, []).alternates.map((a) => a.issues)).toEqual([[], ["outside_head"]]);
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
});
