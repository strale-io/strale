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

describe("api-health-check checks the method and headers before it asks anything", () => {
  it.each([
    ["method", { method: "TRACE" }], ["method", { method: "CONNECT" }], ["method", { method: "s3cret x" }], ["method", { method: 7 }],
    ["headers", { headers: { "s3cret name": "x" } }], ["headers", { headers: { Authorization: "Bearer s3cret\nX-Other: 1" } }],
    ["headers", { headers: { "Transfer-Encoding": "s3cret" } }], ["headers", { headers: { Expect: "s3cret" } }], ["headers", { headers: { Upgrade: "s3cret" } }],
    ["headers", { headers: { "Content-Length": "5" }, method: "POST", body: "ab" }], ["headers", { headers: "Authorization: s3cret" }],
  ])("refuses a bad %s, unbilled and without repeating it: %j", async (field, input) => {
    endpoint(() => new Response("{}"));
    const err = await thrown({ url: URL_WITH_TOKEN, ...input });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err!.message).toMatch(new RegExp(`^'${field}' must be `));
    expect(JSON.stringify([err!.message, err])).not.toMatch(/s3cret|token/);
    expect(outcomeFromError(err, call)).toMatchObject({ billable: false, retryable: false, counts_against_capability: false });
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

  it("reports a name that does not exist as unhealthy, although robots.txt cannot be read either", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND site.test"), { code: "ENOTFOUND" }) })));
    expect((await run({ url: URL_WITH_TOKEN })).output).toMatchObject({ is_healthy: false, status_code: null, error: "getaddrinfo ENOTFOUND site.test" });
  });

  it("reports an endpoint that drops the connection as unhealthy when robots.txt can be read", async () => {
    fail(new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) }));
    expect((await run({ url: URL_WITH_TOKEN })).output).toMatchObject({ is_healthy: false, status_code: null, error: "fetch failed (UND_ERR_SOCKET)" });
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

  it("does not sell name servers that never answer", async () => {
    dns.resolve4.mockReturnValue(new Promise(() => {}));
    endpoint(() => new Response("{}"));
    const err = await thrown({ url: URL_WITH_TOKEN, timeout: 100 });
    expect(err?.message).toContain("could not be looked up for now");
    expect(outcomeFromError(err, call)).toMatchObject({ billable: false, retryable: true, counts_against_capability: false });
    expect(fetch).not.toHaveBeenCalled();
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

describe("api-health-check's timeout is the endpoint's", () => {
  /** Answers after `ms`, unless the request is stopped first, as fetch does. */
  const after = (ms: number, init: RequestInit | undefined, answer: () => Response) => new Promise<Response>((resolve, reject) => {
    const stop = () => reject(init!.signal!.reason);
    if (init?.signal?.aborted) return stop();
    init?.signal?.addEventListener("abort", stop, { once: true });
    setTimeout(() => resolve(answer()), ms);
  });
  const site = (robotsMs: number, endpointMs: number, answer = () => new Response("{}")) => vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) =>
    url.endsWith("/robots.txt") ? after(robotsMs, init, () => new Response("")) : after(endpointMs, init, answer)));

  it("does not count the reading of a slow robots.txt", async () => {
    site(300, 0);
    expect((await run({ url: URL_WITH_TOKEN, timeout: 100 })).output).toMatchObject({ is_healthy: true, status_code: 200 });
  });

  it("does not count it on the way to a second host either", async () => {
    site(300, 0);
    const first = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((url, init) => String(url) === URL_WITH_TOKEN ? Promise.resolve(new Response(null, { status: 302, headers: { location: "https://two.test/" } })) : first(url, init));
    expect((await run({ url: URL_WITH_TOKEN, timeout: 100 })).output).toMatchObject({ is_healthy: true, status_code: 200 });
  });

  it("still reports an endpoint that is too slow, after a slow robots.txt or a quick one", async () => {
    for (const robotsMs of [0, 200]) {
      __resetRobotsCacheForTests();
      site(robotsMs, 5_000);
      expect((await run({ url: URL_WITH_TOKEN, timeout: 100 })).output).toMatchObject({ is_healthy: false, status_code: null, error: "timeout" });
    }
  });

  it("counts the reading of the answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/robots.txt")) return after(200, init, () => new Response(""));
      return new Response(new ReadableStream({
        start: controller => init!.signal!.addEventListener("abort", () => controller.error(init!.signal!.reason)),
      }));
    }));
    expect((await run({ url: URL_WITH_TOKEN, timeout: 100 })).output).toMatchObject({ is_healthy: false, status_code: 200, error: "timeout" });
  });

  it("counts all hops together", async () => {
    site(0, 80, () => new Response(null, { status: 302, headers: { location: `https://site.test/${Math.random()}` } }));
    expect((await run({ url: URL_WITH_TOKEN, timeout: 200 })).output).toMatchObject({ is_healthy: false, error: "timeout" });
  });
});

/** robots.txt is read before the endpoint, so a site that is down fails there first. No robots.txt that always works here: `site` answers for every address. */
describe("api-health-check when robots.txt gives no answer", () => {
  const socket = (code: string) => new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
  const timedOut = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");
  /** Every request made, and what the site does with it; an Error is thrown. */
  const site = (answer: (url: string, init: RequestInit) => Response | Error) => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      const a = answer(url, init);
      if (a instanceof Error) throw a;
      return a;
    }));
    return seen;
  };
  const isRobots = (url: string) => url.endsWith("/robots.txt");
  const refusedForRobots = async (input: Record<string, unknown>, status: number) => {
    const err = await thrown(input);
    expect(err).toMatchObject({ block: { kind: "robots_unavailable", status } });
    expect(outcomeFromError(err, call)).toMatchObject({ billable: false });
  };

  it.each(["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "CERT_HAS_EXPIRED", "UND_ERR_CONNECT_TIMEOUT"])("reports a site that is down as unhealthy with the cause (%s)", async (code) => {
    site(() => socket(code));
    expect((await run({ url: URL_WITH_TOKEN })).output).toMatchObject({
      is_healthy: false, status_code: null, schema_valid: null, response_body: null, error: `fetch failed (${code})`, response_time_ms: expect.any(Number),
    });
  });

  it("reports a silent site as unhealthy with a timeout", async () => {
    site(timedOut);
    expect((await run({ url: URL_WITH_TOKEN })).output).toMatchObject({ is_healthy: false, status_code: null, error: "timeout" });
  });

  it("reports the second host of a redirect as unhealthy when that one is down", async () => {
    site((url) => url.startsWith("https://two.test") ? socket("ECONNREFUSED")
      : isRobots(url) ? new Response("") : new Response(null, { status: 302, headers: { location: "https://two.test/" } }));
    expect((await run({ url: URL_WITH_TOKEN })).output).toMatchObject({ is_healthy: false, error: "fetch failed (ECONNREFUSED)" });
  });

  it.each([["silent", timedOut()], ["cut off", socket("ECONNRESET")]])("stays a refusal when only robots.txt is %s and the site answers", async (_name, failure) => {
    site((url) => isRobots(url) ? failure : new Response("{}"));
    await refusedForRobots({ url: URL_WITH_TOKEN }, 0);
  });

  it("stays a refusal, without asking the endpoint, when robots.txt answers with an error or a rule", async () => {
    let seen = site(() => new Response("", { status: 503 }));
    await refusedForRobots({ url: URL_WITH_TOKEN }, 503);
    expect(seen.every((r) => isRobots(r.url))).toBe(true);
    __resetRobotsCacheForTests();
    seen = site(() => new Response("User-agent: *\nDisallow: /"));
    expect(await thrown({ url: URL_WITH_TOKEN })).toMatchObject({ block: { kind: "robots_disallow" } });
    expect(seen.map((r) => r.url)).toEqual(["https://site.test/robots.txt"]);
  });

  it("asks the endpoint without anything the customer sent", async () => {
    const seen = site((url) => isRobots(url) ? socket("ECONNRESET") : new Response("{}"));
    await refusedForRobots({ url: URL_WITH_TOKEN, method: "POST", body: { a: 1 }, headers: { Authorization: "Bearer x" } }, 0);
    const asked = seen.filter((r) => !isRobots(r.url));
    expect(asked.map((r) => [r.url, r.init.method, r.init.body])).toEqual([[URL_WITH_TOKEN, "GET", undefined]]);
    expect([...new Headers(asked[0]!.init.headers).keys()]).toEqual(["user-agent"]);
  });

  it("does not judge an endpoint by where it sends a request without the customer's headers", async () => {
    const login = (location: string) => (url: string, init: RequestInit) => isRobots(url) || url.startsWith("https://login.test") ? socket("ECONNREFUSED")
      : new Headers(init.headers).has("authorization") ? new Response("{}") : new Response(null, { status: 302, headers: { location } });
    for (const location of ["https://login.test/", "http://10.0.0.5/login"]) {
      for (const method of ["GET", "HEAD"]) {
        __resetRobotsCacheForTests();
        const seen = site(login(location));
        await refusedForRobots({ url: URL_WITH_TOKEN, method, headers: { Authorization: "Bearer x" } }, 0);
        expect(seen.filter((r) => !isRobots(r.url)).map((r) => [r.url, r.init.method])).toEqual([[URL_WITH_TOKEN, method]]);
      }
    }
  });

  it("follows the redirect when the customer's own request has no headers either", async () => {
    site((url) => isRobots(url) || url.startsWith("https://two.test") ? socket("ECONNREFUSED") : new Response(null, { status: 302, headers: { location: "https://two.test/" } }));
    expect((await run({ url: URL_WITH_TOKEN, headers: {} })).output).toMatchObject({ is_healthy: false, error: "fetch failed (ECONNREFUSED)" });
  });

  it("asks with HEAD when the customer does", async () => {
    const seen = site(() => socket("ECONNREFUSED"));
    expect((await run({ url: URL_WITH_TOKEN, method: "head" })).output).toMatchObject({ is_healthy: false, method: "HEAD" });
    expect(seen.filter((r) => !isRobots(r.url)).map((r) => r.init.method)).toEqual(["HEAD"]);
  });

  it("gives the endpoint no longer than the timeout to answer the question", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => isRobots(url) ? Promise.reject(socket("ECONNRESET"))
      : new Promise((_resolve, reject) => { init.signal?.addEventListener("abort", () => reject(init.signal!.reason)); })));
    expect((await run({ url: URL_WITH_TOKEN, timeout: 100 })).output).toMatchObject({ is_healthy: false, error: "timeout" });
  });

  describe("response_time_ms", () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
    afterEach(() => { vi.useRealTimers(); });
    const takes = (ms: number) => { vi.setSystemTime(Date.now() + ms); };

    it("is the time the endpoint took, robots.txt left out", async () => {
      site((url) => { takes(isRobots(url) ? 1_000 : 70); return socket("ECONNREFUSED"); });
      expect((await run({ url: URL_WITH_TOKEN })).output.response_time_ms).toBe(70);
    });

    it("counts each step of a redirect once", async () => {
      site((url) => {
        if (isRobots(url)) return url.startsWith("https://two.test") ? socket("ECONNREFUSED") : new Response("");
        const second = url.startsWith("https://two.test");
        takes(second ? 5 : 300);
        return second ? socket("ECONNREFUSED") : new Response(null, { status: 302, headers: { location: "https://two.test/" } });
      });
      expect((await run({ url: URL_WITH_TOKEN })).output.response_time_ms).toBe(305);
    });
  });

  it.each(["EAI_FAIL", "ENETUNREACH", "EAFNOSUPPORT", "EADDRNOTAVAIL", "EMFILE", "ENFILE", "ENOBUFS"])("does not sell a connection that failed on Strale's side (%s)", async (code) => {
    site(() => socket(code));
    expect(outcomeFromError(await thrown({ url: URL_WITH_TOKEN }), call)).toMatchObject({ billable: false, retryable: true });
    __resetRobotsCacheForTests();
    site((url) => isRobots(url) ? new Response("") : socket(code));
    expect(outcomeFromError(await thrown({ url: URL_WITH_TOKEN }), call)).toMatchObject({ billable: false, retryable: true });
  });

  it("does not judge a POST by where a GET is redirected", async () => {
    site((url) => url.startsWith("https://two.test") || isRobots(url) ? socket("ECONNREFUSED") : new Response(null, { status: 302, headers: { location: "https://two.test/" } }));
    await refusedForRobots({ url: URL_WITH_TOKEN, method: "POST" }, 0);
  });

  it("does not call a site that answers with redirects down", async () => {
    site((url) => isRobots(url) ? socket("ECONNRESET") : new Response(null, { status: 302, headers: { location: URL_WITH_TOKEN } }));
    await refusedForRobots({ url: URL_WITH_TOKEN }, 0);
  });

  it("does not sell a lookup that fails for now, or a private address, found while asking", async () => {
    site((url) => socket(isRobots(url) ? "ECONNRESET" : "EAI_AGAIN"));
    expect(outcomeFromError(await thrown({ url: URL_WITH_TOKEN }), call)).toMatchObject({ billable: false, retryable: true, counts_against_capability: false });
    __resetRobotsCacheForTests();
    site((url) => socket(isRobots(url) ? "ECONNRESET" : "ESSRFBLOCKED"));
    expect((await thrown({ url: URL_WITH_TOKEN }))?.message).toMatch(/^'url' must be a public http or https address/);
  });
});
