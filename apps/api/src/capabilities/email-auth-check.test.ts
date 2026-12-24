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
vi.mock("../lib/safe-fetch.js", () => ({ safeFetch: safeFetchMock, discardBody: vi.fn(async () => {}) }));

import { getDirectExecutor } from "./index.js";
import "./email-auth-check.js";
import { POLICY_FILE_MS, parseMtaStsPolicy } from "./lib/mail-domain-records.js";
import { SiteAccessRefusedError, siteAccessRefusal } from "../lib/site-access.js";
import { assertTargetAllowed } from "../lib/tos-blocklist.js";
import { UrlValidationError } from "../lib/url-validator.js";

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
  safeFetchMock.mockReset().mockRejectedValue(new Error("no fetch expected"));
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
    expect(out.bimi.reason).toMatch(/default selector only/);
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

  const refused = (block: ConstructorParameters<typeof SiteAccessRefusedError>[1]) => siteAccessRefusal(POLICY_URL, block);
  it.each<[string, () => Promise<Response>, RegExp]>([
    ["HTTP 503", async () => file("", { status: 503 }), /HTTP 503/],
    ["HTTP 403", async () => file("", { status: 403 }), /HTTP 403/],
    ["HTTP 429", async () => file("", { status: 429 }), /HTTP 429/],
    ["a timeout", async () => { throw new DOMException("late", "TimeoutError"); }, /timeout/],
    ["a reset connection", async () => { throw new TypeError("fetch failed", { cause: failure("ECONNRESET") }); }, /ECONNRESET/],
    ["a bad certificate", async () => { throw new TypeError("fetch failed", { cause: failure("CERT_HAS_EXPIRED") }); }, /CERT_HAS_EXPIRED/],
    ["our resolver failing", async () => { throw failure("EAI_AGAIN"); }, /EAI_AGAIN/],
    ["no connection for robots.txt", async () => { throw refused({ kind: "robots_unavailable", status: 0 }); }, /valid https connection/],
    ["a broken robots.txt", async () => { throw refused({ kind: "robots_unavailable", status: 502 }); }, /HTTP 502 for its robots\.txt/],
    ["a robots.txt that says no", async () => { throw refused({ kind: "robots_disallow" }); }, /robots\.txt does not allow/],
    ["a challenge page", async () => { throw refused({ kind: "challenge" }); }, /anti-bot/],
    ["a private address", async () => { throw new UrlValidationError("restricted"); }, /public address/],
    ["a private address at connection time", async () => { throw new TypeError("fetch failed", { cause: failure("ESSRFBLOCKED") }); }, /public address/],
    ["a site Strale does not read", async () => { assertTargetAllowed("https://mta-sts.linkedin.com/x"); throw new Error("not refused"); }, /does not read pages from this site/],
    ["a file over 64 KB", async () => file(POLICY + "x: y\n".repeat(20_000)), /64 KB/],
  ])("MTA-STS policy file, %s", async (_name, answer, reason) => {
    publish(STS);
    safeFetchMock.mockImplementation(answer);
    const { mta_sts } = await check("example.com");
    expect(mta_sts).toMatchObject({ status: "could_not_check", record: "v=STSv1; id=1", policy_id: "1", mode: null, mx_patterns: [], max_age_seconds: null });
    expect(mta_sts.reason).toMatch(reason);
  });

  it("a policy host that never answers is given up on, and the request aborted", async () => {
    vi.useFakeTimers();
    publish(STS);
    safeFetchMock.mockImplementation(() => new Promise(() => {}));
    const pending = check("example.com");
    await vi.advanceTimersByTimeAsync(POLICY_FILE_MS + 1);
    expect((await pending).mta_sts).toMatchObject({ status: "could_not_check", reason: expect.stringContaining("within 8 seconds") });
    expect((safeFetchMock.mock.calls[0]![1] as { signal: AbortSignal }).signal.aborted).toBe(true);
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
    ["a web page", async () => file("<html></html>", { type: "text/html" }), /not served as text\/plain/],
    ["served without a type", async () => file(POLICY, { type: null }), /not served as text\/plain/],
    ["on a host that does not exist", async () => { throw failure("ENOTFOUND"); }, /does not exist in DNS/],
  ])("%s is invalid, and says why", async (_name, answer, reason) => {
    publish(STS);
    safeFetchMock.mockImplementation(answer);
    const { mta_sts } = await check("example.com");
    expect(mta_sts).toMatchObject({ status: "invalid", mode: null });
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
    ["mta_sts", "_mta-sts", ["v=STSv1"], /does not begin with "v=STSv1;"/],
    ["mta_sts", "_mta-sts", ["v=STSv1; id=2026-12-24"], /no id=/],
    ["tls_rpt", "_smtp._tls", ["v=TLSRPTv1; rua=mailto:a@example.com", "v=TLSRPTv1; rua=mailto:b@example.com"], /2 TLS-RPT records/],
    ["tls_rpt", "_smtp._tls", ["v=TLSRPTv1;"], /no rua=/],
    ["tls_rpt", "_smtp._tls", ["v=TLSRPTv1; rua=ftp://example.com/"], /no rua=/],
    ["bimi", "default._bimi", ["v=BIMI1; l=https://example.com/a.svg", "v=BIMI1; l=https://example.com/b.svg"], /2 BIMI records/],
    ["bimi", "default._bimi", ["v=bimi1; l=https://example.com/a.svg"], /does not begin with "v=BIMI1;"/],
    ["bimi", "default._bimi", ["v=BIMI1; a=https://example.com/a.pem"], /no l= tag/],
    ["bimi", "default._bimi", ["v=BIMI1; l=http://example.com/a.svg"], /not an https address/],
    ["bimi", "default._bimi", ["v=BIMI1; l=https://example.com/a.svg; a=http://example.com/a.pem"], /a= tag is not an https/],
  ])("%s at %s: %j", async (fact, name, records, reason) => {
    publish({ [`${name}.example.com`]: records });
    const out = await check("example.com");
    expect(out[fact]).toMatchObject({ status: "invalid", record: records[0] });
    expect(out[fact].reason).toMatch(reason);
    expect(safeFetchMock).not.toHaveBeenCalled();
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
