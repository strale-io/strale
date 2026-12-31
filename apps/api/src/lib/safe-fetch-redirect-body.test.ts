/** What a request with a body becomes when a site redirects: the fetch standard's rule, and a body stays with the address it was sent for. */
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const dns = vi.hoisted(() => ({ resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock("dns/promises", () => ({ default: dns }));
import { getDirectExecutor } from "../capabilities/index.js";
import "../capabilities/api-health-check.js";
import "../capabilities/uptime-check.js";
import { withAcquisitionMethod } from "./data-access.js";
import { __resetRobotsCacheForTests } from "./robots-txt.js";
import { monitorableTool } from "./monitors/config.js";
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
  headers: { "Content-Type": "text/plain", "Content-Language": "sv", "Content-Encoding": "identity", "Content-Location": "/a", Accept: "text/plain", Authorization: "Bearer t" },
});
const BODY_HEADERS = ["content-encoding", "content-language", "content-location", "content-type"];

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

  it("leaves a Content-Length the caller set behind", async () => {
    const sent = redirecting([HERE, SAME], 302);
    await safeFetch(HERE, { acquisitionMethod: "direct_api", method: "POST", body: "a=1", headers: { "Content-Length": "3", Accept: "text/plain" } });
    expect(sent.map((s) => s.headers)).toEqual([["accept", "content-length"], ["accept"]]);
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

  // A direct_api call reads no robots.txt, whose own request would refuse these too.
  it.each(["https://www.trustpilot.com/a", "http://10.0.0.1/a"])("throws, and lets go of the answer, when it leads to %s", async (to) => {
    const cancelled = vi.fn();
    const fetched = vi.fn(async () => new Response(new ReadableStream({ cancel: cancelled }), { status: 307, headers: { location: to } }));
    vi.stubGlobal("fetch", fetched);
    await expect(send("POST")).rejects.toThrow();
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(cancelled).toHaveBeenCalledTimes(1);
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
    // fetch() hands raw UTF-8 bytes over as Latin-1.
    expect(unfollowedRedirect(response(307, Buffer.from("/café", "utf8").toString("latin1")), HERE)).toBe(new URL("/caf%C3%A9", HERE).toString());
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
    expect(output).toMatchObject({ status_code: status, redirects_to: OTHER, response_body: "moved",
      note: "The endpoint redirects to another address, and the body was not sent on. is_healthy is about the redirect only. To check that address, send it as 'url'." });
    expect(sent.map((s) => s.url)).toEqual([HERE]);
    expect((await (redirecting([HERE, OTHER], status), check({ expected_status: 200 }))).output).toMatchObject({ is_healthy: false, status_valid: false });
  });

  it("reports the last answer when the redirect is followed", async () => {
    for (const [to, status] of [[SAME, 307], [OTHER, 302]] as const) {
      const sent = redirecting([HERE, to], status);
      const { output } = await check({});
      expect(output).toMatchObject({ is_healthy: true, status_code: 200 });
      expect(output).not.toHaveProperty("redirects_to");
      if (status === 307) expect(output).not.toHaveProperty("note");
      expect(sent.map((s) => [s.url, s.method])).toEqual([[HERE, "POST"], [to, status === 307 ? "POST" : "GET"]]);
    }
  });

  /** Each address answers per method; anything else is 405. */
  const answering = (routes: Record<string, () => Response>) => vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) =>
    url.endsWith("/robots.txt") ? new Response("User-agent: *\nAllow: /") : routes[`${init.method} ${url}`]?.() ?? new Response("no", { status: 405 })));
  const to = (location: string, status: number) => () => new Response("moved", { status, headers: { location } });

  it("says the last request was a GET when an address that takes only POST moved to https", async () => {
    answering({ "POST http://one.test/a": to(HERE, 301), [`POST ${HERE}`]: () => new Response("{}") });
    const { output } = await check({ url: "http://one.test/a" });
    expect(output).toMatchObject({ method: "POST", is_healthy: false, status_code: 405, final_method: "GET", final_url: HERE });
    expect(output.note).toBe("The endpoint redirected, and the last request was a GET without a body to the address in final_url. To check that address with POST, send it as 'url'.");
    expect((await check({})).output).toMatchObject({ is_healthy: true, status_code: 200 });
  });

  it("says so when a POST ends at a page that answers GET", async () => {
    answering({ [`POST ${HERE}`]: to("/login", 302), "GET https://one.test/login": () => new Response("<p>Sign in</p>") });
    expect((await check({})).output).toMatchObject({
      method: "POST", is_healthy: true, status_code: 200, final_method: "GET", final_url: "https://one.test/login", note: expect.stringContaining("with POST, send it as 'url'"),
    });
  });

  it("does not advise the address that was just sent", async () => {
    answering({ [`POST ${HERE}`]: to("/a#done", 303), [`GET ${HERE}#done`]: () => new Response("{}") });
    expect((await check({})).output).toMatchObject({
      is_healthy: true, final_method: "GET", note: "The endpoint redirected, and the last request was a GET without a body to the address in final_url.",
    });
    const plain = "http://one.test/a";
    answering({ [`POST ${plain}`]: to(HERE, 308), [`POST ${HERE}`]: to(plain, 307) });
    expect((await check({ url: plain })).output).toMatchObject({
      redirects_to: plain, note: "The endpoint redirects to another address, and the body was not sent on. is_healthy is about the redirect only.",
    });
  });

  it("says so when that last request fails", async () => {
    answering({ [`POST ${HERE}`]: to(OTHER, 303), [`GET ${OTHER}`]: () => { throw new TypeError("fetch failed"); } });
    expect((await check({})).output).toMatchObject({ is_healthy: false, final_method: "GET", final_url: OTHER, note: expect.any(String) });
  });

  it("adds none of these fields when the method stayed the same", async () => {
    for (const input of [{}, { method: "GET" }]) {
      redirecting([HERE, SAME], input.method ? 302 : 307);
      const { output } = await check(input);
      for (const field of ["redirects_to", "final_method", "final_url", "note"]) expect(output).not.toHaveProperty(field);
    }
  });

  it("says when 'expected_schema' was not checked against a redirect", async () => {
    redirecting([HERE, OTHER], 307);
    expect((await check({ expected_schema: { ok: "boolean" } })).output).toMatchObject({ schema_valid: null, note: expect.stringContaining("not checked against 'expected_schema'") });
    redirecting([HERE, OTHER], 307);
    expect((await check({})).output.note).not.toContain("expected_schema");
  });

  it.each([
    ["a private address", "http://10.0.0.1/a"], ["a site Strale does not read", "https://www.trustpilot.com/a"], ["another scheme", "ftp://two.test/a"],
  ])("throws, as for a followed redirect, when a body would go to %s", async (_what, target) => {
    const refused: unknown[] = [];
    for (const input of [{}, { method: "GET" }]) {
      const sent = redirecting([HERE, target], 307);
      refused.push(await check(input).then((r) => r.output, (err: unknown) => err));
      expect(sent.map((s) => s.url)).toEqual([HERE]);
    }
    expect(refused[0]).toBeInstanceOf(Error);
    expect(refused[0]).toEqual(refused[1]);
  });

  it("throws when the robots.txt of the address it leads to disallows it", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/robots.txt")
      ? new Response(`User-agent: *\n${url.includes("two.test") ? "Disallow" : "Allow"}: /`) : to(OTHER, 307)()));
    await expect(check({})).rejects.toThrow(/robots/);
  });

});

it.each(["api-health-check", "uptime-check"])("%s lists every output field's reliability", (slug) => {
  const manifest = parse(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8"));
  expect(Object.keys(manifest.output_field_reliability).sort()).toEqual(Object.keys(manifest.output_schema.properties).sort());
});

describe("uptime-check, run as in production", () => {
  const check = (input: Record<string, unknown>) => withAcquisitionMethod("customer_directed_fetch", () => getDirectExecutor("uptime-check")!({ url: HERE, ...input }));

  it("says that the answer is to the GET a POST became", async () => {
    const sent = redirecting([HERE, OTHER], 301);
    const { output } = await check({ method: "post" });
    expect(output).toMatchObject({ status: "up", status_code: 200, final_method: "GET" });
    expect(sent.map((s) => [s.url, s.method])).toEqual([[HERE, "POST"], [OTHER, "GET"]]);
  });

  it("says so when that GET fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === HERE) return new Response(null, { status: 302, headers: { location: OTHER } });
      throw new TypeError("fetch failed");
    }));
    expect((await check({ method: "POST" })).output).toMatchObject({ status: "down", final_method: "GET" });
  });

  it.each([[undefined, 302], ["GET", 302], ["HEAD", 303], ["POST", 307]])("adds nothing when the method stayed the same (%s after %i)", async (method, status) => {
    redirecting([HERE, OTHER], status);
    const { output } = await check(method ? { method } : {});
    expect(output).not.toHaveProperty("final_method");
  });

  it("does not show the new field to a monitor as a change", async () => {
    redirecting([HERE, OTHER], 301);
    const { output } = await check({ method: "POST" });
    const { final_method: _new, ...before } = output;
    const { watch } = monitorableTool("uptime-check")!;
    expect(watch(output)).toEqual(watch(before));
    expect(output).toHaveProperty("final_method");
  });
});
