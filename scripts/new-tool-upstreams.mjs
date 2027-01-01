/**
 * Which upstream hosts does a tool's executor reach?
 *
 * Reads the source, never runs it: starts at the file that registers the slug,
 * follows its relative imports (and the tools it runs through
 * getDirectExecutor), and collects every URL host, metered vendor id and SDK
 * vendor it finds. Used by new-tools-lib.mjs to hold a new tool's hosts to the
 * vendor-terms register (DEC-20261223-A).
 *
 * Every web address written in any text of those files counts, whether or not
 * the tool requests it. One that is only text for the reader goes on
 * NOT_REQUESTED below, with a reason. The rule is blunt on purpose: guessing
 * which address is a label let a real source through.
 *
 * new-tool-fetches.mjs adds hosts written without a scheme, and points at the
 * requests whose address is not written in the code (`open`). It lists what
 * neither file can see.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import ts from "typescript";
import { indexFile, literal, traceRequests, TRANSPORT } from "./new-tool-fetches.mjs";

const CAPS = "apps/api/src/capabilities";
const LIB = "apps/api/src/lib";
const URLS = /(?:https?|wss?):\/\/([^/?#:\s"'`<>()[\]{},;]*)[^\s"'`<>()]*/gi;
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
  "chromium-health.ts": "asks whether our page renderer is up",
  "retry.ts": "repeats a call the tool makes; imports the SDK for its error types",
};
/**
 * Web addresses that appear in tool code as text and are never requested, by
 * how they start, with the reason. A reviewer reads every line added here.
 * Write the whole address, not only the host: a host we also read data from
 * needs a terms record.
 */
export const NOT_REQUESTED = {
  "https://creativecommons.org/licenses/": "names the licence of the data returned",
  "https://creativecommons.org/publicdomain/": "names the licence of the data returned",
  "https://www.nationalarchives.gov.uk/doc/open-government-licence/": "names the licence of the data returned",
  "http://os.uk/opendata/licence": "attribution Ordnance Survey requires, word for word",
  "https://data.norge.no/nlod/": "names the licence of the data returned",
  "https://data.gov.hk/en/terms-and-conditions": "names the terms of the data returned; requests go to data.cr.gov.hk",
  "https://data.gov.hk/en-data/dataset/": "names the dataset the data is from; requests go to data.cr.gov.hk",
  "https://www.openstreetmap.org/copyright": "attribution OpenStreetMap requires",
  "https://www.geoapify.com/": "attribution Geoapify requires; requests go to api-eu.geoapify.com",
  "https://cdla.dev/permissive-2-0/": "names the licence of the data returned",
  "https://www.apache.org/licenses/LICENSE-2.0": "names the licence of the data returned",
  "https://docs.overturemaps.org/attribution/": "attribution Overture Maps asks for; requests go to its public bucket",
  "https://console.anthropic.com/settings/billing": "tells the operator where to add credit, in lib/anthropic-client.ts",
  "https://serper.dev/": "where the price of a search was read, in lib/call-cost.ts; requests go to google.serper.dev",
};
/**
 * Files that may start a program, because the program is always the same file
 * of ours: { the file: the file it starts }. The walk goes into that file
 * as if it were imported, so its hosts need terms records like any other.
 * Anything else the file starts is still refused (startsOnly below). A reviewer
 * reads every line added here.
 */
export const OWN_WORKERS = {
  // DuckDB over Overture's open place data, in its own process to keep its memory out of the API's.
  "apps/api/src/capabilities/lib/overture-places/client.ts": "apps/api/src/capabilities/lib/overture-places/worker.ts",
};
const NETWORK_MODULES = /^(?:node:)?(?:dns|dns\/promises|net|tls|http|https|http2|dgram)$|^(?:undici|ws|whoiser|axios|got|node-fetch)$/;
/** Every URL in a piece of text whose host is written out. */
const urlsIn = text => [...text.matchAll(URLS)].map(([url, host]) => ({ host: host.replace(/\.$/, "").toLowerCase(), url })).filter(u => HOST.test(u.host));

function sourceFiles(root, dir = CAPS, out = []) {
  if (!existsSync(join(root, dir))) return out;
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) sourceFiles(root, path, out);
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") && !entry.name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

/** The callee's last name: fetch, globalThis.fetch and deps.fetch all give "fetch". */
function calleeName(call) {
  const e = call.expression;
  return ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : "";
}

function parse(root, path) {
  const code = readFileSync(join(root, path), "utf8");
  const tree = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
  const info = { path, tree, registers: [], imports: [], hosts: [], metered: [], paid: [], runs: [], strings: [],
    unnamedVendor: false, dynamicRun: undefined, network: false, isRegistry: false };
  const consts = new Map(), renamed = new Map();
  const collect = node => {
    if (ts.isImportSpecifier(node) && node.propertyName) renamed.set(node.name.text, node.propertyName.text);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const value = literal(ts.isAsExpression(node.initializer) ? node.initializer.expression : node.initializer);
      if (value !== undefined) consts.set(node.name.text, value);
    }
    if (ts.isFunctionDeclaration(node) && node.name?.text === "registerCapability") info.isRegistry = true;
    ts.forEachChild(node, collect);
  };
  collect(tree);
  const value = node => node && (literal(node) ?? (ts.isIdentifier(node) ? consts.get(node.text) : undefined));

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
    }
    if (ts.isCallExpression(node)) {
      const name = renamed.get(calleeName(node)) ?? calleeName(node);
      const first = value(node.arguments[0]);
      if ((node.expression.kind === ts.SyntaxKind.ImportKeyword || name === "require") && first) info.imports.push(first);
      if (name === "registerCapability" && first) info.registers.push(first);
      if (name === "getDirectExecutor" || name === "getExecutor") {
        if (first) info.runs.push(first); else info.dynamicRun = node;
      }
      // The shared client passes on a vendor id it was given; anyone else must write it out.
      if (!TRANSPORT.has(path)) {
        if (name === "meteredVendorFetch" || name === "vendorReachabilityFetch") { if (first) info.metered.push(first); else info.unnamedVendor = true; }
        if (name === "assertPaidCallAllowed") info.paid.push(first ?? "a paid provider");
      }
      if (name === "browserlessFetch") info.metered.push("browserless");
      if (/fetch/i.test(name)) info.network = true;
    }
    // Any text: a string, or a piece of a template.
    if (ts.isTemplateLiteralToken(node) || ts.isStringLiteral(node)) info.hosts.push(...urlsIn(node.text));
    if (literal(node) !== undefined) info.strings.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return info;
}

/**
 * Does this file start only `worker`? It may import nothing but fork from
 * child_process, call it once, and name no file but the worker (and its
 * compiled .js) outside its imports.
 */
function startsOnly({ tree, path }, worker) {
  let forks = 0, other = false;
  const named = new Set();
  const visit = node => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause, bindings = clause?.namedBindings;
      if (/^(?:node:)?child_process$/.test(node.moduleSpecifier.text) && !clause?.isTypeOnly) {
        if (clause?.name || !bindings || !ts.isNamedImports(bindings) || bindings.elements.some(e => !e.isTypeOnly && (e.propertyName || e.name.text !== "fork"))) other = true;
      }
      return;
    }
    if (ts.isIdentifier(node) && node.text === "fork") {
      if (ts.isCallExpression(node.parent) && node.parent.expression === node) forks++; else other = true;
    }
    if (ts.isStringLiteralLike(node) && /^(?:node:)?child_process$/.test(node.text)) other = true;
    if (ts.isStringLiteralLike(node) && /\.[cm]?[jt]s$/.test(node.text) && node.text.includes("/")) named.add(posix.join(dirname(path), node.text).replace(/\.js$/, ".ts"));
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return !other && forks === 1 && named.size === 1 && named.has(worker);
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
 * @returns {{ executor: string[], hosts: Map<string, {url: string, file: string}[]>, metered: string[], paid: string[],
 *   open: {node: ts.Node, why: string}[], unnamedVendor: string[], imports: {specifier: string, file: string}[], unread: {specifier: string, file: string}[], network: boolean }}
 */
export function upstreamsOf(slug, index) {
  const hosts = new Map();
  const metered = new Set(), paid = new Set();
  const unnamedVendor = [], imports = [];
  const open = [];
  const unread = [];
  let network = false;
  const seen = new Set();
  const reached = [];
  const add = (host, url, file) => {
    if (Object.keys(NOT_REQUESTED).some(start => url.startsWith(start))) return;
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
    for (const id of file.paid) paid.add(id);
    if (file.unnamedVendor) unnamedVendor.push(path);
    network ||= file.network;
    reached.push(file);
    const runs = file.dynamicRun ? file.strings.filter(s => index.bySlug.has(s)) : file.runs;
    if (file.dynamicRun && !runs.length) open.push({ node: file.dynamicRun, why: "runs another tool whose slug is not written in the file" });
    for (const other of runs) for (const next of index.bySlug.get(other) ?? []) walk(next);
    for (const specifier of file.imports) {
      if (SDK_HOSTS[specifier]) { add(SDK_HOSTS[specifier], `https://${SDK_HOSTS[specifier]}/`, path); network = true; }
      if (NETWORK_MODULES.test(specifier)) network = true;
      if (/^(?:node:)?child_process$/.test(specifier) && OWN_WORKERS[path] && startsOnly(file, OWN_WORKERS[path])) { walk(OWN_WORKERS[path]); continue; }
      if (!specifier.startsWith(".")) { imports.push({ specifier, file: path }); continue; }
      // TypeScript is imported under the name it compiles to: ./x.js is x.ts, ./x.mjs is x.mts.
      const target = [specifier.replace(/\.(m?)js$/, ".$1ts"), specifier].map(s => posix.join(dirname(path), s))
        .find(p => statSync(resolve(index.root, p), { throwIfNoEntry: false })?.isFile());
      if (target) walk(target); else unread.push({ specifier, file: path });
    }
  };
  const executor = index.bySlug.get(slug) ?? [];
  executor.forEach(walk);
  const traced = traceRequests(reached.map(f => (f.index ??= indexFile(f.tree))));
  for (const { host, url, tree } of traced.hosts) add(host, url, tree.fileName);
  return { executor, hosts, metered: [...metered], paid: [...paid], unnamedVendor, imports, open: [...open, ...traced.open], unread, network };
}
