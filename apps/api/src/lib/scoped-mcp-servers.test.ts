import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ENTRY_POINTS } from "strale-mcp/entry-points";
import { SCOPED_MCP_USE_WHEN, scopedMcpServers } from "./scoped-mcp-servers.js";

describe("scoped MCP servers in discovery files", () => {
  it("has a use-when line for every hosted entry point, and none for a server that does not exist", () => {
    expect(Object.keys(SCOPED_MCP_USE_WHEN).sort()).toEqual(ENTRY_POINTS.map((e) => e.id).sort());
    expect(scopedMcpServers("x").map((s) => s.url)).toEqual(ENTRY_POINTS.map((e) => `https://api.strale.io/mcp/${e.id}?src=x`));
  });

  it("never says official (needs_evidence in the claims register)", () => {
    for (const line of Object.values(SCOPED_MCP_USE_WHEN)) expect(line).not.toMatch(/\bofficial\b/i);
  });

  it("matches the registry URL each server.json publishes", () => {
    for (const e of ENTRY_POINTS) {
      const json = JSON.parse(readFileSync(new URL(`../../../../packages/mcp-server/entry-points/${e.id}/server.json`, import.meta.url), "utf8"));
      const remote = new URL(json.remotes[0].url);
      expect(`${remote.origin}${remote.pathname}`).toBe(`https://api.strale.io/mcp/${e.id}`);
    }
  });
});
