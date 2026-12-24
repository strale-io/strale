// Writes dist/_redirects: public/_redirects with the off-sale rules in front (src/lib/off-sale.ts).
// The route is injected in astro.config.mjs, because Astro ignores files in src/pages/ whose name
// starts with an underscore. It replaces the copy of public/_redirects that Astro puts in dist/;
// test-built/redirects.test.ts fails if that ever stops happening.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { APIRoute } from "astro";
import { knownBundles, knownTools, offSaleRules, renderRedirects } from "../lib/off-sale.ts";
import { parseRedirects } from "../lib/redirects.ts";
import { REPO_ROOT, getSiteData } from "../lib/site-data.ts";

export const prerender = true;

export const GET: APIRoute = async () => {
  const data = await getSiteData();
  const handWritten = readFileSync(resolve(REPO_ROOT, "apps/web/public/_redirects"), "utf8");
  const known = { tools: knownTools(REPO_ROOT), bundles: knownBundles() };
  const unlisted = data.solutions.filter((s) => !known.bundles.includes(s.slug)).map((s) => s.slug);
  if (unlisted.length) console.warn(`\nBundles on sale with no definition in the repository, so no test reads their steps; add them to apps/api/src/db/solution-catalogue.ts: ${unlisted.join(", ")}`);
  const rules = offSaleRules(data, known, parseRedirects(handWritten));
  console.log(`\n_redirects: ${rules.length} addresses of tools and bundles that are not on sale`);
  return new Response(renderRedirects(handWritten, rules), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
