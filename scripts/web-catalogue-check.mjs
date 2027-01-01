// Does strale.io show exactly the tools that are on sale? The site is built from
// the live catalogue, so after a tool goes on sale or comes off it is out of date
// until it is rebuilt. web-catalogue-refresh.yml runs this every hour.
//
//   node scripts/web-catalogue-check.mjs            exit 0: same, 3: they differ, 1: could not tell
import { pathToFileURL } from "node:url";

const API = "https://api.strale.io/v1/capabilities";
const SITEMAP = "https://strale.io/sitemap.xml";

/** Tools on sale without a page, and pages of tools that are not on sale. */
export function compare(catalogue, sitemap) {
  const live = new Set((catalogue?.capabilities ?? []).map((c) => c.slug));
  const shown = new Set([...sitemap.matchAll(/<loc>https:\/\/strale\.io\/tools\/([a-z0-9-]+)<\/loc>/g)].map((m) => m[1]));
  // An empty or half answer is a fault in the reading, never a reason to rebuild.
  if (live.size < 100 || shown.size < 100) throw new Error(`Unexpected answer: ${live.size} tools on sale, ${shown.size} pages`);
  return {
    missing: [...live].filter((s) => !shown.has(s)).sort(),
    leftOver: [...shown].filter((s) => !live.has(s)).sort(),
  };
}

async function read(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "strale-web-catalogue-check", "Cache-Control": "no-cache" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
  return res;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { missing, leftOver } = compare(await (await read(API)).json(), await (await read(SITEMAP)).text());
    console.log(`On sale without a page: ${missing.join(", ") || "none"}`);
    console.log(`Page but not on sale: ${leftOver.join(", ") || "none"}`);
    process.exitCode = missing.length + leftOver.length > 0 ? 3 : 0;
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
