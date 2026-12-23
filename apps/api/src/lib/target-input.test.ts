import { describe, expect, it } from "vitest";
import { longValues, withinBudget } from "../test-support/long-values.js";
import { MAX_HOSTNAME_CHARS, MAX_URL_CHARS, toBareHost, toFetchUrl } from "./target-input.js";

describe("toFetchUrl", () => {
  it.each([
    ["example.com", "https://example.com"],
    ["  example.com/path ", "https://example.com/path"],
    ["httpbin.org", "https://httpbin.org"],          // REGRESSION: startsWith("http") skipped the scheme
    ["httpstat.us/200", "https://httpstat.us/200"],
    ["HTTPS://Example.com/a", "https://Example.com/a"], // REGRESSION: uppercase scheme was re-prefixed, then kept upper-case
    ["Http://Example.com", "http://Example.com"],
    ["https:/example.com", "https://example.com/"],   // as on main: the URL parser completes the slashes
    ["http:example.com/a", "http://example.com/a"],
    ["HTTPS:/Example.com", "https://example.com/"],
    ["http://example.com", "http://example.com"],
    ["//example.com/x", "https://example.com/x"],
    ["", ""],
  ])("%s -> %s", (raw, want) => expect(toFetchUrl(raw)).toBe(want));
});

describe("toBareHost", () => {
  it.each([
    ["https://example.com/path", "example.com"],
    ["www.Example.COM.", "example.com"],
    ["example.com/", "example.com"],
    ["example.com:8443/a?b=1#c", "example.com"],
    ["HTTPS://user:pw@www.Example.com:443/x", "example.com"],
    ["example.com?x=1", "example.com"],
    ["  Example.com  ", "example.com"],
    ["", ""],
  ])("%s -> %s", (raw, want) => expect(toBareHost(raw)).toBe(want));
});

describe("toBareHost bounds the length of what it reads", () => {
  const label = "a".repeat(63);
  const longest = `${label}.${label}.${label}.${"b".repeat(61)}`;

  it("keeps the longest valid hostname, with or without a scheme, port, path and trailing dots", () => {
    expect(longest).toHaveLength(MAX_HOSTNAME_CHARS);
    expect(toBareHost(longest)).toBe(longest);
    expect(toBareHost(`https://${longest}..:443/a?b#c`)).toBe(longest);
  });

  it("keeps the host of a long URL up to the URL limit", () => {
    const start = "https://www.example.com/?q=";
    expect(toBareHost(start + "x".repeat(MAX_URL_CHARS - start.length))).toBe("example.com");
  });

  it.each([
    ["a hostname over the limit", `a${longest}`],
    ["a URL over the limit", `https://example.com/${"x".repeat(MAX_URL_CHARS)}`],
    ["a value spread over lines", "example.com/a\nexample.org"],
  ])("returns no host for %s", (_name, raw) => expect(toBareHost(raw)).toBe(""));

  it.each([8_000, 60_000])("answers long values within the time budget (%i characters)", async (length) => {
    expect(await withinBudget(500, (attempt) => longValues(length, attempt).forEach(toBareHost))).toBe(true);
  }, 120_000);

  it("toFetchUrl answers long values within the time budget", async () => {
    expect(await withinBudget(500, (attempt) => longValues(60_000, attempt).forEach(toFetchUrl))).toBe(true);
  }, 120_000);
});
