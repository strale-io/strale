/** What a request with a body becomes when a site redirects: the fetch standard's rule, and a body stays with the address it was sent for. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const dns = vi.hoisted(() => ({ resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock("dns/promises", () => ({ default: dns }));
import { getDirectExecutor } from "../capabilities/index.js";
import "../capabilities/api-health-check.js";
import { withAcquisitionMethod } from "./data-access.js";
import { __resetRobotsCacheForTests } from "./robots-txt.js";
import { safeFetch, unfollowedRedirect } from "./safe-fetch.js";

beforeEach(() => {
  __resetRobotsCacheForTests();
  dns.resolve4.mockResolvedValue(["93.184.216.34"]);
  dns.resolve6.mockResolvedValue([]);
});
afterEach(() => { vi.unstubAllGlobals(); });

const HERE = "https://one.test/a";
const SAME = "https://one.test/b";
const OTHER = "https://two.test/a";
/** Each address redirects to the next with the next status; the last answers 200. Returns what was sent, robots.txt reads left out. */
function redirecting(route: string[], ...statuses: number[]) {
  const sent: Array<{ url: string; method: unknown; body: unknown; headers: string[] }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/robots.txt")) return new Response("User-agent: *\nAllow: /");
    const step = sent.push({ url, method: init.method, body: init.body, headers: [...new Headers(init.headers).keys()] }) - 1;
    return statuses[step] ? new Response("moved", { status: statuses[step], headers: { location: route[step + 1]! } }) : new Response("{}");
  }));
  return sent;
}
const send = (method: string | undefined, body: string | undefined = "a=1") => safeFetch(HERE, {
  acquisitionMethod: "direct_api", method, body,
  headers: { "Content-Type": "text/plain", "Content-Language": "sv", "Content-Encoding": "identity", Accept: "text/plain", Authorization: "Bearer t" },
});
const BODY_HEADERS = ["content-encoding", "content-language", "content-type"];

describe("a request that goes on as GET", () => {
  it.each([
    [301, "POST", SAME], [302, "POST", SAME], [303, "POST", SAME], [302, "post", SAME], [303, "PUT", SAME], [303, "DELETE", SAME],
    [301, "POST", OTHER], [302, "POST", OTHER], [303, "PATCH", OTHER],
  ])("after %i to a %s leaves the body and its headers behind (%s)", async (status, method, to) => {
    const sent = redirecting([HERE, to], status);
    expect((await send(method)).status).toBe(200);
    expect(sent).toEqual([
      { url: HERE, method, body: "a=1", headers: ["accept", "authorization", ...BODY_HEADERS] },
      { url: to, method: "GET", body: undefined, headers: to === SAME ? ["accept", "authorization"] : ["accept"] },
    ]);
  });

  it("stays a GET without a body on later steps, at any address", async () => {
    const sent = redirecting([HERE, SAME, OTHER], 302, 307);
    expect((await send("POST")).status).toBe(200);
    expect(sent.map((s) => [s.url, s.method, s.body])).toEqual([[HERE, "POST", "a=1"], [SAME, "GET", undefined], [OTHER, "GET", undefined]]);
  });

  it("also when the POST had no body", async () => {
    const sent = redirecting([HERE, OTHER], 302);
    await safeFetch(HERE, { acquisitionMethod: "direct_api", method: "POST" });
    expect(sent.map((s) => s.method)).toEqual(["POST", "GET"]);
  });
});

describe("a request that keeps its method and body", () => {
  it.each([[307, "POST", SAME], [308, "PUT", SAME], [301, "PUT", SAME], [302, "DELETE", SAME]])("goes on after %i to a %s within the same address", async (status, method, to) => {
    const sent = redirecting([HERE, to], status);
    expect((await send(method)).status).toBe(200);
    expect(sent[1]).toEqual({ ...sent[0], url: to });
  });

  it("goes on from http to https on the same host", async () => {
    const sent = redirecting(["http://one.test/a", HERE], 308);
    await safeFetch("http://one.test/a", { acquisitionMethod: "direct_api", method: "POST", body: "a=1" });
    expect(sent.map((s) => [s.url, s.body])).toEqual([["http://one.test/a", "a=1"], [HERE, "a=1"]]);
  });

  it.each([[307, "POST", OTHER], [308, "POST", OTHER], [307, "POST", "https://one.test:8443/a"], [307, "POST", "http://one.test/a"], [301, "PUT", OTHER], [302, "PATCH", OTHER]])("stops at %i to a %s when it leads to %s", async (status, method, to) => {
    const sent = redirecting([HERE, to], status);
    const response = await send(method);
    expect(response.status).toBe(status);
    expect(unfollowedRedirect(response, HERE)).toBe(to);
    expect(sent.map((s) => s.url)).toEqual([HERE]);
  });

  it("stops at the step that leaves the address, not before", async () => {
    const sent = redirecting([HERE, SAME, OTHER], 307, 308);
    expect((await send("POST")).status).toBe(308);
    expect(sent.map((s) => s.url)).toEqual([HERE, SAME]);
  });
});

describe("a request without a body", () => {
  it.each([[301, "GET"], [303, "GET"], [303, "HEAD"], [302, "HEAD"], [307, "GET"], [308, "HEAD"], [302, "DELETE"], [307, "POST"], [307, undefined]])("keeps its method after %i to a %s", async (status, method) => {
    const sent = redirecting([HERE, OTHER], status);
    await safeFetch(HERE, { acquisitionMethod: "direct_api", method });
    expect(sent.map((s) => [s.url, s.method])).toEqual([[HERE, method ?? "GET"], [OTHER, method ?? "GET"]]);
  });
});

describe("unfollowedRedirect", () => {
  const response = (status: number, location?: string) => new Response(null, { status, headers: location ? { location } : {} });
  it("reads the address a redirect names, whole", () => {
    expect(unfollowedRedirect(response(307, "/b"), HERE)).toBe(SAME);
    expect(unfollowedRedirect(response(308, "//two.test/a"), HERE)).toBe(OTHER);
  });
  it("is null for anything else", () => {
    for (const r of [response(307), response(200, SAME), response(201, SAME), response(304, SAME)]) expect(unfollowedRedirect(r, HERE)).toBeNull();
  });
});

describe("api-health-check, run as in production", () => {
  const check = (input: Record<string, unknown>) => withAcquisitionMethod("customer_directed_fetch", () =>
    getDirectExecutor("api-health-check")!({ url: HERE, method: "POST", body: { a: 1 }, ...input }));

  it.each([307, 308])("answers with the redirect when %i leads to another address", async (status) => {
    const sent = redirecting([HERE, OTHER], status);
    const { output } = await check({});
    expect(output).toMatchObject({ status_code: status, redirects_to: OTHER, note: expect.stringContaining("send it as 'url'"), response_body: "moved" });
    expect(sent.map((s) => s.url)).toEqual([HERE]);
    expect((await (redirecting([HERE, OTHER], status), check({ expected_status: 200 }))).output).toMatchObject({ is_healthy: false, status_valid: false });
  });

  it("reports the last answer, without those fields, when the redirect is followed", async () => {
    for (const [to, status] of [[SAME, 307], [OTHER, 302]] as const) {
      const sent = redirecting([HERE, to], status);
      const { output } = await check({});
      expect(output).toMatchObject({ is_healthy: true, status_code: 200 });
      expect(output).not.toHaveProperty("redirects_to");
      expect(output).not.toHaveProperty("note");
      expect(sent.map((s) => [s.url, s.method])).toEqual([[HERE, "POST"], [to, status === 307 ? "POST" : "GET"]]);
    }
  });
});
