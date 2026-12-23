/**
 * MCP tools for paid recurring monitors, on the hosted broad /mcp server only.
 *
 * They live here and not in packages/mcp-server because the published npm
 * package cannot know whether monitors are launched. routes/mcp.ts registers
 * them only when STRALE_MONITORS_ENABLED is "true".
 *
 * A monitor spends money on its own after the call that creates it, so every
 * tool's description states what a run costs and that the monthly cap bounds
 * it (DEC-20261219-A shows prices for the same reason). Prices are the live
 * catalogue's, never written here. The tools forward to /v1/monitors, whose
 * rules (validation, scoped keys, the dry run) are the only ones.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { STRALE_CLIENT_ID, toolError, type McpFunnelEvent, type ToolResult } from "strale-mcp/tools";
import { MAX_FETCHED_API_RESPONSE_BYTES, readJsonWithLimit } from "../resource-limits.js";
import { MAX_INTERVAL_SECONDS, MAX_MONTHLY_CAP_CENTS, MIN_INTERVAL_SECONDS, monitorableSlugs } from "./config.js";

/** An /v1/monitors request makes at most a dry run, so it answers well inside this. */
const REQUEST_TIMEOUT_MS = 30_000;

export interface MonitorToolOptions {
  baseUrl: string;
  apiKey: string;
  onFunnelEvent?: (event: McpFunnelEvent) => void;
}

interface PricedTool { slug: string; price_cents: number; is_free_tier?: boolean }

const eur = (cents: number) => `€${(cents / 100).toFixed(2)}`;

/** The monitorable tools the catalogue lists right now, with their price. */
export function monitorablePrices(capabilities: readonly PricedTool[]): PricedTool[] {
  const slugs = new Set(monitorableSlugs());
  return capabilities
    .filter((c) => slugs.has(c.slug) && !c.is_free_tier && c.price_cents > 0)
    .sort((a, b) => a.slug.localeCompare(b.slug));
}

/** What a monitor costs. Every tool's description ends with this. */
export function billingText(prices: readonly PricedTool[]): string {
  return (
    `Each run is charged to the wallet at the tool's price: ${prices.map((p) => `${p.slug} ${eur(p.price_cents)}`).join(", ")}. ` +
    `Every monitor has a monthly cap (monthly_cap_cents, at most ${eur(MAX_MONTHLY_CAP_CENTS)}): the most it can be charged in one calendar month (UTC). ` +
    "A run that would pass the cap is skipped and the monitor pauses. Failed and skipped runs are not charged."
  );
}

/**
 * Forwards to /v1/monitors. No client address is passed on: /mcp has already
 * applied its per-IP limit, and the monitor routes are limited per key.
 */
async function request(
  opts: MonitorToolOptions,
  tool: string,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: Record<string, unknown>,
): Promise<ToolResult> {
  const reject = (type: McpFunnelEvent["type"], detail?: string) => {
    try {
      opts.onFunnelEvent?.({ type, tool, ...(detail ? { detail } : {}) });
    } catch {
      // Telemetry must never break the call it observes.
    }
  };
  if (!opts.apiKey) {
    reject("auth_rejected");
    return toolError(
      "Monitors need an API key with a funded wallet. Reconnect with Authorization: Bearer sk_live_YOUR_KEY; https://strale.io/signup issues a key.",
    );
  }
  const res = await fetch(`${opts.baseUrl}${path}`, {
    method,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${opts.apiKey}`,
      "X-Strale-Client": STRALE_CLIENT_ID,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const data = await readJsonWithLimit<Record<string, unknown> | null>(res, MAX_FETCHED_API_RESPONSE_BYTES, "response", "a monitor answer that is");
  if (res.ok) return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };

  const code = typeof data?.error_code === "string" ? data.error_code : `http_${res.status}`;
  if (res.status === 401) reject("auth_rejected", code);
  if (res.status === 429) reject("rate_limited", code);
  const message = typeof data?.message === "string" ? data.message : "The request was refused.";
  return toolError(`Error (${code}): ${message}${data?.details ? `\nDetails: ${JSON.stringify(data.details)}` : ""}`);
}

/**
 * Registers the three tools. Registers none when the catalogue lists no
 * priced monitorable tool (it is empty while a load is failing): without
 * prices the descriptions could not say what a monitor costs.
 */
export function registerMonitorTools(server: McpServer, capabilities: readonly PricedTool[], opts: MonitorToolOptions): boolean {
  const prices = monitorablePrices(capabilities);
  if (!prices.length) return false;
  const billing = billingText(prices);

  server.registerTool(
    "strale_monitor_create",
    {
      title: "Create a paid monitor",
      description:
        "Start a paid recurring check: one tool, one input, on an interval, until it is deleted. Confirm the price, the interval and the monthly cap with the user first, because runs are charged without another call. " +
        `The first run is due at once. ${billing}`,
      inputSchema: {
        capability_slug: z.enum(prices.map((p) => p.slug) as [string, ...string[]]).describe("The tool to run."),
        inputs: z.record(z.unknown()).describe("The tool's input, the same on every run, e.g. {\"url\": \"https://example.com\"}."),
        interval_seconds: z.number().int().min(MIN_INTERVAL_SECONDS).max(MAX_INTERVAL_SECONDS)
          .describe("Seconds between runs: 3600 is hourly, 86400 daily. whois-lookup needs at least 86400."),
        monthly_cap_cents: z.number().int().min(1).max(MAX_MONTHLY_CAP_CENTS)
          .describe("The most this monitor may be charged in one calendar month (UTC), in EUR cents. At least the price of one run."),
        webhook_url: z.string().optional().describe("HTTPS URL told when a watched value changes or the monitor pauses."),
        name: z.string().max(120).optional().describe("A label for your own use."),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async (args) => request(opts, "strale_monitor_create", "POST", "/v1/monitors", args),
  );

  server.registerTool(
    "strale_monitor_list",
    {
      title: "List your monitors",
      description: `List this account's paid monitors with their price per run, monthly cap, status and next run. Listing is free. ${billing}`,
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => request(opts, "strale_monitor_list", "GET", "/v1/monitors"),
  );

  server.registerTool(
    "strale_monitor_delete",
    {
      title: "Delete a monitor",
      description: `Stop a paid monitor for good and clear its input and name. Deleting is free; a run already started still finishes and is charged if it completes. ${billing}`,
      inputSchema: { monitor_id: z.string().uuid().describe("The monitor's id, from strale_monitor_list.") },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ monitor_id }) => request(opts, "strale_monitor_delete", "DELETE", `/v1/monitors/${monitor_id}`),
  );
  return true;
}
