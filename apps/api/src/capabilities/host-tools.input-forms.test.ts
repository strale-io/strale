/**
 * The tools that take a host out of a domain or URL read it with the shared
 * reader (lib/target-input.ts). Each looks up the host it is about for the
 * values people send, refuses what cannot be a host before any lookup, and
 * answers an over-long value promptly.
 */
import { EventEmitter } from "node:events";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readsLongValuesWithin } from "../test-support/long-values.js";

/** What each tool asked for, in order. Nothing leaves the process. */
const { asked, stop } = vi.hoisted(() => {
  const asked: string[] = [];
  /** Records the request and ends the call there. */
  const stop = (what: string): never => {
    asked.push(what);
    throw Object.assign(new Error("stopped by the test"), { code: "ESERVFAIL" });
  };
  return { asked, stop };
});

const { dnsMock } = vi.hoisted(() => {
  const m = {
    resolve4: async () => ["93.184.215.14"],
    resolve6: async () => [] as string[],
    resolveMx: async (name: string) => stop(`mx ${name}`),
    resolveNs: async () => [] as string[],
    resolveSoa: async () => null,
    resolveTxt: async () => [] as string[][],
    Resolver: class {},
  };
  return { dnsMock: { default: m, ...m } };
});
vi.mock("node:dns/promises", () => dnsMock);
vi.mock("dns/promises", () => dnsMock);
vi.mock("node:net", async (importOriginal) => {
  const net = await importOriginal<typeof import("node:net")>();
  const createConnection = (_port: number, server: string, connected: () => void) => {
    const socket = Object.assign(new EventEmitter(), {
      write: (line: string) => {
        asked.push(`whois ${server} ${line.trim()}`);
        socket.emit("error", new Error("stopped by the test"));
      },
      destroy: () => {},
    });
    queueMicrotask(connected);
    return socket;
  };
  return { ...net, default: { ...net, createConnection }, createConnection };
});
vi.mock("../lib/vetted-connect.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/vetted-connect.js")>()),
  connectTlsVetted: ({ host, port }: { host: string; port: number }) => stop(`tls ${host} ${port}`),
}));
vi.mock("../lib/rdap/domain.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/rdap/domain.js")>()),
  lookupRdapRegistration: async (_registry: unknown, domain: string) => stop(`rdap ${domain}`),
}));
vi.mock("./lib/browserless-extract.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/browserless-extract.js")>()),
  fetchRenderedHtml: async (url: string) => stop(`page ${url}`),
}));
vi.mock("./lib/tech-dns.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/tech-dns.js")>()),
  lookupTechDns: async (options: { domain: string; cnameHosts: string[] }) => {
    asked.push(`dns ${options.domain} ${options.cnameHosts.join()}`);
    return {};
  },
}));
vi.mock("../lib/metered-vendor-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/metered-vendor-fetch.js")>()),
  meteredVendorFetch: async (_vendor: string, _url: string, init: { body: string }) =>
    stop(`search ${(JSON.parse(init.body) as { q: string }).q}`),
}));

import "./backlink-check.js";
import "./company-tech-stack.js";
import "./domain-reputation.js";
import "./email-deliverability-check.js";
import "./mx-lookup.js";
import "./ssl-certificate-chain.js";
import "./ssl-check.js";
import "./trustpilot-score.js";
import "./website-to-company.js";
import "./whois-lookup.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { getDirectExecutor, registerCapability } from "./index.js";

/** How each tool shows the host it read, given the host without `www.` and the host as typed. */
const TOOLS: Record<string, { field: string; asks: (bare: string, typed: string) => string[] }> = {
  "backlink-check": { field: "domain", asks: (bare) => [`search "${bare}" -site:${bare}`] },
  "company-tech-stack": { field: "domain", asks: (bare, typed) => [`page https://${typed}`, `dns ${bare} ${typed}`] },
  "domain-reputation": { field: "domain", asks: (bare) => [`mx ${bare}`] },
  "email-deliverability-check": { field: "domain", asks: (bare) => [`mx ${bare}`] },
  "mx-lookup": { field: "domain", asks: (bare) => [`mx ${bare}`] },
  "ssl-certificate-chain": { field: "host", asks: (_bare, typed) => [`tls ${typed} 443`] },
  "ssl-check": { field: "domain", asks: (_bare, typed) => [`tls ${typed} 443`] },
  "trustpilot-score": { field: "domain", asks: (bare) => [`page https://www.trustpilot.com/review/${bare}`] },
  "website-to-company": { field: "url", asks: (bare) => [`rdap ${bare}`] },
  "whois-lookup": { field: "domain", asks: (bare) => [`rdap ${bare}`] },
};
const SLUGS = Object.keys(TOOLS);

/** The refusal or failure the call ended with, or null when it answered. */
async function call(slug: string, value: string, more: Record<string, unknown> = {}): Promise<Error | null> {
  asked.length = 0;
  return getDirectExecutor(slug)!({ [TOOLS[slug]!.field]: value, ...more }).then(() => null, (err: Error) => err);
}

beforeEach(() => {
  asked.length = 0;
  vi.stubEnv("SERPER_API_KEY", "test-key");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
});
afterEach(() => vi.unstubAllEnvs());

describe.each(SLUGS)("%s reads the host it looks up", (slug) => {
  it.each([
    ["example.com", "example.com", "example.com"],
    ["  example.com  ", "example.com", "example.com"],
    ["www.example.com", "example.com", "www.example.com"],
    ["https://example.com", "example.com", "example.com"],
    ["http://www.example.com/", "example.com", "www.example.com"],
    ["https://example.com/a/b?c=1#d", "example.com", "example.com"],
    ["https://www.example.com//a//b", "example.com", "www.example.com"],
  ])("from %j", async (value, bare, typed) => {
    await call(slug, value);
    expect(asked).toEqual(TOOLS[slug]!.asks(bare, typed));
  });
});

describe.each(SLUGS)("%s and a value that holds no host", (slug) => {
  it.each([
    ["a hostname over the limit", `${"a".repeat(300)}.com`],
    ["a space in the name", "exa mple.com"],
    ["a sentence", "check the domain example.com please"],
    ["a percent sign in the name", "https://ex%61mple.com/"],
    ["a value spread over lines", "example.com\nexample.org"],
    ["a scheme alone", "https://"],
    ["a scheme alone without its slashes", "https:"],
    ["another scheme alone", "ftp:"],
    ["two schemes", "https://https://example.com"],
    ["`www.` alone", "www."],
    ["`www.` and a port", "https://www.:443/"],
  ])("refuses %s, unbilled and as the caller's to change, before any lookup", async (_label, value) => {
    const refusal = await call(slug, value);
    expect(asked).toEqual([]);
    expect(refusal!.message).toBe(`'${TOOLS[slug]!.field}' must be one domain name or URL: a host is required.`);
    expect(outcomeFromError(refusal)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
  });
});

it.each(SLUGS)("%s says that an over-long URL is too long, unbilled", async (slug) => {
  const refusal = await call(slug, `https://example.com/${"a".repeat(9_000)}`);
  expect(asked).toEqual([]);
  expect(refusal!.message).toBe(`'${TOOLS[slug]!.field}' is too long: it can have at most 8192 characters.`);
  expect(outcomeFromError(refusal)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
});

describe.each(SLUGS)("%s reads the host a URL parser would fetch", (slug) => {
  it.each([
    ["https:/example.com"],
    ["http:example.com"],
    ["https:///example.com"],
    ["HTTPS:/www.example.com/a", "www.example.com"],
    ["https:\\\\example.com\\a"],
    ["https://example.com\\@other.test"],
    ["https://a@b@example.com/"],
    ["https://user@other.test:x@example.com/"],
  ])("from %j", async (value, typed = "example.com") => {
    expect(new URL(value).hostname).toBe(typed);
    await call(slug, value);
    expect(asked).toEqual(TOOLS[slug]!.asks("example.com", typed));
  });
});

it.each(SLUGS)("%s answers long values within the time budget", async (slug) => {
  expect(await readsLongValuesWithin(5_000, 60_000, (value) => call(slug, value))).toBe(true);
}, 300_000);

describe("a query, a fragment and a sign-in are not part of the host", () => {
  it.each(SLUGS)("%s", async (slug) => {
    for (const value of ["https://example.com?c=1", "example.com#d", "https://user:pass@example.com/a"]) {
      await call(slug, value);
      expect(asked).toEqual(TOOLS[slug]!.asks("example.com", "example.com"));
    }
  });
});

describe("a port in the value", () => {
  it.each(SLUGS.filter((s) => !["company-tech-stack", "ssl-check", "ssl-certificate-chain"].includes(s)))("%s leaves it out", async (slug) => {
    await call(slug, "https://example.com:8443/a");
    expect(asked).toEqual(TOOLS[slug]!.asks("example.com", "example.com"));
  });

  // The page is fetched on the port the caller gave; a DNS name has none.
  it("company-tech-stack keeps it for the page only", async () => {
    await call("company-tech-stack", "https://www.example.com:8443/a");
    expect(asked).toEqual(["page https://www.example.com:8443", "dns example.com www.example.com"]);
  });

  it.each<[string, Record<string, unknown>?, number?, string?]>([
    ["https://example.com:443/"],
    ["example.com:443"],
    ["https://www.example.com:0443/a", {}, 443, "www.example.com"],
    ["example.com:"],
    ["example.com:8443", { port: 8443 }, 8443],
  ])("ssl-check takes the port it checks in %j", async (value, more = {}, port = 443, host = "example.com") => {
    await call("ssl-check", value, more);
    expect(asked).toEqual([`tls ${host} ${port}`]);
  });

  // Never the certificate of one port as the answer for another.
  it.each<[string, Record<string, unknown>?, number?]>([
    ["example.com:8443"],
    ["http://example.com:80/"],
    ["example.com:0"],
    ["example.com:443", { port: 8443 }, 8443],
  ])("ssl-check refuses another port in %j, unbilled, and names the tool that checks it", async (value, more = {}, port = 443) => {
    const refusal = await call("ssl-check", value, more);
    expect(asked).toEqual([]);
    expect(refusal).toMatchObject({
      message: `'domain' must name no port other than ${port}, the port this tool checks.`,
      details: { field: "domain", fix: expect.stringContaining("ssl-certificate-chain") },
    });
    expect(outcomeFromError(refusal)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
  });

  it.each(["example.com:8443", "https://example.com:8443", "HTTPS://example.com:8443", "example.com:8443?x=1", "user:pass@example.com:8443/a"])(
    "ssl-certificate-chain checks the port in %j", async (value) => {
      await call("ssl-certificate-chain", value);
      expect(asked).toEqual(["tls example.com 8443"]);
      await call("ssl-certificate-chain", value, { port: "8443" });
      expect(asked).toEqual(["tls example.com 8443"]);
    });

  it("ssl-certificate-chain takes 'port' beside a host without one", async () => {
    await call("ssl-certificate-chain", "https://example.com/a", { port: 8443 });
    expect(asked).toEqual(["tls example.com 8443"]);
  });

  it("ssl-certificate-chain refuses two different ports, and one that cannot exist, unbilled", async () => {
    for (const [value, port, message, field] of [
      ["example.com:8443", 443, "'port' must be the same as the port in 'host'.", "port"],
      ["example.com:99999", undefined, "The port in 'host' must be from 1 to 65535.", "host"],
      ["example.com:0", undefined, "The port in 'host' must be from 1 to 65535.", "host"],
      ["example.com", 99999, "'port' must be an integer from 1 to 65535.", "port"],
    ] as const) {
      const refusal = await call("ssl-certificate-chain", value, { port });
      expect(asked).toEqual([]);
      expect(refusal).toMatchObject({ message, details: { field } });
      expect(outcomeFromError(refusal)).toMatchObject({ billable: false, fault: "caller" });
    }
  });

  it("ssl-certificate-chain still refuses a private address on a typed port", async () => {
    expect((await call("ssl-certificate-chain", "127.0.0.1:8443"))!.message).toMatch(/restricted address/);
    expect(asked).toEqual([]);
  });
});

it.each(["ssl-check", "ssl-certificate-chain", "domain-reputation"])("%s keeps an IPv6 address whole", async (slug) => {
  await call(slug, "2606:4700:4700::1111");
  expect(asked[0]).toContain(" 2606:4700:4700::1111");
});

describe.each(["ssl-check", "ssl-certificate-chain"])("%s and an IPv6 address in brackets", (slug) => {
  it.each(["[2606:4700:4700::1111]", "https://[2606:4700:4700::1111]/", "https://[2606:4700:4700::1111]:443/"])("connects to the address in %j", async (value) => {
    await call(slug, value);
    expect(asked).toEqual(["tls 2606:4700:4700::1111 443"]);
  });

  it.each(["[::1]", "https://[::1]:443/", "[127.0.0.1]", "[example.com]"])("does not connect to %j", async (value) => {
    expect(await call(slug, value)).toBeInstanceOf(Error);
    expect(asked).toEqual([]);
  });

  it("never turns empty brackets into an empty host, which a socket reads as localhost", async () => {
    await call(slug, "[]");
    expect(asked).toEqual(["tls [] 443"]);
  });
});

describe("website-to-company never pairs the page of one site with the domain of another", () => {
  // Last in the file: the page step stays registered.
  beforeAll(() => registerCapability("meta-extract", async ({ url }) => stop(`page ${new URL(String(url)).hostname}`)));

  it.each([
    ["https://example.com\\@other.test"],
    ["https://other.test\\@example.com", "other.test"],
    ["https://a@other.test@example.com/"],
    ["https://other.test@example.com/"],
    ["https://example.com?next=https://other.test/"],
    ["https://example.com#@other.test"],
    ["https:/example.com"],
    ["https://www.example.com:8443/a", "example.com", "www.example.com"],
    ["www.www.example.com", "www.example.com", "www.www.example.com"],
    ["www.münchen.example", "münchen.example", "www.xn--mnchen-3ya.example"],
  ])("from %j", async (value, domain = "example.com", page = domain) => {
    const answer = await getDirectExecutor("website-to-company")!({ url: value }).catch((err: Error) => err);
    expect(asked[0]).toBe(`page ${page}`);
    expect(answer).toMatchObject({ output: { domain } });
  });

  it("and refuses a value whose page is on another host, unbilled", async () => {
    const refusal = await call("website-to-company", "http:8080");
    expect(asked).toEqual([]);
    expect(outcomeFromError(refusal)).toMatchObject({ billable: false, fault: "caller" });
  });
});
