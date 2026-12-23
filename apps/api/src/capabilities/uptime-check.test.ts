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
const failWith = (err: unknown) => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(err));
const fetchFailed = (code: string) =>
  new TypeError("fetch failed", { cause: Object.assign(new Error(`${code} site.test`), { code }) });

beforeEach(() => {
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

  it("throws when a redirect leads to a private address", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } })));
    await expect(run()).rejects.toThrow("restricted address");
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
