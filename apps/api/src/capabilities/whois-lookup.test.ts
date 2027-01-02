/**
 * whois-lookup asks official RDAP services where the registry has one whose
 * terms Strale may use, and WHOIS elsewhere. Before 2026-12-24 the .dev, .app,
 * .co and .in lookups went to WHOIS servers that no longer exist in DNS, so
 * every one failed.
 */
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetch, netConnect } = vi.hoisted(() => ({ safeFetch: vi.fn(), netConnect: vi.fn() }));
vi.mock("../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/safe-fetch.js")>()),
  safeFetch,
}));
vi.mock("node:net", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:net")>();
  return { ...original, createConnection: netConnect, default: { ...original, createConnection: netConnect } };
});

import { getDirectExecutor } from "./index.js";
import { assertBillableOutput, outcomeFromError } from "../lib/execution-outcome.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { REVIEWED_RDAP } from "../lib/rdap/registries.js";
import { STOPPED_ENDINGS } from "../lib/rdap/stopped-endings.js";
import { lookupRdapDomain } from "../lib/rdap/domain.js";
import { WHOIS_SERVERS } from "./lib/whois-servers.js";
import { VENDOR_TERMS_RECORDS } from "../lib/vendor-terms.js";
import "./whois-lookup.js";

const run = (domain: string) => getDirectExecutor("whois-lookup")!({ domain });
const asked = () => safeFetch.mock.calls.map(([url]) => String(url));
const rdap = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/rdap+json", ...headers },
  });

/** Invented contacts, in the places a registry puts real ones. */
const contact = (role: string) => ({
  roles: [role],
  vcardArray: ["vcard", [["fn", {}, "text", `Private ${role}`], ["email", {}, "text", `${role}@person.example`], ["tel", {}, "uri", "tel:+1.5550100"]]],
});

const record = (name: string, extra: Record<string, unknown> = {}) => ({
  objectClassName: "domain",
  ldhName: name,
  status: ["client transfer prohibited", "auto renew period", "active"],
  nameservers: [{ ldhName: "NS2.EXAMPLE.NET." }, { ldhName: "ns1.example.net" }],
  events: [
    { eventAction: "last update of RDAP database", eventDate: "2026-12-24T00:00:00Z" },
    { eventAction: "registration", eventDate: "2018-06-13T22:30:20.594Z" },
    { eventAction: "expiration", eventDate: "2027-06-13T22:30:20.594Z" },
    { eventAction: "last changed", eventDate: "2025-10-23T18:23:49.881Z" },
  ],
  entities: [
    contact("registrant"),
    contact("administrative"),
    contact("technical"),
    {
      roles: ["registrar"],
      publicIds: [{ type: "IANA Registrar ID", identifier: "9999" }],
      vcardArray: ["vcard", [["fn", {}, "text", "Example Registrar Inc."]]],
      entities: [contact("abuse")],
    },
  ],
  ...extra,
});

function whoisAnswers(data: string) {
  const hosts: string[] = [];
  netConnect.mockImplementation((_port: number, host: string, onConnect?: () => void) => {
    hosts.push(host);
    const socket = Object.assign(new EventEmitter(), { write: vi.fn(), destroy: vi.fn() });
    setImmediate(() => {
      onConnect?.();
      socket.emit("data", Buffer.from(data));
      socket.emit("end");
    });
    return socket;
  });
  return hosts;
}

async function failure(promise: Promise<unknown>) {
  const error = await promise.then(
    (r) => { throw new Error(`expected a throw, got ${JSON.stringify(r)}`); },
    (e: unknown) => e as Error & { code?: string; retryable?: boolean; retryAfterSeconds?: number },
  );
  expect(outcomeFromError(error).billable).toBe(false);
  return error;
}

beforeEach(() => {
  safeFetch.mockReset();
  netConnect.mockReset();
});

describe("the endings whose WHOIS server no longer exists", () => {
  it.each([
    ["google.dev", "https://pubapi.registry.google/rdap/domain/google.dev"],
    ["example.app", "https://pubapi.registry.google/rdap/domain/example.app"],
    ["example.in", "https://rdap.nixiregistry.in/rdap/domain/example.in"],
  ])("%s is answered by the registry's RDAP service", async (domain, url) => {
    safeFetch.mockResolvedValue(rdap(record(domain)));
    const { output, provenance } = await run(domain);
    expect(asked()).toEqual([url]);
    expect(netConnect).not.toHaveBeenCalled();
    expect(output).toMatchObject({ domain, registered: true, registrar: "Example Registrar Inc." });
    expect(provenance.source).toBe(`rdap (${new URL(url).hostname})`);
  });

  it(".co, whose registry forbids reproducing its answers, is refused without asking anyone", async () => {
    const error = await failure(run("example.co"));
    expect(isCapabilityRefusal(error)).toBe(true);
    expect(error.message).toContain(".co ");
    expect(safeFetch).not.toHaveBeenCalled();
    expect(netConnect).not.toHaveBeenCalled();
  });

  it("no server is listed for a stopped ending, or for .com and .net, whose WHOIS notice forbids our use", () => {
    for (const ending of [...STOPPED_ENDINGS, "com", "net"]) expect(WHOIS_SERVERS[ending], ending).toBeUndefined();
    for (const ending of STOPPED_ENDINGS) expect(REVIEWED_RDAP[ending], ending).toBeUndefined();
  });

  it("no server in the map is one of the dead ones", () => {
    const dead = ["whois.nic.google", "whois.nic.co", "whois.registry.in"];
    expect(Object.values(WHOIS_SERVERS).filter((s) => dead.includes(s))).toEqual([]);
  });
});

describe("an RDAP answer reads like a WHOIS answer", () => {
  it("has the same keys and the same formats", async () => {
    safeFetch.mockResolvedValue(rdap(record("GOOGLE.DEV")));
    const { output } = await run("google.dev");
    expect(() => assertBillableOutput("whois-lookup", output)).not.toThrow();
    expect(output).toEqual({
      domain: "google.dev",
      registered: true,
      raw_whois: expect.stringContaining("Registrar: Example Registrar Inc."),
      registrar: "Example Registrar Inc.",
      created: "2018-06-13T22:30:20Z",
      expires: "2027-06-13T22:30:20Z",
      updated: "2025-10-23T18:23:49Z",
      name_servers: ["ns2.example.net", "ns1.example.net"],
      statuses: [
        "clientTransferProhibited https://icann.org/epp#clientTransferProhibited",
        "autoRenewPeriod https://icann.org/epp#autoRenewPeriod",
        "ok https://icann.org/epp#ok",
      ],
    });
    expect(output.raw_whois).toContain("Creation Date: 2018-06-13T22:30:20Z\r\n");
    expect(output.raw_whois).toContain("RDAP service (pubapi.registry.google)");
  });

  it("carries no contact's name, email or phone", async () => {
    safeFetch.mockResolvedValue(rdap(record("google.dev")));
    const text = JSON.stringify(await run("google.dev"));
    expect(text).not.toMatch(/Private|person\.example|5550100/);
  });
});

describe("not registered is an answer; a registry that did not answer is not", () => {
  it.each([["an RDAP error body", { errorCode: 404 }], ["an empty body", null]])("RDAP 404 with %s is a billed 'not registered'", async (_name, body) => {
    safeFetch.mockResolvedValue(rdap(body, 404));
    const { output } = await run("strale-no-such-name.com");
    expect(output).toMatchObject({ domain: "strale-no-such-name.com", registered: false });
    expect(output.raw_whois).toContain('No match for "strale-no-such-name.com"');
    expect(() => assertBillableOutput("whois-lookup", output)).not.toThrow();
    expect(netConnect).not.toHaveBeenCalled();
  });

  it("a 404 web page is not 'not registered'", async () => {
    safeFetch.mockImplementation(async () => new Response("<h1>Not Found</h1>", { status: 404, headers: { "content-type": "text/html" } }));
    const error = await failure(run("google.dev"));
    expect(error.name).toBe("UpstreamUnavailableError");
    await expect(lookupRdapDomain(REVIEWED_RDAP.dev.base, "google.dev")).rejects.toThrow("HTTP 404");
  });

  it.each([[429, "rate_limited"], [403, "refused"], [401, "refused"]])(
    "HTTP %i fails unbilled and does not ask the same registry over WHOIS",
    async (status, code) => {
      const hosts = whoisAnswers("Domain Name: EXAMPLE.COM\r\nRegistrar: X\r\n");
      safeFetch.mockResolvedValue(rdap({}, status, { "retry-after": "7" }));
      const error = await failure(run("example.com"));
      expect(error.code).toBe(code);
      expect(error.message).not.toMatch(/not found|not registered|invalid|missing|required/i);
      expect(error.retryAfterSeconds).toBe(7);
      expect(error.retryable).toBe(status === 429);
      expect(hosts).toEqual([]);
    },
  );

  it.each(["example.com", "example.net"])("an RDAP outage fails %s unbilled: Verisign's WHOIS notice bars reuse, so it is never asked", async (domain) => {
    safeFetch.mockResolvedValue(rdap({}, 503));
    whoisAnswers("Domain Name: EXAMPLE.COM\r\nRegistrar: Example Registrar Inc.\r\n");
    const error = await run(domain).catch((e: unknown) => e);
    expect(outcomeFromError(error as Error)).toMatchObject({ billable: false });
    expect(netConnect).not.toHaveBeenCalled();
  });

  it.each([
    ["79720", "it asks for a wait of 23 hours before the next one"],
    ["1800", "it asks for a wait of 30 minutes before the next one"],
    ["60", "it asks for a wait of 60 seconds before the next one"],
    ["5", "retry shortly"],
    [null, "retry shortly"],
  ])("a rate limit with Retry-After %s says so", async (wait, words) => {
    safeFetch.mockResolvedValue(rdap({}, 429, wait ? { "retry-after": wait } : {}));
    await expect(run("nic.ai")).rejects.toThrow(`the registry is rate-limiting queries; ${words}.`);
  });

  it("the .ch registry's refusal of this client is not a billed answer", async () => {
    whoisAnswers("Requests of this client are not permitted. Please use https://www.nic.ch/whois/ for queries.\r\n");
    await expect(run("example.ch")).rejects.toMatchObject({ message: expect.stringContaining("refused the query"), retryable: false });
  });

  it("an RDAP outage falls back to WHOIS where the ending has a server", async () => {
    const hosts = whoisAnswers("Domain Name: EXAMPLE.ORG\r\nRegistrar: Example Registrar Inc.\r\n");
    safeFetch.mockResolvedValue(rdap({}, 503));
    const { output, provenance } = await run("example.org");
    expect(hosts).toEqual(["whois.publicinterestregistry.org"]);
    expect(output).toMatchObject({ registrar: "Example Registrar Inc.", registered: true });
    expect(provenance.source).toBe("whois (whois.publicinterestregistry.org)");
  });

  it("an RDAP outage fails unbilled where it has none", async () => {
    safeFetch.mockRejectedValue(new TypeError("fetch failed"));
    const error = await failure(run("google.dev"));
    expect(error.name).toBe("UpstreamUnavailableError");
    expect(error.retryable).toBe(true);
  });

  it("a record for another domain is not passed on", async () => {
    safeFetch.mockResolvedValue(rdap(record("other.dev")));
    await failure(run("google.dev"));
  });

  it("WHOIS 'not registered' says so in the same field", async () => {
    whoisAnswers('Domain "strale-no-such-name.se" not found.\n');
    const { output } = await run("strale-no-such-name.se");
    expect(output.registered).toBe(false);
    expect(safeFetch).not.toHaveBeenCalled();
  });

  it("WHOIS 'Status: free' is not registered", async () => {
    whoisAnswers("Domain: strale-no-such-name.de\nStatus: free\n");
    expect((await run("strale-no-such-name.de")).output.registered).toBe(false);
  });
});

describe("what is asked for", () => {
  it.each([
    ["https://user:pw@shop.google.dev:8443/a?b=c", "google.dev"],
    ["www.google.dev.", "google.dev"],
    ["bücher.dev", "xn--bcher-kva.dev"],
    ["www.www.com", "www.com"],
  ])("%s asks about %s", async (typed, domain) => {
    safeFetch.mockResolvedValue(rdap(record(domain)));
    expect((await run(typed)).output.domain).toBe(domain);
    expect(asked()[0]).toMatch(new RegExp(`/${domain.replace(/\./g, "\\.")}$`));
  });

  it("keeps a two-part ending: shop.example.com.au asks about example.com.au", async () => {
    whoisAnswers("Domain Name: example.com.au\nRegistrar Name: Example Registrar\n");
    expect((await run("shop.example.com.au")).output.domain).toBe("example.com.au");
  });

  it.each([
    ["example.uk", "uk"], ["www.example.co.uk", "uk"], ["example.no", "no"], ["example.fr", "fr"],
    ["https://example.com.br/", "br"], ["example.biz", "biz"], ["example.us", "us"], ["example.re", "re"],
  ])("%s is under an ending we stopped (DEC-20270102-H): refused, uncharged, and nobody is asked", async (typed, ending) => {
    const error = await failure(run(typed));
    expect(isCapabilityRefusal(error)).toBe(true);
    expect(isCapabilityRefusal(error.message)).toBe(true);
    expect(error.message).toContain(`.${ending} is not covered`);
    expect((error as { notCovered?: string }).notCovered).toBe(`WHOIS is not offered for .${ending} domains`);
    expect(safeFetch).not.toHaveBeenCalled();
    expect(netConnect).not.toHaveBeenCalled();
  });

  it.each(["co.uk", "192.0.2.1", "not a domain", "com", "a.dev\r\nb.dev"])("%j is refused, uncharged, and asks nobody", async (typed) => {
    expect(isCapabilityRefusal(await failure(run(typed)))).toBe(true);
    expect(safeFetch).not.toHaveBeenCalled();
    expect(netConnect).not.toHaveBeenCalled();
  });

  it.each(["example.cl", "example.co.il", "example.id", "example.co.za", "example.xyz"])("%s is refused, uncharged", async (domain) => {
    const error = await failure(run(domain));
    expect(isCapabilityRefusal(error)).toBe(true);
    expect((error as { notCovered?: string }).notCovered).toBe(`WHOIS is not offered for .${domain.split(".").pop()} domains`);
  });
});

describe("which registries are asked over RDAP", () => {
  it.each(Object.entries(REVIEWED_RDAP))(".%s: HTTPS, with a record of its terms that does not prohibit the use", (_ending, { base, terms }) => {
    const { protocol, hostname } = new URL(base);
    expect(protocol).toBe("https:");
    const row = VENDOR_TERMS_RECORDS.find((r) => r.hosts.includes(hostname));
    expect(row).toMatchObject({ terms_url: terms, capabilities: ["whois-lookup"] });
    expect(row!.resale).not.toBe("prohibited");
  });
});
