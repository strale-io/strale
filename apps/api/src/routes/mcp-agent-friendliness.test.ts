/**
 * Outside-agent probe, 2026-12-19: what a cold agent sees on the broad /mcp
 * server through the real route and the real MCP SDK transport. Only the
 * catalogue fetch, the discovery-hit writer and the forwarded REST call are
 * seams.
 *
 *   - initialize carries `instructions` (the first call to make, free vs paid).
 *   - tool failures carry `isError: true`, as the MCP spec requires, so a
 *     client that branches on it does not read a failure as a result.
 *   - an unknown slug is answered as not found with the nearest slugs, never
 *     with an x402 URL that answers 404 or a sign-up prompt.
 *   - a bundle's x402 hand-off names the bundle path.
 *   - strale_search's category filter names company-data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const mocks = vi.hoisted(() => ({ record: vi.fn() }));

vi.mock("../lib/attribution.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/attribution.js")>()),
  recordDiscoveryHit: mocks.record,
}));

const CATALOG = [
  { slug: "vat-validate", name: "VAT Validate", description: "Check a VAT number.", category: "validation", price_cents: 2, is_free_tier: false,
    input_schema: { type: "object", required: ["vat_number"], properties: { vat_number: { type: "string" } } }, output_schema: null },
  { slug: "email-validate", name: "Email Validate", description: "Check an email.", category: "validation", price_cents: 3, is_free_tier: true,
    input_schema: { type: "object", required: ["email"], properties: { email: { type: "string" } } }, output_schema: null },
  { slug: "dns-lookup", name: "DNS Lookup", description: "Look up DNS records.", category: "developer-tools", price_cents: 3, is_free_tier: true,
    input_schema: { type: "object", required: ["domain"], properties: { domain: { type: "string" } } }, output_schema: null },
];
const SOLUTIONS = [
  { slug: "kyb-essentials-se", name: "KYB Essentials SE", description: "Quick company verification.", category: "compliance-verification",
    price_cents: 150, geography: "SE", step_count: 3, capabilities: [], transparency_tag: null },
];

vi.mock("strale-mcp/tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("strale-mcp/tools")>()),
  fetchCapabilities: vi.fn(async () => CATALOG),
  fetchSolutions: vi.fn(async () => SOLUTIONS),
  fetchTrustBatch: vi.fn(async () => new Map()),
  fetchSolutionTrust: vi.fn(async () => new Map()),
}));

import { mcpRoute } from "./mcp.js";

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

const post = (path: string, body: unknown) =>
  new Hono().route("/mcp", mcpRoute).request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
  });

async function rpcResult(res: Response): Promise<any> {
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(line ? line.slice(5) : text).result;
}

const execute = (args: Record<string, unknown>) =>
  post("/mcp", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "strale_execute", arguments: args } }).then(rpcResult);

const INIT = {
  jsonrpc: "2.0", id: 1, method: "initialize",
  params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fixture", version: "1" } },
};

describe("broad /mcp, cold agent", () => {
  it("initialize returns instructions naming the first call, free tools and the paid routes", async () => {
    const init = await rpcResult(await post("/mcp", INIT));
    expect(init.instructions).toContain("strale_getting_started");
    expect(init.instructions).toContain("strale_search");
    expect(init.instructions).toMatch(/without an API key/);
    expect(init.instructions).toMatch(/x402/);
    expect(init.instructions).toMatch(/EUR cents/);
    // The narrow servers do not register the tools the instructions name.
    const narrow = await rpcResult(await post("/mcp/eu-vat-check", INIT));
    expect(narrow.instructions).toBeUndefined();
  });

  it("answers an unknown slug as not found with the nearest slugs, never an x402 URL", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await execute({ slug: "email-validator", inputs: { email: "a@b.com" } });
    expect(result.isError).toBe(true);
    const body = JSON.parse(result.content[0].text);
    expect(body.error_code).toBe("not_found");
    expect(body.error).toContain("'email-validator'");
    expect(body.did_you_mean[0]).toBe("email-validate");
    expect(result.content[0].text).not.toContain("/x402/");
    expect(result.content[0].text).not.toContain("signup");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("with an API key, lets the API decide a slug the public catalogue omits", async () => {
    // The catalogue lists only discoverable tools; a key may run a tool it
    // omits (probation, or added since the catalogue loaded).
    const fetchMock = vi.fn(async () => Response.json({ result: { output: { ok: true }, transaction_id: "tx-2" } }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await new Hono().route("/mcp", mcpRoute).request("/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer sk_live_synthetic",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "strale_execute", arguments: { slug: "probation-tool", inputs: { x: "y" } } } }),
    });
    const result = await rpcResult(res);
    const doCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/v1/do"));
    expect(doCall).toBeDefined();
    expect(JSON.parse(String((doCall![1] as RequestInit).body)).capability_slug).toBe("probation-tool");
    expect(result.isError).toBeFalsy();
  });

  it("flags a paid tool without a key as an error and keeps the x402 hand-off", async () => {
    const result = await execute({ slug: "vat-validate", inputs: { vat_number: "SE556000000001" } });
    expect(result.isError).toBe(true);
    const body = JSON.parse(result.content[0].text);
    expect(new URL(body.pay_per_call.endpoint).pathname).toBe("/x402/v2/vat-validate");
  });

  it("hands a bundle off to its own x402 path", async () => {
    const result = await execute({ slug: "kyb-essentials-se", inputs: {} });
    expect(result.isError).toBe(true);
    const body = JSON.parse(result.content[0].text);
    expect(new URL(body.pay_per_call.endpoint).pathname).toBe("/x402/v2/solutions/kyb-essentials-se");
  });

  it("flags an API error (missing input) as an error and a result as not one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      error_code: "invalid_request", message: "Missing required input fields: email",
      details: { fix: "Send the missing fields inside 'inputs': email." },
    }, { status: 400 })));
    const failed = await execute({ slug: "email-validate", inputs: {} });
    expect(failed.isError).toBe(true);
    expect(failed.content[0].text).toContain("Missing required input fields");

    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ result: { output: { valid: true }, transaction_id: "tx-1" } })));
    const ok = await execute({ slug: "email-validate", inputs: { email: "a@b.com" } });
    expect(ok.isError).toBeFalsy();
    expect(JSON.parse(ok.content[0].text).output.valid).toBe(true);
  });

  it("flags strale_balance without a key as an error", async () => {
    const result = await rpcResult(await post("/mcp", {
      jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "strale_balance", arguments: {} },
    }));
    expect(result.isError).toBe(true);
  });

  it("names company-data in strale_search's category filter", async () => {
    const list = await rpcResult(await post("/mcp", { jsonrpc: "2.0", id: 4, method: "tools/list" }));
    const search = list.tools.find((t: { name: string }) => t.name === "strale_search");
    expect(search.inputSchema.properties.category.description).toContain("company-data");
  });
});
