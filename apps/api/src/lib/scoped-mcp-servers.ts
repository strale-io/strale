/**
 * The narrow hosted MCP servers (distribution D7), as discovery files list
 * them: api.strale.io/llms.txt and /.well-known/mcp.json.
 *
 * The servers themselves are ENTRY_POINTS in strale-mcp/entry-points; this
 * adds the one line a reader needs to pick one. Wording follows each
 * server.json description, with "public registries" for the company
 * registers ("official registers" is needs_evidence in
 * docs/company/claims.yaml). scoped-mcp-servers.test.ts fails if an entry
 * point has no line here.
 */
import { ENTRY_POINTS } from "strale-mcp/entry-points";

export const SCOPED_MCP_USE_WHEN: Record<string, string> = {
  "company-check":
    "Use when you need company records by country from public registries, with LEI, VAT and sanctions name screening.",
  "eu-vat-check":
    "Use when you need to check EU VAT numbers, VAT rates, EORI numbers or IBANs.",
  "web-reader":
    "Use when you need a public web page as Markdown or text, or its links, metadata or requested fields.",
};

export interface ScopedMcpServer {
  id: string;
  title: string;
  url: string;
  use_when: string;
}

/** One row per entry point that has a use-when line, with `src` on the URL. */
export function scopedMcpServers(src: string): ScopedMcpServer[] {
  return ENTRY_POINTS.filter((e) => SCOPED_MCP_USE_WHEN[e.id]).map((e) => ({
    id: e.id,
    title: e.title,
    url: `https://api.strale.io/mcp/${e.id}?src=${encodeURIComponent(src)}`,
    use_when: SCOPED_MCP_USE_WHEN[e.id],
  }));
}
