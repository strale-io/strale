/** Caller headers stay with the address they were sent for when a site redirects. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const dns = vi.hoisted(() => ({ resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock("dns/promises", () => ({ default: dns }));
import { getDirectExecutor } from "../capabilities/index.js";
import "../capabilities/api-health-check.js";
import { withAcquisitionMethod } from "./data-access.js";
import { __resetRobotsCacheForTests } from "./robots-txt.js";
import { safeFetch } from "./safe-fetch.js";

beforeEach(() => {
  __resetRobotsCacheForTests();
  dns.resolve4.mockResolvedValue(["93.184.216.34"]);
  dns.resolve6.mockResolvedValue([]);
});
afterEach(() => { vi.unstubAllGlobals(); });

/** Follows `route` (each address redirects to the next) and returns the header names sent to each address, robots.txt reads left out. */
function redirecting(route: string[]) {
  const sent: Array<{ url: string; headers: Record<string, string>; init: RequestInit }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit) => {
    if (input.endsWith("/robots.txt")) {
      expect(new Headers(init.headers).has("authorization")).toBe(false);
      return new Response("User-agent: *\nAllow: /");
    }
    sent.push({ url: input, headers: Object.fromEntries(new Headers(init.headers)), init });
    const next = route[route.indexOf(input) + 1];
    return next ? new Response(null, { status: 307, headers: { location: next } }) : new Response("{}");
  }));
  return sent;
}
const IDENTIFYING = {
  Authorization: "Bearer t", "X-Api-Key": "k", COOKIE: "sid=1", "Proxy-Authorization": "Basic p",
  "x-acme-token": "a", "Api-Key": "b", Referer: "https://one.test/?token=t",
};
const DESCRIBING = { Accept: "application/json", "Content-Type": "text/plain", "User-Agent": "ua", "Accept-Language": "sv" };
const describingOnly = { accept: "application/json", "content-type": "text/plain", "user-agent": "ua", "accept-language": "sv" };
const all = { ...describingOnly, ...Object.fromEntries(Object.entries(IDENTIFYING).map(([k, v]) => [k.toLowerCase(), v])) };
const get = (url: string, init: RequestInit = {}) =>
  safeFetch(url, { acquisitionMethod: "direct_api", headers: { ...IDENTIFYING, ...DESCRIBING }, ...init });

describe("headers after a redirect", () => {
  it.each([
    ["another host", "https://one.test/a", "https://two.test/a"],
    ["a subdomain", "https://one.test/a", "https://www.one.test/a"],
    ["the parent domain", "https://api.one.test/a", "https://one.test/a"],
    ["another port", "https://one.test/a", "https://one.test:8443/a"],
    ["http instead of https", "https://one.test/a", "http://one.test/a"],
    ["https on another port", "http://one.test/a", "https://one.test:8443/a"],
    ["https from a port of its own", "http://one.test:8080/a", "https://one.test/a"],
    ["https on another host", "http://one.test/a", "https://two.test/a"],
  ])("sends only the describing headers to %s", async (_name, from, to) => {
    const sent = redirecting([from, to]);
    await get(from);
    expect(sent.map((s) => [s.url, s.headers])).toEqual([[from, all], [to, describingOnly]]);
  });

  it.each([
    ["another path", "https://one.test/a", "https://one.test/b"],
    ["the same address with its standard port written out", "https://one.test/a", "https://one.test:443/b"],
    ["https on the same host", "http://one.test/a", "https://one.test/a"],
  ])("keeps every header for %s", async (_name, from, to) => {
    const sent = redirecting([from, new URL(to).toString()]);
    await get(from);
    expect(sent.map((s) => s.headers)).toEqual([all, all]);
  });

  it.each([
    ["leads back", "https://one.test/b"],
    ["goes on at the new address", "https://two.test/b"],
  ])("does not send a dropped header again when the route %s", async (_name, last) => {
    const sent = redirecting(["https://one.test/a", "https://two.test/a", last]);
    await get("https://one.test/a");
    expect(sent.map((s) => s.headers)).toEqual([all, describingOnly, describingOnly]);
  });

  it.each([["a Headers object", new Headers({ ...IDENTIFYING, ...DESCRIBING })], ["a list of pairs", Object.entries({ ...IDENTIFYING, ...DESCRIBING })]])("reads %s", async (_name, headers) => {
    const sent = redirecting(["https://one.test/a", "https://two.test/a"]);
    await get("https://one.test/a", { headers: headers as HeadersInit });
    expect(sent.map((s) => s.headers)).toEqual([all, describingOnly]);
    expect(Object.fromEntries(new Headers(headers as HeadersInit))).toEqual(all); // the caller's own object is untouched
  });

  it("follows a redirect of a request without headers", async () => {
    const sent = redirecting(["https://one.test/a", "https://two.test/a"]);
    await get("https://one.test/a", { headers: undefined });
    expect(sent.map((s) => s.headers)).toEqual([{}, {}]);
  });
});

it("api-health-check, run as in production, keeps the customer's headers from another host", async () => {
  const sent = redirecting(["https://one.test/health", "https://two.test/health"]);
  const { output } = await withAcquisitionMethod("customer_directed_fetch", () =>
    getDirectExecutor("api-health-check")!({ url: "https://one.test/health", headers: { Authorization: "Bearer t", "X-Api-Key": "k", Accept: "application/json" } }));
  expect(output).toMatchObject({ is_healthy: true, status_code: 200 });
  expect(sent.map((s) => [s.url, Object.keys(s.headers).sort()])).toEqual([
    ["https://one.test/health", ["accept", "authorization", "user-agent", "x-api-key"]],
    ["https://two.test/health", ["accept", "user-agent"]],
  ]);
});
