/**
 * Per DEC-20260504-A: regression test for the Browserless v2 per-request
 * launch-args helper. Asserts both the encoding shape (so a future edit
 * can't silently swap to a broken format) and the URL builder shape (so
 * call sites importing it can rely on the contract).
 */

import { describe, expect, it } from "vitest";
import {
  BROWSERLESS_LAUNCH_ARGS,
  LAUNCH_QUERY_PARAM,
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

describe("LAUNCH_QUERY_PARAM", () => {
  it("is a base64-encoded JSON object with an `args` array equal to BROWSERLESS_LAUNCH_ARGS", () => {
    expect(LAUNCH_QUERY_PARAM.startsWith("launch=")).toBe(true);
    const base64 = LAUNCH_QUERY_PARAM.slice("launch=".length);
    const decoded = Buffer.from(base64, "base64").toString("utf-8");
    const parsed = JSON.parse(decoded);
    expect(parsed).toEqual({ args: [...BROWSERLESS_LAUNCH_ARGS] });
  });

  it("does not contain raw special characters that would need URL-encoding (the whole point of base64)", () => {
    expect(LAUNCH_QUERY_PARAM).not.toMatch(/[{}",\[\]]/);
  });
});

describe("buildBrowserlessRequestUrl", () => {
  it("composes baseUrl + path + token + launch query in the canonical order", () => {
    const url = buildBrowserlessRequestUrl(
      "http://chromium.railway.internal:8080",
      "/content",
      "strale-browser-2026",
    );
    expect(url).toBe(
      "http://chromium.railway.internal:8080/content?token=strale-browser-2026&" +
        LAUNCH_QUERY_PARAM,
    );
  });

  it("URL-encodes tokens with reserved characters", () => {
    const url = buildBrowserlessRequestUrl(
      "https://example.com",
      "/content",
      "tok+with/special=chars",
    );
    expect(url).toContain("token=tok%2Bwith%2Fspecial%3Dchars");
    expect(url).toContain(LAUNCH_QUERY_PARAM);
  });

  it("works against the public hosted Browserless URL shape (regression for the post-flip rollback path)", () => {
    const url = buildBrowserlessRequestUrl(
      "https://production-sfo.browserless.io",
      "/content",
      "abc123",
    );
    expect(url).toBe(
      "https://production-sfo.browserless.io/content?token=abc123&" +
        LAUNCH_QUERY_PARAM,
    );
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
    expect(stripped).toContain(LAUNCH_QUERY_PARAM);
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

  it("preserves the launch payload so the base64 still decodes to the canonical Chrome flags (Phase 2 diagnostic contract)", () => {
    const built = buildBrowserlessRequestUrl(
      "http://chromium.railway.internal:8080",
      "/content",
      "strale-browser-2026",
    );
    const stripped = stripToken(built);
    const launchMatch = stripped.match(/launch=([^&]+)/);
    expect(launchMatch).not.toBeNull();
    const decoded = Buffer.from(launchMatch![1], "base64").toString("utf-8");
    const parsed = JSON.parse(decoded);
    expect(parsed).toEqual({ args: [...BROWSERLESS_LAUNCH_ARGS] });
  });
});

describe("buildBrowserlessSocketUrl", () => {
  it("is one session with its own time limit, the same launch flags, and no private names", () => {
    const url = new URL(buildBrowserlessSocketUrl("https://browser.test", "tok+en", 48_000.4));
    expect(url.protocol).toBe("wss:");
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("token")).toBe("tok+en");
    expect(url.searchParams.get("timeout")).toBe("48001");
    const rules = url.searchParams.get("--host-resolver-rules")!;
    // Browserless v1 reads flags as parameters, v2 reads the launch JSON.
    for (const flag of BROWSERLESS_LAUNCH_ARGS) expect(url.searchParams.has(flag), flag).toBe(true);
    expect(JSON.parse(Buffer.from(url.searchParams.get("launch")!, "base64").toString()).args)
      .toEqual([...BROWSERLESS_LAUNCH_ARGS, `--host-resolver-rules=${rules}`]);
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
      "localhost", "chromium.railway.internal", "0.0.0.0", "10.0.0.1", "10.255.255.255", "100.64.0.1", "100.127.9.9", "127.0.0.1",
      "169.254.169.254", "172.16.0.1", "172.31.255.1", "192.168.1.1", "::1", "fd12::1",
    ]) expect(kept(host), host).toBe(true);
    for (const host of [
      "example.com", "10.example.com", "10.cdn.www.example.com", "127.a.b.example.com", "0.pool.a.example.com", "10.cdn.x.io", "127.a.b.co", "internal.example.com",
      "100.63.1.1", "100.128.1.1", "11.0.0.1", "172.15.0.1", "172.32.0.1", "192.167.1.1", "8.8.8.8",
    ]) expect(kept(host), host).toBe(false);
    // The service reads the address as one HTTP request line, 16 KB at most.
    expect(socket.length).toBeLessThan(12_000);
  });

  it("goes over ws:// on the private network, and stripToken hides its token", () => {
    const url = buildBrowserlessSocketUrl("http://chromium.railway.internal:8080", "secret", 1);
    expect(url).toMatch(/^ws:\/\/chromium\.railway\.internal:8080\/\?token=secret&timeout=1&/);
    expect(stripToken(url)).not.toContain("secret");
  });
});
