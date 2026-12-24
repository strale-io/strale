/** api-health-check: SSRF refusal and a bad timeout are input errors, never a billed is_healthy:false (audit 2026-12-21). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const dns = vi.hoisted(() => ({ resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock("dns/promises", () => ({ default: dns }));
import { getDirectExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { withAcquisitionMethod } from "../lib/data-access.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { __resetRobotsCacheForTests } from "../lib/robots-txt.js";
import "./api-health-check.js";

const run = (i: Record<string, unknown>) =>
  withAcquisitionMethod("customer_directed_fetch", () => getDirectExecutor("api-health-check")!(i));
const URL_WITH_TOKEN = "https://site.test/health?token=abc";
const call = { inputSchema: { type: "object", required: ["url"], properties: { url: { type: "string" } } }, inputs: { url: URL_WITH_TOKEN } };
/** robots.txt allows everything; `answer` stands for the endpoint. */
const endpoint = (answer: () => Response) => vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) =>
  String(url).endsWith("/robots.txt") ? new Response("User-agent: *\nAllow: /") : answer()));
const fail = (err: unknown) => endpoint(() => { throw err; });
const thrown = (i: Record<string, unknown>) => run(i).then(() => null, (e: unknown) => e as Error);

beforeEach(() => {
  __resetRobotsCacheForTests();
  dns.resolve4.mockResolvedValue(["93.184.216.34"]);
  dns.resolve6.mockResolvedValue([]);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("api-health-check inputs", () => {
  it("throws, rather than returning is_healthy:false, for a private address", async () => {
    await expect(run({ url: "http://169.254.169.254/latest/meta-data" })).rejects.toThrow();
  });

  it.each([-1, 0, 5, 31000, Number.NaN, "abc"])("rejects timeout %s up front as an input refusal", async (timeout) => {
    const err = await thrown({ url: "https://example.com", timeout });
    expect(isCapabilityRefusal(err)).toBe(true);
  });

  it.each(["https://user:s3cret@site.test/?token=abc", "http://site.test:22/?token=abc"])("refuses %s before any request, without repeating it", async (url) => {
    endpoint(() => new Response("{}"));
    const err = await thrown({ url });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err!.message).not.toMatch(/s3cret|token/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("api-health-check request", () => {
  const sent = async (input: Record<string, unknown>) => {
    endpoint(() => new Response("{}"));
    await run({ url: URL_WITH_TOKEN, ...input });
    const [, init] = vi.mocked(fetch).mock.calls.find(([url]) => !String(url).endsWith("/robots.txt"))!;
    return { headers: Object.fromEntries(new Headers(init!.headers)), body: init!.body, method: init!.method };
  };
  it("sends the caller's headers, and no Accept of its own", async () => {
    expect((await sent({ headers: { Authorization: "Bearer x", Accept: "text/csv" } })).headers).toMatchObject({ authorization: "Bearer x", accept: "text/csv" });
    expect((await sent({})).headers).not.toHaveProperty("accept");
  });
  it("labels a body as JSON unless the caller says otherwise", async () => {
    expect(await sent({ method: "post", body: { a: 1 } })).toMatchObject({ method: "POST", body: '{"a":1}', headers: { "content-type": "application/json" } });
    for (const name of ["content-type", "Content-Type", "CONTENT-TYPE", "Content-type"]) {
      expect((await sent({ method: "POST", body: "a=1", headers: { [name]: "text/plain" } })).headers, name).toMatchObject({ "content-type": "text/plain" });
    }
    expect(await sent({ method: "GET", body: { a: 1 } })).toMatchObject({ body: undefined, headers: expect.not.objectContaining({ "content-type": expect.anything() }) });
  });
});

describe("api-health-check never calls an endpoint unhealthy for something else", () => {
  it("explains a private address found at connection time", async () => {
    fail(new TypeError("fetch failed", { cause: Object.assign(new Error("Resolved host targets a restricted address."), { code: "ESSRFBLOCKED" }) }));
    const err = await thrown({ url: URL_WITH_TOKEN });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err!.message).toMatch(/^'url' must be a public http or https address/);
  });

  // The site's robots.txt is read first, so a site that is down fails there.
  it("fails, unbilled, when robots.txt cannot be read because the site refuses connections", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) })));
    const err = await thrown({ url: URL_WITH_TOKEN });
    expect(err).toMatchObject({ block: { kind: "robots_unavailable" } });
    expect(outcomeFromError(err, call)).toMatchObject({ billable: false });
  });

  it("reports a name that does not exist as unhealthy, although robots.txt cannot be read either", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND site.test"), { code: "ENOTFOUND" }) })));
    expect((await run({ url: URL_WITH_TOKEN })).output).toMatchObject({ is_healthy: false, status_code: null, error: "getaddrinfo ENOTFOUND site.test" });
  });

  it("reports an endpoint that drops the connection as unhealthy when robots.txt can be read", async () => {
    fail(new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) }));
    expect((await run({ url: URL_WITH_TOKEN })).output).toMatchObject({ is_healthy: false, status_code: null, error: "fetch failed" });
  });

  it.each([
    ["a private address", "http://127.0.0.1/", "restricted address"],
    ["a malformed address", "http://[bad", "redirects can be followed"],
  ])("throws, unbilled, when a redirect leads to %s", async (_name, location, text) => {
    endpoint(() => new Response(null, { status: 302, headers: { location } }));
    const err = await thrown({ url: URL_WITH_TOKEN });
    expect(err?.message).toContain(text);
    expect(outcomeFromError(err, call)).toMatchObject({ billable: false, retryable: false });
  });

  it("does not sell a temporary name lookup failure", async () => {
    fail(new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo EAI_AGAIN site.test"), { code: "EAI_AGAIN" }) }));
    const err = await thrown({ url: URL_WITH_TOKEN });
    expect(outcomeFromError(err, call)).toMatchObject({ billable: false, retryable: true, counts_against_capability: false });
  });

  it("reports a redirect loop as unhealthy, without repeating the address", async () => {
    endpoint(() => new Response(null, { status: 302, headers: { location: URL_WITH_TOKEN } }));
    const { output } = await run({ url: URL_WITH_TOKEN });
    expect(output).toMatchObject({ is_healthy: false, status_code: null });
    expect(output.error).toMatch(/^the site kept redirecting \(more than \d+ redirects\)$/);
  });

  it("keeps the status code when the answer breaks off after it", async () => {
    endpoint(() => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("{")); c.error(new TypeError("terminated")); } }), { status: 206 }));
    const { output } = await run({ url: URL_WITH_TOKEN });
    expect(output).toMatchObject({ is_healthy: false, status_code: 206, error: "terminated", response_body: null });
  });
});
