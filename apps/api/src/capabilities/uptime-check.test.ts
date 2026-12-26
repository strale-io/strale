/**
 * uptime-check's "down" answer.
 *
 * On 2026-12-23 the live monitor reported 7 of 20 answers without `redirected`,
 * a field the manifest guarantees. They were all "down" answers: the branch for
 * an unreachable site left the field out. It now says null, which is what is
 * known, and the published schema allows it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const dns = vi.hoisted(() => ({ resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock("dns/promises", () => ({ default: dns }));
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { getDirectExecutor } from "./index.js";
import { withAcquisitionMethod } from "../lib/data-access.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { checkGuaranteedFieldsPresent } from "../lib/guaranteed-fields-sentinel.js";
import { exampleFailure } from "../lib/x402-discovery-metadata.js";
import { MANIFESTS_DIR } from "../test-helpers/known-answer-contract.js";
import "./uptime-check.js";

const manifest = yaml.load(readFileSync(resolve(MANIFESTS_DIR, "uptime-check.yaml"), "utf8")) as {
  output_schema: Record<string, unknown>;
  output_field_reliability: Record<string, string>;
};
const run = (input: Record<string, unknown> = {}) =>
  withAcquisitionMethod("customer_directed_fetch", () => getDirectExecutor("uptime-check")!({ url: "https://site.test/path", ...input }));
const call = { inputSchema: { type: "object", required: ["url"], properties: { url: { type: "string" } } }, inputs: { url: "https://site.test/path" } };
const failWith = (err: unknown) => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(err));
const fetchFailed = (code: string) =>
  new TypeError("fetch failed", { cause: Object.assign(new Error(`${code} site.test`), { code }) });

beforeEach(() => {
  dns.resolve4.mockClear();
  dns.resolve4.mockResolvedValue(["93.184.216.34"]);
  dns.resolve6.mockResolvedValue([]);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("uptime-check down answer", () => {
  it("carries every guaranteed field, and matches the published schema", async () => {
    failWith(new Error("connection refused"));
    const { output } = await run();
    expect(checkGuaranteedFieldsPresent(output, manifest.output_field_reliability)).toEqual({ passed: true });
    expect(exampleFailure(manifest.output_schema, output)).toBeUndefined();
    expect(output).toMatchObject({
      url: "https://site.test/path", status: "down", status_code: null, error: "connection refused",
      redirected: null, final_url: null, status_text: null, tls: true,
      headers: { server: null, content_type: null, x_powered_by: null },
    });
  });

  it("has every field the up answer has", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok", { headers: { server: "test" } })));
    const up = (await run()).output;
    expect(up.status).toBe("up");
    expect(exampleFailure(manifest.output_schema, up)).toBeUndefined();
    failWith(new Error("connection refused"));
    const down = (await run()).output;
    expect(Object.keys(up).filter((key) => !(key in down))).toEqual([]);
  });

  it.each([
    ["a name that does not resolve", fetchFailed("ENOTFOUND"), "fetch failed (ENOTFOUND)"],
    ["a rejected certificate", fetchFailed("CERT_HAS_EXPIRED"), "fetch failed (CERT_HAS_EXPIRED)"],
    ["our own time limit", new DOMException("The operation was aborted due to timeout", "TimeoutError"), "timeout"],
  ])("reports %s as down and says why", async (_name, err, reason) => {
    failWith(err);
    expect((await run()).output).toMatchObject({ status: "down", error: reason });
  });
});

describe("uptime-check never calls a site down for something else", () => {
  it.each([
    ["timeout_ms", { timeout_ms: "soon" }],
    ["timeout_ms", { timeout_ms: 0 }],
    ["timeout_ms", { timeout_ms: -5 }],
    ["method", { method: "NOT A METHOD" }],
    ["method", { method: "TRACE" }],
    ["method", { method: 7 }],
  ])("refuses a bad %s before any request: %j", async (field, input) => {
    const fetch = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetch);
    const err = await run(input).then(() => null, (e: unknown) => e);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect((err as Error).message).toContain(`'${field}'`);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["a user name and password", "https://user:s3cret@site.test/?token=abc"],
    ["a user name and password, no scheme", "user:s3cret@site.test/?token=abc"],
    ["a port web requests may not use", "http://site.test:22/?token=abc"],
    ["a port no address has", "https://site.test:99999/?token=abc"],
  ])("refuses a URL with %s before any request, without repeating it", async (_name, url) => {
    const fetch = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetch);
    const err = await run({ url }).then(() => null, (e: unknown) => e);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect((err as Error).message).toMatch(/^'url' must be /);
    expect((err as Error).message).not.toMatch(/s3cret|token/);
    expect(fetch).not.toHaveBeenCalled();
    expect(dns.resolve4).not.toHaveBeenCalled();
  });

  it.each([
    ["a private address", "http://127.0.0.1/", "restricted address"],
    ["another scheme", "myapp://open", "another scheme"],
    ["a malformed address", "http://[bad", "redirects can be followed"],
  ])("throws, unbilled, when a redirect leads to %s", async (_name, location, text) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location } })));
    const err = await run().then(() => null, (e: Error) => e);
    expect(err?.message).toContain(text);
    expect(outcomeFromError(err, call)).toMatchObject({ billable: false, retryable: false, counts_against_capability: false });
  });

  it("gives the same refusal when the address turns out private at connection time", async () => {
    failWith(new TypeError("fetch failed", { cause: Object.assign(new Error("Resolved host targets a restricted address."), { code: "ESSRFBLOCKED" }) }));
    const err = await run().then(() => null, (e: unknown) => e);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect((err as Error).message).toMatch(/^'url' must be a public http or https address/);
  });

  it("does not sell a temporary name lookup failure", async () => {
    failWith(fetchFailed("EAI_AGAIN"));
    const err = await run().then(() => null, (e: Error) => e);
    expect(err?.message).toContain("could not be looked up for now");
    expect(outcomeFromError(err, call)).toMatchObject({ billable: false, retryable: true, counts_against_capability: false });
  });

  it("does not sell name servers that never answer, and does not wait for them past the time limit", async () => {
    dns.resolve4.mockReturnValue(new Promise(() => {}));
    const fetch = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetch);
    const err = await run({ timeout_ms: 100 }).then(() => null, (e: Error) => e);
    expect(err?.message).toContain("could not be looked up for now");
    expect(outcomeFromError(err, call)).toMatchObject({ billable: false, retryable: true, counts_against_capability: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["EAI_FAIL", "ENETUNREACH", "EAFNOSUPPORT", "EADDRNOTAVAIL", "EMFILE", "ENFILE", "ENOBUFS"])("does not sell a connection that failed on Strale's side (%s)", async (code) => {
    failWith(fetchFailed(code));
    const err = await run().then(() => null, (e: Error) => e);
    expect(err?.message).toMatch(/^Upstream unavailable: the requested site: .*retry shortly\.$/);
    expect(outcomeFromError(err, call)).toMatchObject({ billable: false, retryable: true, counts_against_capability: /^E(M|N)FILE|ENOBUFS/.test(code) });
  });

  it.each([
    [["ENETUNREACH", "ECONNREFUSED"], true],
    [["ENETUNREACH", "EADDRNOTAVAIL"], false],
  ])("judges a site with several addresses by all attempts: %j", async (codes, down) => {
    failWith(new TypeError("fetch failed", { cause: Object.assign(new AggregateError(codes.map((code) => Object.assign(new Error(code), { code }))), { code: codes[0] }) }));
    const answer = await run().then(({ output }) => output, (e: Error) => outcomeFromError(e, call));
    expect(answer).toMatchObject(down ? { status: "down", error: "fetch failed (ECONNREFUSED)" } : { billable: false, retryable: true });
  });

  it("reports a redirect loop as down, without repeating the address", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://site.test/?token=abc" } })));
    const { output } = await run({ url: "https://site.test/?token=abc" });
    expect(output).toMatchObject({ status: "down", error: "the site kept redirecting (more than 10 redirects)" });
  });

  it("still accepts the inputs it always did", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(null));
    vi.stubGlobal("fetch", fetch);
    for (const input of [{ method: "head", timeout_ms: "5000" }, { method: null, timeout_ms: null }, { timeout_ms: 90000 }]) {
      expect((await run(input)).output.status).toBe("up");
    }
    expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(["HEAD", "GET", "GET"]);
  });
});
