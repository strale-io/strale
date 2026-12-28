#!/usr/bin/env node
/**
 * After a tool is launched: is it on every surface that should show it, with
 * the manifest's price and description?
 *
 *   npm run tool:verify-live -- <slug>
 *
 * Reads public pages and runs one MCP search. No key, no wallet, no tool call:
 * it cannot spend anything. The website is rebuilt once a day, so its three
 * lines can lag the API by up to a day; run it again after the rebuild.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { siteModule } from "./new-tools-lib.mjs";

const API = "https://api.strale.io";
const SITE = "https://strale.io";
const HEADERS = { "user-agent": "strale-tool-verify/1" };
const REBUILD = "the site rebuilds daily at 03:17 UTC, or run the site deploy";

const unescapeHtml = text => text.replace(/&(amp|lt|gt|quot|#39|#x27|apos);/g,
  (_, name) => ({ amp: "&", lt: "<", gt: ">", quot: '"' })[name] ?? "'");
const euros = cents => `€${(cents / 100).toFixed(2)}`;

/** What differs from the manifest, in words; empty when nothing does. */
function differences(manifest, seen) {
  const out = [];
  if ("price" in seen && seen.price !== manifest.price_cents) out.push(`price is ${seen.price} cents, the manifest says ${manifest.price_cents}`);
  if ("description" in seen && seen.description?.trim() !== manifest.description.trim()) out.push("description differs from the manifest");
  return out;
}

/**
 * @param pageDescription the page's own hand-written description
 *   (apps/web/src/content/tool-pages.ts), which replaces the manifest's there
 * @returns {Promise<{ surface: string, problems: string[] }[]>}
 */
export async function verifyTool(manifest, { fetcher = fetch, pageDescription } = {}) {
  const { slug } = manifest;
  const get = async (url, init = {}) => {
    const res = await fetcher(url, { ...init, headers: { ...HEADERS, ...init.headers }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return res;
  };
  const catalogue = get(`${API}/v1/capabilities`).then(r => r.json()).then(b => b.capabilities);
  const slugList = new RegExp(`(^|[\\s,])${slug}($|[\\s,])`, "m");

  const surfaces = {
    "API catalogue": async () => {
      const row = (await catalogue).find(c => c.slug === slug);
      if (!row) return ["not listed"];
      return differences(manifest, { price: row.price_cents, description: row.description });
    },
    "x402 catalogue": async () => {
      const [listed, body] = await Promise.all([catalogue, get(`${API}/x402/catalog`).then(r => r.json())]);
      const row = body.capabilities.find(c => c.slug === slug);
      if (!row) return ["not listed (x402_enabled is not set, or the tool is not visible)"];
      // Prices here are in USD. Take the exchange rate from the other tools, so a wrong price stands out.
      const cents = new Map(listed.map(c => [c.slug, c.price_cents]));
      const rates = body.capabilities.filter(c => c.slug !== slug && cents.get(c.slug) > 0)
        .map(c => c.price_usd * 100 / cents.get(c.slug)).sort((a, b) => a - b);
      const rate = rates[Math.floor(rates.length / 2)];
      return differences(manifest, { price: Math.round(row.price_usd * 100 / rate), description: row.description });
    },
    "Website page": async () => {
      const res = await fetcher(`${SITE}/tools/${slug}`, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) return [`${SITE}/tools/${slug} answered ${res.status}; ${REBUILD}`];
      const html = await res.text();
      const meta = html.match(/<meta name="description" content="([^"]*)"/);
      const shown = unescapeHtml(meta?.[1] ?? "");
      const expected = pageDescription ?? manifest.description;
      // The site cuts a description over 160 characters at a word and adds an ellipsis.
      const same = shown.endsWith("…") ? expected.length > 160 && expected.startsWith(shown.slice(0, -1)) : shown === expected.trim();
      const problems = same ? [] : [`description differs from ${pageDescription ? "tool-pages.ts" : "the manifest"}`];
      if (!html.includes(euros(manifest.price_cents))) problems.push(`${euros(manifest.price_cents)} is not on the page`);
      return problems;
    },
    "Website tool list": async () => (new RegExp(`href="/tools/${slug}/?["?#]`).test(await get(`${SITE}/tools`).then(r => r.text()))
      ? [] : [`no link to it on ${SITE}/tools; ${REBUILD}`]),
    "Sitemap": async () => (new RegExp(`<loc>${SITE}/tools/${slug}/?</loc>`).test(await get(`${SITE}/sitemap.xml`).then(r => r.text()))
      ? [] : [`not listed; ${REBUILD}`]),
    "llms-full.txt": async () => {
      // Only the category lists count: the tool may also be named in an example.
      const [, lists] = (await get(`${API}/llms-full.txt`).then(r => r.text())).split("## Capability Categories");
      return slugList.test(lists ?? "") ? [] : ["not in the category lists"];
    },
    "MCP search": async () => {
      const text = await get(`${API}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "strale_search", arguments: { query: manifest.name } } }),
      }).then(r => r.text());
      const message = JSON.parse(text.split("\n").find(line => line.startsWith("data:"))?.slice(5) ?? text);
      const row = JSON.parse(message.result.content[0].text).results?.find(r => r.slug === slug);
      if (!row) return [`searching "${manifest.name}" does not find it`];
      return differences({ ...manifest, price_cents: manifest.is_free_tier ? 0 : manifest.price_cents }, { price: row.price_cents, description: row.description });
    },
  };
  return Promise.all(Object.entries(surfaces).map(async ([surface, check]) => {
    try { return { surface, problems: await check() }; }
    catch (error) { return { surface, problems: [`could not be read: ${error.message}`] }; }
  }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const slug = process.argv[2];
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const file = resolve(root, "manifests", `${slug}.yaml`);
  if (!/^[a-z0-9-]+$/.test(slug ?? "") || !existsSync(file)) {
    console.error(slug ? `no manifests/${slug}.yaml` : "usage: npm run tool:verify-live -- <slug>");
    process.exitCode = 2;
  } else {
    const { toolPages } = await siteModule(root, "apps/web/src/content/tool-pages.ts");
    const rows = await verifyTool(parseYaml(readFileSync(file, "utf8")), { pageDescription: toolPages[slug]?.description });
    for (const { surface, problems } of rows) console.log(`${problems.length ? "FAIL" : "ok  "} ${surface}${problems.length ? `: ${problems.join("; ")}` : ""}`);
    process.exitCode = rows.some(r => r.problems.length) ? 1 : 0;
  }
}
