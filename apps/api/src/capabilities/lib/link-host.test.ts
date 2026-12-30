import { describe, expect, it } from "vitest";
import { hostSpan, hostWork, PAGE_HOST_CHARS, pageHostBudget } from "./link-host.js";
import { addressKey } from "./link-probe.js";

/** Different characters, so that the conversion to ASCII cannot take a short cut. */
const han = (length: number, n = 0) => String.fromCharCode(...Array.from({ length }, (_x, c) => 0x4e00 + ((c * 7 + n * 13) % 5000)));

describe("the host in an address as written", () => {
  it.each([
    ["https://example.com/a", "example.com"], ["//example.com?x", "example.com"], [" \\/example.com#x", "example.com"],
    ["ht\ntp://u:p@example.com:8/", "u:p@example.com:8"], ["http:example.com", "example.com"], ["http://", ""],
    ["/a//b", null], ["a/b:c", null], ["?u=http://x", null], ["", null],
  ])("%j", (written, host) => {
    const span = hostSpan(written);
    expect(span && written.slice(...span)).toBe(host);
  });

  it("only an international name is work, and one that cannot exist is refused", () => {
    expect(hostWork(`https://${"a".repeat(300)}.com/`)).toBe(0);
    expect(hostWork("/中文")).toBe(0);
    expect(hostWork("https://例え.jp/")).toBe(5);
    expect(hostWork(`//${han(63)}.${han(63)}/`)).toBe(127);
    expect(hostWork(`//${han(63)}。${han(63)}/`)).toBe(127); // an ideographic full stop divides too
    expect(hostWork(`//${han(64)}.jp/`)).toBe(Infinity);
    expect(hostWork(`//${Array(5).fill(han(60)).join(".")}/`)).toBe(Infinity);
    expect(hostWork(`//${encodeURIComponent(han(20))}.jp/`)).toBe(183); // written with escapes a short name is long
    expect(hostWork(`//${encodeURIComponent(han(40))}.jp/`)).toBe(Infinity);
  });

  it("a page has a budget of characters to convert, and plain hosts do not use it", () => {
    const may = pageHostBudget();
    const link = `//${han(50)}/`;
    for (let n = 0; n < PAGE_HOST_CHARS / 50; n++) expect(may(link)).toBe(true);
    expect(may(link)).toBe(false);
    expect(may("https://example.com/")).toBe(true);
    expect(may("/relative")).toBe(true);
  });

  it("converting everything the budget lets through is quick", () => {
    const may = pageHostBudget();
    const links = Array.from({ length: 5000 }, (_, n) => `//${[63, 63, 63, 61].map((l, i) => han(l, n + i)).join(".")}/`).filter(may);
    expect(links.length).toBeLessThan(1000);
    const start = process.cpuUsage().user;
    for (const link of links) URL.parse(link, "https://example.com/");
    expect((process.cpuUsage().user - start) / 1000).toBeLessThan(400); // about 70 on an idle machine; 5,000 such names took over 1,000
  });
});

describe("what an IP address counts as", () => {
  it.each([
    ["192.0.2.1", 4, "192.0.2.1"], ["::ffff:192.0.2.1", 6, "192.0.2.1"],
    ["2001:db8:1:2:3:4:5:6", 6, "2001:db8:1:2::/64"], ["2001:db8:1:2::9", 6, "2001:db8:1:2::/64"], ["2001:db8::1", 6, "2001:db8:0:0::/64"], ["::1", 6, "0:0:0:0::/64"],
  ])("%s", (address, family, key) => expect(addressKey({ address, family })).toBe(key));
});
