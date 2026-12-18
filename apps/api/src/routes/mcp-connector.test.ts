/**
 * The Claude connector at /mcp/connector (distribution D4), through the real
 * route and the real MCP SDK transport. Catalogue fetches and the REST calls
 * behind the tools are the only seams mocked.
 *
 * What the directory checks, asserted here: every tool has a title and a
 * readOnlyHint or destructiveHint; no crypto tool and no x402 hand-off is
 * offered; a call that needs the user's account is answered with HTTP 401
 * and a WWW-Authenticate challenge, never a 200 tool error.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const mocks = vi.hoisted(() => ({ record: vi.fn() }));

vi.mock("../lib/attribution.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/attribution.js")>()),
  recordDiscoveryHit: mocks.record,
}));

const cap = (slug: string, category: string, is_free_tier: boolean) => ({
  slug, name: slug, description: `${slug} tool`, category, price_cents: 5, is_free_tier,
  input_schema: { type: "object", properties: { q: { type: "string" } } }, output_schema: null,
});
const CATALOG = [
  cap("vat-validate", "validation", false),
  cap("iban-validate", "validation", true),
  cap("eth-address-validate", "validation", true),
  cap("wallet-risk-score", "web3", false),
];
const SOLUTIONS = [
  { slug: "kyb-essentials-se", name: "KYB SE", description: "Bundle", category: "compliance", price_cents: 150, geography: "se", step_count: 3, capabilities: [] },
  { slug: "web3-pre-trade", name: "Pre-trade", description: "Bundle", category: "web3", price_cents: 50, geography: null, step_count: 3, capabilities: [] },
  { slug: "crypto-counterparty-kyb", name: "Crypto KYB", description: "Bundle", category: "compliance-verification", price_cents: 150, geography: null, step_count: 4, capabilities: [] },
];

vi.mock("strale-mcp/tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("strale-mcp/tools")>()),
  fetchCapabilities: vi.fn(async () => CATALOG),
  fetchSolutions: vi.fn(async () => SOLUTIONS),
  fetchTrustBatch: vi.fn(async () => new Map()),
  fetchSolutionTrust: vi.fn(async () => new Map()),
}));

import { connectorProtectedCall, mcpRoute } from "./mcp.js";

const fetchCalls: string[] = [];
const fetchAuth: Array<string | null> = [];
beforeEach(() => {
  vi.clearAllMocks();
  fetchCalls.length = 0;
  fetchAuth.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    fetchCalls.push(String(url));
    fetchAuth.push(new Headers(init?.headers).get("Authorization"));
    if (String(url).includes("/v1/suggest/typeahead")) {
      return new Response(JSON.stringify({
        total: 2,
        results: [
          { type: "capability", slug: "vat-validate", name: "VAT", description: "d", category: "validation", price_cents: 2, geography: null },
          { type: "capability", slug: "wallet-risk-score", name: "Wallet", description: "d", category: "web3", price_cents: 5, geography: null },
        ],
      }));
    }
    if (String(url).includes("/v1/platform/facts")) {
      return new Response(JSON.stringify({ capability_counts: { active_visible: 300, free_tier_slugs: ["iban-validate", "eth-address-validate"] }, solution_count_active: 100 }));
    }
    return new Response(JSON.stringify({ result: { output: { valid: true }, transaction_id: "t1" } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const post = (path: string, body: unknown, auth?: string) =>
  new Hono().route("/mcp", mcpRoute).request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: JSON.stringify(body),
  });

async function rpcResult(res: Response): Promise<any> {
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(line ? line.slice(5) : text).result;
}

const call = (name: string, args: Record<string, unknown> = {}) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });

describe("tool annotations the directory requires", () => {
  it.each(["/mcp", "/mcp/connector"])("every tool on %s has a title and a read-only or destructive hint", async (path) => {
    const { tools } = await rpcResult(await post(path, { jsonrpc: "2.0", id: 1, method: "tools/list" }));
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      expect(tool.name.length, tool.name).toBeLessThanOrEqual(64);
      expect(tool.title, tool.name).toBeTruthy();
      expect(typeof tool.annotations?.readOnlyHint === "boolean" || typeof tool.annotations?.destructiveHint === "boolean", tool.name).toBe(true);
      expect(tool.annotations.readOnlyHint && tool.annotations.destructiveHint, tool.name).toBeFalsy();
    }
  });

  it("the connector leaves out the on-chain tool and mentions no x402 or USDC", async () => {
    const { tools } = await rpcResult(await post("/mcp/connector", { jsonrpc: "2.0", id: 1, method: "tools/list" }));
    const names = tools.map((t: { name: string }) => t.name);
    expect(names).not.toContain("strale_web3_assurance");
    expect(names).toHaveLength(8);
    expect(JSON.stringify(tools)).not.toMatch(/x402|USDC/i);
  });

  it("serialized /mcp/connector tools/list sets annotations.title on all 8 tools and avoids model-directed or cross-tool instructions", async () => {
    const res = await post("/mcp/connector", { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(res.status).toBe(200);
    expect(fetchCalls).toEqual([]); // strictly no-spend / zero outbound calls

    const { tools } = await rpcResult(res);
    const expectedTitles: Record<string, string> = {
      strale_ping: "Check connection",
      strale_getting_started: "Get started with Strale",
      strale_execute: "Run a Strale tool",
      strale_search: "Search tools and bundles",
      strale_balance: "Read wallet balance",
      strale_methodology: "Read testing and source notes",
      strale_trust_profile: "Read current test and availability signals",
      strale_transaction: "Read a transaction record",
    };
    const allToolNames = Object.keys(expectedTitles);
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual([...allToolNames].sort());

    const readOnlyCount = tools.filter((t: any) => t.annotations?.readOnlyHint === true).length;
    const writeCount = tools.filter((t: any) => t.annotations?.readOnlyHint === false && t.annotations?.destructiveHint === true).length;
    expect(readOnlyCount).toBe(7);
    expect(writeCount).toBe(1);

    const modelDirectedPattern = /\b(call this|call strale_|use this|use it|use the catalogue|check strale_|start here|always |never )\b/i;
    for (const tool of tools) {
      expect(tool.annotations?.title, `${tool.name} annotations.title`).toBe(expectedTitles[tool.name]);
      expect(tool.title, `${tool.name} top-level title`).toBe(expectedTitles[tool.name]);
      expect(tool.description, `${tool.name} description`).not.toMatch(modelDirectedPattern);
      for (const otherName of allToolNames) {
        expect(tool.description, `${tool.name} mentions ${otherName}`).not.toContain(otherName);
      }

      const props = (tool.inputSchema?.properties ?? {}) as Record<string, { description?: string }>;
      for (const [paramName, paramDef] of Object.entries(props)) {
        const desc = paramDef.description ?? "";
        expect(desc, `${tool.name}.${paramName}`).not.toMatch(modelDirectedPattern);
        for (const otherName of allToolNames) {
          expect(desc, `${tool.name}.${paramName} mentions ${otherName}`).not.toContain(otherName);
        }
      }
    }

    const executeTool = tools.find((t: { name: string }) => t.name === "strale_execute");
    expect(executeTool.description).toMatch(/debit a prepaid EUR wallet/i);
    expect(executeTool.description).toMatch(/null capability price in discovery does not mean free/i);
    expect(executeTool.description).toContain("max_price_cents");
    expect(Object.keys(executeTool.inputSchema.properties).sort()).toEqual(["inputs", "max_price_cents", "slug"]);
    expect(executeTool.inputSchema.required.sort()).toEqual(["inputs", "slug"]);

    const searchTool = tools.find((t: { name: string }) => t.name === "strale_search");
    expect(searchTool.inputSchema.properties.category.description).not.toMatch(/\bweb3\b/i);
  });

  it("preserves non-Claude /mcp tools/list shape unchanged", async () => {
    const { tools } = await rpcResult(await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }));
    expect(tools).toHaveLength(9);
    const executeTool = tools.find((t: { name: string }) => t.name === "strale_execute");
    expect(executeTool.annotations.title).toBeUndefined();
    expect(executeTool.description).toContain("Call strale_search first");
    const searchTool = tools.find((t: { name: string }) => t.name === "strale_search");
    expect(searchTool.inputSchema.properties.category.description).toContain("web3");
  });
});

describe("lazy authentication on /mcp/connector", () => {
  it.each([
    ["a paid tool", call("strale_execute", { slug: "vat-validate", inputs: {} })],
    ["a bundle", call("strale_execute", { slug: "kyb-essentials-se", inputs: {} })],
    ["the balance", call("strale_balance")],
  ])("answers %s without a token with 401 and a challenge, before running it", async (_label, body) => {
    const res = await post("/mcp/connector", body);
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe(
      'Bearer resource_metadata="https://api.strale.io/.well-known/oauth-protected-resource/mcp/connector", scope="strale:tools"',
    );
    expect(fetchCalls.some((u) => u.includes("/v1/do"))).toBe(false);
    expect(mocks.record.mock.calls.some(([endpoint]) => String(endpoint).startsWith("/mcp/connector:reject:auth_challenge:"))).toBe(true);
  });

  it("runs a free tool without a token", async () => {
    const res = await post("/mcp/connector", call("strale_execute", { slug: "iban-validate", inputs: { iban: "x" } }));
    expect(res.status).toBe(200);
    const result = await rpcResult(res);
    expect(result.content[0].text).toContain("valid");
    expect(result.content[0].text).not.toContain("next_steps");
    expect(fetchCalls.some((u) => u.includes("/v1/do"))).toBe(true);
  });

  it("refuses a crypto tool by name or category without calling it", async () => {
    for (const slug of ["eth-address-validate", "wallet-risk-score", "web3-pre-trade", "crypto-counterparty-kyb"]) {
      fetchCalls.length = 0;
      const res = await post("/mcp/connector", call("strale_execute", { slug, inputs: {} }));
      expect(res.status).toBe(200);
      expect((await rpcResult(res)).content[0].text).toContain("not available in this connector");
      expect(fetchCalls.some((u) => u.includes("/v1/do"))).toBe(false);
    }
  });

  it("refuses a malformed bearer with invalid_token", async () => {
    const res = await post("/mcp/connector", call("strale_ping"), "nonsense");
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');
  });

  it("the broad /mcp keeps its x402 hand-off and never answers 401", async () => {
    const res = await post("/mcp", call("strale_execute", { slug: "vat-validate", inputs: {} }));
    expect(res.status).toBe(200);
    expect((await rpcResult(res)).content[0].text).toContain("/x402/v2/vat-validate");
  });
});

// A directory config that ships `Authorization: Bearer ${STRALE_API_KEY}` to a
// user with no key must behave exactly as if no header were sent.
describe("an unexpanded placeholder bearer reads as no token", () => {
  const PLACEHOLDERS = ["${STRALE_API_KEY}", "<your-key>", "YOUR_API_KEY"];

  it.each(PLACEHOLDERS)("runs a free tool anonymously with %j, forwarding no Authorization", async (placeholder) => {
    const res = await post("/mcp/connector", call("strale_execute", { slug: "iban-validate", inputs: { iban: "x" } }), placeholder);
    expect(res.status).toBe(200);
    expect((await rpcResult(res)).content[0].text).toContain("valid");
    const doIdx = fetchCalls.findIndex((u) => u.includes("/v1/do"));
    expect(doIdx).toBeGreaterThanOrEqual(0);
    expect(fetchAuth[doIdx]).toBeNull();
  });

  it.each(PLACEHOLDERS)("answers a paid tool with %j with the no-token challenge, not invalid_token", async (placeholder) => {
    const res = await post("/mcp/connector", call("strale_execute", { slug: "vat-validate", inputs: {} }), placeholder);
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe(
      'Bearer resource_metadata="https://api.strale.io/.well-known/oauth-protected-resource/mcp/connector", scope="strale:tools"',
    );
  });

  it("keeps the broad /mcp x402 hand-off for a paid tool with a placeholder", async () => {
    const res = await post("/mcp", call("strale_execute", { slug: "vat-validate", inputs: {} }), "${STRALE_API_KEY}");
    expect(res.status).toBe(200);
    expect((await rpcResult(res)).content[0].text).toContain("/x402/v2/vat-validate");
  });
});

describe("connector-mode tool results", () => {
  it.each(["/mcp", "/mcp/connector"])("%s keeps pricing and free eligibility consistent through the transport", async (path) => {
    const search = async (args: Record<string, unknown>) => {
      const result = await rpcResult(await post(path, call("strale_search", args)));
      return JSON.parse(result.content[0].text).results;
    };
    // The discovery API intentionally omits capability prices. An omitted
    // free flag must be recovered from the catalogue, not treated as paid.
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ total: 1, results: [
      { type: "capability", slug: "iban-validate", name: "IBAN", description: "d", category: "validation", price_cents: null, geography: null },
    ] }));
    const expectedFree = { price_cents: null, price_formatted: null, price: null, is_free_tier: true };
    expect((await search({ query: "iban" }))[0]).toMatchObject(expectedFree);
    expect((await search({ query: "iban", category: "validation" }))[0]).toMatchObject(expectedFree);
    vi.mocked(fetch).mockRejectedValueOnce(new Error("fixture typeahead outage"));
    expect((await search({ query: "iban" }))[0]).toMatchObject(expectedFree);

    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ total: 1, results: [
      { ...SOLUTIONS[0], type: "solution" },
    ] }));
    const expectedBundle = { price_cents: 150, price_formatted: "€1.50", price: "€1.50" };
    expect((await search({ query: "kyb" }))[0]).toMatchObject(expectedBundle);
    expect((await search({ query: "kyb", category: "compliance" })).find((r: { slug: string }) => r.slug === "kyb-essentials-se")).toMatchObject(expectedBundle);
  });

  it.each(["/mcp", "/mcp/connector"])("%s exposes the redaction and pricing limits in tool discovery", async (path) => {
    const { tools } = await rpcResult(await post(path, { jsonrpc: "2.0", id: 1, method: "tools/list" }));
    const description = (name: string) => tools.find((t: { name: string }) => t.name === name).description;
    expect(description("strale_transaction")).toMatch(/Without authentication.*redacted metadata/);
    expect(description("strale_transaction")).toMatch(/Authenticated callers.*their own/);
    expect(description("strale_search")).toMatch(/null does not mean free/);
    expect(description("strale_search")).toContain("monthly per-IP allowance");
  });

  it("getting started lists no crypto tool and offers sign-in, not x402", async () => {
    const text = (await rpcResult(await post("/mcp/connector", call("strale_getting_started")))).content[0].text;
    expect(text).toContain("iban-validate");
    expect(text).not.toContain("eth-address-validate");
    expect(text).not.toMatch(/x402|USDC/i);
    expect(text).toContain("Connect your Strale account");
  });

  it("search drops crypto results", async () => {
    const text = (await rpcResult(await post("/mcp/connector", call("strale_search", { query: "check" })))).content[0].text;
    expect(text).toContain("vat-validate");
    expect(text).not.toContain("wallet-risk-score");
    expect(JSON.parse(text).total_matches).toBe(1);
  });
});

describe("connectorProtectedCall", () => {
  const caps = CATALOG;
  it("finds a protected call anywhere in a batch and ignores the rest", () => {
    expect(connectorProtectedCall([{ method: "initialize" }, call("strale_balance")], caps, SOLUTIONS)).toBe("strale_balance");
    expect(connectorProtectedCall({ method: "tools/list" }, caps, SOLUTIONS)).toBeNull();
    expect(connectorProtectedCall(call("strale_execute", { slug: "no-such-tool" }), caps, SOLUTIONS)).toBeNull();
    expect(connectorProtectedCall(call("strale_execute", { slug: 5 }), caps, SOLUTIONS)).toBeNull();
    expect(connectorProtectedCall(call("strale_execute", { slug: "wallet-risk-score" }), caps, SOLUTIONS)).toBeNull();
    expect(connectorProtectedCall(null, caps, SOLUTIONS)).toBeNull();
  });
});
