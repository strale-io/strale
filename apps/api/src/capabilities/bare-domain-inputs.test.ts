/**
 * Failed-calls round 3 (DEC-20261220-B layer 1): every tool that takes a web
 * address reads it through `toFetchUrl` (lib/target-input.ts).
 *
 * Before, each tool decided for itself whether the value had a scheme:
 *   - `x.startsWith("http") ? x : "https://" + x` took the bare domain
 *     "httpbin.org" for a URL (it starts with "http") and sent it without a
 *     scheme, and turned "HTTPS://Example.com" into "https://HTTPS://...";
 *   - `!x.startsWith("http://") && !x.startsWith("https://")` re-prefixed an
 *     upper-case scheme the same way;
 *   - page-exists and uptime-check refused a bare domain outright.
 * Each of those calls failed for a reason that was ours.
 *
 * The SSRF guard is unchanged: the fetch mocks below run the real validateUrl
 * before they record a request, as safeFetch and fetchPage do, so a non-http
 * scheme or a private host must still never be fetched.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fetched, realValidate, page, guardedRecord } = vi.hoisted(() => {
  const fetched: string[] = [];
  const realValidate = { fn: null as null | ((u: string) => Promise<void>) };
  const page = () =>
    new Response(
      "<html><head><title>Example</title><meta property=\"og:title\" content=\"Example\"></head>" +
        "<body><h1>Example</h1><p>" + "Example page text. ".repeat(40) + "</p><a href=\"/about\">About</a></body></html>",
      { status: 200, headers: { "content-type": "text/html" } },
    );
  // The real guard runs first, as it does inside safeFetch and fetchPage.
  const guardedRecord = async (url: string): Promise<void> => {
    await realValidate.fn!(url);
    fetched.push(url);
  };
  return { fetched, realValidate, page, guardedRecord };
});

// validateUrl resolves the host; answer with a public address so the test
// never touches DNS and a hostname is judged as a public one.
vi.mock("dns/promises", () => {
  const m = {
    resolve4: async () => ["93.184.215.14"],
    resolve6: async () => {
      throw Object.assign(new Error("no AAAA"), { code: "ENODATA" });
    },
  };
  return { default: m, ...m };
});

vi.mock("../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/safe-fetch.js")>()),
  safeFetch: vi.fn(async (url: string) => {
    await guardedRecord(String(url));
    return page();
  }),
}));
vi.mock("./lib/web-provider.js", async (importOriginal) => {
  const html = (await page().text());
  return {
    ...(await importOriginal<typeof import("./lib/web-provider.js")>()),
    getBrowserlessConfig: () => ({ url: "https://browserless.test", key: "test-key" }),
    fetchPage: vi.fn(async (url: string) => {
      await guardedRecord(url);
      return { html, finalUrl: url, status: 200, provider: "plain" };
    }),
    fetchRenderedHtml: vi.fn(async (url: string) => {
      await guardedRecord(url);
      return html;
    }),
    fetchRenderedHtmlFresh: vi.fn(async (url: string) => {
      await guardedRecord(url);
      return html;
    }),
  };
});
vi.mock("../lib/robots-txt.js", () => ({
  assertRobotsAllowed: vi.fn(async () => {}),
  assertRedirectAllowed: vi.fn(async () => {}),
}));

import { validateUrl } from "../lib/url-validator.js";
import { getDirectExecutor } from "./index.js";
import "./accessibility-audit.js";
import "./api-health-check.js";
import "./base64-encode-url.js";
import "./competitor-compare.js";
import "./cookie-scan.js";
import "./gdpr-website-check.js";
import "./header-security-check.js";
import "./html-to-pdf.js";
import "./job-posting-analyze.js";
import "./landing-page-roast.js";
import "./broken-link-check.js";
import "./company-open-jobs.js";
import "./link-extract.js";
import "./og-image-check.js";
import "./page-exists.js";
import "./paid-api-preflight.js";
import "./pricing-page-extract.js";
import "./privacy-policy-analyze.js";
import "./product-reviews-extract.js";
import "./redirect-trace.js";
import "./return-policy-extract.js";
import "./robots-txt-parse.js";
import "./screenshot-url.js";
import "./seo-audit.js";
import "./sitemap-parse.js";
import "./social-post-generate.js";
import "./structured-scrape.js";
import "./terms-of-service-extract.js";
import "./uptime-check.js";
import "./url-health-check.js";
import "./url-to-markdown.js";
import "./website-carbon-estimate.js";
import "./meta-extract.js";
import "./website-to-company.js";

realValidate.fn = validateUrl;

// Browserless and anything else that reaches the global fetch: record the
// page it was asked for (Browserless takes it in the JSON body).
const globalFetch = vi.fn(async (input: unknown, init?: RequestInit) => {
  let target = String(input instanceof Request ? input.url : input);
  try {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    if (body && typeof body.url === "string") target = body.url;
  } catch { /* not JSON */ }
  fetched.push(target);
  return page();
});

beforeEach(() => {
  fetched.length = 0;
  globalFetch.mockClear();
  vi.stubGlobal("fetch", globalFetch);
  // No model is called: the tools fail after their fetch, which is all we read.
  vi.stubEnv("ANTHROPIC_API_KEY", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const hostsFetched = () =>
  fetched.map((u) => {
    try { return new URL(u).hostname; } catch { return `<unparseable:${u}>`; }
  });

// [slug, input builder]
const TOOLS: Array<[string, (v: string) => Record<string, unknown>]> = [
  ["accessibility-audit", (v) => ({ url: v })],
  ["api-health-check", (v) => ({ url: v })],
  ["base64-encode-url", (v) => ({ url: v })],
  ["broken-link-check", (v) => ({ url: v })],
  // Takes a site's main address or careers page, and refuses any other path.
  ["company-open-jobs", (v) => ({ company: v.replace(/\/a$/, "/careers") })],
  ["competitor-compare", (v) => ({ domain1: v, domain2: v })],
  ["cookie-scan", (v) => ({ url: v })],
  ["gdpr-website-check", (v) => ({ url: v })],
  ["header-security-check", (v) => ({ url: v })],
  ["html-to-pdf", (v) => ({ url: v })],
  ["job-posting-analyze", (v) => ({ url: v })],
  ["landing-page-roast", (v) => ({ url: v })],
  ["link-extract", (v) => ({ url: v })],
  ["og-image-check", (v) => ({ url: v })],
  ["page-exists", (v) => ({ url: v })],
  ["paid-api-preflight", (v) => ({ url: v })],
  ["pricing-page-extract", (v) => ({ url: v })],
  ["privacy-policy-analyze", (v) => ({ url: v })],
  ["product-reviews-extract", (v) => ({ url: v })],
  ["redirect-trace", (v) => ({ url: v })],
  ["return-policy-extract", (v) => ({ url: v })],
  ["robots-txt-parse", (v) => ({ url: v })],
  ["screenshot-url", (v) => ({ url: v })],
  ["seo-audit", (v) => ({ url: v })],
  ["sitemap-parse", (v) => ({ url: v })],
  ["social-post-generate", (v) => ({ url: v })],
  ["structured-scrape", (v) => ({ url: v, schema: { title: "string" } })],
  ["terms-of-service-extract", (v) => ({ url: v })],
  ["uptime-check", (v) => ({ url: v })],
  ["url-health-check", (v) => ({ url: v })],
  ["url-to-markdown", (v) => ({ url: v })],
  ["website-carbon-estimate", (v) => ({ url: v })],
  ["website-to-company", (v) => ({ url: v })],
];

async function run(slug: string, input: Record<string, unknown>): Promise<void> {
  const exec = getDirectExecutor(slug);
  expect(exec, `${slug} is registered`).toBeTruthy();
  await exec!(input).catch(() => undefined);
}

describe.each(TOOLS)("%s: a bare domain is accepted and fetched over https", (slug, build) => {
  it.each([
    ["example.com", "example.com"],
    ["httpbin.org", "httpbin.org"], // REGRESSION: startsWith("http") left the scheme off
    ["HTTPS://Example.com/a", "example.com"], // REGRESSION: upper-case scheme was re-prefixed
    ["https:/example.com", "example.com"], // a scheme missing a slash still works, as on main
    ["http:example.com", "example.com"],
  ])("%s reaches %s", async (raw, host) => {
    await run(slug, build(raw));
    expect(fetched.length, `${slug} fetched nothing for ${raw}`).toBeGreaterThan(0);
    expect(hostsFetched()).toContain(host);
  });

  it.each([
    "ftp://example.com/x",
    "file:///etc/passwd",
    "http://127.0.0.1/x",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.1/",
  ])("%s is still refused", async (raw) => {
    await run(slug, build(raw));
    expect(hostsFetched().filter((h) => ["127.0.0.1", "169.254.169.254", "10.0.0.1"].includes(h))).toEqual([]);
    expect(fetched.filter((u) => /^(ftp|file):/i.test(u))).toEqual([]);
  });
});

describe("an upper-case https scheme is still https (PR #1257 review)", () => {
  // Both tools test `startsWith("https://")`; an upper-case scheme read as
  // plain http and returned a billed ssl_valid false or null.
  it.each(["HTTPS://Example.com/api", "Https://example.com/api"])("paid-api-preflight: %s", async (raw) => {
    const { output } = await getDirectExecutor("paid-api-preflight")!({ url: raw });
    const out = output as { ssl_valid: boolean; issues: string[] };
    expect(out.ssl_valid).toBe(true);
    expect(out.issues).not.toContain("Endpoint does not use HTTPS");
  });

  it.each(["HTTPS://Example.com/", "Https://example.com/"])("url-health-check: %s", async (raw) => {
    const { output } = await getDirectExecutor("url-health-check")!({ url: raw });
    expect((output as { ssl_valid: boolean | null }).ssl_valid).toBe(true);
  });
});

describe("no tool decides for itself whether a web address has a scheme", () => {
  // Deactivated executors (auto-register DEACTIVATED) are not loaded; they are
  // left as they are.
  const DEACTIVATED = new Set(["email-finder.ts", "phishing-site-check.ts"]);
  const dir = dirname(fileURLToPath(import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !DEACTIVATED.has(f));
  const PATTERNS: Array<[string, RegExp]> = [
    ["x.startsWith(\"http\") ? x : https://x", /(\w+)\.startsWith\("http"\)\s*\?\s*\1\s*:\s*`https:\/\//],
    ["!x.startsWith(\"http://\") && !x.startsWith(\"https://\")", /!(\w+)\.startsWith\("http:\/\/"\)\s*&&\s*!\1\.startsWith\("https:\/\/"\)/],
  ];
  it.each(PATTERNS)("pattern %s is gone", (_name, re) => {
    const offenders = files.filter((f) => re.test(readFileSync(join(dir, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});
