// The static machine-readable files the site serves: /llms.txt, /.well-known/agent.json and
// /.well-known/mcp.json (SWITCH-OVER-READINESS item 6; SITE-STRUCTURE "Machine-readable surfaces").
//
// They are deliberately short pointers. Everything that changes (the tool list, prices, which tools
// take x402, counts) lives in the API, which stays the authority: api.strale.io/llms.txt,
// /x402/catalog, /.well-known/x402.json, /v1/platform/facts, /openapi.json and the agent and MCP
// cards. So these files type no count and no price, and say "eligible tools" wherever x402 appears.
// The positioning copy is src/content/positioning.ts; the host is the build's site URL, never a literal.
//
// The JSON cards keep the keys of the files they replace (strale-frontend public/.well-known), so a
// consumer that read the old card reads this one.
import { L1, SENTENCE } from "../content/positioning.ts";

/** The API host the files point to. The API's own address, unlike the site's, is not configurable. */
export const API = "https://api.strale.io";

/** Every API path these files link to. test/machine-readable.test.ts checks each is a real route in apps/api. */
export const API_PATHS = {
  llms: "/llms.txt",
  llmsFull: "/llms-full.txt",
  skill: "/SKILL.md",
  x402Catalog: "/x402/catalog",
  x402Discovery: "/.well-known/x402.json",
  facts: "/v1/platform/facts",
  openapi: "/openapi.json",
  mcp: "/mcp",
  agentCard: "/.well-known/agent-card.json",
  a2a: "/a2a",
  do: "/v1/do",
} as const;

/**
 * The narrow hosted MCP servers: one job each, one MCP tool per catalogue tool. The API owns the list
 * (packages/mcp-server/src/entry-points.ts) and the use-when line (apps/api/src/lib/scoped-mcp-servers.ts);
 * test/machine-readable.test.ts fails when this copy differs from either, a retired server included.
 */
export interface NarrowMcpServer { id: string; title: string; useWhen: string }
export const NARROW_MCP_SERVERS: readonly NarrowMcpServer[] = [
  { id: "company-check", title: "Strale Company Check", useWhen: "Use when you need company records by country from public registries, with LEI, VAT and name screening." },
  { id: "eu-vat-check", title: "Strale EU VAT Check", useWhen: "Use when you need to check EU VAT numbers, VAT rates, EORI numbers or IBANs." },
  { id: "web-reader", title: "Strale Web Page Reader", useWhen: "Use when you need a public web page as Markdown or text, or its links, metadata or requested fields." },
];
/** Tagged like the API's own lists (llms-txt, mcp-card), so discovery_hits can tell the site's traffic apart. */
export const narrowMcpUrl = (id: string) => `${API}${API_PATHS.mcp}/${id}?src=website`;

/**
 * One-click links that add the hosted server to an editor. The editor shows the server and asks before it
 * adds it. None of them carries a key, so they start on the free tools. Formats, read 2027-01-02:
 * - VS Code: code.visualstudio.com/api/extension-guides/ai/mcp, `vscode:mcp/install?` and the URL-encoded JSON.
 * - Cursor: docs.grok.com/build/agents-window/mcp/install-links (Cursor's docs moved there),
 *   `config` is the Base64 of the server's own JSON.
 * - Replit: docs.replit.com/build/connect-via-mcp, `mcp` is the Base64 of a name and an address.
 */
export function mcpInstallLinks(): { client: "VS Code" | "Cursor" | "Replit"; href: string }[] {
  const url = (src: string) => `${API}${API_PATHS.mcp}?src=${src}`;
  const base64 = (value: object) => encodeURIComponent(Buffer.from(JSON.stringify(value)).toString("base64"));
  return [
    { client: "VS Code", href: `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: "strale", type: "http", url: url("vscode") }))}` },
    { client: "Cursor", href: `cursor://anysphere.cursor-deeplink/mcp/install?name=strale&config=${base64({ url: url("cursor") })}` },
    { client: "Replit", href: `https://replit.com/integrations?mcp=${base64({ displayName: "Strale", baseUrl: url("replit") })}` },
  ];
}

const base = (site: string) => site.replace(/\/$/, "");
const api = (k: keyof typeof API_PATHS) => API + API_PATHS[k];

export function renderLlmsTxt(site: string): string {
  const s = base(site);
  return `# Strale

> ${L1.headline}

${SENTENCE}

${L1.perCall} ${L1.x402}

This file is a short pointer. The authoritative, current list of tools, prices and counts is served by the API, so read it there.

You can read the pages of this site as Markdown: add .md to the address, as in ${s}/pricing.md. The homepage is ${s}/index.md.

## Read

- [Dynamic llms.txt](${api("llms")}): the API's own, generated from the live catalogue
- [Dynamic llms-full.txt](${api("llmsFull")}): the same, plus the tool slugs grouped by category
- [Agent skill](${api("skill")}): SKILL.md, how an agent finds a tool, calls it and pays
- [Tool catalogue](${s}/tools): each tool's inputs, price and limits
- [Platform facts](${api("facts")}): live counts and settings
- [OpenAPI document](${api("openapi")}): the REST API reference
- [x402 catalog](${api("x402Catalog")}): which tools can be paid per request over x402, with USD prices
- [x402 discovery](${api("x402Discovery")}): machine-readable x402 listing

## Connect

- [MCP endpoint](${api("mcp")}): Streamable HTTP; Authorization: Bearer <API key>
- [REST API](${api("openapi")}): call POST ${api("do")} with a capability_slug, an inputs object and max_price_cents
- [Agent card](${s}/.well-known/agent.json): a pointer card; the canonical A2A card is ${api("agentCard")}
- [MCP server card](${s}/.well-known/mcp.json): how to connect over MCP

## Narrow MCP servers

Streamable HTTP endpoints for one job each, with one MCP tool per catalogue tool and no search step. Your API key works here too, and each tool costs the same. Tools marked free in tools/list need no key.

${NARROW_MCP_SERVERS.map((m) => `- [${m.title}](${narrowMcpUrl(m.id)}): ${m.useWhen}`).join("\n")}

## Pay

- API key: create one at ${s}/signup, top up a prepaid wallet, pay per call.
- Free, no key: some tools run with no key and no payment, within a monthly allowance per IP. Which tools, and the allowance, are in platform facts (GET ${api("facts")}, fields capability_counts.free_tier_slugs and static.free_tier_monthly_limit). With an API key the allowance is per account, and each call after it costs the tool's normal price. Before that limit starts for an account, free_calls in its answers gives the date.
- x402: on eligible tools only, pay per request in USDC on Base with no signup. Not every tool is eligible, so check the x402 catalog (${api("x402Catalog")}) before relying on it.

## Docs

- [Docs](${s}/docs): connect and make a first call
- [MCP](${s}/docs/mcp): set up the MCP connection
- [x402](${s}/docs/x402): pay per request without signup, on eligible tools
- [Pricing](${s}/pricing): how per-call pricing works
- [For platforms](${s}/platforms): offering the tools to your own customers, the tools to leave out, and what applies if you already offered them
`;
}

// A pointer card, not a full A2A AgentCard: it has no skills and no $schema (the old file's schema
// URL returns 404). The canonical A2A card, with the skills, is links.canonical_agent_card.
export function renderAgentCard(site: string): Record<string, unknown> {
  const s = base(site);
  return {
    name: "Strale",
    description: `${L1.headline} ${SENTENCE} Live counts at ${api("facts")}.`,
    url: api("a2a"),
    version: "1.0.0",
    capabilities: { streaming: false, pushNotifications: false },
    authentication: {
      schemes: ["bearer"],
      description: `API key (sk_live_...), created at ${s}/signup. On eligible tools an x402 wallet can pay per request instead, with no signup: see ${api("x402Catalog")}.`,
    },
    links: {
      canonical_agent_card: api("agentCard"),
      mcp_server: api("mcp"),
      documentation: `${s}/docs`,
      pricing: `${s}/pricing`,
      signup: `${s}/signup`,
    },
  };
}

export function renderMcpCard(site: string): Record<string, unknown> {
  const s = base(site);
  return {
    name: "strale",
    description: `${L1.headline} ${SENTENCE} Live counts at ${api("facts")}.`,
    url: api("mcp"),
    transport: "streamable-http",
    authentication: {
      type: "bearer",
      description: `API key starting with sk_live_. Create one at ${s}/signup. strale_search works without a key, and so do the free tools, within a monthly allowance per IP; which tools, and the allowance, are in ${api("facts")}.`,
    },
    documentation: `${s}/docs`,
    pricing: `${s}/pricing`,
  };
}

/** The serialised JSON the endpoints send, so the pages and the tests read one function. */
export const json = (card: Record<string, unknown>) => JSON.stringify(card, null, 2) + "\n";

/** Every file's text, for the claims checks (test/machine-readable.test.ts, test-built). */
export function allMachineReadableText(site: string): { file: string; text: string }[] {
  return [
    { file: "llms.txt", text: renderLlmsTxt(site) },
    { file: ".well-known/agent.json", text: json(renderAgentCard(site)) },
    { file: ".well-known/mcp.json", text: json(renderMcpCard(site)) },
  ];
}
