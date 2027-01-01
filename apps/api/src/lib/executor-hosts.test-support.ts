/**
 * For tests: which outside addresses can each tool's code reach?
 *
 * Starts at the file that registers a tool, follows its imports (static, re-exported and dynamic)
 * and the provider chain registered for it, and collects every web address written in that code.
 * A tool on a shared engine (families/) starts at the engine, with the address in its source.yaml.
 * An address that is only a link in the answer counts too: telling links from calls would need a
 * guess, and a guess is how a source is missed. platform-resale.test.ts then asks that each address
 * is covered by a recorded source or explained in executor-hosts.explained.ts.
 *
 * Another tool's executor file is not followed. It is reported instead, so the test can ask whether
 * a tool off the list borrows from one that is on it.
 *
 * It cannot see an address built from a bare host name, data shipped inside a package, or a real
 * call to a host that executor-hosts.explained.ts explains as only a link in that file.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { FAMILIES_DIR, familyNames, loadSource, toolFiles } from "../families/registry.js";

const SRC = resolve(import.meta.dirname, "..");
const CAPS = join(SRC, "capabilities");
const rel = (path: string) => relative(SRC, path).replace(/\\/g, "/");

export interface ReachedAddress {
  /** Scheme, host and as much of the path as is written in one piece. */
  url: string;
  host: string;
  /** Path below apps/api/src of the file that names it. */
  file: string;
}

/** Another tool's executor file that a tool's code imports. */
export interface BorrowedExecutor {
  /** Both paths are below apps/api/src. */
  importer: string;
  file: string;
  /** The tools that file registers. */
  tools: string[];
}

interface Parsed { imports: string[]; urls: string[]; slugs: string[]; chainSlugs: string[]; isRegistry: boolean }

/** `https://host/path` at the start of, or inside, a piece of text. A host cut off by `${…}` is not one. */
const ADDRESS = /https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d+)?([/?#][^\s"'`<>)\\]*)?/gi;

export function parseSource(path: string, source: string): Parsed {
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const out: Parsed = { imports: [], urls: [], slugs: [], chainSlugs: [], isRegistry: false };
  const text = (node: ts.Node | undefined) => (node && ts.isStringLiteralLike(node) ? node.text : undefined);
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
      const typeOnly = ts.isExportDeclaration(node) ? node.isTypeOnly : clause?.isTypeOnly === true;
      const from = text(node.moduleSpecifier);
      if (from && !typeOnly) out.imports.push(from);
      return;
    }
    if (ts.isCallExpression(node)) {
      const first = text(node.arguments[0]);
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && first) out.imports.push(first);
      if (ts.isIdentifier(node.expression) && node.expression.text === "registerCapability" && first) out.slugs.push(first);
      if (ts.isIdentifier(node.expression) && node.expression.text === "registerChain" && node.arguments[0] && ts.isObjectLiteralExpression(node.arguments[0])) {
        for (const p of node.arguments[0].properties) {
          const slug = ts.isPropertyAssignment(p) && p.name.getText(tree) === "capabilitySlug" ? text(p.initializer) : undefined;
          if (slug) out.chainSlugs.push(slug);
        }
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name?.text === "registerCapability") out.isRegistry = true;
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      for (const m of node.text.matchAll(ADDRESS)) out.urls.push(m[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return out;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith(".ts") && !/\.test(-support)?\.ts$/.test(name)) out.push(full);
  }
  return out;
}

const cache = new Map<string, Parsed>();
function parsed(path: string): Parsed {
  let p = cache.get(path);
  if (!p) cache.set(path, (p = parseSource(path, readFileSync(path, "utf8"))));
  return p;
}

function importsOf(path: string): string[] {
  return parsed(path).imports
    .filter((s) => s.startsWith("."))
    .map((s) => resolve(dirname(path), s.replace(/\.js$/, ".ts")))
    .filter((p) => p.endsWith(".ts") && existsSync(p));
}

/** Every address in the code a tool can run, and every other tool's executor it imports, by tool. */
export function reachedCode(): { addresses: Map<string, ReachedAddress[]>; borrowed: Map<string, BorrowedExecutor[]> } {
  const starts = new Map<string, string[]>();
  for (const path of walk(CAPS)) {
    const p = parsed(path);
    for (const slug of [...p.slugs, ...p.chainSlugs]) starts.set(slug, [...(starts.get(slug) ?? []), path]);
  }
  const settings = new Map<string, ReachedAddress>();
  for (const family of familyNames()) {
    const source = join(FAMILIES_DIR, family, "source.yaml");
    const url = loadSource(family).base_url;
    for (const file of toolFiles(family)) {
      const slug = file.replace(/\.yaml$/, "");
      starts.set(slug, [join(FAMILIES_DIR, family, "engine.ts"), join(FAMILIES_DIR, "source-fetch.ts")]);
      settings.set(slug, { url, host: new URL(url).hostname.toLowerCase(), file: rel(source) });
    }
  }
  const out = new Map<string, ReachedAddress[]>();
  const borrowed = new Map<string, BorrowedExecutor[]>();
  const isOtherExecutor = (path: string, paths: string[]) => !paths.includes(path) && parsed(path).slugs.length > 0;
  for (const [slug, paths] of starts) {
    const seen = new Set<string>();
    const queue = [...paths];
    const found = new Map<string, ReachedAddress>();
    while (queue.length > 0) {
      const path = queue.pop() as string;
      if (seen.has(path)) continue;
      seen.add(path);
      const p = parsed(path);
      // The registry itself, and another tool's executor, are not this tool's own code.
      if (p.isRegistry || isOtherExecutor(path, paths)) continue;
      for (const url of p.urls) found.set(`${url} ${path}`, { url, host: new URL(url).hostname.toLowerCase(), file: rel(path) });
      for (const next of importsOf(path)) {
        queue.push(next);
        if (!parsed(next).isRegistry && isOtherExecutor(next, paths)) {
          borrowed.set(slug, [...(borrowed.get(slug) ?? []), { importer: rel(path), file: rel(next), tools: parsed(next).slugs }]);
        }
      }
    }
    const own = settings.get(slug);
    out.set(slug, own ? [own, ...found.values()] : [...found.values()]);
  }
  return { addresses: out, borrowed };
}
