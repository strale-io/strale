import { describe, expect, it } from "vitest";
import { toBareHost, toFetchUrl } from "./target-input.js";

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
