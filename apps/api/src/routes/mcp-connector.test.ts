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
import { EARLIER_ACCOUNTS_LIMITED_FROM, LIMIT_LIVE_AT, LIMIT_START_SENTENCE } from "../lib/free-calls-start.js";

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

  // What the directory reviewed is the list of tools. An optional argument adds no tool and no required field.
  it("the connector's run tool takes an optional dry_run, and still requires only the slug and inputs", async () => {
    const { tools } = await rpcResult(await post("/mcp/connector", { jsonrpc: "2.0", id: 1, method: "tools/list" }));
    const { inputSchema } = tools.find((t: { name: string }) => t.name === "strale_execute");
    expect(inputSchema.properties.dry_run.type).toBe("boolean");
    expect([...inputSchema.required].sort()).toEqual(["inputs", "slug"]);
  });

  // Directory compliance: a tool description says what the tool does. It
  // gives no instructions about model behaviour or other tools and points at
  // no outside source of instructions. The broad /mcp and the npm package
  // keep their fuller agent guidance.
  it("connector descriptions only describe the tool", async () => {
    const { tools } = await rpcResult(await post("/mcp/connector", { jsonrpc: "2.0", id: 1, method: "tools/list" }));
    const texts: Array<[string, string]> = [];
    for (const tool of tools) {
      texts.push([tool.name, tool.description]);
      for (const [param, schema] of Object.entries<any>(tool.inputSchema?.properties ?? {})) {
        if (schema?.description) texts.push([`${tool.name}.${param}`, schema.description]);
      }
    }
    expect(texts.length).toBeGreaterThan(8);
    for (const [where, text] of texts) {
      expect(text, where).not.toMatch(/strale_[a-z]/);
      expect(text, where).not.toMatch(/https?:\/\/|\bGET \/|\/v1\//);
      expect(text, where).not.toMatch(/\b(call|use|check|run) (this|it|strale)|\b(call|use|check|run)\b[^.]*\bfirst\b|\balways (call|use)\b|\bbefore (a|any|executing|calling)\b/i);
      expect(text, where).toMatch(/^[\x20-\x7E\u00A1-\u024F\u2010-\u2015\u2018-\u201F\u2026\u20AC]*$/);
    }
  });
});

// Claude Directory's content check reads ToolAnnotations.title, and the MCP
// SDK does not copy a tool's top-level title into its annotations.
describe("annotations.title on the connector", () => {
  it("every connector tool repeats its title inside its annotations", async () => {
    const { tools } = await rpcResult(await post("/mcp/connector", { jsonrpc: "2.0", id: 1, method: "tools/list" }));
    expect(tools).toHaveLength(8);
    for (const tool of tools) {
      expect(tool.annotations?.title, tool.name).toBeTruthy();
      expect(tool.annotations.title, tool.name).toBe(tool.title);
    }
  });

  it("the broad /mcp keeps its annotations without a title", async () => {
    const { tools } = await rpcResult(await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }));
    for (const tool of tools) expect(tool.annotations?.title, tool.name).toBeUndefined();
  });
});

// The same content rules, applied to what the connector's tools return: no
// result names another tool or tells the model to call one.
describe("connector tool results direct no calls", () => {
  const DIRECTIVE = /strale_[a-z]|\bCall \w|\bUse strale/;
  const text = async (name: string, args: Record<string, unknown> = {}) =>
    (await rpcResult(await post("/mcp/connector", call(name, args)))).content[0].text as string;

  it("search on the typeahead path and the local fallback", async () => {
    expect(await text("strale_search", { query: "check" })).not.toMatch(DIRECTIVE);
    vi.mocked(fetch).mockRejectedValueOnce(new Error("fixture typeahead outage"));
    const fallback = await text("strale_search", { query: "vat" });
    expect(fallback).toContain("vat-validate");
    expect(fallback).not.toMatch(DIRECTIVE);
  });

  it("trust profile not found, by 404 and by a missing entry", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("", { status: 404 }));
    const by404 = await text("strale_trust_profile", { slug: "no-such-tool" });
    expect(by404).toBe("No trust profile found for capability 'no-such-tool'.");
    const byMissing = await text("strale_trust_profile", { slug: "no-such-tool" });
    expect(byMissing).toBe("No trust profile found for capability 'no-such-tool'.");
  });

  it("methodology, getting started and the excluded-tool refusal", async () => {
    const methodology = await text("strale_methodology");
    expect(methodology).toContain("trust profile");
    expect(methodology).toContain("transaction ID");
    const gettingStarted = await text("strale_getting_started");
    expect(gettingStarted).toContain("never exceeds max_price_cents");
    expect(gettingStarted).toMatch(/inputs and price per call/);
    const refusal = await text("strale_execute", { slug: "eth-address-validate", inputs: {} });
    expect(refusal).toContain("not available in this connector");
    const solutionRefusal = await text("strale_execute", { slug: "web3-pre-trade", inputs: {} });
    for (const t of [methodology, gettingStarted, refusal, solutionRefusal]) expect(t).not.toMatch(DIRECTIVE);
  });

  it("the broad /mcp keeps its next-step tips", async () => {
    const result = await rpcResult(await post("/mcp", call("strale_search", { query: "check" })));
    expect(JSON.parse(result.content[0].text).tip).toMatch(/strale_execute/);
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

  it("marks its calls as the connector's, whatever venue the address names", async () => {
    await rpcResult(await post("/mcp/connector?src=mcp-registry", call("strale_execute", { slug: "iban-validate", inputs: { iban: "x" } })));
    await rpcResult(await post("/mcp?src=mcp-registry", call("strale_execute", { slug: "iban-validate", inputs: { iban: "x" } })));
    const runs = fetchCalls.filter((u) => u.includes("/v1/do")).map((u) => new URL(u).searchParams.get("src"));
    expect(runs).toEqual(["claude-connector", "mcp-registry"]);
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
    // The typeahead intentionally omits capability prices. An omitted
    // free flag must be recovered from the catalogue, not treated as paid.
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ total: 1, results: [
      { type: "capability", slug: "iban-validate", name: "IBAN", description: "d", category: "validation", price_cents: null, geography: null },
    ] }));
    // MCP search shows single-tool prices (DEC-20261219-A, extended to every
    // MCP entry point), a free tool's too: an account pays it once its free calls
    // this month are used up (DEC-20261224-A).
    const expectedFree = {
      price_cents: 5, price_formatted: "€0.05", price: "€0.05", is_free_tier: true,
      price_note: expect.stringContaining("Free within a monthly allowance"),
    };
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
    expect(description("strale_search")).toMatch(/price per call as integer EUR cents/);
    expect(description("strale_search")).toMatch(/null does not mean free/);
    expect(description("strale_search")).toContain("free within a monthly allowance: per IP without an");
    expect(description("strale_execute")).toMatch(/costs the (tool's|listed) price and needs max_price_cents/);
  });

  describe.each(["/mcp", "/mcp/connector", "/mcp/eu-vat-check"])("%s on the account limit", (path) => {
    const texts = async () => {
      const init = await rpcResult(await post(path, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fixture", version: "1" } } }));
      const list = await rpcResult(await post(path, { jsonrpc: "2.0", id: 1, method: "tools/list" }));
      if (path === "/mcp/eu-vat-check") return JSON.stringify([init, list]);
      const started = await rpcResult(await post(path, call("strale_getting_started")));
      vi.mocked(fetch).mockRejectedValueOnce(new Error("fixture typeahead outage"));
      const search = JSON.parse((await rpcResult(await post(path, call("strale_search", { query: "iban" })))).content[0].text);
      expect(search.results[0].price_cents).toBe(process.env.STRALE_ACCOUNT_FREE_CALL_LIMIT === "off" ? 0 : 5);
      return JSON.stringify([init, list, started, search]);
    };
    const limit = /per[ -](connected )?account|own monthly allowance|(call|that) (after|costs)|free calls|used up|used its allowance|limit for accounts|limit starts/i;
    const FIRST_START = Date.parse(LIMIT_LIVE_AT);
    const LAST_START = Date.parse(EARLIER_ACCOUNTS_LIMITED_FROM);
    const at = (ms: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(ms); };
    afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
    // Every text in an answer, those inside a tool's JSON answer too.
    const strings = (value: unknown): string[] => {
      if (typeof value === "string") return value.startsWith("{") ? strings(JSON.parse(value)) : [value];
      return value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
    };
    const sentence = path === "/mcp/connector"
      ? LIMIT_START_SENTENCE.replace("with an API key", "with a connected account")
      : LIMIT_START_SENTENCE;

    it("says when it starts until then, wherever it names the allowance, and not after", async () => {
      at(FIRST_START - 1000);
      const before = await texts();
      const naming = strings(JSON.parse(before)).filter((text) => /per (connected )?account|used its allowance|(after it|after that) costs|each call after that/i.test(text));
      expect(naming.length).toBeGreaterThan(0);
      for (const text of naming) expect(text).toContain(sentence);
      at(LAST_START);
      const after = await texts();
      expect(after).toMatch(limit);
      expect(after).not.toMatch(/limit for accounts|limit starts|Until then/i);
    });

    it("names no limit while its switch is off, before the start and after it", async () => {
      vi.stubEnv("STRALE_ACCOUNT_FREE_CALL_LIMIT", "off");
      for (const now of [FIRST_START - 1000, LAST_START]) {
        at(now);
        expect(await texts()).not.toMatch(limit);
      }
    });
  });

  it("getting started lists no crypto tool and offers sign-in, not x402", async () => {
    const text = (await rpcResult(await post("/mcp/connector", call("strale_getting_started")))).content[0].text;
    expect(text).toContain("iban-validate");
    expect(text).not.toContain("eth-address-validate");
    expect(text).not.toMatch(/x402|USDC/i);
    expect(text).toContain("Connect your Strale account");
  });

  it.each(["/mcp", "/mcp/connector"])("%s search shows a paid tool's catalogue price, on the typeahead and local paths", async (path) => {
    const search = async (args: Record<string, unknown>) =>
      JSON.parse((await rpcResult(await post(path, call("strale_search", args)))).content[0].text).results;
    const expectedPaid = { slug: "vat-validate", price_cents: 5, price_formatted: "€0.05", price: "€0.05", is_free_tier: false };
    // The typeahead omits single-tool prices; search fills them from the catalogue.
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ total: 1, results: [
      { type: "capability", slug: "vat-validate", name: "VAT", description: "d", category: "validation", price_cents: null, geography: null },
    ] }));
    expect((await search({ query: "vat" }))[0]).toMatchObject(expectedPaid);
    vi.mocked(fetch).mockRejectedValueOnce(new Error("fixture typeahead outage"));
    expect((await search({ query: "vat" }))[0]).toMatchObject(expectedPaid);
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
