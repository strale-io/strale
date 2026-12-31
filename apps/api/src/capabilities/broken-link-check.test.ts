/**
 * broken-link-check against a real HTTP server on this machine, through the
 * real safeFetch, robots.txt reader, redirect walk and challenge check. Only
 * two things are replaced: name lookup (every *.test name is this machine, each
 * site at a loopback address of its own unless its name ends in -shared.test) and
 * the private-address guard, which would refuse it; the guard's own refusal is
 * played back for private.test.
 *
 * It runs with the global `Response` that the API server has: @hono/node-server
 * puts its own class there, and what fetch() returns is no instance of it. The
 * tool passed every test and could not read a single link in production
 * (2026-12-30).
 */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { getRequestListener } from "@hono/node-server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:dns")>();
  const own = (hostname: string) => {
    let n = 7;
    for (const c of hostname.split(".").slice(-2).join(".")) n = (n * 31 + c.charCodeAt(0)) % 16_000_000;
    return `127.${1 + (n >> 16)}.${(n >> 8) & 255}.${1 + (n % 250)}`;
  };
  const lookup = (hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    const code = /^(?:[^.]+\.)?gone\.test$|^v6-/.test(hostname) ? "ENOTFOUND" : hostname === "resolver-down.test" ? "EAI_AGAIN" : null;
    if (code) return callback(Object.assign(new Error(`getaddrinfo ${code} ${hostname}`), { code, hostname, syscall: "getaddrinfo" }));
    const shared = "127.0.0.9";
    const found = /-shared\.test$/.test(hostname) ? [shared] : /-both\.test$/.test(hostname) ? [own(hostname), shared] : [own(hostname)];
    return options.all ? callback(null, found.map(address => ({ address, family: 4 }))) : callback(null, found[0], 4);
  };
  return { ...real, lookup, default: { ...real, lookup } };
});
// The IPv6 question asked before a host is called non-existent: v6-only.test
// has an address that this machine cannot look up, v6-silent.test gets no answer.
vi.mock("node:dns/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:dns/promises")>();
  class Resolver {
    cancel() {}
    async resolve6(hostname: string) {
      if (hostname === "v6-only.test") return ["2001:db8::1"];
      const code = hostname === "v6-silent.test" ? "ETIMEOUT" : "ENOTFOUND";
      throw Object.assign(new Error(`queryAaaa ${code} ${hostname}`), { code, hostname, syscall: "queryAaaa" });
    }
  }
  return { ...real, Resolver, default: { ...real, Resolver } };
});
vi.mock("../lib/url-validator.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/url-validator.js")>();
  return {
    ...real,
    isBlockedIp: () => false,
    validateUrl: async (url: string) => {
      if (new URL(url).hostname === "private.test") throw new real.UrlValidationError("This URL resolves to a restricted address.");
    },
  };
});

import { isCapabilityRefusal, refusalDetails } from "../lib/capability-refusal.js";
import { __resetRobotsCacheForTests, assertRobotsAllowed } from "../lib/robots-txt.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import { STRALE_USER_AGENT } from "../lib/user-agent.js";
import { judgeKnownAnswer, loadManifest } from "../test-helpers/known-answer-contract.js";
import { createReplayFetch, type UpstreamRecording } from "../test-helpers/upstream-replay.js";
import { getDirectExecutor } from "./index.js";
import { LinkProber, ADDRESS_CONCURRENCY, ADDRESS_REQUEST_LIMIT, ADDRESS_REQUESTS_PER_MINUTE, __resetSiteLimitsForTests, CALL_REQUEST_LIMIT, OTHER_SITE_REQUEST_LIMIT, SITE_CONCURRENCY, SITE_REQUESTS_PER_MINUTE } from "./lib/link-probe.js";
import "./broken-link-check.js";

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let server: Server;
let port: number;
let routes: Map<string, Handler>;
let log: Array<{ method: string; host: string; path: string; ua: string | undefined }>;
let inFlight: Map<string, number>;
let mostInFlight: Map<string, number>;
let mostAtOnce: number;

const answer = (status: number, headers: Record<string, string> = {}, body = ""): Handler => (_req, res) => { res.writeHead(status, headers); res.end(body); };
const html = (body: string): Handler => answer(200, { "content-type": "text/html" }, `<html><body>${body}</body></html>`);
const to = (location: string, extra: Record<string, string> = {}): Handler => answer(302, { location, ...extra });
/** Different answers for HEAD and GET. */
const split = (head: Handler, get: Handler): Handler => (req, res) => (req.method === "HEAD" ? head : get)(req, res);
/** The nth request gets the nth answer; the last one repeats. */
const inTurn = (...handlers: Handler[]): Handler => { let n = 0; return (req, res) => handlers[Math.min(n++, handlers.length - 1)]!(req, res); };
const drop: Handler = (req) => { req.socket.destroy(); };

const u = (address: string) => `http://${address.replace(/^([^/]+)/, `$1:${port}`)}`;
const on = (address: string, handler: Handler) => routes.set(address, handler);
/** An answer with raw bytes in its Location header, which node:http would refuse to send. */
const toRaw = (location: Buffer): Handler => (req) => {
  req.socket.end(Buffer.concat([Buffer.from("HTTP/1.1 302 Found\r\nLocation: "), location, Buffer.from("\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")]));
};
const sentTo = (site: string) => log.filter(r => r.host === site || r.host.endsWith(`.${site}`)).length;
const requests = (address: string) => log.filter(r => `${r.host}${r.path}` === address).map(r => r.method);

const NativeResponse = Response;
const NativeRequest = Request;

beforeAll(async () => {
  getRequestListener(() => new Response()); // what serve() calls; it replaces the two globals
  server = createServer((req, res) => {
    const host = String(req.headers.host).split(":")[0]!;
    const path = req.url ?? "/";
    log.push({ method: req.method!, host, path, ua: req.headers["user-agent"] });
    const now = (inFlight.get(host) ?? 0) + 1;
    inFlight.set(host, now);
    mostInFlight.set(host, Math.max(now, mostInFlight.get(host) ?? 0));
    mostAtOnce = Math.max(mostAtOnce, [...inFlight.values()].reduce((a, b) => a + b, 0));
    res.on("close", () => inFlight.set(host, inFlight.get(host)! - 1));
    (routes.get(`${host}${path}`) ?? routes.get(`${host}*`) ?? answer(404))(req, res);
  });
  await new Promise<void>(resolve => server.listen(0, "0.0.0.0", resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  Object.defineProperty(globalThis, "Response", { value: NativeResponse });
  Object.defineProperty(globalThis, "Request", { value: NativeRequest });
});
afterAll(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
beforeEach(() => {
  routes = new Map(); log = []; inFlight = new Map(); mostInFlight = new Map(); mostAtOnce = 0;
  __resetRobotsCacheForTests();
  __resetSiteLimitsForTests();
});

const execute = (input: Record<string, unknown>) => getDirectExecutor("broken-link-check")!(input);
interface Row { url: string; cause?: string; reason?: string; status_code: number | null; redirects_to?: string | null; redirect_count?: number; anchor_text: string | null; occurrences: number; is_external: boolean }
interface Out { [key: string]: unknown; broken_links: Row[]; not_checked_links: Row[]; not_checked_reasons: Array<{ reason: string; count: number; detail: string }>; link_count: number; checked_count: number; ok_count: number; broken_count: number; not_checked_count: number; complete: boolean; summary: string }
/** Put the links on site.test's page, run the tool, and check what must hold for every answer. */
async function check(links: string[], input: Record<string, unknown> = {}): Promise<Out> {
  on("site.test/page", html(links.map((l, n) => `<a href="${l}">link ${n}</a>`).join("\n")));
  return run({ url: u("site.test/page"), ...input });
}
async function run(input: Record<string, unknown>): Promise<Out> {
  const { output } = await execute(input);
  const out = output as Out;
  expect(out.link_count).toBe(out.ok_count + out.broken_count + out.not_checked_count);
  expect(out.checked_count).toBe(out.ok_count + out.broken_count);
  expect(out.broken_links).toHaveLength(Math.min(200, out.broken_count));
  expect(out.broken_links_truncated).toBe(out.broken_count > 200);
  expect(out.not_checked_reasons.reduce((n, r) => n + r.count, 0)).toBe(out.not_checked_count);
  expect(out.complete).toBe(out.not_checked_count === 0 && !out.page_links_truncated);
  return out;
}
const failure = async (input: Record<string, unknown>): Promise<Error> => execute(input).then(() => { throw new Error("expected a failure"); }, (e: Error) => e);

/** A working link, so a page with one unclear link still has an answer. */
const OK = "ok.test/fine";
const only = async (link: string) => {
  on(OK, answer(200));
  const out = await check([u(OK), link]);
  expect(out.link_count).toBe(2);
  return { out, broken: out.broken_links[0], open: out.not_checked_links[0] };
};

describe("[success] what is broken", () => {
  it("returns the broken links with text, status, cause and place", async () => {
    on("site.test/about", answer(200));
    on("other.test/fine", answer(200));
    on("site.test/removed", answer(410));
    const out = await check(["/about", "/missing", u("other.test/fine"), u("other.test/missing"), "/removed", "/missing#again", "mailto:a@b.test", "#top"]);
    expect(out).toMatchObject({ link_count: 5, ok_count: 2, broken_count: 3, not_checked_count: 0, complete: true, ignored_link_count: 2, page_url: u("site.test/page") });
    expect(out.summary).toBe("5 of 5 links checked: 3 broken, 2 working.");
    expect(out.broken_links).toEqual([
      { url: u("site.test/missing"), anchor_text: "link 1", occurrences: 2, is_external: false, status_code: 404, cause: "not_found", detail: expect.any(String), redirects_to: null, redirect_count: 0 },
      { url: u("other.test/missing"), anchor_text: "link 3", occurrences: 1, is_external: true, status_code: 404, cause: "not_found", detail: expect.any(String), redirects_to: null, redirect_count: 0 },
      { url: u("site.test/removed"), anchor_text: "link 4", occurrences: 1, is_external: false, status_code: 410, cause: "gone", detail: expect.any(String), redirects_to: null, redirect_count: 0 },
    ]);
  });

  it("fails when a link was not judged, and never leaves it out of a finished answer", async () => {
    on("site.test/fine", answer(200));
    const judge = LinkProber.prototype.check;
    const spy = vi.spyOn(LinkProber.prototype, "check").mockImplementation(function (this: LinkProber, url: string) {
      return url.endsWith("/gone") ? Promise.resolve({ status: 404 } as never) : judge.call(this, url);
    });
    try {
      const error = await check(["/fine", "/gone"]).then(() => null, (e: Error) => e.message);
      expect(error).toContain("the counts do not add up");
      // Our own bug, so the failure reports count it as ours, not as an unknown cause.
      expect(classifyTransactionFailure(error)).toBe("internal");
    } finally { spy.mockRestore(); }
  });

  it("a host name that does not exist, asked twice", async () => {
    const { broken } = await only("http://www.gone.test/x");
    expect(broken).toMatchObject({ cause: "host_not_found", status_code: null });
  });

  it("follows redirects and says where a broken one ended", async () => {
    on("site.test/old", to("/older"));
    on("site.test/older", to(u("other.test/missing")));
    const { broken } = await only("/old");
    expect(broken).toMatchObject({ url: u("site.test/old"), cause: "not_found", status_code: 404, redirects_to: u("other.test/missing"), redirect_count: 2 });
  });

  it("a redirect loop, also one to itself", async () => {
    on("site.test/a", to("/b")); on("site.test/b", to("/a")); on("site.test/self", to("/self")); on(OK, answer(200));
    const out = await check([u(OK), "/a", "/self"]);
    expect(out.broken_links).toMatchObject([
      { cause: "redirect_loop", status_code: 302, redirects_to: u("site.test/a"), redirect_count: 2 },
      { cause: "redirect_loop", status_code: 302, redirects_to: u("site.test/self"), redirect_count: 1 },
    ]);
  });

  it("an address no browser can open", async () => {
    const { broken } = await only("http://exa mple.test/x");
    expect(broken).toMatchObject({ cause: "invalid_address", url: "http://exa mple.test/x" });
  });

  it("reads addresses against the redirected page and its <base>", async () => {
    on("site.test/start", to("/docs/page"));
    on("site.test/docs/page", html(`<a href="ok">x</a>`));
    on("site.test/docs/ok", answer(200));
    expect(await run({ url: u("site.test/start") })).toMatchObject({ ok_count: 1, broken_count: 0, final_url: u("site.test/docs/page") });
    on("site.test/based", html(`<base href="/assets/"><a href="x?a=1&amp;b=2">x</a>`));
    on("site.test/assets/x?a=1&b=2", answer(200));
    expect(await run({ url: u("site.test/based") })).toMatchObject({ ok_count: 1, broken_count: 0 });
  });

  it("checks only the links the filter names", async () => {
    on("site.test/in", answer(200)); on("other.test/out", answer(200));
    expect(await check(["/in", u("other.test/out")], { filter: "internal" })).toMatchObject({ link_count: 1, filter: "internal" });
    expect(requests("other.test/out")).toEqual([]);
    expect(await check(["/in", u("other.test/out")], { filter: "External" })).toMatchObject({ link_count: 1, filter: "external" });
  });
});

describe("a working link is never called broken", () => {
  it.each([
    ["404 to HEAD", answer(404)], ["405 to HEAD", answer(405)], ["500 to HEAD", answer(500)], ["no answer to HEAD", drop],
  ])("a server that gives %s and serves the page to GET", async (_name, head) => {
    on("odd.test/x", split(head, html("fine")));
    const { out } = await only(u("odd.test/x"));
    expect(out).toMatchObject({ ok_count: 2, broken_count: 0 });
    expect(requests("odd.test/x")).toEqual(["HEAD", "GET"]);
  });

  it("a connection that drops once is tried again, a site that is always down is not checked", async () => {
    on("blip.test/x", split(answer(405), inTurn(drop, html("fine"))));
    expect((await only(u("blip.test/x"))).out.ok_count).toBe(2);
    expect(requests("blip.test/x")).toEqual(["HEAD", "GET", "GET"]);
    on("down.test/x", drop);
    expect((await only(u("down.test/x"))).open).toMatchObject({ reason: "no_answer" });
    expect(requests("down.test/x")).toEqual(["HEAD", "GET"]);
  });

  it.each([
    [401, "access_refused"], [403, "access_refused"], [429, "rate_limited"], [500, "server_error"], [503, "server_error"],
    [400, "unclear_answer"], [406, "unclear_answer"], [451, "unclear_answer"], [999, "unclear_answer"],
  ])("HTTP %i is not checked: %s", async (status, reason) => {
    on("wall.test/x", answer(status));
    const { out, open } = await only(u("wall.test/x"));
    expect(out.broken_count).toBe(0);
    expect(open).toMatchObject({ reason, status_code: status });
  });

  it("a refusal to HEAD ends it: the block is not tried again with GET", async () => {
    on("wall.test/x", split(answer(403), answer(404)));
    expect((await only(u("wall.test/x"))).open).toMatchObject({ reason: "access_refused" });
    expect(requests("wall.test/x")).toEqual(["HEAD"]);
  });

  it("a challenge page is not checked, even with status 404", async () => {
    on("shield.test/x", answer(404, { "content-type": "text/html" }, "<html>Checking your browser before accessing the site</html>"));
    expect((await only(u("shield.test/x"))).open).toMatchObject({ reason: "bot_challenge" });
    on("shield2.test/x", answer(404, { "cf-mitigated": "challenge" }));
    expect((await only(u("shield2.test/x"))).open).toMatchObject({ reason: "bot_challenge" });
  });

  it("robots.txt: a disallowed address is never requested, an unreadable file stops the host", async () => {
    on("rules.test/robots.txt", answer(200, { "content-type": "text/plain" }, "User-agent: *\nDisallow: /no"));
    expect((await only(u("rules.test/no"))).open).toMatchObject({ reason: "robots_disallowed" });
    expect(requests("rules.test/no")).toEqual([]);
    on("broke.test/robots.txt", answer(503));
    on(OK, answer(200));
    const out = await check([u(OK), u("broke.test/1"), u("broke.test/2")]);
    expect(out.not_checked_reasons).toMatchObject([{ reason: "robots_unavailable", count: 2 }]);
    expect(log.filter(r => r.host === "broke.test").map(r => r.path)).toEqual(["/robots.txt", "/robots.txt"]);
  });

  it.each([204, 205, 206])("a robots.txt answered with HTTP %i allows the host, here and for the tools that ask after this one", async (status) => {
    on("nc.test/robots.txt", answer(status)); on("nc.test/x", answer(200)); on(OK, answer(200));
    expect(await check([u(OK), u("nc.test/x")])).toMatchObject({ ok_count: 2, complete: true });
    await expect(assertRobotsAllowed(u("nc.test/x"))).resolves.toBeUndefined();
    expect(requests("nc.test/robots.txt")).toEqual(["GET"]); // the second answer came from the shared cache
  });

  it("robots.txt is read for the host a redirect leads to as well", async () => {
    on("site.test/go", to(u("rules.test/no")));
    on("rules.test/robots.txt", answer(200, { "content-type": "text/plain" }, "User-agent: StraleBot\nDisallow: /"));
    expect((await only("/go")).open).toMatchObject({ reason: "robots_disallowed" });
    expect(requests("rules.test/no")).toEqual([]);
  });

  it("a blocklisted host is never contacted, directly or through a redirect", async () => {
    on("site.test/profile", to("https://www.linkedin.com/company/x"));
    on(OK, answer(200));
    const out = await check([u(OK), "https://www.linkedin.com/company/y", "/profile"]);
    expect(out.not_checked_reasons).toMatchObject([{ reason: "site_not_allowed", count: 2 }]);
    expect(out.broken_count).toBe(0);
  });

  it("a private address is not requested", async () => {
    expect((await only("http://private.test/admin")).open).toMatchObject({ reason: "restricted_address" });
    expect(log.some(r => r.host === "private.test")).toBe(false);
  });

  it("a resolver that fails for now is not a missing host", async () => {
    expect((await only("http://resolver-down.test/")).open).toMatchObject({ reason: "no_answer" });
  });

  it("a host with only an IPv6 address, or whose lookup is not answered, is not a missing host", async () => {
    for (const host of ["v6-only.test", "v6-silent.test"]) {
      const { out, open } = await only(`http://${host}/x`);
      expect(out.broken_count, host).toBe(0);
      expect(open, host).toMatchObject({ reason: "no_answer" });
    }
  });

  it("a redirect address in raw UTF-8 or Latin-1 bytes is followed as a browser does", async () => {
    on("site.test/go", toRaw(Buffer.from("/café", "utf8")));
    on("site.test/caf%C3%A9", answer(200));
    on("site.test/old", toRaw(Buffer.from("/café", "latin1")));
    on("site.test/caf%E9", answer(200));
    expect(await check(["/go", "/old"])).toMatchObject({ ok_count: 2, broken_count: 0 });
  });

  it.each([
    ["the header", { "content-type": "text/html; charset=iso-8859-1" }, ""],
    ["a meta tag", { "content-type": "text/html" }, `<meta charset="windows-1252">`],
    ["an http-equiv meta tag", { "content-type": "text/html" }, `<meta http-equiv="Content-Type" content="text/html; charset=ISO-8859-1">`],
    ["a quoted header", { "content-type": `text/html; charset="ISO-8859-1"` }, ""],
    ["a meta tag without quotes", { "content-type": "text/html" }, `<META CHARSET=latin1>`],
    ["the meta tag after one in a comment and one about something else", { "content-type": "text/html" }, `<!-- <meta charset="utf-8"> --><meta name="note" content="charset=utf-8"><meta charset="latin1">`],
    ["an XML declaration", { "content-type": "text/html" }, `<?xml version="1.0" encoding="ISO-8859-1"?>`],
  ])("a page that is not UTF-8, as %s says, is read in its own character set", async (_name, headers, head) => {
    on("site.test/caf%C3%A9", answer(200));
    on("site.test/page", (_req, res) => { res.writeHead(200, headers); res.end(Buffer.from(`${head}<a href="/café">Café</a><a href="/s?q=café">x</a>`, "latin1")); });
    const out = await run({ url: u("site.test/page") });
    // A browser would send the query in Latin-1, so this one is left alone.
    expect(out).toMatchObject({ ok_count: 1, broken_count: 0, not_checked_links: [{ reason: "unsupported_address" }] });
    expect(log.some(r => r.path.startsWith("/s"))).toBe(false);
  });

  it("an address with a character lost in decoding is not requested, in the path or the query", async () => {
    on(OK, answer(200));
    on("site.test/page", (_req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(Buffer.from(`<a href="${u(OK)}">ok</a><a href="/café">a</a><a href="/s?q=é">b</a>`, "latin1")); });
    expect(await run({ url: u("site.test/page") })).toMatchObject({ ok_count: 1, broken_count: 0, not_checked_reasons: [{ reason: "unsupported_address", count: 2 }] });
    expect(log.map(r => r.path)).toEqual(["/robots.txt", "/page", "/robots.txt", "/fine"]);
  });

  it("a mail address that Cloudflare hides is ignored, like mailto", async () => {
    on("site.test/a", answer(200));
    expect(await check(["/a", "/cdn-cgi/l/email-protection#a1b2c3", "/cdn-cgi/l/email-protection", u("other.test/cdn-cgi/l/email-protection#d4")])).toMatchObject({ link_count: 1, ok_count: 1, ignored_link_count: 3 });
  });

  it("an address ending in a no-break space is asked as written, as a browser does", async () => {
    on("site.test/x%C2%A0", answer(200));
    expect(await check([" /x\u00a0 "])).toMatchObject({ ok_count: 1, broken_count: 0 });
  });

  it("scripts and data in an address are ignored, also with braces in them or when long", async () => {
    on("site.test/a", answer(200));
    expect(await check(["/a", "javascript:void({})", " java\nscript:if(x){y()}", `data:text/plain,${"a".repeat(9000)}`])).toMatchObject({ link_count: 1, ignored_link_count: 3 });
  });

  it("a long path in another script is asked; an impossibly long host name is not even converted", async () => {
    const thai = encodeURI("ก".repeat(120));
    on(`site.test/${thai}`, answer(200));
    const start = performance.now();
    const hosts = Array.from({ length: 3000 }, (_, n) => `//${String.fromCharCode(...Array.from({ length: 1200 }, (_x, c) => 0x4e00 + ((c + n) % 5000)))}/`);
    const out = await check([`/${thai}`, ...hosts]);
    expect(performance.now() - start).toBeLessThan(3000);
    expect(out).toMatchObject({ ok_count: 1, broken_count: 0, not_checked_count: 3000 });
  });

  it("a redirect to a host name that cannot exist is not converted either", async () => {
    const name = (n: number) => Buffer.from(`http://${String.fromCharCode(...Array.from({ length: 100 }, (_x, c) => 0x4e00 + ((c * 7 + n * 13) % 5000)))}:${port}/`);
    on(OK, answer(200)); on("r.test/x", toRaw(name(1))); on("s.test/robots.txt", toRaw(name(2)));
    const out = await check([u(OK), u("r.test/x"), u("s.test/x")]);
    expect(out.not_checked_links).toMatchObject([{ reason: "unclear_answer" }, { reason: "no_answer" }]);
    expect(log.filter(r => r.host.startsWith("xn--"))).toEqual([]); // the name lookup of this test knows every name
  });

  it("5,000 long international host names are read without holding the process", async () => {
    on(OK, answer(200));
    const name = (n: number) => [63, 63, 63, 61].map((l, i) => String.fromCharCode(...Array.from({ length: l }, (_x, c) => 0x4e00 + ((c * 7 + (n + i) * 13) % 5000)))).join(".");
    const parsed = vi.spyOn(URL, "parse");
    const out = await check([u(OK), ...Array.from({ length: 4990 }, (_, n) => `//${name(n)}/`)]);
    expect(parsed.mock.calls.filter(([address]) => /[^\x00-\x7f]/.test(String(address))).length).toBeLessThan(1000);
    parsed.mockRestore();
    expect(out).toMatchObject({ link_count: 4991, broken_count: 0 });
    expect(out.not_checked_reasons[0]).toMatchObject({ reason: "unsupported_address" });
  });

  it("a link that cannot be read is internal when it names no other host, so the filter does not hide it", async () => {
    const long = "b".repeat(4200);
    on("site.test/a", answer(200)); on(OK, answer(200));
    const links = ["/a", u(OK), `/${long}`, u(`www.site.test/${long}`), u(`other.test/${long}`), "http://site.test:99999/x"];
    const inside = await check(links, { filter: "internal" });
    expect(inside).toMatchObject({ link_count: 4, ok_count: 1, broken_count: 1, not_checked_count: 2, complete: false });
    expect([...inside.broken_links, ...inside.not_checked_links].map(l => l.is_external)).toEqual([false, false, false]);
    const outside = await check(links, { filter: "external" });
    expect(outside).toMatchObject({ link_count: 2, ok_count: 1, not_checked_links: [{ is_external: true }] });
  });

  it.each([
    ["/{{lang}}/", "internal"], ["https://other.test/{{lang}}/", "external"], ["https://other.test/", "external"],
  ])("relative links under <base href=\"%s\"> that cannot be read are %s", async (base, side) => {
    on("site.test/a", answer(200)); on(OK, answer(200));
    on("site.test/page", html(`<base href="${base}"><a href="${u("site.test/a")}">a</a><a href="${u(OK)}">b</a><a href="${"x".repeat(4200)}">c</a>`));
    expect(await run({ url: u("site.test/page"), filter: side })).toMatchObject({ link_count: 2, not_checked_count: 1, complete: false });
    expect(await run({ url: u("site.test/page"), filter: side === "internal" ? "external" : "internal" })).toMatchObject({ link_count: 1, complete: true });
  });

  it("relative links are not checked when the page's <base> is a template", async () => {
    on(OK, answer(200));
    on("site.test/page", html(`<base href="/{{lang}}/"><a href="${u(OK)}">a</a><a href="x">b</a>`));
    expect(await run({ url: u("site.test/page") })).toMatchObject({ ok_count: 1, broken_count: 0, not_checked_links: [{ url: "x", reason: "unsupported_address" }] });
  });

  it("a loop that a cookie would end, a long chain, and a redirect into an app", async () => {
    on("cookie.test/x", to("/x", { "set-cookie": "seen=1" }));
    for (let n = 0; n < 9; n++) on(`chain.test/${n}`, to(`/${n + 1}`));
    on("app.test/x", to("itms-apps://store/1"));
    on(OK, answer(200));
    const out = await check([u(OK), u("cookie.test/x"), u("chain.test/0"), u("app.test/x")]);
    expect(out.broken_count).toBe(0);
    expect(out.not_checked_links.map(l => l.reason)).toEqual(["needs_cookies", "too_many_redirects", "unclear_answer"]);
    expect(log.filter(r => r.host === "chain.test" && r.path !== "/robots.txt")).toHaveLength(6);
  });

  it("an unfilled template and an address with a login in it are not requested, and the login is not repeated", async () => {
    on(OK, answer(200));
    const out = await check([u(OK), "/item/{{id}}", "https://{host}/x", "http://user:secret@site.test/x", `/${"a".repeat(5000)}`]);
    expect(out.not_checked_reasons).toMatchObject([{ reason: "unsupported_address", count: 4 }]);
    expect(JSON.stringify(out)).not.toContain("secret");
  });

  it("a login in an address that cannot be opened is not repeated either", async () => {
    on(OK, answer(200));
    const out = await check([u(OK), "http://user:secret@site.test:99999/x", "http://user:sec/ret@site.test/x", "//user:secret@exa mple.test/@name", "https://exa mple.test/@name"]);
    expect(out.broken_links.map(l => l.url)).toEqual(["http://site.test:99999/x", "http://site.test/x", "//exa mple.test/@name", "https://exa mple.test/@name"]);
    expect(JSON.stringify(out)).not.toMatch(/sec\/?ret/);
  });

  it("one early refusal does not stop the site the page itself came from", async () => {
    on("site.test*", (_req, res) => { setTimeout(() => { res.writeHead(200); res.end(); }, 20); });
    on("site.test/robots.txt", answer(404)); on("site.test/members", answer(403));
    const out = await check(["/members", ...Array.from({ length: 20 }, (_, n) => `/p${n}`)]);
    expect(out).toMatchObject({ ok_count: 20, not_checked_count: 1, not_checked_links: [{ url: u("site.test/members"), status_code: 403 }] });
  });

  it("gives no status for a link that was never requested", async () => {
    on("wall.test*", answer(403)); on("wall.test/robots.txt", answer(404)); on(OK, answer(200));
    const out = await check([u(OK), ...Array.from({ length: 12 }, (_, n) => u(`wall.test/${n}`))]);
    const asked = log.filter(r => r.host === "wall.test").map(r => r.path);
    expect(out.not_checked_links).toHaveLength(12);
    for (const l of out.not_checked_links) expect(l.status_code, l.url).toBe(asked.includes(new URL(l.url).pathname) ? 403 : null);
  });

  it("one members-only page does not stop the rest of a site that answers; repeated refusals do", async () => {
    on("site.test*", answer(200)); on("site.test/robots.txt", answer(404));
    on("site.test/login", answer(401));
    const out = await check(["/1", "/2", "/3", "/login", "/4", "/5"]);
    expect(out).toMatchObject({ ok_count: 5, not_checked_count: 1 });
    on("wall.test*", answer(403)); on("wall.test/robots.txt", answer(404));
    on(OK, answer(200));
    await check([u(OK), ...Array.from({ length: 12 }, (_, n) => u(`wall.test/${n}`))]);
    expect(log.filter(r => r.host === "wall.test" && r.path !== "/robots.txt").length).toBeLessThanOrEqual(SITE_CONCURRENCY);
  });
});

describe("limits", () => {
  const many = (host: string, count: number) => Array.from({ length: count }, (_, n) => u(`${host}/${n}`));

  it("asks one other site for at most 15 links, a few at a time, whatever its subdomains", async () => {
    const slow: Handler = (_req, res) => { setTimeout(() => { res.writeHead(200); res.end(); }, 20); };
    for (const h of ["a", "b", "c", "d"]) on(`${h}.victim.test*`, slow);
    on(OK, answer(200));
    const out = await check([u(OK), ...["a", "b", "c", "d"].flatMap(h => many(`${h}.victim.test`, 10))]);
    expect(out).toMatchObject({ link_count: 41, ok_count: 16, not_checked_count: 25, complete: false });
    expect(out.not_checked_reasons).toMatchObject([{ reason: "link_limit", count: 25 }]);
    expect(out.summary).toContain("25 could not be checked and may or may not work.");
    const victim = [...mostInFlight].filter(([h]) => h.endsWith("victim.test"));
    // robots.txt requests are inside the same places, so this holds for them too.
    expect(victim.reduce((n, [, most]) => Math.max(n, most), 0)).toBeLessThanOrEqual(SITE_CONCURRENCY);
  });

  it.each([
    ["fails, so that it is read twice", answer(503)],
    ["can be read", answer(200, { "content-type": "text/plain" }, "User-agent: *\nAllow: /")],
    ["redirects on and on", (req: IncomingMessage, res: ServerResponse) => to(`${req.url}x`)(req, res)],
  ])("the robots.txt of many hosts sent to one site is inside that site's limit when it %s", async (_name, victim) => {
    on("victim.test*", victim); on(OK, answer(200));
    // Every link redirects on over new hosts, each with a robots.txt of its own.
    for (let n = 0; n < 200; n++) {
      on(`w${n}.site.test/robots.txt`, to(u("victim.test/big")));
      on(`w${n}.site.test/x`, n % 5 === 4 ? answer(200) : to(u(`w${n + 1}.site.test/x`)));
    }
    const out = await check([u(OK), ...Array.from({ length: 40 }, (_, n) => u(`w${n * 5}.site.test/x`))]);
    expect(sentTo("victim.test")).toBeGreaterThan(10);
    expect(sentTo("victim.test")).toBeLessThanOrEqual(OTHER_SITE_REQUEST_LIMIT);
    expect(mostInFlight.get("victim.test")).toBeLessThanOrEqual(SITE_CONCURRENCY);
    expect(out.broken_count).toBe(0);
    expect(log.length).toBeLessThanOrEqual(CALL_REQUEST_LIMIT + 2); // and the page itself with its robots.txt
  });

  it("a robots.txt that was not read because of a limit does not count as the site's failure", async () => {
    for (let n = 0; n < 60; n++) on(`h${n}.site.test/robots.txt`, to(u("victim.test/big")));
    on("victim.test/big", answer(200)); on("h59.site.test/x", answer(200)); on(OK, answer(200));
    const out = await check([u(OK), ...Array.from({ length: 60 }, (_, n) => u(`h${n}.site.test/x`))]);
    expect(out.not_checked_reasons).toMatchObject([{ reason: "link_limit" }]);
    __resetSiteLimitsForTests();
    expect(await check([u("h59.site.test/x")])).toMatchObject({ ok_count: 1 });
  });

  it("a redirector on the caller's own site does not get around the other site's limit", async () => {
    for (let n = 0; n < 60; n++) on(`site.test/r${n}`, to(u(`victim.test/${n}`)));
    on("victim.test*", answer(200)); on("victim.test/robots.txt", answer(404));
    const out = await check(Array.from({ length: 60 }, (_, n) => `/r${n}`));
    expect(sentTo("victim.test")).toBe(OTHER_SITE_REQUEST_LIMIT);
    // One of them is robots.txt.
    expect(out).toMatchObject({ ok_count: 39, not_checked_count: 21, broken_count: 0 });
  });

  it("checks at most 100 links and never sends more than the call's limit", async () => {
    const links = Array.from({ length: 12 }, (_, s) => many(`s${s}-x.test`, 12)).flat();
    const out = await check(links); // every one is a 404: a HEAD and a GET each
    expect(out).toMatchObject({ link_count: 144, broken_count: 100, not_checked_count: 44 });
    expect(out.not_checked_links).toHaveLength(44);
    expect(log.length).toBeLessThanOrEqual(CALL_REQUEST_LIMIT);
  });

  it("one site gets a bounded number of requests a minute over all calls", async () => {
    on("site.test*", answer(405)); on("site.test/robots.txt", answer(404)); // the dearest link: HEAD and GET
    on("ok1.test/1", answer(200));
    for (let call = 0; call < 4; call++) await check([u("ok1.test/1"), ...many("site.test", 60)]);
    const sent = log.filter(r => r.host === "site.test" && /^\/\d+$/.test(r.path)).length;
    expect(sent).toBe(SITE_REQUESTS_PER_MINUTE);
  });

  const slowly: Handler = (_req, res) => { setTimeout(() => { res.writeHead(200); res.end(); }, 5); };
  it.each(["shared", "both"])("many sites on one server share its limits (%s)", async (kind) => {
    on(OK, answer(200));
    // Each link redirects on over new sites, all behind one address.
    for (let n = 0; n < 500; n++) on(`w${n}-${kind}.test/x`, n % 5 === 4 ? slowly : to(u(`w${n + 1}-${kind}.test/x`)));
    const out = await check([u(OK), ...Array.from({ length: 99 }, (_, n) => u(`w${n * 5}-${kind}.test/x`))]);
    const sent = log.filter(r => r.host.endsWith(`-${kind}.test`)).length;
    expect(sent).toBe(ADDRESS_REQUEST_LIMIT);
    expect(mostAtOnce).toBeLessThanOrEqual(ADDRESS_CONCURRENCY + 2); // ok.test has its own address
    expect(out.not_checked_reasons).toMatchObject([{ reason: "link_limit" }]);
    expect(out.broken_count).toBe(0);
  });

  it("a page with 45 working links to different sites on one shared server is checked in full", async () => {
    const links = Array.from({ length: 45 }, (_, n) => { on(`w${n}-shared.test/x`, slowly); return u(`w${n}-shared.test/x`); });
    const out = await check(links);
    expect(out.broken_links).toEqual([]);
    expect(out).toMatchObject({ ok_count: 45, complete: true });
  });

  it("one server gets a bounded number of requests a minute, and at once, over all calls", async () => {
    on(OK, answer(200));
    const call = async (c: number) => {
      on(`page${c}.test/page`, html(`<a href="${u(OK)}">ok</a>` + Array.from({ length: 90 }, (_, n) => `<a href="${u(`w${c}x${n}-shared.test/x`)}">x</a>`).join("")));
      for (let n = 0; n < 90; n++) on(`w${c}x${n}-shared.test/x`, slowly);
      return run({ url: u(`page${c}.test/page`) });
    };
    await Promise.all([call(0), call(1)]);
    expect(mostAtOnce).toBeLessThanOrEqual(ADDRESS_CONCURRENCY + 4);
    await call(2);
    expect(log.filter(r => r.host.endsWith("-shared.test")).length).toBe(ADDRESS_REQUESTS_PER_MINUTE);
  });

  it("lists at most 200 broken links and says that there are more; the count covers all", async () => {
    const out = await check(Array.from({ length: 250 }, (_, n) => `http://a b${n}/`));
    expect(out).toMatchObject({ link_count: 250, broken_count: 250, broken_links_truncated: true });
  });

  it("answers within the time limit when linked sites hang, and says so", async () => {
    on("slow.test*", () => {}); on("slow.test/robots.txt", answer(404));
    on(OK, answer(200));
    const start = Date.now();
    const out = await check([u(OK), ...many("slow.test", 15)]);
    expect(Date.now() - start).toBeLessThan(13_000);
    expect(out).toMatchObject({ ok_count: 1, broken_count: 0, not_checked_count: 15 });
    expect(out.not_checked_reasons.map(r => r.reason)).toContain("time_limit");
  }, 20_000);

  it("sends our honest user agent and nothing of the caller's", async () => {
    await check(["/x"], { headers: { "User-Agent": "Mozilla/5.0 Chrome", Cookie: "a=b" }, user_agent: "x" });
    expect(new Set(log.map(r => r.ua))).toEqual(new Set([STRALE_USER_AGENT]));
  });
});

describe("a call that gives nothing is not charged", () => {
  it("[not-found] a page that does not exist is the caller's address", async () => {
    const err = await failure({ url: u("site.test/none") });
    expect(err).toMatchObject({ targetFault: true, message: expect.stringContaining("URL returned HTTP 404") });
  });

  it("[upstream-failure] a page's site that is down, refuses or hangs is not our fault", async () => {
    on("site.test/500", answer(500)); on("down.test*", drop); on("site.test/403", answer(403));
    expect(await failure({ url: u("site.test/500") })).toMatchObject({ targetFault: true });
    // A site that is down does not serve its robots.txt either, so it is not read: a refusal.
    for (const page of ["down.test/x", "site.test/403"]) expect(isCapabilityRefusal(await failure({ url: u(page) })), page).toBe(true);
    on("site.test/hang", () => {});
    const start = Date.now();
    const err = await failure({ url: u("site.test/hang") });
    expect(Date.now() - start).toBeLessThan(9000);
    expect(err).toMatchObject({ targetFault: true });
  }, 15_000);

  it("a page its robots.txt closes is not read", async () => {
    on("site.test/robots.txt", answer(200, { "content-type": "text/plain" }, "User-agent: *\nDisallow: /page"));
    on("site.test/page", html(`<a href="/x">x</a>`));
    expect(isCapabilityRefusal(await failure({ url: u("site.test/page") }))).toBe(true);
    expect(requests("site.test/page")).toEqual([]);
  });

  it.each([
    ["no url", {}, "url"], ["an unknown filter", { url: "https://example.com", filter: "all" }, "filter"], ["an address that is none", { url: "https://" }, "url"],
  ])("%s is refused before any request", async (_name, input, field) => {
    const err = await failure(input);
    expect(err).toMatchObject({ message: expect.stringMatching(new RegExp(`^'${field}' must be `)), details: { field } });
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    expect(log).toEqual([]);
  });

  it("a page without links, a file that is no page, and a page none of whose links could be checked", async () => {
    on("site.test/empty", html("<p>Nothing here</p>"));
    on("site.test/data", answer(200, { "content-type": "application/json" }, "{}"));
    on("site.test/walled", html(`<a href="https://www.linkedin.com/x">x</a>`));
    on("site.test/down", html(`<a href="${u("down.test/x")}">x</a>`)); on("down.test/x", answer(503));
    for (const [path, words] of [["empty", "none were found"], ["data", "HTML page"], ["walled", "1 site_not_allowed"], ["down", "1 server_error"]] as const) {
      const err = await failure({ url: u(`site.test/${path}`) });
      expect(err.message).toContain(words);
      expect(classifyTransactionFailure(err.message)).toBe("caller_input");
      // The advice says to try again later for a link whose server failed, so the answer may not say it is no use.
      if (path === "walled" || path === "down") expect(refusalDetails(err)).toMatchObject({ retryable: path === "down" });
    }
  });
});

describe("[success] answers recorded live from rfc-editor.org", () => {
  // Kept here, not in __fixtures__/upstream: the recorder and its weekly live
  // check take only tools the public catalogue lists, and this one is not on sale yet.
  const recording = JSON.parse(readFileSync(new URL("./__fixtures__/broken-link-check.live.json", import.meta.url), "utf8")) as UpstreamRecording;
  const manifest = loadManifest("broken-link-check");
  const replay = async (change: (r: UpstreamRecording) => void = () => {}) => {
    const copy = structuredClone(recording);
    change(copy);
    vi.stubGlobal("fetch", createReplayFetch(copy.exchanges).fetch);
    try { return (await execute(copy.input)).output as Out; } finally { vi.unstubAllGlobals(); }
  };

  it("meets the manifest's known answer and its declared fields", async () => {
    expect(recording.input).toEqual(manifest.test_fixtures!.known_answer!.input);
    const out = await replay();
    expect(judgeKnownAnswer(manifest, out)).toEqual([]);
    expect(out).toMatchObject({ link_count: 4, ok_count: 4, ignored_link_count: 18 });
    const declared = Object.keys((manifest as unknown as { output_field_reliability: Record<string, string> }).output_field_reliability).sort();
    expect(Object.keys(out).sort()).toEqual(declared);
  });

  it("the known answer fails when a linked page is gone", async () => {
    const out = await replay(r => {
      const page = r.exchanges.find(e => e.request.url.endsWith("/info/rfc1034/"))!;
      page.response.status = 404;
      r.exchanges.push(...r.exchanges.filter(e => e.request.method === "HEAD").map(e => ({ ...e, request: { ...e.request, method: "GET" } })));
    });
    expect(out.broken_links).toMatchObject([{ anchor_text: "RFC 1034", status_code: 404, redirect_count: 1 }]);
    expect(judgeKnownAnswer(manifest, out)).not.toEqual([]);
  });
});
