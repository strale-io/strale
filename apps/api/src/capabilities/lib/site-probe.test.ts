import { describe, expect, it } from "vitest";
import { isUserInputError } from "../../lib/circuit-breaker.js";
import { isCapabilityRefusal } from "../../lib/capability-refusal.js";
import { outcomeFromError } from "../../lib/execution-outcome.js";
import { UrlValidationError } from "../../lib/url-validator.js";
import { assertSendable, BLOCKED_PORTS, failureText, lookupFailedForNow, refusalFor } from "./site-probe.js";

const call = {
  inputSchema: { type: "object", required: ["url"], properties: { url: { type: "string" } } },
  inputs: { url: "https://site.test/" },
};
const caused = (code: string, message = code) => new TypeError("fetch failed", { cause: Object.assign(new Error(message), { code }) });
const thrownBy = (fn: () => void): Error | null => { try { fn(); return null; } catch (e) { return e as Error; } };

describe("assertSendable", () => {
  // fetch itself decides: a dispatcher that never connects shows whether it got as far as sending.
  it("blocks exactly the ports the running Node refuses", async () => {
    const dispatcher = { dispatch(_options: unknown, handler: { onResponseError?: (c: unknown, e: Error) => void; onError?: (e: Error) => void }) {
      const stub = new Error("stub: would have connected");
      if (handler.onError) handler.onError(stub); else handler.onResponseError?.(null, stub);
      return true;
    } };
    const refused = async (port: number) =>
      (await fetch(`http://93.184.216.34:${port}/`, { dispatcher } as unknown as RequestInit).then(() => null, (e: Error) => e))?.cause;
    const found: number[] = [];
    // Every refused port in Node's own list is below 11000.
    for (let port = 1; port <= 11_000; port++) {
      if (((await refused(port)) as Error | undefined)?.message === "bad port") found.push(port);
    }
    expect(found).toEqual([...BLOCKED_PORTS]);
  }, 60_000);

  it.each([
    ["a user name and password", "https://user:s3cret@site.test/?token=abc"],
    ["a user name alone", "https://user@site.test/"],
    ["a password alone", "https://:s3cret@site.test/"],
    ["a blocked port", "http://site.test:22/?token=abc"],
    ["an address that cannot be read", "https://site.test:99999/?token=abc"],
  ])("refuses %s, and repeats neither password nor query", (_name, url) => {
    const err = thrownBy(() => assertSendable(url));
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(isUserInputError(err!.message)).toBe(true);
    expect(JSON.stringify([err!.message, err])).not.toMatch(/s3cret|token/);
  });

  it.each(["https://site.test/", "https://site.test:8443/a@b?x=y@z", "http://site.test:8080/", "http://site.test:80/"])("lets %s through", (url) => {
    expect(thrownBy(() => assertSendable(url))).toBeNull();
  });
});

describe("refusalFor and lookupFailedForNow", () => {
  it.each([
    ["the URL check", new UrlValidationError("This URL targets a restricted address.")],
    ["the connection", caused("ESSRFBLOCKED", "Resolved host targets a restricted address.")],
    ["the connection, error not wrapped", Object.assign(new Error("Resolved host targets a restricted address."), { code: "ESSRFBLOCKED" })],
  ])("gives one explained refusal for a restricted address found by %s", (_name, err) => {
    const refusal = refusalFor(err)!;
    expect(isCapabilityRefusal(refusal)).toBe(true);
    expect(refusal.message).toMatch(/^'url' must be a public http or https address.*restricted address/);
    expect(isUserInputError(refusal.message)).toBe(true);
    expect(outcomeFromError(refusal, call)).toMatchObject({ billable: false, counts_against_capability: false });
  });

  it.each([
    ["malformed", Object.assign(new TypeError("Invalid URL"), { code: "ERR_INVALID_URL", input: "http://[bad?token=abc" })],
    ["with a password", new TypeError("Request cannot be constructed from a URL that includes credentials: https://u:s3cret@site.test/?token=abc")],
    ["on a blocked port", new TypeError("fetch failed", { cause: new Error("bad port") })],
  ])("does not sell a redirect to an address %s, nor repeat it", (_name, err) => {
    const thrown = refusalFor(err)!;
    expect(isCapabilityRefusal(thrown)).toBe(true);
    expect(isUserInputError(thrown.message)).toBe(true);
    expect(thrown.message).toContain("redirects can be followed");
    expect(thrown.message).not.toMatch(/s3cret|token|\[bad/);
    expect(outcomeFromError(thrown, call)).toMatchObject({ billable: false, retryable: false, counts_against_capability: false });
  });

  it.each([
    ["wrapped by fetch", caused("EAI_AGAIN", "getaddrinfo EAI_AGAIN site.test")],
    ["as the lookup throws it", Object.assign(new Error("getaddrinfo EAI_AGAIN site.test"), { code: "EAI_AGAIN" })],
  ])("recognises a temporary name lookup failure: %s", (_name, err) => {
    expect(lookupFailedForNow(err)).toBe(true);
    expect(refusalFor(err)).toBeNull();
  });

  it.each(["ENOTFOUND", "ECONNREFUSED", "ECONNRESET", "CERT_HAS_EXPIRED", "UND_ERR_CONNECT_TIMEOUT"])("leaves %s as the answer about the site", (code) => {
    expect(refusalFor(caused(code))).toBeNull();
    expect(lookupFailedForNow(caused(code))).toBe(false);
  });
  it("leaves the time limit as the answer about the site", () => {
    expect(refusalFor(new DOMException("The operation was aborted due to timeout", "TimeoutError"))).toBeNull();
  });
});

describe("failureText", () => {
  it("describes a redirect loop without the address", () => {
    expect(failureText(new Error("Too many redirects (>10) — refusing to follow further. Starting URL: https://site.test/?token=abc.")))
      .toBe("the site kept redirecting (more than 10 redirects)");
  });
  it("removes any other address", () => {
    expect(failureText(new Error("could not reach https://u:s3cret@site.test/?token=abc today"))).toBe("could not reach [url] today");
  });
});
