import { describe, expect, it } from "vitest";
import { readsLongValuesWithin } from "../test-support/long-values.js";
import { MAX_HOSTNAME_CHARS, MAX_URL_CHARS, requireHost, socketHost, splitPort, toBareHost, toFetchUrl, toTypedHost } from "./target-input.js";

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
    ["https:/example.com", "example.com"],
    ["HTTP:example.com/a", "example.com"],
    ["https:///example.com", "example.com"],
    ["https:\\\\example.com\\@other.test", "example.com"],
    ["https://a@b@example.com/", "example.com"],
    ["http:8080", "http"], // a host named http and its port
    ["https.example.com", "https.example.com"],
    ["www.www.example.com", "www.example.com"],
    ["https:", ""],
    ["https:///path", ""],
    ["https:/[2001:db8::1]:8443/", "[2001:db8::1]"],
    ["ftp:", ""],
    ["https://https://example.com", ""],
    ["www.", ""],
    ["https://www.:443/", ""],
    ["exa mple.com", ""],
    ["https://exa%20mple.com/", ""],
    ["https://us%40er:p%20w@example.com/a%20b?c=d e", "example.com"], // only the host counts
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
  ])("returns no host for %s", (_name, raw) => {
    expect(toBareHost(raw)).toBe("");
    expect(toTypedHost(raw)).toBe("");
  });

  it.each([["toBareHost", toBareHost], ["toTypedHost", toTypedHost], ["toFetchUrl", toFetchUrl]])("%s answers long values within the time budget", async (_name, read) => {
    for (const length of [MAX_URL_CHARS - 200, 60_000]) {
      expect(await readsLongValuesWithin(1_500, length, read)).toBe(true);
    }
  }, 300_000);
});

describe("toTypedHost keeps what toBareHost cuts or changes in the host itself", () => {
  it.each([
    ["https://WWW.Example.com:8443/a?b#c", "WWW.Example.com:8443", "example.com"],
    ["user:pass@example.com.", "example.com.", "example.com"],
    ["//www.example.com", "www.example.com", "example.com"],
    ["https://[2001:db8::1]:8443/", "[2001:db8::1]:8443", "[2001:db8::1]"],
    ["2001:db8::1", "2001:db8::1", "2001:db8::1"], // its last group is not a port
    ["https://", "", ""],
    ["", "", ""],
  ])("%j", (raw, typed, bare) => {
    expect(toTypedHost(raw)).toBe(typed);
    expect(toBareHost(raw)).toBe(bare);
  });
});

it.each([
  ["example.com:8443", "example.com", "8443"],
  ["example.com:", "example.com", ""],
  ["example.com:abc", "example.com:abc", ""],
  ["[2001:db8::1]:8443", "[2001:db8::1]", "8443"],
  ["2001:db8::1", "2001:db8::1", ""],
  ["example.com", "example.com", ""],
])("splitPort %j", (typed, host, port) => expect(splitPort(typed)).toEqual({ host, port }));

it.each([
  ["[2001:db8::1]", "2001:db8::1"],
  ["2001:db8::1", "2001:db8::1"],
  ["example.com", "example.com"],
  ["[]", "[]"], // never the empty string: a socket reads that as localhost
  ["[example.com]", "[example.com]"],
  ["[::ffff:192.0.2.1]", "::ffff:192.0.2.1"],
  ["[::FFFF:C000:201]", "::FFFF:C000:201"], // as typed, not as a URL parser rewrites it
  ["[::ffff:192.0.2.256]", "[::ffff:192.0.2.256]"],
  ["[::ffff:192.0.2]", "[::ffff:192.0.2]"],
  ["[192.0.2.1]", "[192.0.2.1]"],
  ["[1::2::3]", "[1::2::3]"],
  ["[::1]/x[]", "[::1]/x[]"], // a URL parser reads an address and a path here
  ["[::1\n]", "[::1\n]"], // and drops the line break here
  ["[fe80::1%eth0]", "[fe80::1%eth0]"], // a zone never gets here: no host is read from a value with a %
])("socketHost %j", (host, want) => expect(socketHost(host)).toBe(want));

it("reads no host from an address with a zone", () => {
  for (const raw of ["[fe80::1%eth0]", "https://[fe80::1%25eth0]:443/", "fe80::1%eth0"]) {
    expect(toBareHost(raw), raw).toBe("");
    expect(toTypedHost(raw), raw).toBe("");
  }
});

it("requireHost says that a value is too long, not that it holds no host", () => {
  expect(() => requireHost("", "url", `https://example.com/${"x".repeat(MAX_URL_CHARS)}`)).toThrow(`'url' is too long: it can have at most ${MAX_URL_CHARS} characters.`);
  expect(() => requireHost("", "url", ` ${"x".repeat(MAX_URL_CHARS)} `)).toThrow("a host is required");
});

it("requireHost returns the host, or refuses naming the field and what to send", () => {
  expect(requireHost("example.com")).toBe("example.com");
  expect(() => requireHost("", "url")).toThrow(expect.objectContaining({
    isCapabilityRefusal: true,
    message: "'url' must be one domain name or URL: a host is required.",
    details: expect.objectContaining({ field: "url", fix: "Send 'url' as a DNS hostname such as example.com." }),
  }));
});
