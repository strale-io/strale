import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCostDeadline, withCallCost } from "../lib/call-cost.js";
import { sanitizeFailureReason } from "../lib/sanitize.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { outcomeFromError, outcomeFromOutput } from "../lib/execution-outcome.js";

const state = vi.hoisted(() => ({
  fetch: vi.fn(),
  whoisMode: "success" as "success" | "reset" | "text",
  whoisText: "",
  /** Modes of the next connections; whoisMode answers once this is empty. */
  whoisNext: [] as Array<"success" | "reset" | "text">,
  whoisConnections: 0,
}));

vi.mock("../lib/safe-fetch.js", () => ({
  safeFetch: (...args: unknown[]) => state.fetch(...args),
  discardBody: async (response: Response) => response.body?.cancel(),
}));

vi.mock("node:net", () => ({
  createConnection: (_port: number, _host: string, connected: () => void) => {
    state.whoisConnections++;
    const mode = state.whoisNext.shift() ?? state.whoisMode;
    const socket = new EventEmitter() as EventEmitter & {
      write: (value: string) => void;
      destroy: () => void;
    };
    socket.destroy = vi.fn();
    socket.write = vi.fn(() => {
      queueMicrotask(() => {
        if (mode === "reset") {
          socket.emit("error", Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }));
          return;
        }
        if (mode === "text") {
          if (state.whoisText) socket.emit("data", Buffer.from(state.whoisText));
          socket.emit("end");
          return;
        }
        socket.emit("data", Buffer.from(
          "Creation Date: 2000-01-02T00:00:00Z\r\n" +
          "Registry Expiry Date: 2030-01-02T00:00:00Z\r\n" +
          "Registrar: WHOIS Registrar\r\n",
        ));
        socket.emit("end");
      });
    });
    queueMicrotask(connected);
    return socket;
  },
}));

import "./domain-age-check.js";
import { getExecutor } from "./index.js";
import { retryAfterOf } from "../lib/retry.js";
import { resetRdapBootstrapCacheForTests } from "../lib/rdap/domain.js";

const execute = getExecutor("domain-age-check")!;
const bootstrap = (services: Array<[string[], string[]]>) =>
  new Response(JSON.stringify({ services }), { headers: { "content-type": "application/json" } });
const rdap = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/rdap+json" } });
const COM_SERVICE: Array<[string[], string[]]> = [[["com"], ["https://rdap.registry.example/"]]];
// .org has both an RDAP service and a WHOIS server to fall back to.
const ORG_SERVICE: Array<[string[], string[]]> = [[["org"], ["https://rdap.registry.example/"]]];
const XYZ_SERVICE: Array<[string[], string[]]> = [[["xyz"], ["https://rdap.registry.example/"]]];
const responseWithCancellation = (status: number) => {
  const cancel = vi.fn();
  const body = new ReadableStream({ cancel });
  return { response: new Response(body, { status }), cancel };
};

beforeEach(() => {
  vi.useRealTimers();
  state.fetch.mockReset();
  state.whoisMode = "success";
  state.whoisNext = [];
  state.whoisText = "";
  state.whoisConnections = 0;
  resetRdapBootstrapCacheForTests();
});

describe("domain-age-check RDAP precedence and WHOIS fallback", () => {
  it("uses a registration event and registrar vCard from RDAP", async () => {
    vi.setSystemTime(new Date("2026-01-02T00:00:00Z"));
    state.fetch
      .mockResolvedValueOnce(bootstrap(ORG_SERVICE))
      .mockResolvedValueOnce(rdap({
        events: [
          { eventAction: "registration", eventDate: "2025-01-02T00:00:00Z" },
          { eventAction: "expiration", eventDate: "2027-01-02T00:00:00Z" },
        ],
        entities: [{ roles: ["registrar"], handle: "HANDLE", vcardArray: ["vcard", [["fn", {}, "text", "RDAP Registrar"]]] }],
      }));

    const result = await execute({ domain: "example.org" });
    expect(result.provenance).toMatchObject({ source: "rdap", upstream: "rdap.registry.example" });
    expect(result.output).toMatchObject({ age_days: 365, registrar: "RDAP Registrar", expiry_date: "2027-01-02" });
    expect(state.whoisConnections).toBe(0);
  });

  it("treats RDAP 404 as a successful not-registered answer and cancels its body", async () => {
    const notFound = responseWithCancellation(404);
    state.fetch.mockResolvedValueOnce(bootstrap(ORG_SERVICE)).mockResolvedValueOnce(notFound.response);
    const result = await execute({ domain: "available.org" });
    expect(result.provenance.source).toBe("rdap");
    expect(result.output).toMatchObject({ age_days: null, risk_indicator: "unknown" });
    expect(result.output.note).toContain("not registered");
    expect(state.whoisConnections).toBe(0);
    expect(notFound.cancel).toHaveBeenCalledOnce();
  });

  it.each([
    ["HTTP 503", () => rdap({}, 503)],
    ["timeout", () => Promise.reject(new DOMException("request timed out", "TimeoutError"))],
  ])("falls back to WHOIS after an RDAP %s", async (_label, answer) => {
    state.fetch.mockResolvedValueOnce(bootstrap(ORG_SERVICE)).mockImplementationOnce(answer);
    const result = await execute({ domain: "example.org" });
    expect(result.provenance).toMatchObject({ source: "whois", upstream: "whois.publicinterestregistry.org" });
    expect(result.output.registrar).toBe("WHOIS Registrar");
  });

  it("cancels an unread RDAP error body before WHOIS fallback", async () => {
    const unavailable = responseWithCancellation(503);
    state.fetch.mockResolvedValueOnce(bootstrap(ORG_SERVICE)).mockResolvedValueOnce(unavailable.response);
    const result = await execute({ domain: "example.org" });
    expect(result.provenance.source).toBe("whois");
    expect(unavailable.cancel).toHaveBeenCalledOnce();
  });

  it("goes straight to WHOIS when the bootstrap has no TLD entry", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap([]));
    const result = await execute({ domain: "example.org" });
    expect(result.provenance).toMatchObject({ source: "whois", upstream: "whois.publicinterestregistry.org" });
    expect(state.fetch).toHaveBeenCalledTimes(1);
  });

  it("still succeeds through WHOIS when the bootstrap fetch fails", async () => {
    state.fetch.mockRejectedValueOnce(new Error("request timed out"));
    const result = await execute({ domain: "example.org" });
    expect(result.provenance).toMatchObject({ source: "whois", upstream: "whois.publicinterestregistry.org" });
  });

  it("refuses, unbilled, a TLD with neither an RDAP service nor a WHOIS server", async () => {
    // Row 27: this used to be a billed `risk_indicator: "unknown"` for a lookup
    // that never happened. It is a refusal: unbilled and not held against the
    // capability's health.
    state.fetch.mockResolvedValueOnce(bootstrap([]));
    const error = await execute({ domain: "example.xyz" }).catch((caught) => caught);
    expect(isCapabilityRefusal(error)).toBe(true);
    expect((error as Error).message).toMatch(/^'domain' must be under a TLD with an RDAP or WHOIS service/);
    expect((error as Error).message).toContain(".xyz");
    expect(outcomeFromError(error)).toMatchObject({ billable: false });
    expect(state.fetch).toHaveBeenCalledOnce();
    expect(String(state.fetch.mock.calls[0]?.[0])).toContain("data.iana.org/rdap/dns.json");
    expect(state.whoisConnections).toBe(0);
  });

  it("throws the RDAP failure when the TLD has no WHOIS fallback", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap(XYZ_SERVICE)).mockResolvedValueOnce(rdap({}, 503));
    await expect(execute({ domain: "example.xyz" })).rejects.toThrow(
      "RDAP registry rdap.registry.example failed: HTTP 503",
    );
  });

  it.each([
    ["ECONNRESET", "connection reset"],
    ["ECONNREFUSED", "connection refused"],
    ["ETIMEDOUT", "timeout"],
  ])("reads a nested fetch cause code %s", async (code, failure) => {
    const wrapped = Object.assign(new TypeError("fetch failed"), { cause: { code } });
    state.fetch.mockResolvedValueOnce(bootstrap(XYZ_SERVICE)).mockRejectedValueOnce(wrapped);
    await expect(execute({ domain: "example.xyz" })).rejects.toThrow(
      `RDAP registry rdap.registry.example failed: ${failure}`,
    );
  });

  it("names both public registry paths and the reset without sanitizer masking", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap(ORG_SERVICE)).mockResolvedValueOnce(rdap({}, 503));
    state.whoisMode = "reset";
    const error = await execute({ domain: "example.org" }).catch((caught) => caught as Error);
    expect(error.message).toContain("RDAP registry rdap.registry.example failed: HTTP 503");
    expect(error.message).toContain("WHOIS registry whois.publicinterestregistry.org failed: connection reset");
    expect(error.message).not.toMatch(/ECONN|ETIMEDOUT/);
    expect(sanitizeFailureReason(error.message)).not.toBe("Service temporarily unreachable");
  });

  it("caches the IANA bootstrap for 24 hours across calls", async () => {
    state.fetch
      .mockResolvedValueOnce(bootstrap(ORG_SERVICE))
      .mockResolvedValueOnce(rdap({}, 404))
      .mockResolvedValueOnce(rdap({}, 404));
    await execute({ domain: "one.org" });
    await execute({ domain: "two.org" });
    expect(state.fetch).toHaveBeenCalledTimes(3);
    expect(state.fetch.mock.calls.filter(([url]) => String(url).includes("dns.json"))).toHaveLength(1);
  });

  it("shares one in-flight IANA bootstrap fetch between concurrent calls", async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    state.fetch.mockReturnValueOnce(pending)
      .mockResolvedValueOnce(rdap({}, 404))
      .mockResolvedValueOnce(rdap({}, 404));
    const first = execute({ domain: "one.org" });
    const second = execute({ domain: "two.org" });
    expect(state.fetch).toHaveBeenCalledTimes(1);
    release(bootstrap(ORG_SERVICE));
    await Promise.all([first, second]);
    expect(state.fetch.mock.calls.filter(([url]) => String(url).includes("dns.json"))).toHaveLength(1);
  });

  it("names a remembered bootstrap failure for a TLD without WHOIS inside the 60-second window", async () => {
    state.fetch.mockRejectedValueOnce(new Error("request timed out"));
    await execute({ domain: "one.org" });
    await expect(execute({ domain: "example.xyz" })).rejects.toThrow(
      "RDAP bootstrap data.iana.org failed: timeout",
    );
    expect(state.fetch).toHaveBeenCalledTimes(1);
  });

  it("does not refetch a failed bootstrap just before 60 seconds", async () => {
    vi.useFakeTimers();
    state.fetch.mockRejectedValueOnce(new Error("request timed out"));
    await execute({ domain: "one.org" });
    await vi.advanceTimersByTimeAsync(59_900);
    await execute({ domain: "two.org" });
    expect(state.fetch).toHaveBeenCalledTimes(1);
  });

  it("retries a failed bootstrap after 60 seconds", async () => {
    vi.useFakeTimers();
    state.fetch.mockRejectedValueOnce(new Error("request timed out"));
    await execute({ domain: "one.org" });
    expect(state.fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    state.fetch.mockResolvedValueOnce(bootstrap(ORG_SERVICE)).mockResolvedValueOnce(rdap({}, 404));
    await execute({ domain: "two.org" });
    expect(state.fetch.mock.calls.filter(([url]) => String(url).includes("dns.json"))).toHaveLength(2);
  });

  it("refuses an oversized RDAP body cleanly", async () => {
    const oversized = JSON.stringify({ filler: "x".repeat(300 * 1024) });
    state.fetch.mockResolvedValueOnce(bootstrap(ORG_SERVICE)).mockResolvedValueOnce(new Response(oversized));
    state.whoisMode = "reset";
    const error = await execute({ domain: "example.org" }).catch((caught) => caught as Error);
    expect(error.message).toContain("RDAP registry rdap.registry.example failed");
    expect(error.message).toContain("response too large");
    expect(error.message).toContain("WHOIS registry whois.publicinterestregistry.org failed: connection reset");
  });
});

// 2026-11-06 swallowed-failures audit, row 27: a registry that gives no answer
// must throw (unbilled), never come back as a billed `risk_indicator: "unknown"`.
describe("domain-age-check upstream failures (row 27)", () => {
  const expectUnbilledUpstream = (error: unknown, retryable: boolean) => {
    expect((error as Error).name).toBe("UpstreamUnavailableError");
    expect((error as { retryable?: boolean }).retryable).toBe(retryable);
    expect((error as Error).message).not.toMatch(/not found|invalid|missing|required/i);
    expect(outcomeFromError(error)).toMatchObject({ billable: false, failure_class: "provider_unavailable" });
  };

  it.each([
    ["HTTP 503", () => rdap({}, 503)],
    ["HTTP 429", () => rdap({}, 429)],
    ["network error", () => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }))],
    ["timeout", () => Promise.reject(new DOMException("request timed out", "TimeoutError"))],
  ])("throws unbilled when RDAP fails (%s) and the TLD has no WHOIS server", async (_label, answer) => {
    state.fetch.mockResolvedValueOnce(bootstrap(XYZ_SERVICE)).mockImplementationOnce(answer);
    const error = await execute({ domain: "example.xyz" }).catch((caught) => caught);
    expectUnbilledUpstream(error, true);
    expect((error as Error).message).toContain("RDAP registry rdap.registry.example failed");
  });

  it.each([
    ["7", 7],
    ["120", 120],
    ["0", undefined],
    ["-1", undefined],
  ])("a registry's 429 with Retry-After %s reaches the rail's retry", async (header, seconds) => {
    // Without it lib/retry.ts asked the registry again after about a second.
    const limited = new Response("{}", { status: 429, headers: { "retry-after": header } });
    state.fetch.mockResolvedValueOnce(bootstrap(XYZ_SERVICE)).mockResolvedValueOnce(limited);
    const error = await execute({ domain: "example.xyz" }).catch((caught) => caught);
    expectUnbilledUpstream(error, true);
    expect(retryAfterOf(error as Error)).toBe(seconds === undefined ? null : String(seconds));
  });

  describe("a registry's 429 names a wait, and the WHOIS half fails", () => {
    const limited = (retryAfter: string) => new Response("{}", { status: 429, headers: { "retry-after": retryAfter } });
    const rdapLimited = (retryAfter: string) =>
      state.fetch.mockResolvedValueOnce(bootstrap(ORG_SERVICE)).mockResolvedValueOnce(limited(retryAfter));

    it.each([["reset"], ["text"]] as const)("longer than the rail's retry waits: WHOIS alone is asked again (%s)", async (mode) => {
      rdapLimited("120");
      state.whoisText = "";
      state.whoisNext = [mode];
      const { output } = await execute({ domain: "example.org" });
      expect(output).toMatchObject({ created_date: "2000-01-02" });
      expect(state.whoisConnections).toBe(2);
      // The registry that asked for 120 seconds was not asked again.
      expect(state.fetch).toHaveBeenCalledTimes(2);
    });

    it("does not ask WHOIS again when the call has too little time left", async () => {
      rdapLimited("120");
      state.whoisMode = "reset";
      const error = await withCallCost(async () => {
        setCostDeadline(5_000);
        return execute({ domain: "example.org" }).catch((caught) => caught);
      }, 1);
      expectUnbilledUpstream(error, true);
      expect(state.whoisConnections).toBe(1);
    });

    it("asks WHOIS twice at most, and the rail still sees the registry's wait", async () => {
      rdapLimited("120");
      state.whoisMode = "reset";
      const error = await execute({ domain: "example.org" }).catch((caught) => caught);
      expectUnbilledUpstream(error, true);
      expect(state.whoisConnections).toBe(2);
      expect(retryAfterOf(error as Error)).toBe("120");
    });

    it.each([
      ["a wait the rail's own retry keeps", "7", "reset", ""],
      ["WHOIS says it is rate limited", "120", "text", "Rate limit exceeded. Try again later."],
    ] as const)("does not ask WHOIS again here: %s", async (_label, wait, mode, text) => {
      rdapLimited(wait);
      state.whoisMode = mode;
      state.whoisText = text;
      const error = await execute({ domain: "example.org" }).catch((caught) => caught);
      expectUnbilledUpstream(error, true);
      expect(state.whoisConnections).toBe(1);
      expect(retryAfterOf(error as Error)).toBe(wait);
    });
  });

  it("throws unbilled when RDAP fails and the WHOIS connection resets", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap(ORG_SERVICE)).mockResolvedValueOnce(rdap({}, 503));
    state.whoisMode = "reset";
    const error = await execute({ domain: "example.org" }).catch((caught) => caught);
    expectUnbilledUpstream(error, true);
  });

  it("throws unbilled when the WHOIS reply is empty", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap([]));
    state.whoisMode = "text";
    state.whoisText = "";
    const error = await execute({ domain: "example.org" }).catch((caught) => caught);
    expectUnbilledUpstream(error, true);
    expect((error as Error).message).toContain("empty reply");
  });

  it("throws unbilled when the WHOIS registry answers with a rate-limit notice", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap([]));
    state.whoisMode = "text";
    state.whoisText = "WHOIS LIMIT EXCEEDED - SEE WWW.REGISTRY.EXAMPLE/WHOIS FOR DETAILS\r\n";
    const error = await execute({ domain: "example.org" }).catch((caught) => caught);
    expectUnbilledUpstream(error, true);
    expect((error as Error).message).toContain("rate limited");
  });

  it("throws unbilled, not retryable, when the WHOIS reply carries no creation date", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap([]));
    state.whoisMode = "text";
    state.whoisText = "Domain Name: EXAMPLE.ORG\r\nRegistrar: WHOIS Registrar\r\nName Server: NS1.EXAMPLE.ORG\r\n";
    const error = await execute({ domain: "example.org" }).catch((caught) => caught);
    expectUnbilledUpstream(error, false);
    expect((error as Error).message).toContain("the reply carried no creation date");
  });

  it("keeps the not-registered WHOIS answer exactly as before (real negative)", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap([]));
    state.whoisMode = "text";
    state.whoisText = 'No match for "AVAILABLE.ORG".\r\n>>> Last update of whois database: 2026-11-11T00:00:00Z <<<\r\n';
    const result = await execute({ domain: "available.org" });
    expect(result.output).toEqual({
      domain: "available.org", age_days: null, age_years: null, created_date: null,
      registrar: null, expiry_date: null, is_new: null, risk_indicator: "unknown",
      note: "Domain is not registered according to the registry WHOIS service",
    });
    expect(result.provenance).toMatchObject({ source: "whois", upstream: "whois.publicinterestregistry.org" });
    expect(outcomeFromOutput("domain-age-check", result.output)).toMatchObject({ billable: true });
  });

  it("reads SWITCH's (.ch/.li) not-registered reply as the real negative", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap([]));
    state.whoisMode = "text";
    state.whoisText = "We do not have an entry in our database matching your query.\r\n";
    const result = await execute({ domain: "unregistered-example.ch" });
    expect(result.output).toEqual({
      domain: "unregistered-example.ch", age_days: null, age_years: null, created_date: null,
      registrar: null, expiry_date: null, is_new: null, risk_indicator: "unknown",
      note: "Domain is not registered according to the registry WHOIS service",
    });
    expect(result.provenance).toMatchObject({ source: "whois", upstream: "whois.nic.ch" });
    expect(outcomeFromOutput("domain-age-check", result.output)).toMatchObject({ billable: true });
  });
});

// Review fix (PR #1014): a registry that never publishes a creation date has
// answered as fully as it ever will. That is a coverage limit, a refusal that
// does not count against the capability's health, not an upstream outage.
describe("domain-age-check registries that publish no creation date", () => {
  const expectCoverageRefusal = (error: unknown, registry: string) => {
    expect((error as Error).name).not.toBe("UpstreamUnavailableError");
    expect(isCapabilityRefusal(error)).toBe(true);
    // The message alone (all the async and x402 rails keep) is still a refusal.
    expect(isCapabilityRefusal((error as Error).message)).toBe(true);
    expect((error as Error).message).toContain(`${registry} does not publish one`);
    expect(outcomeFromError(error)).toMatchObject({
      billable: false,
      failure_class: "capability_refused",
      counts_against_capability: false,
    });
  };

  it.each([
    ["DENIC (.de)", "example.de", "Domain: example.de\nNserver: a.iana-servers.net\nStatus: connect\nChanged: 2018-03-12T21:44:25+01:00\n"],
    ["EURid (.eu)", "example.eu", "Domain: example.eu\nScript: LATIN\n\nRegistrant:\n        NOT DISCLOSED!\n\nTechnical:\n        Organisation: Example\n"],
    ["nic.at (.at)", "example.at", "domain:         example.at\nregistrant:     ABC123-NICAT\nnserver:        ns1.example.at\nchanged:        20200101 12:00:00\nsource:         AT-DOM\n"],
  ])("refuses, unbilled and not counted, when %s answers without a creation date", async (registry, domain, reply) => {
    state.fetch.mockResolvedValueOnce(bootstrap([]));
    state.whoisMode = "text";
    state.whoisText = reply;
    const error = await execute({ domain }).catch((caught) => caught);
    expectCoverageRefusal(error, registry);
  });

  it("refuses when the RDAP record has no registration event and the TLD has no WHOIS server", async () => {
    state.fetch
      .mockResolvedValueOnce(bootstrap(XYZ_SERVICE))
      .mockResolvedValueOnce(rdap({ objectClassName: "domain", ldhName: "example.xyz", events: [] }));
    const error = await execute({ domain: "example.xyz" }).catch((caught) => caught);
    expectCoverageRefusal(error, "the .xyz RDAP registry rdap.registry.example");
    expect(state.whoisConnections).toBe(0);
  });

  it("still throws upstream unavailable when DENIC rate-limits or answers empty", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap([]));
    state.whoisMode = "text";
    state.whoisText = "55000000002 Connection refused; access control limit reached.\n";
    let error = await execute({ domain: "example.de" }).catch((caught) => caught);
    expect((error as Error).name).toBe("UpstreamUnavailableError");
    expect((error as Error).message).toContain("rate limited");

    state.whoisText = "";
    error = await execute({ domain: "example.de" }).catch((caught) => caught);
    expect((error as Error).name).toBe("UpstreamUnavailableError");
    expect((error as Error).message).toContain("empty reply");
  });

  it("keeps DENIC's not-registered reply as the real negative", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap([]));
    state.whoisMode = "text";
    state.whoisText = "Domain: unregistered-example.de\nStatus: free\n";
    const result = await execute({ domain: "unregistered-example.de" });
    expect(result.output).toMatchObject({ risk_indicator: "unknown", note: "Domain is not registered according to the registry WHOIS service" });
  });
});

describe("domain-age-check input forms (failed-calls review, 2026-12-21)", () => {
  // Before the fix only the scheme and path were stripped, so every one of these
  // reached the TLD lookup as something other than "com" and was refused as an
  // unsupported TLD — a caller-input failure on a perfectly good domain.
  it.each([
    "https://www.Example.COM/path?x=1",
    "www.Example.com.",
    "example.com:443",
    "HTTPS://user@example.com:8443/#top",
    "  EXAMPLE.com/  ",
  ])("treats %s as example.com", async (typed) => {
    state.fetch.mockResolvedValueOnce(bootstrap(COM_SERVICE)).mockResolvedValueOnce(rdap({
      events: [{ eventAction: "registration", eventDate: "2025-01-02T00:00:00Z" }],
    }));
    const result = await execute({ domain: typed });
    expect(result.provenance).toMatchObject({ source: "rdap" });
    expect(String(state.fetch.mock.calls[1]?.[0])).toContain("/domain/example.com");
  });

  it("asks about the registered domain, not a host below it, which the registry would call not registered", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap(COM_SERVICE)).mockImplementationOnce(async (url: unknown) =>
      String(url).endsWith("/domain/example.com")
        ? rdap({ events: [{ eventAction: "registration", eventDate: "2025-01-02T00:00:00Z" }] })
        : rdap({}, 404));
    const { output } = await execute({ domain: "shop.example.com" });
    expect(output).toMatchObject({ domain: "example.com", created_date: "2025-01-02" });
  });

  it("keeps a two-part ending", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap([[["au"], ["https://rdap.registry.example/"]]]))
      .mockResolvedValueOnce(rdap({ events: [{ eventAction: "registration", eventDate: "2025-01-02T00:00:00Z" }] }));
    await execute({ domain: "www.shop.example.com.au" });
    expect(String(state.fetch.mock.calls[1]?.[0])).toMatch(/\/domain\/example\.com\.au$/);
  });

  it.each(["co.uk", "com", "192.0.2.1", "not a domain"])("%j is refused, uncharged, and asks nobody", async (typed) => {
    const error = await execute({ domain: typed }).catch((e: unknown) => e);
    expect(isCapabilityRefusal(error)).toBe(true);
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.whoisConnections).toBe(0);
  });

  it("reads 'url' when 'domain' is empty", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap(COM_SERVICE)).mockResolvedValueOnce(rdap({ events: [{ eventAction: "registration", eventDate: "2025-01-02T00:00:00Z" }] }));
    const result = await execute({ domain: "", url: "https://example.com/" });
    expect(result.provenance).toMatchObject({ source: "rdap" });
  });
});

describe("domain-age-check asks only registries that allow it (DEC-20270102-H)", () => {
  const expectNotCovered = (error: unknown, ending: string) => {
    expect(isCapabilityRefusal(error)).toBe(true);
    expect(isCapabilityRefusal((error as Error).message)).toBe(true);
    expect((error as Error).message).toContain(`.${ending} is not covered`);
    expect(outcomeFromError(error)).toMatchObject({ billable: false, counts_against_capability: false });
    expect(state.whoisConnections).toBe(0);
  };

  it.each([
    ["example.uk", "uk"], ["www.example.co.uk", "uk"], ["example.no", "no"], ["example.fr", "fr"],
    ["https://example.com.br/", "br"], ["example.biz", "biz"], ["EXAMPLE.CO.UK.", "uk"],
    ["example.us", "us"], ["example.re", "re"], ["example.paris", "paris"],
  ])("%s is refused, unbilled, and nobody is asked, IANA included", async (domain, ending) => {
    expectNotCovered(await execute({ domain }).catch((e: unknown) => e), ending);
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it("another ending IANA sends to the same RDAP service is refused before that service is asked", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap([
      [["uk"], ["https://rdap.stopped.example/uk/"]],
      [["wales"], ["https://rdap.stopped.example/wales/"]],
    ]));
    expectNotCovered(await execute({ domain: "example.wales" }).catch((e: unknown) => e), "wales");
    expect(state.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([["com"], ["net"]])(".%s is asked over RDAP only: while it is down the call fails, unbilled, without WHOIS", async (ending) => {
    state.fetch.mockResolvedValueOnce(bootstrap([[[ending], ["https://rdap.registry.example/"]]])).mockResolvedValueOnce(rdap({}, 503));
    const error = await execute({ domain: `example.${ending}` }).catch((e: unknown) => e);
    expect((error as Error).name).toBe("UpstreamUnavailableError");
    expect(outcomeFromError(error)).toMatchObject({ billable: false });
    expect(state.whoisConnections).toBe(0);
  });
});

describe("domain-age-check asks no WHOIS server that no longer exists", () => {
  // Its own copy of the server map still named dead hosts for .co, .dev and .app.
  it(".co, with no RDAP service, is refused, unbilled, without a connection", async () => {
    state.fetch.mockResolvedValueOnce(bootstrap(COM_SERVICE));
    const error = await execute({ domain: "example.co" }).catch((e: unknown) => e);
    expect(isCapabilityRefusal(error)).toBe(true);
    expect(state.whoisConnections).toBe(0);
  });

  it(".dev names the RDAP failure instead of trying a dead WHOIS host", async () => {
    state.fetch
      .mockResolvedValueOnce(bootstrap([[["dev"], ["https://rdap.registry.example/"]]]))
      .mockResolvedValueOnce(rdap({}, 503));
    await expect(execute({ domain: "google.dev" })).rejects.toThrow("RDAP registry rdap.registry.example failed: HTTP 503");
    expect(state.whoisConnections).toBe(0);
  });
});
