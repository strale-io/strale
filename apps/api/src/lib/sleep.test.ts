/**
 * The pauses before a retry. upstream-failure-replay-unrecorded.test.ts mocks
 * lib/sleep.ts so it does not wait them out; these tests hold that the helper
 * really waits, and that each caller still asks it for the same pause.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./sleep.js", () => ({ sleep: vi.fn(async () => {}) }));
const safeFetchMock = vi.fn();
vi.mock("./safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  safeFetch: (...args: unknown[]) => safeFetchMock(...args),
}));

import { sleep } from "./sleep.js";
import { withRetry } from "./retry.js";
import { __resetRobotsCacheForTests, assertRobotsAllowed } from "./robots-txt.js";
import { viesProvider } from "../capabilities/lib/vat-providers/vies.js";
import {
  __resetOpenapiTokenCacheForTests,
  executeOpenapiCapability,
} from "../capabilities/lib/openapi-resolver.js";

const pauses = () => vi.mocked(sleep).mock.calls.map(([ms]) => ms);

afterEach(() => {
  vi.mocked(sleep).mockClear();
  safeFetchMock.mockReset();
  __resetRobotsCacheForTests();
  __resetOpenapiTokenCacheForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("sleep", () => {
  it("resolves after the time asked for, not before", async () => {
    const real = await vi.importActual<typeof import("./sleep.js")>("./sleep.js");
    vi.useFakeTimers();
    let done = false;
    const pending = real.sleep(300).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(299);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(done).toBe(true);
  });
});

describe("the pause each caller asks for", () => {
  it("shared retry: 1 s, plus up to a fifth of jitter", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const fn = vi.fn().mockRejectedValueOnce(new Error("fetch failed")).mockResolvedValue("ok");
    await expect(withRetry(fn)).resolves.toBe("ok");
    expect(pauses()).toEqual([1100]);
  });

  it("robots.txt: 300 ms before the one retry", async () => {
    safeFetchMock.mockRejectedValue(new Error("socket hang up"));
    await expect(assertRobotsAllowed("https://site.test/x")).rejects.toThrow();
    expect(safeFetchMock).toHaveBeenCalledTimes(2);
    expect(pauses()).toEqual([300]);
  });

  it.each([
    ["an HTTP 503", async () => new Response("down", { status: 503 })],
    ["a SOAP fault on HTTP 500", async () => new Response("<faultstring>MS_UNAVAILABLE</faultstring>", { status: 500 })],
    ["a SOAP fault on HTTP 200", async () => new Response("<faultstring>MS_UNAVAILABLE</faultstring>")],
    ["a dropped connection", async () => { throw new TypeError("fetch failed"); }],
  ])("VIES: 2 s after %s", async (_label, answer) => {
    const fetchMock = vi.fn(answer);
    vi.stubGlobal("fetch", fetchMock);
    await expect(viesProvider.validate({ countryCode: "SE", number: "556703748501", full: "SE556703748501" })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(pauses()).toEqual([2000]);
  });

  it.each([
    ["an HTTP 503", async () => new Response("down", { status: 503 })],
    ["a dropped connection", async () => { throw new TypeError("fetch failed"); }],
  ])("Openapi: 200 ms after %s", async (_label, answer) => {
    vi.stubEnv("OPENAPI_ENABLED", "true");
    vi.stubEnv("OPENAPI_COM_EMAIL", "dummy@example.invalid");
    vi.stubEnv("OPENAPI_COM_API_TOKEN_PROD", "dummy-test-value-0000000000");
    const product = vi.fn(answer);
    vi.stubGlobal("fetch", async (url: RequestInfo | URL) =>
      String(url).includes("oauth.") ? Response.json({ token: "test-token" }) : product());
    await expect(executeOpenapiCapability(
      { openapiProduct: "es-advanced", countryCode: "ES", capabilitySlug: "spanish-company-data", identifierRegex: /^A\d{8}$/ },
      "A28015865",
    )).rejects.toThrow();
    expect(product).toHaveBeenCalledTimes(2);
    expect(pauses()).toEqual([200]);
  });
});
