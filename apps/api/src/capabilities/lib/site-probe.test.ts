import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Agent } from "undici";
import { describe, expect, it } from "vitest";
import { isUserInputError } from "../../lib/circuit-breaker.js";
import { isCapabilityRefusal } from "../../lib/capability-refusal.js";
import { outcomeFromError } from "../../lib/execution-outcome.js";
import { UrlValidationError } from "../../lib/url-validator.js";
import { assertSendable, BLOCKED_PORTS, CONNECTION_HEADERS, couldNotAsk, downReason, failureText, readHeaders, readMethod, refusalFor } from "./site-probe.js";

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

describe("readMethod", () => {
  it.each(["TRACE", "connect", "TRACK", "GE T", "GET\n X-Key: s3cret", "", " ", 7, {}])("refuses %j without repeating it", (value) => {
    const err = thrownBy(() => { readMethod(value); });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err!.message).toBe("'method' must be an HTTP method such as GET or HEAD.");
  });
  it("reads the others in capitals, and GET when there is none", () => {
    expect([undefined, null, "head", " post ", "PROPFIND"].map(readMethod)).toEqual(["GET", "GET", "HEAD", "POST", "PROPFIND"]);
  });
});

describe("readHeaders", () => {
  const refused = (value: unknown, body?: string) => {
    const err = thrownBy(() => { readHeaders(value, body); });
    if (err) {
      expect(isCapabilityRefusal(err)).toBe(true);
      expect(isUserInputError(err.message)).toBe(true);
      expect(JSON.stringify([err.message, err])).not.toContain("s3cret");
    }
    return err !== null;
  };
  // undici itself decides: what it refuses must be refused here, and nothing else.
  it("refuses exactly what the running undici does not send", async () => {
    const server = createServer((_q, a) => a.end()).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const dispatcher = new Agent();
    const sends = (name: string, value: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { method: "POST", body: "ab", headers: { [name]: value }, dispatcher } as RequestInit)
      .then(async (response) => { await response.body?.cancel(); return true; }, () => false);
    try {
      const names = ["accept", "accept-charset", "accept-encoding", "access-control-request-headers", "access-control-request-method", "authorization", "connection", "cookie", "date",
        "dnt", "expect", "host", "keep-alive", "origin", "proxy-authorization", "proxy-connection", "referer", "sec-fetch-mode", "te", "trailer", "transfer-encoding", "upgrade", "via", "x-key"];
      const unsent: string[] = [];
      for (const name of names) if (!(await sends(name, "close"))) unsent.push(name);
      expect(unsent).toEqual([...CONNECTION_HEADERS]);
      for (const name of names) expect(refused({ [name]: "close" }), name).toBe(CONNECTION_HEADERS.has(name));
      for (const [name, value] of [["a b", "s3cret"], ["s3cret:", "x"], ["", "s3cret"], ["x", "s3cret\nb: c"], ["x", "s3cret\u0000"], ["x", "s3cret\u0001"], ["x", "s3cret\u007f"], ["x", "s3cret\u20ac"], ["x", "\u00e5"], ["x", ""], ["x", " a\n"], ["x", "a\tb"]] as const) {
        expect(refused({ [name]: value }), JSON.stringify([name, value])).toBe(!(await sends(name, value)));
      }
    } finally {
      await dispatcher.close();
      server.close();
    }
  });
  it("leaves out a Content-Length that is right, and refuses one that is not", () => {
    expect(readHeaders({ "Content-Length": "3", A: "b" }, "\u00e5b")).toEqual({ A: "b" });
    expect(readHeaders({ "content-length": 7 }, undefined)).toEqual({});
    for (const value of ["2", "4", "", "-3", "3.0", "abc"]) expect(refused({ "Content-Length": value }, "\u00e5b"), value).toBe(true);
  });
  it("wants an object, and reads none, null and an empty one as no headers", () => {
    for (const value of ["Authorization: s3cret", ["Authorization: s3cret"]]) expect(refused(value)).toBe(true);
    for (const value of [undefined, null, {}, []]) expect(readHeaders(value, undefined)).toEqual({});
  });
});

describe("refusalFor and couldNotAsk", () => {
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
    expect(couldNotAsk(err)).toMatchObject({ code: "EAI_AGAIN", ours: false, detail: expect.stringContaining("could not be looked up for now") });
    expect(refusalFor(err)).toBeNull();
  });

  it.each(["ENOTFOUND", "ECONNREFUSED", "ECONNRESET", "CERT_HAS_EXPIRED", "UND_ERR_CONNECT_TIMEOUT"])("leaves %s as the answer about the site", (code) => {
    expect(refusalFor(caused(code))).toBeNull();
    expect(couldNotAsk(caused(code))).toBeNull();
  });

  // The codes that do not say whose failure it was must not suspend the tool for everyone; the others are Strale's.
  it.each([
    ["EAI_FAIL", false], ["ENETUNREACH", false], ["EAFNOSUPPORT", false], ["EADDRNOTAVAIL", false],
    ["EMFILE", true], ["ENFILE", true], ["ENOBUFS", true], ["ENOMEM", true], ["ENETDOWN", true], ["EPERM", true], ["EACCES", true],
  ])("recognises %s as a site that was not asked", (code, ours) => {
    for (const err of [caused(code), Object.assign(new Error(code), { code })]) {
      const unasked = couldNotAsk(err)!;
      expect(unasked).toMatchObject({ code, ours });
      expect(isUserInputError(`Upstream unavailable: the requested site: ${unasked.detail}`)).toBe(!ours);
      expect(refusalFor(err)).toBeNull();
    }
  });

  // Node gives the whole error the code of the first address it tried.
  const several = (...codes: Array<string | undefined>) => new TypeError("fetch failed", {
    cause: Object.assign(new AggregateError(codes.map((code) => Object.assign(new Error("connect"), { code }))), { code: codes[0] }),
  });
  it("needs every address of a site to have failed on this side", () => {
    expect(couldNotAsk(several("ENETUNREACH", "EADDRNOTAVAIL"))).toMatchObject({ code: "ENETUNREACH", ours: false });
    expect(couldNotAsk(several("ENETUNREACH", "EMFILE"))).toMatchObject({ code: "EMFILE", ours: true });
    for (const err of [several("ENETUNREACH", "ECONNREFUSED"), several("ECONNREFUSED", "ENETUNREACH")]) {
      expect(couldNotAsk(err)).toBeNull();
      expect(downReason(err)).toBe("fetch failed (ECONNREFUSED)");
    }
    expect(couldNotAsk(several("ENETUNREACH", undefined))).toBeNull();
    expect(downReason(several("ENETUNREACH", undefined))).toBe("fetch failed");
  });
  const noRoute = (address: string) => Object.assign(new Error("connect"), { code: "ENETUNREACH", address });
  it("says that a site with only IPv6 addresses cannot be checked, and only of such a site", () => {
    const all = (...errors: Error[]) => couldNotAsk(new TypeError("fetch failed", { cause: errors.length > 1 ? new AggregateError(errors) : errors[0] }))!;
    for (const unasked of [all(noRoute("2001:db8::1")), all(noRoute("2001:db8::1"), noRoute("2001:db8::2"))]) {
      expect(unasked).toMatchObject({ code: "ENETUNREACH", ours: false, retryable: false, detail: expect.stringContaining("only IPv6 addresses") });
      expect(isUserInputError(`Upstream unavailable: the requested site: ${unasked.detail}`)).toBe(true);
    }
    for (const unasked of [all(noRoute("192.0.2.1")), all(noRoute("2001:db8::1"), noRoute("192.0.2.1")), all(Object.assign(new Error("connect"), { code: "ENETUNREACH" }))]) {
      expect(unasked).toMatchObject({ retryable: true, detail: expect.stringMatching(/no route to its address.*retry shortly/) });
    }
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
