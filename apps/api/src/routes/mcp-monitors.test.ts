/**
 * The monitor tools on the hosted broad /mcp server, through the real route
 * and MCP transport. Only the catalogue, the discovery-hit writer and the
 * forwarded /v1/monitors request are seams.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

vi.mock("../lib/attribution.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/attribution.js")>()),
  recordDiscoveryHit: vi.fn(),
}));

const cap = (slug: string, price_cents: number, is_free_tier = false) => ({
  slug, name: slug, description: `${slug}.`, category: "monitoring", price_cents, is_free_tier,
  input_schema: { type: "object", properties: { url: { type: "string" } } }, output_schema: null,
});
// keyword-rank-batch is monitorable but this catalogue does not list it.
const CATALOG = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("strale-mcp/tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("strale-mcp/tools")>()),
  fetchCapabilities: vi.fn(async () => CATALOG.list),
  fetchSolutions: vi.fn(async () => []),
  fetchTrustBatch: vi.fn(async () => new Map()),
  fetchSolutionTrust: vi.fn(async () => new Map()),
}));
CATALOG.list = [cap("uptime-check", 2), cap("whois-lookup", 13), cap("vat-validate", 2)];

const { mcpRoute } = await import("./mcp.js");
const TOOLS = ["strale_monitor_create", "strale_monitor_delete", "strale_monitor_list"];

afterEach(() => { delete process.env.STRALE_MONITORS_ENABLED; vi.unstubAllGlobals(); });

async function rpc(path: string, method: string, params: unknown, key?: string): Promise<any> {
  const res = await new Hono().route("/mcp", mcpRoute).request(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(line ? line.slice(5) : text).result;
}
type Tool = { name: string; description: string; inputSchema: { properties: Record<string, { enum?: string[] }> } };
async function monitorTools(path: string, key?: string): Promise<Tool[]> {
  const { tools } = await rpc(path, "tools/list", {}, key);
  expect(tools.length).toBeGreaterThan(0);
  return (tools as Tool[]).filter((t) => t.name.includes("monitor")).sort((a, b) => a.name.localeCompare(b.name));
}

describe("monitor tools on /mcp", () => {
  it.each([undefined, "internal:00000000-0000-4000-8000-00000000000a", "false"])("are absent while the switch is %s", async (value) => {
    if (value !== undefined) process.env.STRALE_MONITORS_ENABLED = value;
    expect(await monitorTools("/mcp")).toEqual([]);
  });

  it("state every tool's price per run and the monthly cap once launched", async () => {
    process.env.STRALE_MONITORS_ENABLED = "true";
    const tools = await monitorTools("/mcp");
    expect(tools.map((t) => t.name)).toEqual(TOOLS);
    for (const t of tools) {
      expect(t.description).toContain("uptime-check €0.02, whois-lookup €0.13");
      expect(t.description).toMatch(/monthly cap \(monthly_cap_cents, at most €100\.00\)/);
    }
    // Only what the catalogue lists can be asked for.
    expect(tools[0]!.inputSchema.properties.capability_slug!.enum).toEqual(["uptime-check", "whois-lookup"]);
  });

  it("stay off the Claude connector and the narrow servers", async () => {
    process.env.STRALE_MONITORS_ENABLED = "true";
    for (const path of ["/mcp/connector", "/mcp/eu-vat-check"]) expect(await monitorTools(path)).toEqual([]);
  });

  it("forward to /v1/monitors under the caller's key, and refuse without one", async () => {
    process.env.STRALE_MONITORS_ENABLED = "true";
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ monitor: { id: "m" } }, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const args = { capability_slug: "uptime-check", inputs: { url: "https://example.com" }, interval_seconds: 3600, monthly_cap_cents: 100 };
    const id = "00000000-0000-4000-8000-000000000001";

    const keyless = await rpc("/mcp", "tools/call", { name: "strale_monitor_create", arguments: args });
    expect(keyless.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    for (const [name, a] of [["strale_monitor_create", args], ["strale_monitor_list", {}], ["strale_monitor_delete", { monitor_id: id }]] as const) {
      expect((await rpc("/mcp", "tools/call", { name, arguments: a }, "sk_live_synthetic")).isError).toBeFalsy();
    }
    const sent = fetchMock.mock.calls.map(([url, init]) => [init.method, new URL(url).pathname, (init.headers as Record<string, string>).Authorization]);
    expect(sent).toEqual([
      ["POST", "/v1/monitors", "Bearer sk_live_synthetic"],
      ["GET", "/v1/monitors", "Bearer sk_live_synthetic"],
      ["DELETE", `/v1/monitors/${id}`, "Bearer sk_live_synthetic"],
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))).toEqual(args);
  });

  it("forward no client address: /v1/monitors is limited per key and reads none", async () => {
    process.env.STRALE_MONITORS_ENABLED = "true";
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ monitors: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await new Hono().route("/mcp", mcpRoute).request("/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json", Accept: "application/json, text/event-stream",
        Authorization: "Bearer sk_live_synthetic", "X-Forwarded-For": "203.0.113.7, 198.51.100.9",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "strale_monitor_list", arguments: {} } }),
    });
    await res.text();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect([...new Headers(fetchMock.mock.calls[0]![1].headers).keys()].sort()).toEqual(["accept", "authorization", "x-strale-client"]);
  });

  it("report the API's refusal as an error", async () => {
    process.env.STRALE_MONITORS_ENABLED = "true";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error_code: "not_found", message: "Monitor not found." }, { status: 404 })));
    const res = await rpc("/mcp", "tools/call", { name: "strale_monitor_delete", arguments: { monitor_id: "00000000-0000-4000-8000-000000000001" } }, "sk_live_synthetic");
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("not_found");
  });
});
