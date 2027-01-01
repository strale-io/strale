/**
 * The tools run the same checks as the API in apps/api, from the same files.
 * A few of those files reach into things an Actor must not carry: the
 * database, the log sink, the rendering service. Each one is replaced here,
 * when the bundle is made, by a small stand-in in core/swaps/. Nothing else in
 * apps/api is changed.
 */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const APIFY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = resolve(APIFY_ROOT, "..");
export const API_SRC = join(REPO_ROOT, "apps/api/src");
const SWAP_DIR = join(APIFY_ROOT, "core/swaps");

/** File in apps/api/src → its stand-in in core/swaps. */
export const SWAPS = {
  "capabilities/index.ts": "capability-registry.ts",
  "capabilities/lib/browserless-extract.ts": "page-reader.ts",
  "capabilities/lib/lighthouse/engine.ts": "lighthouse-engine.ts",
  "lib/caller-scope.ts": "caller-scope.ts",
  "lib/log.ts": "log.ts",
  "lib/metered-vendor-fetch.ts": "metered-vendor-fetch.ts",
};

/** Parts of apps/api that must never end up in an Actor. The build stops if one does. */
export const FORBIDDEN = [
  /^apps\/api\/src\/(?:db|routes|jobs|scripts)\//,
  /^apps\/api\/src\/(?:app|index)\.ts$/,
  /^apps\/api\/src\/lib\/(?:auth|api-keys|wallet|stripe|x402|log-sink|middleware|production-authority)[^/]*\.ts$/,
  ...Object.keys(SWAPS).map((file) => new RegExp(`^apps/api/src/${file.replaceAll(".", "\\.")}$`)),
];

const byPath = new Map(Object.entries(SWAPS).map(([file, swap]) => [join(API_SRC, file), join(SWAP_DIR, swap)]));

/** The stand-in for a relative import, or null when the real file is meant. */
export function swapFor(specifier, importer) {
  if (!specifier.startsWith(".") || !importer) return null;
  const path = resolve(dirname(importer), specifier).replace(/\.js$/, ".ts");
  return byPath.get(path) ?? null;
}

export const esbuildSwaps = {
  name: "swaps",
  setup(build) {
    // A file with small text helpers also holds a parser that needs jsdom. Said
    // to have no side effects, jsdom is left out where that parser is unused.
    build.onResolve({ filter: /^jsdom$/ }, ({ path }) => ({ path, external: true, sideEffects: false }));
    build.onResolve({ filter: /^\./ }, (args) => {
      const path = swapFor(args.path, args.importer);
      return path ? { path } : undefined;
    });
  },
};

export const viteSwaps = {
  name: "swaps",
  enforce: "pre",
  resolveId(specifier, importer) {
    return swapFor(specifier, importer?.split("?")[0]);
  },
};
