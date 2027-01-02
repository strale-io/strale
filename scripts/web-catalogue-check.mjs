// Does strale.io show exactly the tools that are on sale? The site is built from
// the live catalogue, so after a tool goes on sale or comes off it is out of date
// until it is rebuilt. web-catalogue-refresh.yml runs this every hour.
//
//   node scripts/web-catalogue-check.mjs [state file]
//     exit 0: same
//     exit 3: they differ, rebuild the site
//     exit 1: could not tell, or rebuilding has not helped and is not tried again
//
// The state file remembers what the last rebuilds were asked for.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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

export const MAX_TRIES = 3;

/**
 * Whether to ask for a rebuild, and what to remember. A try counts only when
 * something the last rebuild was for is still wrong. Tools that go on sale hour
 * after hour are new differences, so they never use up the tries.
 */
export function nextTry(previous, differences) {
  if (differences.length === 0) return { rebuild: false, stuck: false, state: { tries: 0, waiting: [] } };
  const still = (previous?.waiting ?? []).some((d) => differences.includes(d));
  const tries = still ? previous.tries : 0;
  if (tries >= MAX_TRIES) return { rebuild: false, stuck: true, state: previous };
  return { rebuild: true, stuck: false, state: { tries: tries + 1, waiting: differences } };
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
    const file = process.argv[2];
    const previous = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
    const { rebuild, stuck, state } = nextTry(previous, [...missing.map((s) => `missing ${s}`), ...leftOver.map((s) => `left over ${s}`)]);
    if (file) writeFileSync(file, JSON.stringify(state));
    if (stuck) console.log(`::error::The site was rebuilt ${MAX_TRIES} times and still does not show what is on sale. It is not rebuilt again until it matches. Look at the newest Cloudflare Pages build; to try again, start this workflow by hand.`);
    process.exitCode = stuck ? 1 : rebuild ? 3 : 0;
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
