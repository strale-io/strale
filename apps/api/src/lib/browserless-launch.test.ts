/**
 * Per DEC-20260504-A: regression test for the Browserless v2 per-request
 * launch-args helper. Asserts both the encoding shape (so a future edit
 * can't silently swap to a broken format) and the URL builder shape (so
 * call sites importing it can rely on the contract).
 */

import { describe, expect, it } from "vitest";
import {
  BROWSERLESS_LAUNCH_ARGS,
  PAGE_LOADING_RULES,
  buildBrowserlessRequestUrl,
  buildBrowserlessSocketUrl,
  stripToken,
} from "./browserless-launch.js";

describe("BROWSERLESS_LAUNCH_ARGS", () => {
  it("contains the four flags required for Railway-hosted chromium to launch", () => {
    expect([...BROWSERLESS_LAUNCH_ARGS]).toEqual([
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--disable-setuid-sandbox",
    ]);
  });
});

/** Every flag a session starts with, in order. */
const LAUNCH_ARGS = [...BROWSERLESS_LAUNCH_ARGS, ...PAGE_LOADING_RULES];

/** Browserless v1 reads flags as `--flag=value` parameters, v2 reads the launch JSON. */
function expectEveryFlag(address: string): void {
  const query = new URL(address).searchParams;
  expect(JSON.parse(Buffer.from(query.get("launch")!, "base64").toString())).toEqual({ args: LAUNCH_ARGS });
  for (const flag of LAUNCH_ARGS) {
    const at = flag.indexOf("=");
    expect(query.get(at < 0 ? flag : flag.slice(0, at)), flag).toBe(at < 0 ? "" : flag.slice(at + 1));
  }
  // The service reads the address as one HTTP request line, 16 KB at most.
  expect(address.length).toBeLessThan(14_000);
}

describe("buildBrowserlessRequestUrl", () => {
  it("is baseUrl + path + token with every launch flag", () => {
    const url = buildBrowserlessRequestUrl("http://chromium.railway.internal:8080", "/content", "strale-browser-2026");
    expect(url).toMatch(/^http:\/\/chromium\.railway\.internal:8080\/content\?token=strale-browser-2026&headless=new&launch=/);
    expectEveryFlag(url);
  });

  it("URL-encodes tokens with reserved characters", () => {
    const url = buildBrowserlessRequestUrl("https://example.com", "/content", "tok+with/special=chars");
    expect(url).toContain("token=tok%2Bwith%2Fspecial%3Dchars&");
    expectEveryFlag(url);
  });
});

describe("stripToken", () => {
  it("redacts ?token=<value> when token is the first query param", () => {
    const url = "https://production-sfo.browserless.io/content?token=secret123&launch=eyJhcmdzIjpbXX0=";
    expect(stripToken(url)).toBe(
      "https://production-sfo.browserless.io/content?token=<redacted>&launch=eyJhcmdzIjpbXX0=",
    );
  });

  it("redacts &token=<value> when token is not the first query param", () => {
    const url = "http://chromium.railway.internal:8080/content?launch=eyJhcmdzIjpbXX0=&token=secret123";
    expect(stripToken(url)).toBe(
      "http://chromium.railway.internal:8080/content?launch=eyJhcmdzIjpbXX0=&token=<redacted>",
    );
  });

  it("redacts URL-encoded tokens too (the encodeURIComponent path in buildBrowserlessRequestUrl)", () => {
    const url = buildBrowserlessRequestUrl(
      "http://chromium.railway.internal:8080",
      "/content",
      "tok+with/special=chars",
    );
    const stripped = stripToken(url);
    expect(stripped).not.toContain("tok%2Bwith");
    expect(stripped).not.toContain("tok+with");
    expect(stripped).toContain("token=<redacted>");
    // Launch payload must survive intact — it's the entire point of logging.
    expect(stripped).toBe(url.replace("tok%2Bwith%2Fspecial%3Dchars", "<redacted>"));
  });

  it("is a no-op on URLs with no token query param", () => {
    const url = "http://chromium.railway.internal:8080/content";
    expect(stripToken(url)).toBe(url);
  });

  it("redacts capitalised forms (Token=, TOKEN=) — exported helper must not silently miss case variants from upstream callers", () => {
    expect(stripToken("https://example.com/?Token=secret123")).toBe(
      "https://example.com/?Token=<redacted>",
    );
    expect(stripToken("https://example.com/?a=1&TOKEN=secret123")).toBe(
      "https://example.com/?a=1&TOKEN=<redacted>",
    );
  });
});

describe("buildBrowserlessSocketUrl", () => {
  it("is one session with its own time limit, the same launch flags, and no private names", () => {
    const url = new URL(buildBrowserlessSocketUrl("https://browser.test", "tok+en", 48_000.4));
    expect(url.protocol).toBe("wss:");
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("token")).toBe("tok+en");
    expect(url.searchParams.get("timeout")).toBe("48001");
    expectEveryFlag(url.href);
  });

  it("keeps the browser from private addresses, and only from those", () => {
    const socket = buildBrowserlessSocketUrl("https://browser.test", "t", 1);
    const patterns = new URL(socket).searchParams.get("--host-resolver-rules")!.split(",").map((rule) => {
      const [map, host, target] = rule.trim().split(" ");
      expect([map, target]).toEqual(["MAP", "~NOTFOUND"]);
      return new RegExp(`^${host!.replaceAll(".", "\\.").replaceAll("*", ".*").replaceAll("?", ".?")}$`); // Chrome's own wildcards
    });
    // Chrome tries the host alone and then with its port, whose last digit once refused real names.
    const kept = (host: string) => patterns.some((pattern) => [host, `${host}:80`, `${host}:443`, `${host}:8081`].some((name) => pattern.test(name)));
    for (const host of [
      "localhost", "localhost.", "chromium.railway.internal", "chromium.railway.internal.", "0.0.0.0", "10.0.0.1", "10.255.255.255", "100.64.0.1", "100.127.9.9", "127.0.0.1",
      "169.254.169.254", "172.16.0.1", "172.31.255.1", "192.168.1.1", "::1", "fd12::1",
    ]) expect(kept(host), host).toBe(true);
    for (const host of [
      "example.com", "10.example.com", "10.cdn.www.example.com", "127.a.b.example.com", "0.pool.a.example.com", "10.cdn.x.io", "127.a.b.co", "internal.example.com",
      "100.63.1.1", "100.128.1.1", "11.0.0.1", "172.15.0.1", "172.32.0.1", "192.167.1.1", "8.8.8.8",
    ]) expect(kept(host), host).toBe(false);
  });

  it("goes over ws:// on the private network, and stripToken hides its token", () => {
    const url = buildBrowserlessSocketUrl("http://chromium.railway.internal:8080", "secret", 1);
    expect(url).toMatch(/^ws:\/\/chromium\.railway\.internal:8080\/\?token=secret&timeout=1&/);
    expect(stripToken(url)).not.toContain("secret");
  });
});
