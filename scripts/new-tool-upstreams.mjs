/**
 * Which upstream hosts does a tool's executor reach?
 *
 * Reads the source, never runs it: starts at the file that registers the slug,
 * follows its relative imports (and the tools it runs through
 * getDirectExecutor), and collects every URL host, metered vendor id and SDK
 * vendor it finds. Used by new-tools-lib.mjs to hold a new tool's hosts to the
 * vendor-terms register (DEC-20261223-A).
 *
 * It errs towards finding too much: a shared helper that names a host the new
 * tool never calls still counts. A URL inside a sentence, and a literal under a
 * label such as `source_url` or `license_url` that the file never reads back,
 * is text for the reader and does not count.
 *
 * What it cannot see: an address that only exists at run time, such as one read
 * from configuration. A tool that names no host at all fails the gate; a tool
 * that names one host and reads a second from configuration is for the reviewer.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import ts from "typescript";

const CAPS = "apps/api/src/capabilities";
const LIB = "apps/api/src/lib";
const URL_START = /^(?:https?|wss?):\/\/([^/?#:\s"'`]*)/i;
const HOST = /^(?:[a-z0-9_-]+\.)+[a-z]{2,}$/i;
/** Hosts that are never an upstream: ourselves, documentation names, XML namespace ids. */
const NOT_UPSTREAM = [/(^|\.)strale\.(io|dev)$/, /(^|\.)example\.(com|org|net)$/, /^www\.w3\.org$/, /^schemas\.xmlsoap\.org$/];
/** Vendor SDKs reach their host without naming it in our code. */
const SDK_HOSTS = { "@anthropic-ai/sdk": "api.anthropic.com" };
/**
 * Shared plumbing under src/lib that names hosts without being a client of
 * them for a customer. The walk stops here. Never add a file that fetches a
 * tool's data: that would hide the source from the terms check.
 */
export const PLUMBING = {
  "tos-blocklist.ts": "the list of hosts Strale refuses",
  "url-validator.ts": "refuses private and metadata addresses",
  "target-input.ts": "normalises an address the caller gave",
  "site-access.ts": "our user agent and robots.txt rules",
  "models.ts": "links to model documentation",
  "alert-bus.ts": "opens our own alerts",
  "log.ts": "our logs",
  "log-sink.ts": "our logs",
  "vendor-control-tower.ts": "reads our own account balances",
  "dependency-manifest.ts": "reachability probes only",
  "situation-assessment.ts": "links to vendors' status pages in our own reports",
  "retry.ts": "repeats a call the tool makes; imports the SDK for its error types",
};
const NETWORK_MODULES = /^(?:node:)?(?:dns|dns\/promises|net|tls|http|https|http2|dgram)$|^(?:undici|ws|whoiser|axios|got|node-fetch)$/;
const LABELS = new Set(["source", "source_url", "upstream_vendor", "primary_source_reference", "label", "name",
  "attribution", "license", "license_url", "licence", "licence_url", "terms_url", "documentation_url", "docs_url"]);

function sourceFiles(root, dir = CAPS, out = []) {
  if (!existsSync(join(root, dir))) return out;
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) sourceFiles(root, path, out);
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") && !entry.name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

const textOf = node => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : undefined;

/** The callee's last name: fetch, globalThis.fetch and deps.fetch all give "fetch". */
function calleeName(call) {
  const e = call.expression;
  return ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : "";
}

function parse(root, path) {
  const code = readFileSync(join(root, path), "utf8");
  const tree = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
  const info = { path, registers: [], imports: [], hosts: [], bareHosts: [], metered: [], runs: [], strings: [],
    dynamicRun: false, builtHost: false, network: false, isRegistry: false };
  const consts = new Map();
  const readBack = new Set();
  const collect = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const value = textOf(ts.isAsExpression(node.initializer) ? node.initializer.expression : node.initializer);
      if (value !== undefined) consts.set(node.name.text, value);
    }
    if (ts.isPropertyAccessExpression(node)) readBack.add(node.name.text);
    if (ts.isElementAccessExpression(node)) { const key = textOf(node.argumentExpression); if (key) readBack.add(key); }
    if (ts.isFunctionDeclaration(node) && node.name?.text === "registerCapability") info.isRegistry = true;
    ts.forEachChild(node, collect);
  };
  collect(tree);
  const value = node => node && (textOf(node) ?? (ts.isIdentifier(node) ? consts.get(node.text) : undefined));

  const visit = node => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
      const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : undefined;
      const typeOnly = ts.isExportDeclaration(node) ? node.isTypeOnly
        : clause?.isTypeOnly || (!!named?.length && !clause.name && named.every(e => e.isTypeOnly));
      if (!typeOnly && node.moduleSpecifier) info.imports.push(node.moduleSpecifier.text);
      return;
    }
    if (ts.isPropertyAssignment(node)) {
      const key = node.name.getText(tree).replace(/^['"]|['"]$/g, "");
      if (key === "capabilitySlug") { const slug = value(node.initializer); if (slug) info.registers.push(slug); }
      if (LABELS.has(key) && !readBack.has(key) && textOf(node.initializer) !== undefined) return;
    }
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      const first = value(node.arguments[0]);
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && first) info.imports.push(first);
      if (name === "registerCapability" && first) info.registers.push(first);
      if (name === "getDirectExecutor" || name === "getExecutor") {
        if (first) info.runs.push(first); else info.dynamicRun = true;
      }
      if (name === "meteredVendorFetch" && first) info.metered.push(first);
      if (/fetch/i.test(name)) info.network = true;
    }
    const head = ts.isTemplateHead(node);
    const text = textOf(node) ?? (head ? node.text : undefined);
    if (text !== undefined) {
      const url = text.match(URL_START);
      if (url && !/\s/.test(text)) {
        // `https://${x}` and `https://api.${x}`: the host continues into the expression.
        if (HOST.test(url[1])) info.hosts.push({ host: url[1].toLowerCase(), url: text });
        else if (head && text.length === url[0].length) info.builtHost = true;
      } else if (!url && !head && HOST.test(text)) info.bareHosts.push(text.toLowerCase());
      if (!head) info.strings.push(text);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return info;
}

/** An index over one checkout: which file registers which slug, parsed lazily. */
export function sourceIndex(root) {
  const cache = new Map();
  const get = path => { if (!cache.has(path)) cache.set(path, parse(root, path)); return cache.get(path); };
  const bySlug = new Map();
  for (const path of sourceFiles(root)) {
    for (const slug of get(path).registers) bySlug.set(slug, [...(bySlug.get(slug) ?? []), path]);
  }
  return { root, get, bySlug };
}

/**
 * @returns {{ executor: string[], hosts: Map<string, {url: string, file: string}[]>, metered: string[],
 *   unresolved: string[], network: boolean }}
 */
export function upstreamsOf(slug, index) {
  const hosts = new Map();
  const metered = new Set();
  const unresolved = new Set();
  let network = false;
  const seen = new Set();
  const add = (host, url, file) => {
    if (NOT_UPSTREAM.some(re => re.test(host))) return;
    hosts.set(host, [...(hosts.get(host) ?? []), { url, file }]);
  };
  const walk = path => {
    if (seen.has(path)) return;
    seen.add(path);
    if (path.startsWith(`${LIB}/`) && PLUMBING[path.slice(LIB.length + 1)]) return;
    const file = index.get(path);
    if (file.isRegistry) return;
    for (const { host, url } of file.hosts) add(host, url, path);
    for (const id of file.metered) metered.add(id);
    network ||= file.network;
    // A metered call names its vendor by id, whatever other address the file parses.
    if (file.builtHost && !file.metered.length) {
      if (file.bareHosts.length) for (const host of file.bareHosts) add(host, `https://${host}/`, path);
      else unresolved.add(`${path} builds a URL whose host is not written in the file`);
    }
    const runs = file.dynamicRun ? file.strings.filter(s => index.bySlug.has(s)) : file.runs;
    if (file.dynamicRun && !runs.length) unresolved.add(`${path} runs another tool whose slug is not written in the file`);
    for (const other of runs) for (const next of index.bySlug.get(other) ?? []) walk(next);
    for (const specifier of file.imports) {
      if (SDK_HOSTS[specifier]) { add(SDK_HOSTS[specifier], `https://${SDK_HOSTS[specifier]}/`, path); network = true; }
      if (NETWORK_MODULES.test(specifier)) network = true;
      if (!specifier.startsWith(".")) continue;
      const target = posix.join(dirname(path), specifier.replace(/\.js$/, ".ts"));
      if (target.endsWith(".ts") && existsSync(resolve(index.root, target))) walk(target);
    }
  };
  const executor = index.bySlug.get(slug) ?? [];
  executor.forEach(walk);
  return { executor, hosts, metered: [...metered], unresolved: [...unresolved], network };
}
