/**
 * An aid for the terms check, used by new-tool-upstreams.mjs. That file holds
 * every host written in the code to the terms register; this one points at the
 * requests whose address is not written there, so a person looks at them.
 *
 * From each request it follows the address back through constants, templates,
 * helper functions and their callers. It returns the hosts that were written
 * without a scheme, and the places where the trail ends without a written host.
 * Those places need one sentence in the manifest (`upstream_note`).
 *
 * It reads names, not types, and gives up after BUDGET steps. It does not see:
 * - a helper picked from a map (HANDLERS[kind](url)), or fetch handed on as a
 *   value or injected: urls.map(fetch), (deps.fetch ?? fetch)(url), or http
 *   loaded with import();
 * - a host written without a scheme in a request made with axios or another
 *   client not in REQUEST: axios.get(`https://${HOST}/v1`);
 * - a module whose name is computed: import(name);
 * - an address changed after it was made: list.push(url), options.url = url,
 *   Object.assign;
 * - an address inside a request body, such as a page a vendor fetches for us;
 * - where a written host redirects to;
 * - DNS, WHOIS and raw sockets, and client libraries with their own connection;
 * - "https://a.example" + x, where x could lengthen the host, or
 *   BASE + "../x", which leaves the path;
 * - code run in a worker thread;
 * - that a vendor charges, when nothing here says so: it is not marked paid in
 *   dependency-manifest.ts, has no metered_id in its terms record, and no file
 *   guards the call with assertPaidCallAllowed.
 * The independent reviewer of each new tool looks for those (REVIEW.md).
 */
import ts from "typescript";

const FULL = /^(?:https?|wss?):\/\/(?:[a-z0-9_-]+\.)+[a-z]{2,}(?=[/?#:]|$)/i;
const SCHEME = /^(?:https?|wss?):\/\/$/i;
const UNFINISHED = /^(?:https?|wss?):\/\/[^/?#:]*$/i;
const HOST = /^(?:[a-z0-9_-]+\.)+[a-z]{2,}(?=[/?#:]|$)/i;
const BUDGET = 3000;
/** The request functions and which argument is the address. Helpers around them are found by following names. */
const REQUEST = new Map([["fetch", 0], ["safeFetch", 0], ["followRedirects", 0], ["fetchRenderedHtml", 0], ["fetchRenderedHtmlFresh", 0],
  ["fetchPage", 0], ["fetchCompanyPage", 0], ["assertPlainPreflightAllowed", 0], ["meteredVendorFetch", 1], ["browserlessFetch", 0], ["WebSocket", 0], ["EventSource", 0]]);
/** Files that carry out a request someone else addressed: those callers are followed instead. */
export const TRANSPORT = new Set(["apps/api/src/lib/safe-fetch.ts", "apps/api/src/lib/robots-txt.ts",
  "apps/api/src/lib/metered-vendor-fetch.ts", "apps/api/src/capabilities/lib/web-provider.ts"]);
const HTTP_MODULE = /^(?:(?:node:)?https?|undici)$/;
/** Methods and properties that leave the start of an address alone. */
const KEEPS_START = new Set(["toString", "href", "trim", "replace", "replaceAll", "concat", "toLowerCase", "valueOf", "filter", "slice", "sort", "reverse"]);

const K = ts.SyntaxKind;
/** A value that is left out: nothing to follow, and nothing to report. */
const ABSENT = ts.factory.createNull();
const isFunction = n => ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n);
const isBinary = (n, ...kinds) => ts.isBinaryExpression(n) && kinds.includes(n.operatorToken.kind);
export const literal = n => n && ts.isStringLiteralLike(n) ? n.text : undefined;
const nameOf = n => n && (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) ? n.text : undefined);
const unwrap = n => {
  while (n && (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isAwaitExpression(n) || ts.isSatisfiesExpression(n))) n = n.expression;
  return n;
};
const functionName = fn => nameOf(fn.name ?? fn.parent.name);
const isMember = fn => ts.isMethodDeclaration(fn) || ts.isPropertyAssignment(fn.parent) || ts.isPropertyDeclaration(fn.parent);
const enclosing = node => ts.findAncestor(node.parent, isFunction);

/** One file's declarations, calls and assignments. */
export function indexFile(tree) {
  const out = { tree, functions: [], calls: [], variables: [], assigned: [], rehosted: [], values: new Set(), http: new Set(), alias: new Map(), spaces: new Set() };
  const visit = node => {
    if (ts.isImportDeclaration(node)) {
      const { name, namedBindings: bound } = node.importClause ?? {};
      const locals = [name?.text, bound?.name?.text, ...(bound?.elements ?? []).map(e => e.name.text)].filter(Boolean);
      if (HTTP_MODULE.test(node.moduleSpecifier.text)) locals.forEach(l => out.http.add(l));
      if (bound?.name) out.spaces.add(bound.name.text);
      for (const e of bound?.elements ?? []) if (e.propertyName) out.alias.set(e.name.text, e.propertyName.text);
      return;
    }
    if (isFunction(node)) out.functions.push(node);
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) out.calls.push(node);
    if ((ts.isVariableDeclaration(node) || ts.isBindingElement(node)) && ts.isIdentifier(node.name)) out.variables.push(node);
    if (isBinary(node, K.EqualsToken)) {
      if (ts.isIdentifier(node.left)) out.assigned.push(node);
      else if (ts.isPropertyAccessExpression(node.left) && ["host", "hostname", "href", "pathname"].includes(node.left.name.text)) out.rehosted.push(node);
    }
    if (ts.isIdentifier(node) && !(ts.isCallExpression(node.parent) && node.parent.expression === node) && node.parent.name !== node && !ts.isExportSpecifier(node.parent)) out.values.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return out;
}

/** @param files indexFile() results for every file the tool reaches */
export function traceRequests(files) {
  const byTree = new Map(files.map(f => [f.tree, f]));
  const fileOf = node => byTree.get(node.getSourceFile());
  const calls = files.flatMap(f => f.calls);
  const functions = files.flatMap(f => f.functions);
  const calleeName = call => ts.isIdentifier(call.expression) ? fileOf(call).alias.get(call.expression.text) ?? call.expression.text
    : ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;
  /** Could this call run this function? x.get() never runs a plain function get(), and a file's own function wins. */
  function runs(call, fn) {
    const name = calleeName(call);
    if (!name || name !== functionName(fn)) return false;
    const object = call.expression.expression;
    const plain = !object || (ts.isIdentifier(object) && fileOf(call).spaces.has(object.text));
    if (plain === isMember(fn)) return false;
    return !plain || fileOf(call) === fileOf(fn) || !fileOf(call).functions.some(own => !isMember(own) && functionName(own) === name);
  }

  // A step is { node, path, bare, soft }: an expression, the properties still to
  // read off it, whether a scheme came before it, whether it may be absent, and
  // the relative addresses new URL() resolves against it, innermost first.
  // follow() returns the steps after it; undefined means the trail ends here.
  const from = ({ path, bare, soft, onto }) => (node, p = path, b = bare, s = soft, o = onto) => [{ node, path: p, bare: b, soft: s, onto: o }];
  function follow(at) {
    const { path, bare, soft } = at, node = unwrap(at.node), go = from(at);
    if (!node) return undefined;
    if (node.kind === K.NullKeyword || (ts.isIdentifier(node) && node.text === "undefined")) return [];
    if (ts.isConditionalExpression(node)) return [...go(node.whenTrue), ...go(node.whenFalse)];
    if (isBinary(node, K.BarBarToken, K.QuestionQuestionToken)) return [...go(node.left), ...go(node.right)];
    if (ts.isIdentifier(node)) return named(node, at);
    if (ts.isPropertyAccessExpression(node)) return !path.length && KEEPS_START.has(node.name.text) ? go(node.expression) : go(node.expression, [node.name.text, ...path]);
    if (ts.isElementAccessExpression(node)) return go(node.expression, [literal(node.argumentExpression) ?? "*", ...path]);
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      if (["String", "encodeURI", "freeze"].includes(name)) return go(node.arguments[0]);
      const targets = functions.filter(fn => runs(node, fn));
      if (targets.length) return targets.every(fn => returned(fn).length) ? targets.flatMap(returned).flatMap(value => go(value)) : undefined;
      if (!ts.isPropertyAccessExpression(node.expression)) return undefined;
      if (KEEPS_START.has(name)) return go(node.expression.expression);
      if (["values", "entries"].includes(name)) return go(node.arguments[0] ?? node.expression.expression);
      return name === "join" ? go(node.expression.expression, ["*"]) : undefined;
    }
    if (path.length) {
      const [key, ...rest] = path;
      if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(e => ts.isSpreadElement(e) ? go(e.expression) : go(e, rest));
      if (!ts.isObjectLiteralExpression(node)) return undefined;
      const hits = node.properties.filter(p => !ts.isSpreadAssignment(p) && (key === "*" || nameOf(p.name) === key));
      const spreads = node.properties.filter(ts.isSpreadAssignment);
      if (!hits.length && !spreads.length) return soft ? [] : undefined;
      // { url } stands for the variable url; the name itself is followed.
      return [...hits.flatMap(p => go(p.initializer ?? p.name, rest)), ...spreads.flatMap(p => go(p.expression, path, bare, soft || hits.length > 0))];
    }
    if (literal(node) !== undefined) return written(literal(node), at);
    if (ts.isTemplateExpression(node)) {
      const head = node.head.text, next = node.templateSpans[0].expression;
      if (!head) return go(next);
      if (!bare && SCHEME.test(head)) return go(next, [], true);
      return !bare && UNFINISHED.test(head) ? undefined : written(head, at); // https://a.b${x}: the host goes on
    }
    if (isBinary(node, K.PlusToken)) return !bare && SCHEME.test(literal(unwrap(node.left)) ?? "") ? go(node.right, [], true) : go(node.left);
    if (ts.isNewExpression(node) && node.expression.getText() === "URL") {
      const [address, base] = node.arguments;
      const start = startOf(address); // a full address wins over the base
      return base && start && !/^(?:\/\/|[a-z][a-z0-9+.-]*:)/i.test(start) ? go(base, path, bare, soft, [start, ...at.onto]) : go(address);
    }
    return undefined;
  }
  function written(text, at) {
    if (!(at.bare ? HOST : FULL).test(text)) return undefined;
    if (at.bare || at.onto.length) {
      // new URL("/x", "https://a.example/data/") is https://a.example/x: the terms record must cover that path.
      let url = at.bare ? `https://${text}` : text;
      try { url = at.onto.reduce((base, address) => new URL(address, base).href, url); } catch { return undefined; }
      at.hosts.push({ host: url.replace(/^\w+:\/\//, "").match(HOST)[0].toLowerCase(), url, tree: at.node.getSourceFile() });
    }
    return [];
  }
  /** The text an expression starts with, if it is written there or in a constant. */
  function startOf(node, depth = 0) {
    node = unwrap(node);
    if (!node || depth > 3) return undefined;
    if (ts.isTemplateExpression(node)) return node.head.text;
    if (isBinary(node, K.PlusToken)) return startOf(node.left, depth + 1);
    if (ts.isIdentifier(node)) return startOf(fileOf(node).variables.find(d => d.name.text === node.text)?.initializer, depth + 1);
    return literal(node);
  }

  /** What a name stands for: a parameter, a variable here, or one exported elsewhere. */
  function named(id, at) {
    const file = fileOf(id), go = from(at);
    for (let fn = enclosing(id); ; fn = enclosing(fn)) {
      const assigned = file.assigned.filter(a => a.left.text === id.text && (!fn || ts.findAncestor(a, n => n === fn))).flatMap(a => go(a.right));
      const given = fn && passed(id.text, fn, at);
      if (given) return given.length ? [...given, ...assigned] : undefined;
      const here = file.variables.filter(d => d.name.text === id.text && enclosing(d) === fn && !ts.isParameter(ts.isBindingElement(d) ? ts.walkUpBindingElementsAndPatterns(d) : d));
      if (here.length) { const found = [...here.flatMap(d => valueOf(d, at)), ...assigned]; return found.length ? found : undefined; }
      if (!fn) break;
    }
    const space = file.spaces.has(id.text);
    const name = space ? at.path[0] : file.alias.get(id.text) ?? id.text;
    const found = files.filter(f => f !== file).flatMap(f => f.variables).filter(d => d.name.text === name && !enclosing(d));
    return found.length ? found.flatMap(d => valueOf(d, { ...at, path: space ? at.path.slice(1) : at.path })) : undefined;
  }
  function valueOf(d, at) {
    const go = from(at), path = at.path;
    const loop = holder => ts.isForOfStatement(holder.parent?.parent ?? holder) ? holder.parent.parent.expression : undefined;
    if (!ts.isBindingElement(d)) return d.initializer ? go(d.initializer, path) : loop(d) ? go(loop(d), ["*", ...path]) : [];
    const holder = d.parent.parent;
    const key = ts.isArrayBindingPattern(d.parent) ? "*" : nameOf(d.propertyName ?? d.name);
    const source = holder.initializer ? go(holder.initializer, [key, ...path], undefined, !!d.initializer) : loop(holder) ? go(loop(holder), ["*", key, ...path]) : [];
    return [...source, ...(d.initializer ? go(d.initializer, path) : [])];
  }
  /** A parameter, followed to everyone who calls the function by name. An empty list means the trail ends. */
  function passed(name, fn, at) {
    const go = from(at), { path, soft } = at;
    for (const [index, p] of fn.parameters.entries()) {
      const element = ts.isObjectBindingPattern(p.name) ? p.name.elements.find(e => nameOf(e.name) === name) : undefined;
      if (!element && nameOf(p.name) !== name) continue;
      const read = element ? [nameOf(element.propertyName ?? element.name), ...path] : path;
      const fallback = element ? element.initializer : p.initializer;
      const steps = fallback ? go(fallback) : [];
      const list = ts.isCallExpression(fn.parent) && index === 0 && ts.isPropertyAccessExpression(fn.parent.expression)
        && ["map", "forEach", "flatMap", "some", "find"].includes(fn.parent.expression.name.text) ? fn.parent.expression.expression : undefined;
      if (list) return go(list, ["*", ...read]);
      const callers = calls.filter(c => runs(c, fn));
      for (const { arguments: args } of callers) {
        if (args?.[index]) steps.push(...go(args[index], read, undefined, soft || !!fallback));
        else if (!fallback) { if (!soft) return []; steps.push(...go(ABSENT)); }
      }
      // Nobody calls it by name: the tool's own handler or a callback. A helper that is not used at all is left out.
      const own = functionName(fn), used = !own || files.some(f => f.values.has(own));
      return callers.length ? steps : used ? [] : go(ABSENT);
    }
    return undefined;
  }
  function returned(fn) {
    if (!fn.body || !ts.isBlock(fn.body)) return fn.body ? [fn.body] : [];
    const out = [];
    const visit = n => {
      if (isFunction(n)) return;
      if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
      ts.forEachChild(n, visit);
    };
    visit(fn.body);
    return out;
  }

  /** Follow one address to its ends. */
  function trace(node, path = [], bare = false, onto = []) {
    const ends = [], hosts = [], seen = new Map(), queue = [{ node, path, bare, soft: false, onto }];
    for (let steps = 0; queue.length; steps++) {
      const at = queue.pop();
      const key = `${at.path}|${at.bare}|${at.soft}|${at.onto.join(" ")}`;
      if (seen.get(at.node)?.has(key)) continue;
      seen.set(at.node, (seen.get(at.node) ?? new Set()).add(key));
      if (steps > BUDGET) return { hosts, ends: [node], why: `could not be traced in ${BUDGET} steps` };
      const next = at.path.length > 8 ? undefined : follow({ ...at, hosts });
      if (next) queue.push(...next); else ends.push(at.node);
    }
    return { hosts, ends };
  }

  const hosts = [], open = new Map();
  const record = found => {
    hosts.push(...found.hosts);
    for (const node of found.ends) open.set(node, { node, why: found.why ?? "requests an address that is not written in the code" });
  };
  for (const file of files) {
    if (TRANSPORT.has(file.tree.fileName)) continue;
    for (const call of file.calls) {
      const name = calleeName(call);
      const object = call.expression.expression ?? call.expression;
      const http = ["request", "get", "stream"].includes(name) && file.http.has(object.text);
      // A fetch passed in under another name (fetchImpl, deps.doFetch) has no function here to follow.
      const position = REQUEST.get(name) ?? (http || (/fetch(?:er|fn|impl)?$/i.test(name ?? "") && !functions.some(fn => runs(call, fn))) ? 0 : undefined);
      const target = call.arguments?.[position];
      if (!target) continue;
      // http.request takes an address, or options that name the host: whichever leads somewhere.
      const ways = http ? [trace(target), trace(target, ["hostname"], true), trace(target, ["host"], true)] : [trace(target)];
      record(ways.find(way => !way.ends.length) ?? ways[0]);
    }
    // url.hostname = x
    for (const { left, right } of file.rehosted) {
      if (left.name.text !== "pathname") record(trace(right, [], left.name.text !== "href"));
      // A new path on a written host. One that is not written out counts as the bare host.
      else hosts.push(...trace(left.expression, [], false, [`/${(startOf(right) ?? "").replace(/^[\\/]+/, "")}`]).hosts);
    }
  }
  return { hosts, open: [...open.values()] };
}
