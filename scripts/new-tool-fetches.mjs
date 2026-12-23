/**
 * Where does each request a tool makes go? Used by new-tool-upstreams.mjs.
 *
 * For every fetch, and every http(s).request or .get, in the files a tool
 * reaches, this traces the address back through constants, concatenation,
 * templates, helper functions and their callers. It returns the hosts written
 * without a scheme that end up in an address, and every request whose address
 * does not start from a host written in the code: `open`.
 *
 * It reads names, not types: two functions with one name are treated as one.
 * What it cannot trace it reports as open, so the author writes the host out.
 *
 * Not seen, so for the reviewer:
 * - DNS, WHOIS and raw socket calls, and client libraries that open their own
 *   connection (only the Anthropic SDK is known, by its import);
 * - an address sent inside a request body, such as a page a vendor fetches for us;
 * - fetch handed on as a value (urls.map(fetch)) or kept under another name;
 * - where a written host redirects to;
 * - "https://a.example" + x, where x could lengthen the host: a complete host
 *   followed by + is taken as finished.
 */
import ts from "typescript";

const FULL = /^(?:https?|wss?):\/\/(?:[a-z0-9_-]+\.)+[a-z]{2,}(?=[/?#:]|$)/i;
const SCHEME_ONLY = /^(?:https?|wss?):\/\/[^/?#:\s]*$/i;
const HOST = /^(?:[a-z0-9_-]+\.)+[a-z]{2,}(?=[/?#:]|$)/i;
/** The request functions and which argument is the address. Helpers around them are found by tracing. */
const REQUEST = new Map([["fetch", 0], ["safeFetch", 0], ["followRedirects", 0], ["fetchRenderedHtml", 0], ["fetchRenderedHtmlFresh", 0],
  ["fetchPage", 0], ["fetchCompanyPage", 0], ["assertPlainPreflightAllowed", 0], ["meteredVendorFetch", 1], ["browserlessFetch", 0], ["WebSocket", 0], ["EventSource", 0]]);
/** Files that carry out a request someone else addressed: those callers are traced instead. */
export const TRANSPORT = new Set(["apps/api/src/lib/safe-fetch.ts", "apps/api/src/lib/robots-txt.ts",
  "apps/api/src/lib/metered-vendor-fetch.ts", "apps/api/src/capabilities/lib/web-provider.ts"]);
const HTTP_MODULE = /^(?:(?:node:)?https?|undici)$/;
/** Methods and properties that leave the start of an address alone. */
const KEEPS_START = new Set(["toString", "href", "trim", "replace", "replaceAll", "concat", "toLowerCase", "valueOf"]);
const MAX_DEPTH = 24;

const isFunction = n => ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n);
const literal = n => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : undefined;
const propName = n => n && (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) ? n.text : undefined);
const calleeName = call => ts.isIdentifier(call.expression) ? call.expression.text
  : ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;
const unwrap = n => {
  while (n && (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isAwaitExpression(n) || ts.isSatisfiesExpression?.(n))) n = n.expression;
  return n;
};
function functionName(fn) {
  if (fn.name) return propName(fn.name);
  const p = fn.parent;
  if (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p)) return propName(p.name);
  return undefined;
}
function enclosingFunction(node) {
  for (let n = node.parent; n; n = n.parent) if (isFunction(n)) return n;
  return undefined;
}

/** One file's declarations, calls and assignments, by name. */
export function indexFile(tree) {
  const out = { tree, functions: new Map(), calls: [], variables: new Map(), assignments: new Map(), rehosted: [], values: new Set(), httpNames: new Set() };
  const push = (map, key, value) => { if (key !== undefined) map.set(key, [...(map.get(key) ?? []), value]); };
  const visit = node => {
    if (ts.isImportDeclaration(node)) {
      if (HTTP_MODULE.test(node.moduleSpecifier.text) && node.importClause) {
        const { name, namedBindings } = node.importClause;
        if (name) out.httpNames.add(name.text);
        if (namedBindings && ts.isNamespaceImport(namedBindings)) out.httpNames.add(namedBindings.name.text);
        else for (const e of namedBindings?.elements ?? []) out.httpNames.add(e.name.text);
      }
      return;
    }
    if (isFunction(node)) push(out.functions, functionName(node), node);
    if (ts.isVariableDeclaration(node)) {
      if (ts.isIdentifier(node.name)) push(out.variables, node.name.text, node);
      else for (const e of node.name.elements) if (ts.isBindingElement(e) && ts.isIdentifier(e.name)) push(out.variables, e.name.text, e);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) push(out.assignments, node.left.text, node.right);
    if (ts.isCallExpression(node) || (ts.isNewExpression(node) && REQUEST.has(calleeName(node)))) out.calls.push(node);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left)
      && ["host", "hostname", "href"].includes(node.left.name.text) && ts.isIdentifier(node.left.expression)) out.rehosted.push(node);
    if (ts.isIdentifier(node) && !(ts.isCallExpression(node.parent) && node.parent.expression === node) && node.parent.name !== node && !ts.isExportSpecifier(node.parent)) out.values.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return out;
}

/** @param files indexFile() results for every file the tool reaches */
export function traceRequests(files) {
  const hosts = [];
  const open = [];
  const inFile = new Map(files.map(f => [f.tree, f]));
  const fileOf = node => inFile.get(node.getSourceFile());
  const functionsNamed = (name, near) => near.functions.get(name) ?? files.flatMap(f => f.functions.get(name) ?? []);
  const callsTo = name => files.flatMap(f => f.calls.filter(c => calleeName(c) === name));

  /** What an identifier stands for: { expr, path } nodes, a { param } or nothing. */
  function lookup(id) {
    const name = id.text;
    for (let fn = enclosingFunction(id); fn; fn = enclosingFunction(fn)) {
      for (const [index, p] of fn.parameters.entries()) {
        if (ts.isIdentifier(p.name) && p.name.text === name) return { param: { fn, index, path: [], fallback: p.initializer } };
        if (ts.isObjectBindingPattern(p.name)) for (const e of p.name.elements) {
          if (ts.isIdentifier(e.name) && e.name.text === name) return { param: { fn, index, path: [propName(e.propertyName ?? e.name)], fallback: e.initializer } };
        }
      }
      const local = declared(id, fn);
      if (local) return local;
    }
    const file = fileOf(id);
    const top = declared(id, undefined);
    if (top) return top;
    const elsewhere = files.filter(f => f !== file).flatMap(f => (f.variables.get(name) ?? []).filter(d => !enclosingFunction(d)));
    return elsewhere.length ? { nodes: elsewhere.flatMap(sources) } : undefined;
  }
  function declared(id, fn) {
    const file = fileOf(id);
    const rows = (file.variables.get(id.text) ?? []).filter(d => enclosingFunction(d) === fn);
    if (!rows.length) return undefined;
    const later = (file.assignments.get(id.text) ?? []).filter(r => !fn || within(r, fn)).map(expr => ({ expr, path: [] }));
    return { nodes: [...rows.flatMap(sources), ...later] };
  }
  const within = (node, fn) => { for (let n = node; n; n = n.parent) if (n === fn) return true; return false; };
  function sources(d) {
    if (ts.isBindingElement(d)) {
      const holder = d.parent.parent;
      const key = ts.isArrayBindingPattern(d.parent) ? "*" : propName(d.propertyName ?? d.name);
      const expr = holder.initializer ?? loopSource(holder);
      const path = holder.initializer ? [key] : ["*", key];
      return [...(expr ? [{ expr, path }] : [{}]), ...(d.initializer ? [{ expr: d.initializer, path: [] }] : [])];
    }
    if (d.initializer) return [{ expr: d.initializer, path: [] }];
    const loop = loopSource(d);
    return loop ? [{ expr: loop, path: ["*"] }] : [];
  }
  const loopSource = d => ts.isForOfStatement(d.parent.parent) ? d.parent.parent.expression : undefined;

  const OPEN = [{ open: true }];
  /**
   * The outcomes of an address expression: { ok }, { open } or { param }.
   * `path` is what is read off the value; `asHost` means a scheme came before it.
   */
  function trace(node, path, asHost, depth) {
    node = unwrap(node);
    if (!node || depth > MAX_DEPTH) return OPEN;
    const next = (n, p = path, h = asHost) => trace(n, p, h, depth + 1);

    if (path.length) {
      const [key, ...rest] = path;
      if (ts.isObjectLiteralExpression(node)) {
        const hit = node.properties.filter(p => ts.isSpreadAssignment(p) || key === "*" || propName(p.name) === key);
        if (!hit.length) return OPEN;
        return hit.flatMap(p => ts.isPropertyAssignment(p) ? next(p.initializer, rest)
          : ts.isShorthandPropertyAssignment(p) ? next(p.name, rest) : ts.isSpreadAssignment(p) ? next(p.expression, path) : OPEN);
      }
      if (ts.isArrayLiteralExpression(node)) return node.elements.length ? node.elements.flatMap(e => ts.isSpreadElement(e) ? next(e.expression, path) : next(e, rest)) : OPEN;
    } else {
      const text = literal(node);
      if (text !== undefined) return written(text, asHost, node);
      if (ts.isTemplateExpression(node)) {
        const head = node.head.text;
        const span = node.templateSpans[0];
        if (!head) return next(span.expression);
        if (!asHost && SCHEME_ONLY.test(head) && !FULL.test(`${head}/`)) return /\/\/$/.test(head) ? next(span.expression, [], true) : OPEN;
        if (!asHost && SCHEME_ONLY.test(head)) return OPEN; // https://a.b${x}: the host goes on
        return written(head, asHost, node);
      }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const parts = []; // a + b + c, left to right
        for (let n = node; ; n = unwrap(n.left)) {
          if (!(ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken)) { parts.unshift(n); break; }
          parts.unshift(n.right);
        }
        const start = literal(parts[0]);
        if (!asHost && start !== undefined && /^(?:https?|wss?):\/\/$/i.test(start)) return next(parts[1], [], true);
        if (start !== undefined && SCHEME_ONLY.test(start) && !/^[/?#:]/.test(literal(parts[1]) ?? "/")) return OPEN;
        return next(parts[0]);
      }
      if (ts.isNewExpression(node)) {
        if (!ts.isIdentifier(node.expression) || node.expression.text !== "URL") return OPEN;
        const [address, base] = node.arguments ?? [];
        // new URL(x, base): an x that is a full address wins over the base.
        const start = address && (literal(unwrap(address)) ?? (ts.isTemplateExpression(unwrap(address)) ? unwrap(address).head.text : ""));
        return base && start && !/^(?:\/\/|[a-z][a-z0-9+.-]*:)/i.test(start) ? next(base) : next(address);
      }
    }
    if (ts.isConditionalExpression(node)) return [...next(node.whenTrue), ...next(node.whenFalse)];
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) return [...next(node.left), ...next(node.right)];
    if (ts.isIdentifier(node)) {
      const found = lookup(node);
      if (found?.param) return [{ param: { ...found.param, path: [...found.param.path, ...path] }, asHost }];
      if (!found?.nodes.length) return OPEN;
      return found.nodes.flatMap(s => s.expr ? next(s.expr, [...s.path, ...path]) : OPEN);
    }
    if (ts.isPropertyAccessExpression(node)) {
      return !path.length && KEEPS_START.has(node.name.text) ? next(node.expression) : next(node.expression, [node.name.text, ...path]);
    }
    if (ts.isElementAccessExpression(node)) return next(node.expression, [literal(node.argumentExpression) ?? "*", ...path]);
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      if (name === "String" || name === "encodeURI") return next(node.arguments[0]);
      if (ts.isPropertyAccessExpression(node.expression)) {
        if (KEEPS_START.has(name)) return next(node.expression.expression);
        if (name === "freeze") return next(node.arguments[0]);
        if (["filter", "slice", "sort", "reverse"].includes(name)) return next(node.expression.expression);
        if (["values", "entries"].includes(name)) return next(node.arguments[0] ?? node.expression.expression);
        if (name === "join" ) return next(node.expression.expression, ["*"]);
      }
      const targets = name ? functionsNamed(name, fileOf(node)) : [];
      if (!targets.length) return OPEN;
      return targets.flatMap(fn => returns(fn)).flatMap(expr => next(expr)).flatMap(o => (o.param && targets.includes(o.param.fn) ? bind(o, node, depth) : [o]));
    }
    return OPEN;
  }
  function written(text, asHost, node) {
    if (!(asHost ? HOST : FULL).test(text)) return OPEN;
    if (asHost) hosts.push({ host: text.match(HOST)[0].toLowerCase(), url: `https://${text}`, tree: node.getSourceFile() });
    return [{ ok: true }];
  }
  /** A parameter's outcomes, given one call to its function. */
  function bind({ param, asHost }, call, depth) {
    const arg = call.arguments[param.index];
    const given = arg ? trace(arg, param.path, asHost, depth + 1) : [];
    // A default only counts when the call leaves the value out, but which calls do is not always visible.
    return param.fallback && (!arg || param.path.length) ? [...given.filter(o => !o.open), ...trace(param.fallback, param.path.slice(1), asHost, depth + 1)] : arg ? given : OPEN;
  }
  function returns(fn) {
    if (fn.body && !ts.isBlock(fn.body)) return [fn.body];
    const out = [];
    const visit = n => {
      if (isFunction(n)) return;
      if (ts.isReturnStatement(n) && n.expression && n.expression.kind !== ts.SyntaxKind.NullKeyword) out.push(n.expression);
      ts.forEachChild(n, visit);
    };
    if (fn.body) visit(fn.body);
    return out;
  }

  const report = call => open.push({ tree: call.getSourceFile(), call });
  /** Follow a parameter to everyone who passes it. */
  function settle(outcomes, call, seen) {
    for (const o of outcomes) {
      if (o.open) report(call);
      if (!o.param) continue;
      const { fn, index, path } = o.param;
      const key = `${fn.getSourceFile().fileName}:${fn.pos}:${index}:${path}`;
      if (seen.has(key)) continue;
      const deeper = new Set(seen).add(key);
      const name = functionName(fn);
      const callers = name ? callsTo(name) : [];
      const list = ts.isCallExpression(fn.parent) && ts.isPropertyAccessExpression(fn.parent.expression) && index === 0
        && ["map", "forEach", "flatMap", "some", "find"].includes(fn.parent.expression.name.text) ? fn.parent.expression.expression : undefined;
      if (list) settle(trace(list, ["*", ...path], o.asHost, 0), call, deeper);
      else if (callers.length) for (const c of callers) settle(bind(o, c, 0), c, deeper);
      // Nobody calls it by name: the tool's own handler or a callback, unless it is simply unused here.
      else if (!name || files.some(f => f.values.has(name))) report(call);
    }
  }
  for (const file of files) {
    if (TRANSPORT.has(file.tree.fileName)) continue;
    for (const call of file.calls) {
      const name = calleeName(call);
      const root = ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : call.expression;
      const http = ["request", "get", "stream"].includes(name) && ts.isIdentifier(root) && file.httpNames.has(root.text);
      // A fetch passed in under another name (fetchImpl, deps.doFetch) has no function here to trace into.
      const position = REQUEST.get(name) ?? (http || (/fetch(?:er|fn|impl)?$/i.test(name ?? "") && !functionsNamed(name, file).length) ? 0 : undefined);
      const target = position === undefined ? undefined : unwrap(call.arguments?.[position]);
      if (!target) continue;
      if (http) {
        // An address, or options that name the host: whichever leads somewhere.
        const ways = [trace(target, [], false, 0), trace(target, ["hostname"], true, 0), trace(target, ["host"], true, 0)];
        settle(ways.find(way => way.some(o => !o.open)) ?? OPEN, call, new Set());
      } else settle(trace(target, [], false, 0), call, new Set());
    }
    // const url = new URL("https://known.example"); url.hostname = x;
    for (const change of file.rehosted) {
      const isUrl = (file.variables.get(change.left.expression.text) ?? []).some(d => { const v = unwrap(d.initializer); return v && ts.isNewExpression(v) && v.expression.getText() === "URL"; });
      if (isUrl) settle(trace(change.right, [], change.left.name.text !== "href", 0), change, new Set());
    }
  }
  return { hosts, open: [...new Map(open.map(o => [o.call, o])).values()] };
}
