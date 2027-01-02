// /llms.txt, /.well-known/agent.json and /.well-known/mcp.json (SWITCH-OVER-READINESS item 6),
// checked as the strings the endpoints send. The built files are checked again in
// test-built/machine-readable.test.ts. Run: npm test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { API_PATHS, NARROW_MCP_SERVERS, allMachineReadableText, mcpInstallLinks, narrowMcpUrl, renderAgentCard, renderLlmsTxt, renderMcpCard } from "../src/lib/machine-readable.ts";
import { L1, SENTENCE } from "../src/content/positioning.ts";

const repo = resolve(import.meta.dirname, "../../..");
const SITE = "https://example.test";
const files = allMachineReadableText(SITE);

/** The keys of the files these replace (strale-frontend public/.well-known/agent.json and mcp.json). */
const OLD_AGENT_KEYS = ["name", "description", "url", "version", "capabilities", "authentication", "links"];
const OLD_AGENT_LINKS = ["canonical_agent_card", "mcp_server", "documentation", "pricing", "signup"];
const OLD_MCP_KEYS = ["name", "description", "url", "transport", "authentication", "documentation", "pricing"];

test("both cards are valid JSON with every key of the old schema", () => {
  const agent = JSON.parse(files[1].text);
  const mcp = JSON.parse(files[2].text);
  for (const k of OLD_AGENT_KEYS) assert.ok(k in agent, `agent.json lacks ${k}`);
  for (const k of OLD_AGENT_LINKS) assert.ok(k in agent.links, `agent.json links lacks ${k}`);
  assert.deepEqual(Object.keys(agent.capabilities).sort(), ["pushNotifications", "streaming"]);
  assert.deepEqual(agent.authentication.schemes, ["bearer"]);
  assert.ok("$schema" in agent === false, "the old $schema URL returns 404");
  assert.ok(typeof agent.authentication.description === "string");
  for (const k of OLD_MCP_KEYS) assert.ok(k in mcp, `mcp.json lacks ${k}`);
  assert.equal(mcp.transport, "streamable-http");
  assert.equal(mcp.authentication.type, "bearer");
  assert.equal(mcp.url, "https://api.strale.io/mcp");
  assert.equal(agent.links.mcp_server, mcp.url);
});

test("each file leads with the L1 line and carries the positioning sentence", () => {
  assert.ok(renderLlmsTxt(SITE).startsWith(`# Strale\n\n> ${L1.headline}\n\n${SENTENCE}\n`));
  for (const card of [renderAgentCard(SITE), renderMcpCard(SITE)]) {
    assert.ok(String(card.description).startsWith(`${L1.headline} ${SENTENCE}`));
  }
});

test("no retired trust framing, no universal x402 claim, no typed count", () => {
  for (const f of files) {
    assert.doesNotMatch(f.text, /trust layer|independently tested|\bSQS\b|quality[- ]scored|verified (data|capabilities)/i, `${f.file}: retired framing`);
    assert.doesNotMatch(f.text, /(?<!not )\b(all|any|every) (the )?(tools?|capabilities)\b/i, `${f.file}: universal claim`);
    assert.doesNotMatch(f.text, /\b\d{2,}\+?\s/, `${f.file}: a typed number`);
    assert.doesNotMatch(f.text, /[€$]\s?\d/, `${f.file}: a typed price`);
  }
  // x402 is always scoped to eligible tools.
  const llms = files[0].text;
  assert.match(llms, /eligible tools/);
  const payLine = llms.split("\n").find((l) => l.startsWith("- x402:")) ?? "";
  assert.match(payLine, /eligible/, "the Pay x402 line must scope x402 to eligible tools");
});

test("the free no-key allowance points to platform facts, with no typed count", () => {
  const free = renderLlmsTxt(SITE).split("\n").find((l) => l.startsWith("- Free, no key:")) ?? "";
  assert.match(free, /GET https:\/\/api\.strale\.io\/v1\/platform\/facts/);
  assert.match(free, /free_tier_slugs/);
  assert.doesNotMatch(free.replace("/v1/", "/"), /\d/, "no typed count or limit");
  assert.match(String((renderMcpCard(SITE).authentication as { description: string }).description), /free tools.*v1\/platform\/facts/);
});

test("the host comes from the site config: it changes with it, and no literal site host is in the source", () => {
  const other = allMachineReadableText("https://preview.pages.test/");
  for (const [i, f] of files.entries()) {
    assert.match(f.text, /https:\/\/example\.test\/(docs|tools|signup|pricing)/, f.file);
    assert.doesNotMatch(f.text, /strale\.dev/, f.file);
    assert.doesNotMatch(f.text.replace(/api\.strale\.io/g, ""), /strale\.io/, f.file);
    assert.doesNotMatch(other[i].text, /example\.test/, f.file);
    assert.match(other[i].text, /https:\/\/preview\.pages\.test\/docs/, f.file);
    assert.doesNotMatch(other[i].text, /preview\.pages\.test\/\//, `${f.file}: doubled slash`);
  }
  for (const p of ["src/lib/machine-readable.ts", "src/pages/llms.txt.ts", "src/pages/.well-known/agent.json.ts", "src/pages/.well-known/mcp.json.ts"]) {
    const src = readFileSync(resolve(import.meta.dirname, "..", p), "utf8");
    assert.doesNotMatch(src.replace(/api\.strale\.io/g, ""), /strale\.(dev|io)/, p);
  }
});

// Where each linked API path is served. A path that is not here, or whose route is gone, fails.
const ROUTES: Record<keyof typeof API_PATHS, [publicPath: string, file: string, needle: string]> = {
  llms: ["/llms.txt", "routes/llms-txt.ts", 'llmsTxtRoute.get("/llms.txt"'],
  llmsFull: ["/llms-full.txt", "routes/llms-txt.ts", 'llmsTxtRoute.get("/llms-full.txt"'],
  skill: ["/SKILL.md", "routes/skill.ts", 'for (const path of ["/SKILL.md"'],
  x402Catalog: ["/x402/catalog", "routes/x402-gateway-v2.ts", 'x402GatewayV2.get("/catalog"'],
  x402Discovery: ["/.well-known/x402.json", "app.ts", 'app.get("/.well-known/x402.json"'],
  facts: ["/v1/platform/facts", "app.ts", 'app.route("/v1/platform/facts"'],
  openapi: ["/openapi.json", "app.ts", 'app.get("/openapi.json"'],
  mcp: ["/mcp", "app.ts", 'app.route("/mcp"'],
  agentCard: ["/.well-known/agent-card.json", "app.ts", 'app.route("/.well-known/agent-card.json"'],
  a2a: ["/a2a", "app.ts", 'app.route("/a2a"'],
  do: ["/v1/do", "routes/do.ts", 'doRoute.post(\n  "/do"'],
};

test("every API path the files link to is a route in apps/api", () => {
  assert.deepEqual(Object.keys(ROUTES).sort(), Object.keys(API_PATHS).sort());
  for (const [k, [publicPath, file, needle]] of Object.entries(ROUTES)) {
    assert.equal(API_PATHS[k as keyof typeof API_PATHS], publicPath, `${k}: linked path differs from the route`);
    const src = readFileSync(resolve(repo, "apps/api/src", file), "utf8");
    assert.ok(src.includes(needle), `${k} (${API_PATHS[k as keyof typeof API_PATHS]}): ${needle} not found in ${file}`);
  }
  // And the files link only to paths in the table.
  const linked = files.flatMap((f) => [...f.text.matchAll(/https:\/\/api\.strale\.io(\/[^\s"),]*)/g)].map((m) => m[1].replace(/\.$/, "")));
  const known = new Set([...(Object.values(API_PATHS) as string[]), ...NARROW_MCP_SERVERS.map((m) => narrowMcpUrl(m.id).replace("https://api.strale.io", ""))]);
  for (const p of linked) assert.ok(known.has(p), `${p} is linked but not in API_PATHS`);
});

test("the narrow MCP servers are the API's own list, in its order, with its use-when lines", () => {
  const entry = readFileSync(resolve(repo, "packages/mcp-server/src/entry-points.ts"), "utf8");
  const served = [...entry.matchAll(/id: "([a-z0-9-]+)",\s*src: "[^"]+",\s*serverName: "[^"]+",\s*title: "([^"]+)"/g)].map((m) => ({ id: m[1], title: m[2] }));
  assert.ok(served.length > 0, "no entry points found in packages/mcp-server/src/entry-points.ts");
  assert.deepEqual(NARROW_MCP_SERVERS.map(({ id, title }) => ({ id, title })), served);
  const lines = readFileSync(resolve(repo, "apps/api/src/lib/scoped-mcp-servers.ts"), "utf8");
  const useWhen = Object.fromEntries([...lines.matchAll(/"([a-z0-9-]+)":\s*"(Use when[^"]+)"/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(Object.fromEntries(NARROW_MCP_SERVERS.map((m) => [m.id, m.useWhen])), useWhen);
  const mcp = readFileSync(resolve(repo, "apps/api/src/routes/mcp.ts"), "utf8");
  assert.match(mcp, /findEntryPoint\(/, "routes/mcp.ts no longer serves the entry points");
  const llms = renderLlmsTxt(SITE);
  for (const m of NARROW_MCP_SERVERS) assert.ok(llms.includes(`- [${m.title}](https://api.strale.io/mcp/${m.id}?src=website): ${m.useWhen}`), m.id);
});

/** What an app reads out of its install link: the server's name and address, and nothing else. */
function installTarget(href: string): { name: unknown; url: unknown; rest: object } {
  const fromBase64 = (v: string | null) => JSON.parse(Buffer.from(v ?? "", "base64").toString("utf8")) as Record<string, unknown>;
  const u = new URL(href);
  if (u.hostname === "vscode.dev") return installTarget(u.searchParams.get("url")!);
  if (u.protocol === "vscode:") {
    assert.equal(u.pathname, "mcp/install");
    const { name, url, type, ...rest } = JSON.parse(decodeURIComponent(u.search.slice(1))) as Record<string, unknown>;
    assert.equal(type, "http");
    return { name, url, rest };
  }
  if (u.hostname === "replit.com") {
    assert.equal(u.pathname, "/integrations");
    const { displayName, baseUrl, ...rest } = fromBase64(u.searchParams.get("mcp"));
    return { name: displayName, url: baseUrl, rest };
  }
  assert.ok(["cursor://anysphere.cursor-deeplink/mcp/install", "https://cursor.com/install-mcp"].includes(href.split("?")[0]), href);
  const { url, ...rest } = fromBase64(u.searchParams.get("config"));
  return { name: u.searchParams.get("name"), url, rest };
}

test("each install link adds the hosted server, without a key, and says which app it came from", () => {
  assert.deepEqual(mcpInstallLinks().map((l) => [l.client, installTarget(l.href)]), [
    ["VS Code", { name: "strale", url: "https://api.strale.io/mcp?src=vscode", rest: {} }],
    ["Cursor", { name: "strale", url: "https://api.strale.io/mcp?src=cursor", rest: {} }],
    ["Replit", { name: "Strale", url: "https://api.strale.io/mcp?src=replit", rest: {} }],
  ]);
  const printed = readFileSync(resolve(repo, "apps/api/src/lib/discovery-source.ts"), "utf8").split("PUBLISHED_SOURCE_TAGS = [")[1].split("]")[0];
  for (const src of ["vscode", "cursor", "replit"]) assert.ok(printed.includes(`"${src}"`), `${src}: reports would print it as "other tag"`);
});

test("the package README's install links add the same server", () => {
  const readme = readFileSync(resolve(repo, "packages/mcp-server/README.md"), "utf8");
  const links = Object.fromEntries([...readme.matchAll(/\[Add to ([^\]]+)\]\(([^)]+)\)/g)].map((m) => [m[1], installTarget(m[2])]));
  assert.deepEqual(links, {
    // vscode.dev, the page that opens VS Code from a README, answers 403 when the address has a query (2027-01-02).
    "VS Code": { name: "strale", url: "https://api.strale.io/mcp", rest: {} },
    Cursor: { name: "strale", url: "https://api.strale.io/mcp?src=cursor", rest: {} },
    Replit: { name: "Strale", url: "https://api.strale.io/mcp?src=replit", rest: {} },
  });
});
