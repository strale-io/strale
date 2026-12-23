import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyTool } from "./verify-tool-live.mjs";

const manifest = { slug: "demo-check", name: "Demo Check", price_cents: 5, description: "Checks A & B in one call." };
const row = { slug: "demo-check", price_cents: 5, description: manifest.description };

/** Every surface right, except what `change` replaces. */
function surfaces(change = {}) {
  const calls = [];
  const bodies = {
    "https://api.strale.io/v1/capabilities": JSON.stringify({ capabilities: [row, { slug: "x", price_cents: 10 }, { slug: "y", price_cents: 20 }, { slug: "z", price_cents: 3 }] }),
    "https://api.strale.io/x402/catalog": JSON.stringify({ capabilities: [{ slug: "demo-check", price_usd: 0.054, description: manifest.description }, { slug: "x", price_usd: 0.108 }, { slug: "y", price_usd: 0.216 }, { slug: "z", price_usd: 0.0324 }] }),
    "https://strale.io/tools/demo-check": `<meta name="description" content="Checks A &amp; B in one call."><p>€0.05</p>`,
    "https://strale.io/tools": `<a href="/tools/demo-check">`,
    "https://strale.io/sitemap.xml": "<loc>https://strale.io/tools/demo-check</loc>",
    "https://api.strale.io/llms-full.txt": "demo-check example\n## Capability Categories\n### A\na, demo-check, b\n",
    "https://api.strale.io/mcp": `event: message\ndata: ${JSON.stringify({ result: { content: [{ text: JSON.stringify({ results: [row] }) }] } })}\n`,
    ...change,
  };
  const fetcher = async (url, init) => {
    calls.push({ url, method: init.method ?? "GET", body: init.body, headers: init.headers });
    return bodies[url] === undefined ? new Response("", { status: 404 }) : new Response(bodies[url]);
  };
  return { fetcher, calls };
}
const failing = async (change, options) => (await verifyTool(manifest, { fetcher: surfaces(change).fetcher, ...options })).filter(r => r.problems.length).map(r => r.surface);

test("a tool that is right everywhere has no problems, one line per surface", async () => {
  const rows = await verifyTool(manifest, { fetcher: surfaces().fetcher });
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.filter(r => r.problems.length), []);
});

test("each surface fails alone when it is wrong", async () => {
  const api = "https://api.strale.io", site = "https://strale.io";
  const mcp = results => `data: ${JSON.stringify({ result: { content: [{ text: JSON.stringify({ results }) }] } })}`;
  const usd = (price_usd, description = manifest.description) => JSON.stringify({ capabilities: [{ slug: "demo-check", price_usd, description }, { slug: "x", price_usd: 0.108 }, { slug: "y", price_usd: 0.216 }, { slug: "z", price_usd: 0.0324 }] });
  for (const [change, surface] of [
    [{ [`${api}/x402/catalog`]: usd(0.0648) }, "x402 catalogue"], [{ [`${api}/x402/catalog`]: usd(0.054, "old") }, "x402 catalogue"],
    [{ [`${site}/tools/demo-check`]: undefined }, "Website page"],
    [{ [`${site}/tools/demo-check`]: `<meta name="description" content="Old."><p>€0.05</p>` }, "Website page"],
    [{ [`${site}/tools/demo-check`]: `<meta name="description" content="Checks A &amp; B in one call."><p>€0.06</p>` }, "Website page"],
    [{ [`${site}/tools`]: `<a href="/tools/demo-check-2">` }, "Website tool list"],
    [{ [`${site}/sitemap.xml`]: "<loc>https://strale.io/tools/demo-check-2</loc>" }, "Sitemap"],
    [{ [`${api}/llms-full.txt`]: "demo-check example\n## Capability Categories\nmy-demo-check, demo-check-2\n" }, "llms-full.txt"],
    [{ [`${api}/mcp`]: mcp([]) }, "MCP search"], [{ [`${api}/mcp`]: mcp([{ ...row, price_cents: 6 }]) }, "MCP search"],
  ]) assert.deepEqual(await failing(change), [surface], JSON.stringify(change));
  for (const wrong of [{ ...row, price_cents: 6 }, { ...row, description: "old" }]) {
    assert.ok((await failing({ [`${api}/v1/capabilities`]: JSON.stringify({ capabilities: [wrong, { slug: "x", price_cents: 10 }, { slug: "y", price_cents: 20 }] }) })).includes("API catalogue"));
  }
});

test("a page with hand-written copy is compared with that copy", async () => {
  const page = { "https://strale.io/tools/demo-check": `<meta name="description" content="Written by hand."><p>€0.05</p>` };
  assert.deepEqual(await failing(page, { pageDescription: "Written by hand." }), []);
  assert.deepEqual(await failing(page), ["Website page"]);
});

test("it only reads: GETs and one free search, with no credential", async () => {
  const { fetcher, calls } = surfaces();
  await verifyTool(manifest, { fetcher });
  const posts = calls.filter(c => c.method !== "GET");
  assert.equal(posts.length, 1);
  assert.equal(JSON.parse(posts[0].body).params.name, "strale_search");
  for (const { headers } of calls) assert.ok(!Object.keys(headers).some(h => /auth|key|payment/i.test(h)));
});
