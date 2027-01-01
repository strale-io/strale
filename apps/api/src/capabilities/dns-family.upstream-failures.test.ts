/**
 * Swallowed-upstream-failure fixes, wave 1: the DNS family (audit rows 4, 10,
 * 11, 12, 13, 25, 36, 37, 38;
 * archive/sessions/2026-11-06-swallowed-upstream-failures-audit.md).
 *
 * For each executor, three claims:
 *   - a resolver that could not answer (ETIMEOUT, ESERVFAIL) THROWS
 *     UpstreamUnavailableError, which the outcome module files as unbilled;
 *   - a real negative (ENOTFOUND, ENODATA) still returns the exact output the
 *     executor returned before the fix, and that output is still billable;
 *   - the thrown path is unbillable at the billing authority itself.
 *
 * `node:dns/promises` is stubbed (and `node:dns` / `dns`, which the pre-fix
 * executors imported, so the same file can be run against them to show the
 * transient cases failing before the fix).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dns = vi.hoisted(() => ({
  resolve4: vi.fn(),
  resolve6: vi.fn(),
  resolveMx: vi.fn(),
  resolveNs: vi.fn(),
  resolveTxt: vi.fn(),
  resolveCname: vi.fn(),
  resolveSoa: vi.fn(),
  lookup: vi.fn(),
}));
/**
 * dns-lookup and the blocklist lookup ask through their own bounded Resolver;
 * it answers from the same stubs. `resolvers` records how each one was bounded,
 * and `onCancel` lets a silent stub fail the way a cancelled query does.
 */
const net = vi.hoisted(() => ({ resolvers: [] as unknown[], onCancel: () => {} }));
const dnsModule = vi.hoisted(() => () => {
  class Resolver {
    constructor(options?: unknown) { net.resolvers.push(options); Object.assign(this, dns); }
    cancel() { net.onCancel(); }
  }
  return { default: { ...dns, Resolver }, ...dns, Resolver };
});
vi.mock("node:dns/promises", () => dnsModule());
vi.mock("dns/promises", () => dnsModule());
vi.mock("node:dns", async (orig) => {
  const real = (await orig()) as Record<string, unknown> & { default: Record<string, unknown> };
  return { ...real, promises: dns, default: { ...real.default, promises: dns } };
});
vi.mock("dns", async (orig) => {
  const real = (await orig()) as Record<string, unknown> & { default: Record<string, unknown> };
  return { ...real, promises: dns, default: { ...real.default, promises: dns } };
});

const safeFetchMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/safe-fetch.js", () => ({ safeFetch: safeFetchMock, discardBody: vi.fn(async () => {}) }));
vi.mock("../lib/robots-txt.js", () => ({ assertRobotsAllowed: vi.fn(async () => {}) }));
const renderMock = vi.hoisted(() => vi.fn(async () => "<html><body>hi</body></html>"));
vi.mock("./lib/browserless-extract.js", () => ({ fetchRenderedHtml: renderMock }));
const llmMock = vi.hoisted(() => vi.fn(async () => ({ domain: "example.com", detected_technologies: [] })));
vi.mock("./lib/llm-extract.js", () => ({ extractJsonWithLlm: llmMock }));

import { getDirectExecutor } from "./index.js";
import "./mx-lookup.js";
import "./dns-lookup.js";
import "./email-auth-check.js";
import "./email-deliverability-check.js";
import "./domain-reputation.js";
import "./email-pattern-discover.js";
import "./email-reputation-score.js";
import "./email-validate.js";
import "./email-validate-bulk.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { assertBillableOutput, outcomeFromError } from "../lib/execution-outcome.js";
import { isUserInputError } from "../lib/circuit-breaker.js";

const IP = "93.184.216.34";

function dnsError(code: string): Error {
  return Object.assign(new Error(`query ${code} example.com`), { code });
}
const reject = (code: string) => () => Promise.reject(dnsError(code));

/** Every query answers NXDOMAIN unless a test says otherwise. */
function allNxdomain(): void {
  for (const fn of Object.values(dns)) fn.mockReset().mockImplementation(reject("ENOTFOUND"));
  dns.lookup.mockReset().mockResolvedValue([{ address: IP, family: 4 }]);
}

function run(slug: string, input: Record<string, unknown>) {
  const exec = getDirectExecutor(slug);
  if (!exec) throw new Error(`${slug} is not registered`);
  return exec(input);
}

/** The thrown path: an UpstreamUnavailableError that billing refuses to charge. */
async function expectUnbilledUpstreamFailure(promise: Promise<unknown>, code: string): Promise<void> {
  const err = await promise.then(
    (r) => {
      throw new Error(`expected a throw, got a billable result: ${JSON.stringify((r as { output?: unknown }).output)}`);
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(UpstreamUnavailableError);
  expect((err as UpstreamUnavailableError).code).toBe(code);
  expect(outcomeFromError(err)).toMatchObject({
    billable: false,
    failure_class: "provider_unavailable",
    retryable: true,
  });
}

/** The negative path: the old output, and still a billable answer. */
async function expectBilledNegative(slug: string, input: Record<string, unknown>, expected: Record<string, unknown>) {
  const result = await run(slug, input);
  expect(result.output).toEqual(expected);
  expect(() => assertBillableOutput(slug, result.output)).not.toThrow();
}

beforeEach(() => {
  allNxdomain();
  safeFetchMock.mockReset().mockRejectedValue(new Error("fetch failed"));
  llmMock.mockClear();
  renderMock.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(["ETIMEOUT", "ESERVFAIL"])("a resolver failure (%s) throws, unbilled", (code) => {
  it("mx-lookup", async () => {
    dns.resolve4.mockResolvedValue([IP]);
    dns.resolveMx.mockImplementation(reject(code));
    await expectUnbilledUpstreamFailure(run("mx-lookup", { domain: "example.com" }), code);
  });

  it("dns-lookup (free tier)", async () => {
    dns.resolve4.mockResolvedValue([IP]);
    dns.resolveTxt.mockImplementation(reject(code));
    await expectUnbilledUpstreamFailure(run("dns-lookup", { domain: "example.com" }), code);
  });

  it("email-auth-check, on the DMARC lookup", async () => {
    dns.resolveTxt.mockImplementation((name: string) =>
      name.startsWith("_dmarc.") ? Promise.reject(dnsError(code)) : Promise.resolve([["v=spf1 -all"]]),
    );
    await expectUnbilledUpstreamFailure(run("email-auth-check", { domain: "example.com" }), code);
  });

  it("email-deliverability-check, on the SPF lookup", async () => {
    dns.resolve4.mockResolvedValue([IP]);
    dns.resolveTxt.mockImplementation((name: string) =>
      name === "example.com" ? Promise.reject(dnsError(code)) : Promise.reject(dnsError("ENOTFOUND")),
    );
    await expectUnbilledUpstreamFailure(run("email-deliverability-check", { domain: "example.com" }), code);
  });

  // A blocklist that gave no answer does not fail the call (SpamCop is the only
  // list, and the mail-record checks stand without it); the describe block on
  // the blocklist below covers it. A resolver that is down altogether does.
  it("email-deliverability-check, when the resolver answers nothing at all", async () => {
    for (const fn of Object.values(dns)) fn.mockImplementation(reject(code));
    await expectUnbilledUpstreamFailure(run("email-deliverability-check", { domain: "example.com" }), code);
  });

  it("domain-reputation, on the TXT lookup", async () => {
    dns.resolve4.mockResolvedValue([IP]);
    dns.resolveTxt.mockImplementation(reject(code));
    await expectUnbilledUpstreamFailure(run("domain-reputation", { domain: "example.com" }), code);
  });

  it("domain-reputation, on the A lookup", async () => {
    dns.resolve4.mockImplementation(reject(code));
    await expectUnbilledUpstreamFailure(run("domain-reputation", { domain: "example.com" }), code);
  });

  // company-tech-stack is not in this family any more: since #938 it reads DNS
  // through lib/tech-dns.ts and reports a resolver fault in the result
  // (dns_status plus a warning) beside its page detections, instead of
  // throwing. company-tech-stack.test.ts ("states a DNS fault in the result")
  // covers that; either is an honest answer under the audit's rule.

  it("email-pattern-discover, on the MX lookup", async () => {
    dns.resolveMx.mockImplementation(reject(code));
    await expectUnbilledUpstreamFailure(run("email-pattern-discover", { domain: "example.com" }), code);
  });

  it("email-reputation-score, on the MX lookup", async () => {
    dns.resolveMx.mockImplementation(reject(code));
    await expectUnbilledUpstreamFailure(run("email-reputation-score", { email: "jane@example.com" }), code);
  });

  it("email-validate (free tier), on the MX lookup", async () => {
    dns.resolveMx.mockImplementation(reject(code));
    await expectUnbilledUpstreamFailure(run("email-validate", { email: "jane@example.com" }), code);
  });
});

describe("a real negative keeps today's output, and is still billed", () => {
  it("mx-lookup: NXDOMAIN everywhere", async () => {
    await expectBilledNegative("mx-lookup", { domain: "example.com" }, {
      domain: "example.com",
      mx_records: [],
      email_provider: "unknown",
      a_records: [],
      aaaa_records: [],
      nameservers: [],
      spf_record: null,
      dmarc_record: null,
      soa: null,
      has_ipv6: false,
      has_mx: false,
      has_spf: false,
      has_dmarc: false,
    });
  });

  it("mx-lookup: A record only, every other type ENODATA", async () => {
    for (const fn of Object.values(dns)) fn.mockImplementation(reject("ENODATA"));
    dns.resolve4.mockResolvedValue([IP]);
    await expectBilledNegative("mx-lookup", { domain: "example.com" }, {
      domain: "example.com",
      mx_records: [],
      email_provider: "unknown",
      a_records: [IP],
      aaaa_records: [],
      nameservers: [],
      spf_record: null,
      dmarc_record: null,
      soa: null,
      has_ipv6: false,
      has_mx: false,
      has_spf: false,
      has_dmarc: false,
    });
  });

  it("dns-lookup: A record only, every other type ENODATA", async () => {
    for (const fn of Object.values(dns)) fn.mockImplementation(reject("ENODATA"));
    dns.resolve4.mockResolvedValue([IP]);
    await expectBilledNegative("dns-lookup", { domain: "example.com" }, {
      domain: "example.com",
      a_records: [IP],
      aaaa_records: [],
      mx_records: [],
      ns_records: [],
      txt_records: [],
      cname_records: [],
      has_spf: false,
      has_dmarc: false,
    });
  });

  it("dns-lookup: NXDOMAIN still refuses as 'No DNS records found'", async () => {
    await expect(run("dns-lookup", { domain: "example.com" })).rejects.toThrow(/No DNS records found for "example.com"/);
  });

  it("email-auth-check: no records of any kind", async () => {
    for (const fn of Object.values(dns)) fn.mockImplementation(reject("ENODATA"));
    await expectBilledNegative("email-auth-check", { domain: "example.com" }, {
      domain: "example.com",
      has_mx: false,
      mx_hosts: [],
      spf_status: "missing",
      spf_record: null,
      dmarc_status: "missing",
      dmarc_present: false,
      dmarc_record: null,
      dmarc_policy: null,
      dmarc_effective_policy: null,
      dmarc_inherited_from: null,
      dmarc_subdomain_policy: null,
      dmarc_pct: null,
      dkim_checked_selectors: ["default", "google", "selector1", "selector2", "k1", "s1", "dkim"],
      dkim_found: [],
      dkim_note: "DKIM probed via common selectors only — a miss does not prove the domain has no DKIM; pass dkim_selector for an exact check",
      auth_summary: "incomplete",
    });
  });

  const deliverabilityNegative = {
    domain: "example.com",
    score: 20,
    grade: "F",
    mx_records: [],
    spf: { exists: false, record: null, valid: false, mechanism: null },
    dmarc: { exists: false, record: null, policy: null },
    dkim: { detected: false, selector_found: null },
    blacklisted: false,
    blacklists_checked: [{ name: "bl.spamcop.net", listed: false }],
    issues: [
      "No MX records found",
      "No SPF record found",
      "No DMARC record found",
      "No DKIM record found for common selectors",
    ],
    recommendations: [
      "Configure MX records pointing to your mail server.",
      "Add a TXT record with v=spf1 specifying your authorized mail servers.",
      "Add a DMARC record at _dmarc.example.com with at minimum v=DMARC1; p=none; rua=mailto:dmarc@example.com",
      "Configure DKIM signing and publish a DKIM DNS record. Note: custom selectors may exist but were not detected.",
    ],
  };

  it("email-deliverability-check: resolves, no mail records, not listed (NXDOMAIN from SpamCop)", async () => {
    dns.resolve4.mockImplementation((name: string) =>
      name === "example.com" ? Promise.resolve([IP]) : Promise.reject(dnsError("ENOTFOUND")),
    );
    dns.resolveMx.mockImplementation(reject("ENODATA"));
    dns.resolveTxt.mockImplementation(reject("ENODATA"));
    await expectBilledNegative("email-deliverability-check", { domain: "example.com" }, deliverabilityNegative);
  });

  it("domain-reputation: resolves, no MX and no TXT at all (historical: no SPF/DMARC penalty)", async () => {
    dns.resolve4.mockResolvedValue([IP]);
    dns.resolveMx.mockImplementation(reject("ENODATA"));
    dns.resolveTxt.mockImplementation(reject("ENODATA"));
    safeFetchMock.mockResolvedValue(
      new Response(null, { status: 200, headers: { "strict-transport-security": "max-age=1", "x-content-type-options": "nosniff" } }),
    );
    await expectBilledNegative("domain-reputation", { domain: "example.com" }, {
      domain: "example.com",
      reputation_score: 100,
      grade: "A",
      checks: {
        resolves: true,
        ip_addresses: [IP],
        has_mx: false,
        mx_count: 0,
        has_spf: false,
        has_dmarc: false,
        https_works: true,
        https_status: 200,
        has_hsts: true,
        has_csp: false,
        has_xfo: false,
        has_xcto: true,
      },
      issues: [],
      issue_count: 0,
    });
  });

  it("domain-reputation: TXT without SPF and NXDOMAIN on _dmarc is penalised as before", async () => {
    dns.resolve4.mockResolvedValue([IP]);
    dns.resolveTxt.mockImplementation((name: string) =>
      name === "example.com" ? Promise.resolve([["google-site-verification=abc"]]) : Promise.reject(dnsError("ENOTFOUND")),
    );
    // The domain refuses the HTTPS connection, as undici reports it. Only a
    // failure at the domain's own network or TLS layer is graded (follow-up 23).
    safeFetchMock.mockRejectedValue(
      Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) }),
    );
    await expectBilledNegative("domain-reputation", { domain: "example.com" }, {
      domain: "example.com",
      reputation_score: 60,
      grade: "C",
      checks: {
        resolves: true,
        ip_addresses: [IP],
        has_mx: false,
        mx_count: 0,
        has_spf: false,
        has_dmarc: false,
        https_works: false,
      },
      issues: ["No SPF record", "No DMARC record", "HTTPS connection failed"],
      issue_count: 3,
    });
  });

  it("email-pattern-discover: no MX", async () => {
    dns.resolveMx.mockImplementation(reject("ENODATA"));
    await expectBilledNegative("email-pattern-discover", { domain: "example.com" }, {
      domain: "example.com",
      accepts_email: false,
      mx_records: [],
      email_provider: null,
      patterns: [],
      common_pattern_addresses: [],
      recommendation: "example.com does not have MX records configured. This domain may not accept email.",
    });
  });

  it("email-reputation-score: a domain that does not exist cannot receive mail", async () => {
    await expectBilledNegative("email-reputation-score", { email: "jane@example.com" }, {
      email: "jane@example.com",
      email_valid: true,
      reputation_score: 15,
      risk_level: "critical",
      domain: "example.com",
      provider_type: "custom",
      factors: [
        { factor: "custom_domain", impact: 5, detail: "Not a large or known disposable email provider" },
        { factor: "mx_lookup_failed", impact: -40, detail: "The domain does not exist in DNS, so it cannot receive email" },
      ],
    });
  });

  it("email-validate: NXDOMAIN is still undeliverable", async () => {
    await expectBilledNegative("email-validate", { email: "jane@example.com" }, {
      valid: false,
      email: "jane@example.com",
      format_valid: true,
      domain: "example.com",
      has_mx_records: false,
      mx_records: [],
      is_disposable: false,
      is_role_address: false,
      is_free_provider: false,
    });
  });
});

describe("email-deliverability-check: an unanswered blocklist is unknown, never 'not listed'", () => {
  /** A domain with every mail record in order, so its score is 100 when the list is clean. */
  function healthyDomain(answer: () => Promise<string[]>) {
    dns.resolve4.mockImplementation((name: string) => (name === "example.com" ? Promise.resolve([IP]) : answer()));
    dns.resolveMx.mockResolvedValue([{ exchange: "mx.example.com", priority: 10 }]);
    dns.resolveTxt.mockImplementation((name: string) => {
      if (name === "example.com") return Promise.resolve([["v=spf1 -all"]]);
      if (name === "_dmarc.example.com") return Promise.resolve([["v=DMARC1; p=reject"]]);
      if (name === "google._domainkey.example.com") return Promise.resolve([["v=DKIM1; p=abc"]]);
      return Promise.reject(dnsError("ENOTFOUND"));
    });
  }
  const deliverability = async () => (await run("email-deliverability-check", { domain: "example.com" })).output;
  const UNANSWERED =
    "Blocklist check incomplete: SpamCop gave no usable answer, so the listing status is unknown and the score leaves out its 20 points";

  it("REGRESSION: asks SpamCop only; Spamhaus and Barracuda are never queried", async () => {
    healthyDomain(reject("ENOTFOUND"));
    const output = await deliverability();
    expect(dns.resolve4.mock.calls.map((c) => c[0])).toEqual(["example.com", "34.216.184.93.bl.spamcop.net"]);
    expect(output.blacklists_checked).toEqual([{ name: "bl.spamcop.net", listed: false }]);
    expect(output).toMatchObject({ blacklisted: false, score: 100, grade: "A", issues: [] });
  });

  it.each(["ETIMEOUT", "ESERVFAIL", "EREFUSED"])(
    "REGRESSION: a %s from SpamCop keeps the mail-record answer, reports unknown and gives no points",
    async (code) => {
      healthyDomain(reject(code));
      const output = await deliverability();
      expect(output).toMatchObject({
        blacklisted: null,
        blacklists_checked: [{ name: "bl.spamcop.net", listed: null, error: code }],
        issues: [UNANSWERED],
        score: 80,
        spf: { exists: true },
        dmarc: { policy: "reject" },
        dkim: { detected: true },
      });
      expect(() => assertBillableOutput("email-deliverability-check", output)).not.toThrow();
    },
  );

  it.each([
    ["a refusal code", "127.255.255.254"],
    // spamcop.net lapsed in January 2021 and its zone answered every query with
    // a parking address; a resolver that rewrites NXDOMAIN does the same.
    ["an address no blocklist returns", "91.195.240.87"],
    ["loopback, which a blocking resolver returns,", "127.0.0.1"],
  ])("REGRESSION: %s is unknown, not a listing", async (_what, answer) => {
    healthyDomain(() => Promise.resolve([answer]));
    expect(await deliverability()).toMatchObject({
      blacklisted: null,
      blacklists_checked: [{ name: "bl.spamcop.net", listed: null, error: answer }],
      issues: [UNANSWERED],
      score: 80,
    });
  });

  it("REGRESSION: a silent list is given up within its own bound, and the rest of the answer stands", async () => {
    let giveUp: (e: Error) => void = () => {};
    healthyDomain(() => new Promise((_resolve, rejectQuery) => { giveUp = rejectQuery; }));
    net.resolvers.length = 0;
    net.onCancel = () => giveUp(dnsError("ECANCELLED"));
    vi.useFakeTimers();
    try {
      const pending = deliverability();
      await vi.advanceTimersByTimeAsync(6_500);
      expect(await pending).toMatchObject({
        blacklisted: null,
        blacklists_checked: [{ name: "bl.spamcop.net", listed: null, error: "ETIMEOUT" }],
        issues: [UNANSWERED],
        score: 80,
      });
      expect(net.resolvers).toEqual([{ timeout: 2000, tries: 2 }]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      net.onCancel = () => {};
    }
  });

  it("REGRESSION: a domain with no address at all is not checked, and earns no blocklist credit", async () => {
    healthyDomain(reject("ENOTFOUND"));
    dns.resolve4.mockImplementation(reject("ENODATA"));
    dns.resolve6.mockImplementation(reject("ENODATA"));
    const output = await deliverability();
    expect(output).toMatchObject({ blacklisted: null, blacklists_checked: [], score: 80 });
    expect(output.issues).toEqual([
      "Domain has no A/AAAA records (may still receive email via MX)",
      "Blocklist check not performed: the domain has no address to check, so the score leaves out its 20 points",
    ]);
    expect(dns.resolve4.mock.calls.map((c) => c[0])).toEqual(["example.com"]);
  });

  it("a defect of our own in the blocklist step is thrown, not sold as an unanswered list", async () => {
    healthyDomain(() => Promise.reject(new TypeError("boom")));
    await expect(deliverability()).rejects.toThrow("boom");
  });

  it("an IPv6-only domain is not checked, and earns no blocklist credit", async () => {
    for (const fn of Object.values(dns)) fn.mockImplementation(reject("ENODATA"));
    dns.resolve6.mockResolvedValue(["2001:db8::1"]);
    const output = await deliverability();
    // Null, not false: nothing was asked, so nothing says the address is clean.
    expect(output.blacklisted).toBeNull();
    expect(output.blacklists_checked).toEqual([]);
    expect(output.issues).toContain(
      "Blocklist check not performed: the domain resolves only to IPv6, and the checked list covers IPv4 only",
    );
    // No MX, SPF, DMARC or DKIM, and no blocklist credit: nothing is earned.
    expect(output.score).toBe(0);
    // No reversed-IPv6 query was sent to any list.
    expect(dns.resolve4.mock.calls.map((c) => c[0])).toEqual(["example.com"]);
  });

  it("a real listing is still a listing, names SpamCop and costs the 20 points", async () => {
    healthyDomain(() => Promise.resolve(["127.0.0.2"]));
    expect(await deliverability()).toMatchObject({
      blacklisted: true,
      blacklists_checked: [{ name: "bl.spamcop.net", listed: true }],
      issues: ["Domain IP is listed on the SpamCop blocklist"],
      score: 80,
    });
  });
});

describe("email-validate-bulk inherits the fix through the shared checkMx", () => {
  it("marks a timed-out domain mx_checked:false instead of reporting it has no MX", async () => {
    dns.resolveMx.mockImplementation(async (domain: string) => {
      if (domain === "example.com") throw Object.assign(new Error("queryMx ETIMEOUT"), { code: "ETIMEOUT" });
      return [{ exchange: "mx.example.org", priority: 10 }];
    });
    const { output } = await run("email-validate-bulk", { emails: ["jane@example.com", "joe@example.org"] });
    const [first] = output.results as Array<Record<string, unknown>>;
    expect(first).toMatchObject({ email: "jane@example.com", mx_checked: false });
  });

  it("REGRESSION (promise-audit T1 wave 6): no MX lookup completing is an outage, not a billed batch", async () => {
    dns.resolveMx.mockImplementation(reject("ETIMEOUT"));
    await expect(run("email-validate-bulk", { emails: ["jane@example.com"] })).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });
});

/**
 * Three callers' addresses at one domain whose nameservers answer SERVFAIL
 * opened the email-validate breaker for everybody. Whose failure it was is
 * settled by one question to our own resolver about a name nobody has asked.
 */
describe("a caller's domain that does not answer counts against that domain, not the tool", () => {
  const TOOLS: Array<[string, Record<string, unknown>]> = [
    ["email-validate", { email: "jane@example.com" }],
    ["email-validate-bulk", { emails: ["jane@example.com", "joe@example.com", "a@example.org"] }],
    ["email-reputation-score", { email: "jane@example.com" }],
    ["mx-lookup", { domain: "example.com" }],
    ["domain-reputation", { domain: "example.com" }],
    ["email-auth-check", { domain: "example.com" }],
    ["email-pattern-discover", { domain: "example.com" }],
  ];
  const failAll = (code: string, controlAnswer: string) => {
    for (const fn of [dns.resolve4, dns.resolve6, dns.resolveMx, dns.resolveTxt, dns.resolveSoa]) fn.mockImplementation(reject(code));
    dns.resolveNs.mockImplementation((name: string) => Promise.reject(dnsError(/^[0-9a-f]{24}\.com$/.test(name) ? controlAnswer : code)));
  };
  const thrown = (slug: string, input: Record<string, unknown>) => run(slug, input).then(() => null, (e: Error) => e);

  it.each(TOOLS)("%s", async (slug, input) => {
    failAll("ESERVFAIL", "ENOTFOUND");
    const theirs = (await thrown(slug, input))!;
    expect(isUserInputError(theirs.message), theirs.message).toBe(true);
    expect(outcomeFromError(theirs)).toMatchObject({ billable: false, fault: "target", counts_against_capability: false });

    // Our own resolver is down as well: that is ours, and still counts.
    failAll("ESERVFAIL", "ESERVFAIL");
    const ours = (await thrown(slug, input))!;
    expect(isUserInputError(ours.message), ours.message).toBe(false);
    expect(outcomeFromError(ours)).toMatchObject({ billable: false, fault: "provider", counts_against_capability: true });
  });
});

describe("a domain that publishes a null MX (RFC 7505) accepts no email", () => {
  it.each(["", "."])("exchange %j", async (exchange) => {
    dns.resolveMx.mockResolvedValue([{ exchange, priority: 0 }]);
    const reason = "The domain states that it accepts no email (null MX).";
    const one = await run("email-validate", { email: "jane@example.com" });
    expect(one.output).toMatchObject({ valid: false, format_valid: true, has_mx_records: false, mx_records: [], reason });
    const { output } = await run("email-validate-bulk", { emails: ["jane@example.com"] });
    expect(output).toMatchObject({ valid_count: 0, mx_lookup_incomplete: false, results: [{ valid: false, has_mx_records: false, reason }] });
  });
});
