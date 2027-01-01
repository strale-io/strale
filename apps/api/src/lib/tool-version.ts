/**
 * A fingerprint of what a tool is right now: its own code, its manifest and its
 * price. Test results and the real call from before it changed do not count
 * towards putting the tool on sale (DEC-20270102-B).
 *
 * The code is the tool's executor and every file it imports from the
 * capabilities folder. A change in the shared code under lib/ does not show,
 * and neither does one in an npm package: counting those would restart every
 * waiting tool's tests at almost every deploy.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The same relative layout in src/ and dist/. The image copies manifests/.
const here = dirname(fileURLToPath(import.meta.url));
const extension = extname(fileURLToPath(import.meta.url));
const DEFAULT_ROOTS = { capabilities: resolve(here, "..", "capabilities"), manifests: resolve(here, "..", "..", "..", "..", "manifests") };

/** Loaded by every tool, and not part of any one of them. */
const SHARED = new Set(["index", "auto-register", "guarded-executor"]);

/** Null when the tool's code or manifest cannot be found: unknown is not "unchanged". */
export function toolVersion(slug: string, priceCents: number, roots = DEFAULT_ROOTS): string | null {
  const executor = join(roots.capabilities, `${slug}${extension}`);
  const manifest = join(roots.manifests, `${slug}.yaml`);
  if (!existsSync(executor) || !existsSync(manifest)) return null;

  const files = new Map<string, string>();
  const visit = (file: string): void => {
    if (files.has(file)) return;
    const text = readFileSync(file, "utf8");
    files.set(file, text);
    for (const [, target] of text.matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g)) {
      const at = resolve(dirname(file), target.replace(/\.js$/, extension));
      const name = at.slice(roots.capabilities.length + 1);
      if (!at.startsWith(`${roots.capabilities}/`) || SHARED.has(name.replace(/\.[jt]s$/, "")) || !existsSync(at)) continue;
      visit(at);
    }
  };
  visit(executor);

  const hash = createHash("sha256");
  for (const file of [...files.keys()].sort()) hash.update(`${file.slice(roots.capabilities.length)}\0${files.get(file)}\0`);
  hash.update(`${readFileSync(manifest, "utf8")}\0${priceCents}`);
  return hash.digest("hex").slice(0, 32);
}
