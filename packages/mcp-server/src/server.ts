#!/usr/bin/env node

/**
 * Strale MCP Server — stdio transport
 *
 * Architecture: Thin Proxy
 * Calls the Strale HTTP API (POST /v1/do) for each tool invocation.
 * Tool registration logic is shared with the HTTP transport via tools.ts.
 */

import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { fetchCapabilities, fetchSolutions, fetchTrustBatch, fetchSolutionTrust, registerStraleTools, STRALE_MCP_INSTRUCTIONS, type TrustBatchEntry, type SolutionTrustEntry, maxPriceChosen } from "./tools.js";

const PKG_VERSION = (() => {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf-8"));
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

const STRALE_BASE_URL =
  process.env.STRALE_BASE_URL ??
  "https://api.strale.io";
const STRALE_API_KEY = process.env.STRALE_API_KEY ?? "";
const DEFAULT_MAX_PRICE_CENTS = "200";
const MAX_PRICE_CENTS = process.env.STRALE_MAX_PRICE_CENTS?.trim() || DEFAULT_MAX_PRICE_CENTS;

async function main() {
  const server = new McpServer(
    {
      name: "strale",
      version: PKG_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
      instructions: STRALE_MCP_INSTRUCTIONS,
    },
  );

  // Fetch capabilities, solutions, and trust data
  let capabilities: Awaited<ReturnType<typeof fetchCapabilities>> = [];
  let solutions: Awaited<ReturnType<typeof fetchSolutions>> = [];
  let trustData: Map<string, TrustBatchEntry> = new Map();
  let solutionTrustData: Map<string, SolutionTrustEntry> = new Map();
  try {
    [capabilities, solutions] = await Promise.all([
      fetchCapabilities(STRALE_BASE_URL),
      fetchSolutions(STRALE_BASE_URL),
    ]);
    // Fetch trust data after we know the slugs
    [trustData, solutionTrustData] = await Promise.all([
      fetchTrustBatch(STRALE_BASE_URL, capabilities.map((c) => c.slug)),
      fetchSolutionTrust(STRALE_BASE_URL, solutions.map((s) => s.slug)),
    ]);
    console.error(
      `[strale-mcp] Loaded ${capabilities.length} capabilities, ${solutions.length} solutions, ${trustData.size} cap trust, ${solutionTrustData.size} sol trust from ${STRALE_BASE_URL}`,
    );
  } catch (err) {
    console.error(
      `[strale-mcp] Warning: Failed to load catalog: ${err instanceof Error ? err.message : err}`,
    );
    console.error(
      "[strale-mcp] Server will start with meta-tools only. Capability tools unavailable.",
    );
  }

  // Register all tools (shared logic)
  registerStraleTools(server, capabilities, solutions, {
    baseUrl: STRALE_BASE_URL,
    apiKey: STRALE_API_KEY,
    maxPriceCents: parseInt(MAX_PRICE_CENTS, 10),
    maxPriceSetByUser: maxPriceChosen(process.env.STRALE_MAX_PRICE_CENTS, DEFAULT_MAX_PRICE_CENTS),
    version: PKG_VERSION,
  }, trustData, solutionTrustData);

  // Connect via stdio
  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error(
    `[strale-mcp] Server running on stdio (${capabilities.length} capabilities, ${solutions.length} solutions)`,
  );
}

main().catch((err) => {
  console.error("[strale-mcp] Fatal error:", err);
  process.exit(1);
});
