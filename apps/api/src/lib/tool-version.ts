/**
 * A fingerprint of what a tool is right now: its own code, its manifest and its
 * price. Test results and the real call from before it changed do not count
 * towards putting the tool on sale (DEC-20270102-B).
 *
 * The code is the tool's executor and every file it imports from the
 * capabilities folder, or for a tool defined on a shared engine (families/),
 * the engine and the tool's own settings. A change in the shared code under
 * lib/ does not show, and neither does one in an npm package: counting those
 * would restart every waiting tool's tests at almost every deploy.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// Read from src/ in production too, as families/settings.ts does: the image holds it.
const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");

/** Loaded by every tool, and not part of any one of them. */
const SHARED = new Set(["index.ts", "auto-register.ts", "guarded-executor.ts"]);

/** The executor and what it imports from the capabilities folder. */
function executorFiles(capabilities: string, slug: string): string[] {
  const files = new Set<string>();
  const visit = (file: string): void => {
    if (files.has(file)) return;
    files.add(file);
    for (const [, target] of readFileSync(file, "utf8").matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g)) {
      const at = resolve(dirname(file), target.replace(/\.js$/, ".ts"));
      if (at.startsWith(`${capabilities}/`) && !SHARED.has(at.slice(capabilities.length + 1)) && existsSync(at)) visit(at);
    }
  };
  const executor = join(capabilities, `${slug}.ts`);
  if (existsSync(executor)) visit(executor);
  return [...files];
}

/** The engine's own files, and the settings of this tool but not its siblings'. */
function familyFiles(families: string, slug: string): string[] {
  const family = existsSync(families)
    ? readdirSync(families).find((name) => existsSync(join(families, name, "tools", `${slug}.yaml`)))
    : undefined;
  if (!family) return [];
  const own = readdirSync(join(families, family)).filter((f) => /\.(ts|yaml)$/.test(f) && !f.endsWith(".test.ts"));
  return [...own.map((f) => join(families, family, f)), join(families, family, "tools", `${slug}.yaml`)];
}

/** Null when the tool's code or manifest cannot be found: unknown is not "unchanged". */
export function toolVersion(slug: string, priceCents: number, root = ROOT): string | null {
  const src = join(root, "apps", "api", "src");
  const manifest = join(root, "manifests", `${slug}.yaml`);
  const files = [...executorFiles(join(src, "capabilities"), slug), ...familyFiles(join(src, "families"), slug)].sort();
  if (files.length === 0 || !existsSync(manifest)) return null;
  const hash = createHash("sha256");
  for (const file of [...files, manifest]) hash.update(`${file.slice(root.length)}\0${readFileSync(file, "utf8")}\0`);
  return hash.update(String(priceCents)).digest("hex").slice(0, 32);
}
