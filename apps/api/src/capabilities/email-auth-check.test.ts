/**
 * BIMI, MTA-STS and TLS-RPT in email-auth-check.
 *
 * Three claims: what is published is reported, a domain that publishes nothing
 * reads "not_published", and a lookup that got no answer reads
 * "could_not_check" with a reason, never "not_published". auth_summary depends
 * on SPF and DMARC alone.
 *
 * The records and policy files of the named domains are copies of what they
 * published on 2026-12-24 (read through dns.google and the policy URL).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dns = vi.hoisted(() => ({ resolveTxt: vi.fn(), resolveMx: vi.fn(), cancelled: 0 }));
vi.mock("node:dns/promises", () => {
  class Resolver {
    resolveTxt = dns.resolveTxt;
    cancel() { dns.cancelled++; }
  }
  const all = { resolveTxt: dns.resolveTxt, resolveMx: dns.resolveMx, Resolver };
  return { default: all, ...all };
});
const safeFetchMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/url-validator.js", async (original) => ({ ...(await original<object>()), validateUrl: vi.fn(async () => {}) }));
const robotsMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/robots-txt.js", () => ({ assertRobotsAllowed: robotsMock }));
vi.mock("../lib/safe-fetch.js", () => ({ safeFetch: safeFetchMock, discardBody: vi.fn(async () => {}) }));

import { getDirectExecutor } from "./index.js";
import "./email-auth-check.js";
import { withCallCost, setCostDeadline } from "../lib/call-cost.js";
import { FACT_MS, parseMtaStsPolicy } from "./lib/mail-domain-records.js";
import { SiteAccessRefusedError, siteAccessRefusal } from "../lib/site-access.js";
import { validateUrl, UrlValidationError } from "../lib/url-validator.js";

type Fact = Record<string, unknown> & { status: string; reason: string | null };
type Output = Record<string, unknown> & { bimi: Fact; mta_sts: Fact; tls_rpt: Fact };

const failure = (code: string) => Object.assign(new Error(`query ${code}`), { code });

/** Names in `zone` answer; a string is that resolver failure; everything else has no data. */
function publish(zone: Record<string, string[] | string>): void {
  dns.resolveTxt.mockImplementation(async (name: string) => {
    const hit = zone[name];
    if (hit === undefined) throw failure("ENODATA");
    if (typeof hit === "string") throw failure(hit);
    return hit.map((record) => [record]);
  });
}
const file = (body: string, init: { status?: number; type?: string | null; headers?: Record<string, string> } = {}) =>
  new Response([204, 301, 302, 304].includes(init.status ?? 200) ? null : new TextEncoder().encode(body), {
    status: init.status ?? 200,
    headers: { ...(init.type === null ? {} : { "content-type": init.type ?? "text/plain" }), ...init.headers },
  });
async function check(domain: string): Promise<Output> {
  return (await getDirectExecutor("email-auth-check")!({ domain })).output as Output;
}

const STS = { "_mta-sts.example.com": ["v=STSv1; id=1"] };
const POLICY = "version: STSv1\r\nmode: enforce\r\nmx: mail.example.com\r\nmax_age: 604800\r\n";
const POLICY_URL = "https://mta-sts.example.com/.well-known/mta-sts.txt";

beforeEach(() => {
  dns.resolveMx.mockReset().mockResolvedValue([]);
  dns.resolveTxt.mockReset();
  dns.cancelled = 0;
  publish({});
  vi.mocked(validateUrl).mockReset().mockResolvedValue(undefined);
  safeFetchMock.mockReset().mockRejectedValue(new Error("no fetch expected"));
  robotsMock.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { vi.useRealTimers(); });

describe("known answers", () => {
  it("[success] google.com: MTA-STS enforced, TLS-RPT published, BIMI declined", async () => {
    publish({
      "google.com": ["v=spf1 include:_spf.google.com ~all"],
      "_dmarc.google.com": ["v=DMARC1; p=reject; rua=mailto:mailauth-reports@google.com"],
      "default._bimi.google.com": ["v=BIMI1; l=; a=; lps=googlewallet-noreply-bimi"],
      "_mta-sts.google.com": ["v=STSv1; id=20210803T010101;"],
      "_smtp._tls.google.com": ["v=TLSRPTv1;rua=mailto:sts-reports@google.com"],
    });
    safeFetchMock.mockResolvedValue(file(
      "version: STSv1\r\nmode: enforce\r\nmx: smtp.google.com\r\nmx: aspmx.l.google.com\r\nmx: *.aspmx.l.google.com\r\nmax_age: 86400\r\n",
    ));
    const out = await check("google.com");
    expect(out.auth_summary).toBe("enforced");
    expect(out.mta_sts).toEqual({
      status: "present",
      record: "v=STSv1; id=20210803T010101;",
      policy_id: "20210803T010101",
      policy_url: "https://mta-sts.google.com/.well-known/mta-sts.txt",
      mode: "enforce",
      mx_patterns: ["smtp.google.com", "aspmx.l.google.com", "*.aspmx.l.google.com"],
      max_age_seconds: 86400,
      reason: null,
    });
    expect(out.tls_rpt).toEqual({
      status: "present", record: "v=TLSRPTv1;rua=mailto:sts-reports@google.com", report_to: ["mailto:sts-reports@google.com"], reason: null,
    });
    expect(out.bimi).toMatchObject({ status: "declined", logo_url: null, certificate_url: null });
    expect(out.bimi.reason).toMatch(/default selector only: with lps=, some sender/);
  });

  it("[success] a domain with a logo and a certificate", async () => {
    publish({ "default._bimi.example.com": ["v=BIMI1; l=https://example.com/logo.svg; a=https://example.com/vmc.pem"] });
    expect((await check("example.com")).bimi).toEqual({
      status: "present",
      record: "v=BIMI1; l=https://example.com/logo.svg; a=https://example.com/vmc.pem",
      logo_url: "https://example.com/logo.svg",
      certificate_url: "https://example.com/vmc.pem",
      inherited_from: null,
      reason: null,
    });
  });

  it("[not-found] example.com publishes none of the three, and no file is asked for", async () => {
    const out = await check("example.com");
    expect([out.bimi.status, out.mta_sts.status, out.tls_rpt.status]).toEqual(["not_published", "not_published", "not_published"]);
    expect([out.bimi.reason, out.mta_sts.reason, out.tls_rpt.reason]).toEqual([null, null, null]);
    expect(safeFetchMock).not.toHaveBeenCalled();
  });

  it("[not-found] a wildcard TXT record of another kind is not a BIMI record (fastmail.com)", async () => {
    publish({ "default._bimi.example.com": ["v=spf1 include:spf.example.net ?all"] });
    expect((await check("example.com")).bimi).toMatchObject({ status: "not_published", record: null });
  });
});

const refused = (block: ConstructorParameters<typeof SiteAccessRefusedError>[1]) => siteAccessRefusal(POLICY_URL, block);
/** The robots.txt check fails; safeFetch, which makes the same check, fails with it. */
function robotsFails(err: unknown): void {
  robotsMock.mockRejectedValue(err);
  safeFetchMock.mockRejectedValue(err);
}
/** A policy file that sends its first line and then fails with `err`, or stays silent. */
const halfAFile = (err?: Error) => {
  let sent = false;
  return new Response(new ReadableStream({
    pull(controller) {
      if (!sent) { sent = true; controller.enqueue(new TextEncoder().encode("version: STSv1\n")); return undefined; }
      if (err) { controller.error(err); return undefined; }
      return new Promise<void>(() => {});
    },
  }), { headers: { "content-type": "text/plain" } });
};

describe("[upstream-failure] no answer is never 'not published'", () => {
  it.each(["ETIMEOUT", "ESERVFAIL", "EREFUSED"])("DNS %s on the three lookups leaves the rest of the answer standing", async (code) => {
    publish({
      "example.com": ["v=spf1 -all"],
      "_dmarc.example.com": ["v=DMARC1; p=reject"],
      "default._bimi.example.com": code,
      "_mta-sts.example.com": code,
      "_smtp._tls.example.com": code,
    });
    const out = await check("example.com");
    expect(out.auth_summary).toBe("enforced");
    for (const [fact, name] of [[out.bimi, "default._bimi"], [out.mta_sts, "_mta-sts"], [out.tls_rpt, "_smtp._tls"]] as const) {
      expect(fact.status).toBe("could_not_check");
      expect(fact.record).toBeNull();
      expect(fact.reason).toContain(`${name}.example.com failed (${code})`);
    }
    expect(safeFetchMock).not.toHaveBeenCalled();
  });

  it("a silent name is cancelled, and reads could_not_check", async () => {
    vi.useFakeTimers();
    dns.resolveTxt.mockImplementation((name: string) => name.startsWith("_smtp._tls.")
      ? new Promise((_, reject) => { const poll = setInterval(() => { if (dns.cancelled > 0) { clearInterval(poll); reject(failure("ECANCELLED")); } }, 100); })
      : Promise.reject(failure("ENODATA")));
    const pending = check("example.com");
    await vi.advanceTimersByTimeAsync(7_000);
    expect((await pending).tls_rpt).toMatchObject({ status: "could_not_check", reason: expect.stringContaining("ETIMEOUT") });
  });

  it("a subdomain whose own BIMI lookup failed does not borrow the parent's", async () => {
    publish({ "default._bimi.mail.example.com": "ESERVFAIL", "default._bimi.example.com": ["v=BIMI1; l=https://example.com/logo.svg"] });
    expect((await check("mail.example.com")).bimi).toMatchObject({ status: "could_not_check", logo_url: null, inherited_from: null });
  });

  it("a defect in our own code is not reported as a DNS failure", async () => {
    dns.resolveTxt.mockImplementation(async (name: string) => { throw name.startsWith("_smtp._tls.") ? new TypeError("bug") : failure("ENODATA"); });
    await expect(check("example.com")).rejects.toThrow("bug");
  });

  it.each<[string, () => Promise<Response>, RegExp]>([
    ["HTTP 503", async () => file("", { status: 503 }), /HTTP 503/],
    ["HTTP 403", async () => file("", { status: 403 }), /HTTP 403/],
    ["HTTP 429", async () => file("", { status: 429 }), /HTTP 429/],
    ["HTTP 451", async () => file("", { status: 451 }), /HTTP 451/],
    ["a timeout", async () => { throw new DOMException("late", "TimeoutError"); }, /timeout/],
    ["a reset connection", async () => { throw new TypeError("fetch failed", { cause: failure("ECONNRESET") }); }, /ECONNRESET/],
    ["a bad certificate", async () => { throw new TypeError("fetch failed", { cause: failure("CERT_HAS_EXPIRED") }); }, /CERT_HAS_EXPIRED/],
    ["a connection lost halfway through", async () => halfAFile(new TypeError("terminated", { cause: failure("UND_ERR_SOCKET") })), /did not finish answering \(UND_ERR_SOCKET\)/],
    ["a challenge page", async () => { throw refused({ kind: "challenge" }); }, /anti-bot/],
    ["a file over 64 KB", async () => file(POLICY + "x: y\n".repeat(20_000)), /64 KB/],
  ])("MTA-STS policy file, %s", async (_name, answer, reason) => {
    publish(STS);
    safeFetchMock.mockImplementation(answer);
    const { mta_sts } = await check("example.com");
    expect(mta_sts).toMatchObject({ status: "could_not_check", record: "v=STSv1; id=1", policy_id: "1", policy_url: POLICY_URL, mode: null, mx_patterns: [], max_age_seconds: null });
    expect(mta_sts.reason).toMatch(reason);
  });

  it.each<[string, () => void, RegExp]>([
    ["no connection for robots.txt", () => robotsFails(refused({ kind: "robots_unavailable", status: 0 })), /robots\.txt could not be read \(no answer, too many redirects, or a certificate/],
    ["a broken robots.txt", () => robotsFails(refused({ kind: "robots_unavailable", status: 502 })), /robots\.txt gave HTTP 502/],
    ["a robots.txt that says no", () => robotsFails(refused({ kind: "robots_disallow" })), /robots\.txt does not allow/],
    ["our resolver failing", () => robotsFails(failure("EAI_AGAIN")), /EAI_AGAIN/],
    ["our resolver failing after the robots.txt check", () => { safeFetchMock.mockRejectedValue(new TypeError("fetch failed", { cause: failure("EAI_AGAIN") })); }, /EAI_AGAIN/],
    ["a private address after the robots.txt check", () => { safeFetchMock.mockRejectedValue(new UrlValidationError("restricted")); }, /policy host does not have a public address/],
    ["a private address at connection time", () => { safeFetchMock.mockRejectedValue(new TypeError("fetch failed", { cause: failure("ESSRFBLOCKED") })); }, /policy host does not have a public address/],
  ])("MTA-STS policy file never requested, %s: no policy_url", async (_name, arrange, reason) => {
    publish(STS);
    arrange();
    const { mta_sts } = await check("example.com");
    expect(mta_sts).toMatchObject({ status: "could_not_check", record: "v=STSv1; id=1", policy_id: "1", policy_url: null });
    expect(mta_sts.reason).toMatch(reason);
  });

  it("a policy host with a private address is not asked", async () => {
    publish(STS);
    vi.mocked(validateUrl).mockRejectedValue(new UrlValidationError("restricted"));
    expect((await check("example.com")).mta_sts).toMatchObject({ status: "could_not_check", policy_url: null, reason: expect.stringMatching(/public address/) });
    expect(safeFetchMock).not.toHaveBeenCalled();
  });

  it("a policy host on a site Strale does not read is not asked", async () => {
    publish({ "_mta-sts.linkedin.com": ["v=STSv1; id=1"] });
    expect((await check("linkedin.com")).mta_sts).toMatchObject({ status: "could_not_check", policy_url: null, reason: expect.stringMatching(/does not read pages from this site/) });
    expect(safeFetchMock).not.toHaveBeenCalled();
  });

  it("a policy host that never answers is given up on, and the request aborted", async () => {
    vi.useFakeTimers();
    publish(STS);
    safeFetchMock.mockImplementation(() => new Promise(() => {}));
    const pending = check("example.com");
    await vi.advanceTimersByTimeAsync(FACT_MS + 1);
    expect((await pending).mta_sts).toMatchObject({ status: "could_not_check", policy_url: POLICY_URL, reason: expect.stringContaining("did not answer within the 8.0 seconds") });
    expect((safeFetchMock.mock.calls[0]![1] as { signal: AbortSignal }).signal.aborted).toBe(true);
  });

  it("a policy file that starts and stops is one that did not finish", async () => {
    vi.useFakeTimers();
    publish(STS);
    safeFetchMock.mockResolvedValue(halfAFile());
    const pending = check("example.com");
    await vi.advanceTimersByTimeAsync(FACT_MS + 1);
    expect((await pending).mta_sts).toMatchObject({ status: "could_not_check", policy_url: POLICY_URL, reason: expect.stringContaining("did not finish answering within the 8.0 seconds") });
  });

  it("when robots.txt takes all the time, the file is neither named nor asked for afterwards", async () => {
    vi.useFakeTimers();
    publish(STS);
    robotsMock.mockImplementation(() => new Promise<void>((resolve) => setTimeout(resolve, FACT_MS + 500)));
    const pending = check("example.com");
    await vi.advanceTimersByTimeAsync(FACT_MS + 1_000);
    expect((await pending).mta_sts).toMatchObject({ status: "could_not_check", policy_url: null, reason: expect.stringContaining("robots.txt could not be checked within the 8.0 seconds") });
    expect(safeFetchMock).not.toHaveBeenCalled();
  });
});

describe("the call's own time limit", () => {
  const silent = () => new Promise<string[][]>((_, reject) => {
    const poll = setInterval(() => { if (dns.cancelled > 0) { clearInterval(poll); reject(failure("ECANCELLED")); } }, 50);
  });
  /** Runs one call under `seconds`, and gives how long it took on the fake clock. */
  async function timed(domain: string, seconds: number): Promise<{ out: Output; ms: number }> {
    vi.useFakeTimers();
    const start = Date.now();
    let done: { out: Output; ms: number } | undefined;
    void withCallCost(async () => {
      setCostDeadline(seconds * 1000);
      const out = await check(domain);
      done = { out, ms: Date.now() - start };
    });
    for (let i = 0; i < 400 && !done; i++) await vi.advanceTimersByTimeAsync(50);
    return done!;
  }
  const answered = {
    "example.com": ["v=spf1 -all"],
    "_dmarc.example.com": ["v=DMARC1; p=reject"],
    "google._domainkey.example.com": ["v=DKIM1; p=abc"],
  };

  it("with 5 seconds, a policy host that never answers costs neither SPF, DMARC nor DKIM", async () => {
    publish({ ...answered, ...STS });
    safeFetchMock.mockImplementation(() => new Promise(() => {}));
    const { out, ms } = await timed("example.com", 5);
    expect(ms).toBeLessThanOrEqual(4_600);
    expect(out).toMatchObject({ auth_summary: "enforced", dkim_found: [{ selector: "google", record_present: true }] });
    expect(out.mta_sts).toMatchObject({ status: "could_not_check", record: "v=STSv1; id=1", policy_url: POLICY_URL, reason: expect.stringContaining("within the 4.5 seconds") });
  });

  it("with 5 seconds, a silent DNS server costs only the lookups it was asked", async () => {
    publish(answered);
    const published = dns.resolveTxt.getMockImplementation()!;
    dns.resolveTxt.mockImplementation((name: string) => /_bimi|_mta-sts|_tls/.test(name) ? silent() : published(name));
    const { out, ms } = await timed("example.com", 5);
    expect(ms).toBeLessThanOrEqual(4_600);
    expect(out.auth_summary).toBe("enforced");
    expect([out.bimi.status, out.mta_sts.status, out.tls_rpt.status]).toEqual(["could_not_check", "could_not_check", "could_not_check"]);
  });

  it("without a limit, a slow lookup and a silent policy host together take no more than 8 seconds", async () => {
    publish(answered);
    const published = dns.resolveTxt.getMockImplementation()!;
    dns.resolveTxt.mockImplementation((name: string) => name.startsWith("_mta-sts.")
      ? new Promise((resolve) => setTimeout(() => resolve([["v=STSv1; id=1"]]), 6_000)) : published(name));
    safeFetchMock.mockImplementation(() => new Promise(() => {}));
    const { out, ms } = await timed("example.com", 60);
    expect(ms).toBeLessThanOrEqual(FACT_MS + 50);
    expect(out.mta_sts.reason).toContain("within the 2.0 seconds");
  });

  it("DKIM is asked at once, not after the policy file", async () => {
    vi.useFakeTimers();
    publish({ ...answered, ...STS });
    safeFetchMock.mockImplementation(() => new Promise(() => {}));
    const pending = check("example.com");
    await vi.advanceTimersByTimeAsync(10);
    expect(dns.resolveTxt.mock.calls.flat()).toContain("google._domainkey.example.com");
    await vi.advanceTimersByTimeAsync(FACT_MS);
    await pending;
  });
});

describe("where the answer says it came from", () => {
  const provenance = async () => (await getDirectExecutor("email-auth-check")!({ domain: "example.com" })).provenance as Record<string, unknown>;

  it.each<[string, () => void]>([
    ["no record names one", () => {}],
    ["robots.txt refuses", () => { publish(STS); robotsFails(refused({ kind: "robots_disallow" })); }],
    ["the policy host is on a private address", () => { publish(STS); vi.mocked(validateUrl).mockRejectedValue(new UrlValidationError("restricted")); }],
  ])("DNS alone, when no policy file was asked for: %s", async (_name, arrange) => {
    arrange();
    const from = await provenance();
    expect(from).toMatchObject({ source: "dns", acquisition_method: "primary_source", data_access_lane: "preferred" });
    expect(from).not.toHaveProperty("sources");
  });

  it.each<[string, () => Promise<Response>]>([
    ["read", async () => file(POLICY)],
    ["refused", async () => file("", { status: 403 })],
  ])("DNS and the policy file, when it was %s", async (_name, answer) => {
    publish(STS);
    safeFetchMock.mockImplementation(answer);
    expect(await provenance()).toMatchObject({
      acquisition_method: "customer_directed_fetch",
      data_access_lane: "allowed_with_checks",
      sources: [
        { source: "dns", acquisition_method: "primary_source", data_access_lane: "preferred" },
        { source: POLICY_URL, acquisition_method: "customer_directed_fetch", data_access_lane: "allowed_with_checks" },
      ],
    });
  });
});

describe("MTA-STS policy file", () => {
  it("is asked for once, on the fixed URL, as a page read with no redirects", async () => {
    publish(STS);
    safeFetchMock.mockResolvedValue(file(POLICY));
    await check("example.com");
    expect(safeFetchMock).toHaveBeenCalledTimes(1);
    expect(safeFetchMock.mock.calls[0]).toEqual([POLICY_URL, expect.objectContaining({
      acquisitionMethod: "customer_directed_fetch", maxRedirects: 0, returnOnRedirectCap: true,
    })]);
  });

  it.each<[string, () => Promise<Response>, RegExp]>([
    ["missing", async () => file("", { status: 404 }), /HTTP 404/],
    ["a redirect", async () => file("", { status: 301, headers: { location: "https://example.net/" } }), /redirects \(HTTP 301\)/],
    ["a web page", async () => file("<html></html>", { type: "text/html" }), /not served as text\/plain, and mail servers are advised/],
    ["served without a type", async () => file(POLICY, { type: null }), /not served as text\/plain/],
    ["on a host that does not exist", async () => { throw Object.assign(failure("ENOTFOUND"), { hostname: "mta-sts.example.com" }); }, /policy host has no address in DNS/],
  ])("%s is invalid, and says why", async (name, answer, reason) => {
    publish(STS);
    safeFetchMock.mockImplementation(answer);
    const { mta_sts } = await check("example.com");
    expect(mta_sts).toMatchObject({ status: "invalid", mode: null, policy_url: name === "on a host that does not exist" ? null : POLICY_URL });
    expect(mta_sts.reason).toMatch(reason);
  });

  it.each<[string, string, RegExp]>([
    ["no version", "mode: enforce\nmx: a.example\nmax_age: 1", /version/],
    ["an unknown mode", "version: STSv1\nmode: report\nmx: a.example\nmax_age: 1", /mode/],
    ["no max_age", "version: STSv1\nmode: enforce\nmx: a.example", /max_age/],
    ["a max_age over a year", "version: STSv1\nmode: enforce\nmx: a.example\nmax_age: 31557601", /max_age/],
    ["no mx", "version: STSv1\nmode: testing\nmax_age: 1", /no mail servers/],
    ["an mx that is not a host", "version: STSv1\nmode: enforce\nmx: a.*.example\nmax_age: 1", /not a host name/],
    ["a line that is not a pair", "version: STSv1\nmode: enforce\nhello\nmx: a.example\nmax_age: 1", /not a "name: value" pair/],
  ])("%s is invalid", (_name, text, reason) => {
    expect(parseMtaStsPolicy(text)).toEqual({ invalid: expect.stringMatching(reason) });
  });

  it("reads LF files, ignores unknown fields and repeats, and needs no mx when the mode is none", () => {
    expect(parseMtaStsPolicy("version: STSv1\nmode: none\nmode: enforce\nmax_age: 86400\nfuture: x\n")).toEqual({
      policy: { mode: "none", mx_patterns: [], max_age_seconds: 86400 },
    });
  });
});

describe("records a mail server would ignore are invalid, not present and not absent", () => {
  it.each<[keyof Pick<Output, "bimi" | "mta_sts" | "tls_rpt">, string, string[], RegExp]>([
    ["mta_sts", "_mta-sts", ["v=STSv1; id=1", "v=STSv1; id=2"], /2 MTA-STS records/],
    ["mta_sts", "_mta-sts", ['"v=STSv1; id=1"'], /published with quotation marks as part of its text/],
    ["tls_rpt", "_smtp._tls", ['"v=TLSRPTv1; rua=mailto:a@example.com"'], /published with quotation marks as part of its text/],
    ["bimi", "default._bimi", ['"v=BIMI1; l=https://example.com/a.svg"'], /published with quotation marks as part of its text/],
    ["bimi", "default._bimi", ['\\"v=BIMI1; l=https://example.com/a.svg\\"'], /published with quotation marks as part of its text/],
    ["mta_sts", "_mta-sts", ["v=STSv1 ; id=1", "v=spf1 -all"], /does not begin with "v=STSv1;"/],
    ["tls_rpt", "_smtp._tls", ["v=TLSRPTv1 ; rua=mailto:a@example.com", "v=spf1 -all"], /does not begin with "v=TLSRPTv1;"/],
    ["mta_sts", "_mta-sts", ["v=STSv1"], /does not begin with "v=STSv1;"/],
    ["mta_sts", "_mta-sts", ["v=STSv1; id=2026-12-24"], /id= tag is not 1 to 32 letters and digits/],
    ["mta_sts", "_mta-sts", ["v=STSv1; note=x"], /no id= tag/],
    ["mta_sts", "_mta-sts", ["v=STSv1; id=1; stray"], /not a name=value pair: "stray"/],
    ["mta_sts", "_mta-sts", ["v=STSv1; id = 1"], /space beside the "=" of id/],
    ["mta_sts", "_mta-sts", ["v=STSv1; id= 1"], /space beside the "=" of id/],
    ["mta_sts", "_mta-sts", ["v=STSv1; id=1; note=two words"], /note field is not written/],
    ["tls_rpt", "_smtp._tls", ["v=TLSRPTv1; rua = mailto:a@example.com"], /space beside the "=" of rua/],
    ["tls_rpt", "_smtp._tls", ["v=TLSRPTv1; rua=mailto:a@example.com; stray"], /not a name=value pair/],
    ["tls_rpt", "_smtp._tls", ["v=TLSRPTv1; rua=mailto:a@example.com", "v=TLSRPTv1; rua=mailto:b@example.com"], /2 TLS-RPT records/],
    ["tls_rpt", "_smtp._tls", ["v=TLSRPTv1;"], /no rua=/],
    ["tls_rpt", "_smtp._tls", ["v=TLSRPTv1; rua=ftp://example.com/"], /no rua=/],
    ["bimi", "default._bimi", ["v=BIMI1; l=https://example.com/a.svg", "v=BIMI1; l=https://example.com/b.svg"], /2 BIMI records/],
    ["bimi", "default._bimi", ["v=bimi1; l=https://example.com/a.svg"], /does not begin with "v=BIMI1;"/],
    ["bimi", "default._bimi", ["v=BIMI1; a=https://example.com/a.pem"], /no l= tag/],
    ["bimi", "default._bimi", ["v=BIMI1; l=https://example.com/a.svg; stray"], /not a name=value pair/],
    ["bimi", "default._bimi", ["v=BIMI1; l=https://example.com/a.svg; l=https://example.com/b.svg"], /l= more than once/],
    ["bimi", "default._bimi", ["v=BIMI1; l=http://example.com/a.svg"], /l= tag is not one complete https address/],
    ["bimi", "default._bimi", ["v=BIMI1; l=https:a.svg"], /not one complete https address/],
    ["bimi", "default._bimi", ["v=BIMI1; l=https://logo/a.svg"], /not one complete https address/],
    ["bimi", "default._bimi", ["v=BIMI1; l=https://example.com/a.svg,https://example.com/b.svg"], /not one complete https address/],
    ["bimi", "default._bimi", ["v=BIMI1; l=https://example.com/a.PNG?v=2"], /not an SVG file/],
    ["bimi", "default._bimi", ["v=BIMI1; l=https://example.com/a.svg; a=http://example.com/a.pem"], /a= tag is not one complete https/],
  ])("%s at %s: %j", async (fact, name, records, reason) => {
    publish({ [`${name}.example.com`]: records });
    const out = await check("example.com");
    expect(out[fact]).toMatchObject({ status: "invalid", record: records[0] });
    expect(out[fact].reason).toMatch(reason);
    expect(safeFetchMock).not.toHaveBeenCalled();
  });

  it("BIMI allows spaces around the equals sign, and svgz", async () => {
    publish({ "default._bimi.example.com": ["v = BIMI1 ; l = https://example.com/a.svgz ; a = "] });
    expect((await check("example.com")).bimi).toMatchObject({ status: "present", logo_url: "https://example.com/a.svgz", certificate_url: null, reason: null });
  });

  it("a logo address without an image suffix is reported, with what it leaves open", async () => {
    publish({ "default._bimi.example.com": ["v=BIMI1; l=https://example.com/logo?id=7"] });
    expect((await check("example.com")).bimi).toMatchObject({ status: "present", reason: expect.stringMatching(/does not end in \.svg/) });
  });

  it("white space around the separators, and a semicolon at the end, are fine everywhere", async () => {
    publish({ "_mta-sts.example.com": ["v=STSv1; id=1 ; "], "_smtp._tls.example.com": ["v=TLSRPTv1; rua=mailto:a@example.com , mailto:b@example.com ;"] });
    safeFetchMock.mockResolvedValue(file(POLICY));
    const out = await check("example.com");
    expect([out.mta_sts.status, out.tls_rpt.status]).toEqual(["present", "present"]);
    expect(out.tls_rpt.report_to).toHaveLength(2);
  });

  it("white space before the first semicolon is fine in a record that is alone", async () => {
    publish({ "_mta-sts.example.com": ["v=STSv1 ; id=1"], "_smtp._tls.example.com": ["v=TLSRPTv1\t; rua=mailto:a@example.com"] });
    safeFetchMock.mockResolvedValue(file(POLICY));
    const out = await check("example.com");
    expect(out.mta_sts).toMatchObject({ status: "present", policy_id: "1", mode: "enforce" });
    expect(out.tls_rpt).toMatchObject({ status: "present", report_to: ["mailto:a@example.com"] });
  });

  it("TLS-RPT gives the addresses of every rua tag", async () => {
    publish({ "_smtp._tls.example.com": ["v=TLSRPTv1; rua=mailto:a@example.com,mailto:b@example.com; rua=https://example.com/report"] });
    expect((await check("example.com")).tls_rpt).toMatchObject({
      status: "present", reason: null, report_to: ["mailto:a@example.com", "mailto:b@example.com", "https://example.com/report"],
    });
  });

  it("TLS-RPT names an address it leaves out", async () => {
    publish({ "_smtp._tls.example.com": ["v=TLSRPTv1; rua=ftp://example.com/,mailto:a@example.com; rua=b@example.com"] });
    expect((await check("example.com")).tls_rpt).toMatchObject({
      status: "present", report_to: ["mailto:a@example.com"],
      reason: 'Left out of report_to, because it is not a complete mailto: or https: address: "ftp://example.com/", "b@example.com".',
    });
  });

  it.each(["v=BIMI1;l=;a=https://example.com/vmc.pem", "v=BIMI1; l=; a=https://example.com/vmc.pem; lps=news-;"])("a certificate without a logo address is not a declination: %s", async (record) => {
    publish({ "default._bimi.example.com": [record] });
    const own = (await check("example.com")).bimi;
    expect(own).toMatchObject({ status: "present", logo_url: null, certificate_url: "https://example.com/vmc.pem", inherited_from: null, reason: expect.stringMatching(/names a certificate but no logo address/) });
    expect((await check("mail.example.com")).bimi).toEqual({ ...own, inherited_from: "example.com" });
  });

  it.each<[string, RegExp | null]>([
    ["v=BIMI1; l=; a=;", null],
    ["v=BIMI1; l=; lps=;", /each sender address may have a record of its own/],
    ["v=BIMI1; l=; lps=news-;", /some sender addresses may have records of their own/],
  ])("declined: %s", async (record, reason) => {
    publish({ "default._bimi.example.com": [record] });
    const { bimi } = await check("example.com");
    expect(bimi.status).toBe("declined");
    if (reason) expect(bimi.reason).toMatch(reason);
    else expect(bimi.reason).toBeNull();
  });

  it("an unrelated record beside the right one does no harm", async () => {
    publish({ "_smtp._tls.example.com": ["v=spf1 -all", "v=TLSRPTv1; rua=mailto:a@example.com,https://example.com/report"] });
    expect((await check("example.com")).tls_rpt).toMatchObject({ status: "present", report_to: ["mailto:a@example.com", "https://example.com/report"] });
  });
});

describe("subdomains", () => {
  const parent = {
    "default._bimi.example.co.uk": ["v=BIMI1; l=https://example.co.uk/logo.svg"],
    "_mta-sts.example.co.uk": ["v=STSv1; id=1"],
    "_smtp._tls.example.co.uk": ["v=TLSRPTv1; rua=mailto:a@example.co.uk"],
  };

  it("take the organizational domain's BIMI record, and only that", async () => {
    publish(parent);
    const out = await check("news.mail.example.co.uk");
    expect(out.bimi).toMatchObject({ status: "present", inherited_from: "example.co.uk" });
    expect([out.mta_sts.status, out.tls_rpt.status]).toEqual(["not_published", "not_published"]);
  });

  it("discard a near-miss of their own and use the parent's, saying so", async () => {
    publish({ ...parent, "default._bimi.mail.example.co.uk": ["v=bimi1; l=https://example.co.uk/other.svg"] });
    expect((await check("mail.example.co.uk")).bimi).toMatchObject({
      status: "present", logo_url: "https://example.co.uk/logo.svg", inherited_from: "example.co.uk",
      reason: expect.stringMatching(/mail\.example\.co\.uk has a record of its own that mail servers ignore/),
    });
  });

  it("with only a near-miss of their own are invalid", async () => {
    publish({ "default._bimi.mail.example.com": ["v=bimi1; l=https://example.com/a.svg"] });
    expect((await check("mail.example.com")).bimi).toMatchObject({ status: "invalid", record: "v=bimi1; l=https://example.com/a.svg", inherited_from: null });
  });

  it("with a near-miss of their own and a failed lookup of the parent are not judged", async () => {
    publish({ "default._bimi.mail.example.com": ["v=bimi1; l="], "default._bimi.example.com": "ESERVFAIL" });
    expect((await check("mail.example.com")).bimi.status).toBe("could_not_check");
  });

  it("with two records of their own do not fall back to the parent", async () => {
    publish({ ...parent, "default._bimi.mail.example.co.uk": ["v=BIMI1; l=", "v=BIMI1; l="] });
    expect((await check("mail.example.co.uk")).bimi).toMatchObject({ status: "invalid", inherited_from: null });
  });

  it("can decline on their own", async () => {
    publish({ ...parent, "default._bimi.mail.example.co.uk": ["v=BIMI1; l=; a=;"] });
    expect((await check("mail.example.co.uk")).bimi).toMatchObject({ status: "declined", inherited_from: null, reason: null });
  });

  it("on a shared hosting domain do not take the host's record", async () => {
    publish({ "default._bimi.github.io": ["v=BIMI1; l=https://github.io/logo.svg"] });
    expect((await check("someone.github.io")).bimi.status).toBe("not_published");
  });
});

it("auth_summary is the same whatever the three facts say", async () => {
  const base = { "example.com": ["v=spf1 -all"], "_dmarc.example.com": ["v=DMARC1; p=none"] };
  publish(base);
  const without = await check("example.com");
  publish({ ...base, ...STS, "default._bimi.example.com": ["v=BIMI1; l=https://example.com/a.svg"], "_smtp._tls.example.com": "ESERVFAIL" });
  safeFetchMock.mockResolvedValue(file(POLICY));
  const withThem = await check("example.com");
  expect(without.auth_summary).toBe("configured_monitor_only");
  const { bimi: _b, mta_sts: _m, tls_rpt: _t, ...rest } = withThem;
  const { bimi: _b2, mta_sts: _m2, tls_rpt: _t2, ...restWithout } = without;
  expect(rest).toEqual(restWithout);
});
