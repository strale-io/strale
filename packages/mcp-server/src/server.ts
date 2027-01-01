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
import { createLostAnswers } from "./lost-answers.js";
import { fetchCapabilities, fetchSolutions, maxPriceChosen, operatorMaxPrice, registerStraleTools, STRALE_MCP_INSTRUCTIONS } from "./tools.js";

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

  // Fetch capabilities and solutions
  let capabilities: Awaited<ReturnType<typeof fetchCapabilities>> = [];
  let solutions: Awaited<ReturnType<typeof fetchSolutions>> = [];
  const loadCatalogue = async () => {
    const [caps, sols] = await Promise.all([fetchCapabilities(STRALE_BASE_URL), fetchSolutions(STRALE_BASE_URL)]);
    return { capabilities: caps, solutions: sols };
  };
  try {
    ({ capabilities, solutions } = await loadCatalogue());
    console.error(
      `[strale-mcp] Loaded ${capabilities.length} capabilities, ${solutions.length} solutions from ${STRALE_BASE_URL}`,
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
    maxPriceCents: operatorMaxPrice(process.env.STRALE_MAX_PRICE_CENTS),
    maxPriceSetByUser: maxPriceChosen(process.env.STRALE_MAX_PRICE_CENTS),
    version: PKG_VERSION,
    lostAnswers: createLostAnswers(),
    reloadCatalogue: loadCatalogue,
  });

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
