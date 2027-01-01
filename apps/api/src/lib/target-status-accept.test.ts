import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { classifyTransactionFailure } from "./transaction-failure-taxonomy.js";
import { isUserInputError } from "./circuit-breaker.js";

// Promise-audit T1 follow-up 41. targetUnavailable(site, status) files a
// site's 4xx as the target's answer: unbilled and never counted against the
// capability. That is only true when Strale's request could not have caused
// the 4xx. The one request header a page fetcher chooses that a site can
// reject is Accept (a 406). Every safeFetch in a tool that calls
// targetUnavailable must therefore accept any content type: Accept unset
// (Node's fetch sends */*) or a value that lists */* with a q above 0.
// Any other request-caused 4xx cannot come from these calls: safeFetch keeps
// Host and SNI on the requested name (421), a GET carries no body (411, 413,
// 417), and the request headers are a few hundred bytes (431).
//
// The check is fail-closed: options or headers it cannot read statically (a
// variable, a spread, a computed key, a shorthand `headers` or `Accept`) fail
// the test rather than pass it, and so does any use of safeFetch other than a
// direct call (an alias, .call, an element access, spread arguments). Both
// functions are found through their import declarations, so importing under
// another name or as a namespace is still seen.
//
// Follow-up 55: a tool can also file a site's 4xx as the target's in its own
// words, without targetUnavailable. web-provider, url-to-markdown and
// tech-stack-detect sent Accept text/html,application/xhtml+xml and built
// messages ("URL returned HTTP n", "Check the URL is correct") that the
// breaker and the failure taxonomy excuse whatever n is, so a 406 of Strale's
// own making was filed as the site's. The guard therefore asks the two
// classifiers themselves, not a copy of their phrases: every string or
// template literal that names an HTTP status is read with 406 in place of each
// interpolation, and a file whose message either classifier excuses is checked
// the same way, and so is a file that sets `targetFault: true` itself. Every
// folder under capabilities/ is scanned. Known limits: a message reads as
// naming a status only when HTTP or status stands just before it, and only
// safeFetch calls are checked (no selected file uses plain fetch today).
const ROOT = new URL("../capabilities/", import.meta.url);
/** capabilities/ and every folder under it, each with its relative path to src/lib. */
function dirsUnder(dir: URL, prefix = "", lib = "../lib/"): { dir: URL; prefix: string; lib: string }[] {
  const subdirs = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith("__"));
  return [{ dir, prefix, lib }, ...subdirs.flatMap(d => dirsUnder(new URL(`${d.name}/`, dir), `${prefix}${d.name}/`, `../${lib}`))];
}
const DIRS = dirsUnder(ROOT);

/** A status Strale's own Accept can draw, put in place of every interpolation. */
const PROBE_STATUS = "406";
const NAMES_STATUS = new RegExp(`(?:HTTP|status)\\W{0,3}${PROBE_STATUS}\\b`, "i");

/** Is a failure with this message excused: not counted against the tool, and filed as the caller's or the target's? */
function excused(message: string): boolean {
  return classifyTransactionFailure(message) === "caller_input" || isUserInputError(message);
}

/** Does the file mark a failure as the target's directly (`targetFault: true`), the flag that leaves it unbilled? */
function setsTargetFault(src: ts.SourceFile): boolean {
  return nodes(src, ts.isPropertyAssignment).some(p => keyName(p.name) === "targetfault" && p.initializer.kind !== ts.SyntaxKind.FalseKeyword);
}

/** Every string or template literal in the file that names an HTTP status, with PROBE_STATUS for each interpolation. */
function statusMessages(src: ts.SourceFile): string[] {
  const out: string[] = [];
  const walk = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
    else if (ts.isTemplateExpression(n)) {
      out.push(n.head.text + n.templateSpans.map(span => PROBE_STATUS + span.literal.text).join(""));
    }
    ts.forEachChild(n, walk);
  };
  walk(src);
  return out.filter(m => NAMES_STATUS.test(m));
}

/**
 * Messages the classifiers excuse for a 406 that can never carry one, by file,
 * exactly as statusMessages reads them. An entry goes here only with its
 * reason, after reading the branch that builds the message; the file's other
 * messages are still checked.
 */
const NEVER_A_4XX: Record<string, { message: string; reason: string }[]> = {
  // Empty since (56): the cvrapi.dk and Companies House 5xx branches were
  // exempted here while the breaker excused any "returned a server error".
  // It now excuses only the target-site shape, so a registry's 5xx is no
  // longer excused and needs no exemption.
};
const exemptIn = (file: string) => new Set((NEVER_A_4XX[file] ?? []).map(e => e.message));


/** Every capability that files a site's status as the target's today (targetUnavailable or its own words). A tool added or removed changes this list on purpose. */
// How many direct safeFetch calls each file makes. Pinned so a call the
// checker cannot see (through another module, or a pattern it does not parse)
// shows up as a count that no longer matches; update a count only after
// reading the new call.
const EXPECTED_CALLS: Record<string, number> = {
  // api-health-check and uptime-check file a temporary failure of the target's
  // name lookup as the target's (2026-12-23). Neither sends an Accept of its
  // own; api-health-check passes the customer's headers as `callerHeaders`. Its
  // second call only asks whether the site answers when robots.txt did not.
  "api-health-check.ts": 2,
  "base64-encode-url.ts": 1,
  "broken-link-check.ts": 1,
  "cookie-scan.ts": 1,
  "domain-contact-extract.ts": 2,
  "domain-reputation.ts": 1,
  "gdpr-website-check.ts": 1,
  "header-security-check.ts": 1,
  // Files a page the browser could not open (no address, refused connection, bad
  // certificate) as the target's failure. Its only plain request is web-provider's
  // first look, which accepts */*; the page itself is loaded by the browser.
  "html-to-pdf.ts": 0,
  "invoice-extract.ts": 1,
  "link-extract.ts": 1,
  "meta-extract.ts": 1,
  "og-image-check.ts": 3,
  // dns-lookup's queries: a domain whose own nameservers do not answer is the
  // target's failure. DNS only, so there is no Accept header to refuse.
  "lib/bounded-dns.ts": 0,
  // Files a page that used up its time or memory as the target's failure. It
  // makes no request itself; "page-speed-test asks through" below covers it.
  "lib/lighthouse/engine.ts": 0,
  "lib/web-provider.ts": 2,
  "page-exists.ts": 1,
  // Files a page still loading after its 10 seconds as the target's failure. Its
  // only plain request is web-provider's first look, which accepts */*.
  // The page itself is loaded by the browser: see "page-speed-test asks through" below.
  "page-speed-test.ts": 0,
  "port-check.ts": 0,
  "robots-txt-parse.ts": 1,
  "screenshot-url.ts": 0,
  "search-and-read.ts": 1,
  // Files the page it was asked to write about as the target's when it does
  // not answer (failure-billing audit, 2026-12-21); its one fetch accepts */*.
  "social-post-generate.ts": 1,
  // Files a download of the caller's file that breaks off as the target's.
  "speech-to-text.ts": 1,
  "tech-stack-detect.ts": 1,
  "uptime-check.ts": 1,
  "url-health-check.ts": 2,
  "url-to-markdown.ts": 1,
  "url-to-text.ts": 1,
  "website-carbon-estimate.ts": 1,
};
/**
 * Files that may pass safeFetch `callerHeaders`, which this checker does not
 * read: they must hold only what the customer sent (plus a Content-Type for
 * the customer's body), never an Accept Strale chose. With the number of calls
 * that do; every other call may not.
 */
const PASSES_CUSTOMER_HEADERS: Record<string, number> = { "api-health-check.ts": 1 };
const EXPECTED_FILES = Object.keys(EXPECTED_CALLS).sort();

function nodes<T extends ts.Node>(root: ts.Node, predicate: (n: ts.Node) => n is T): T[] {
  const found: T[] = [];
  const walk = (n: ts.Node) => { if (predicate(n)) found.push(n); ts.forEachChild(n, walk); };
  walk(root); return found;
}

/** Local names under which `name` from `module` is reachable: direct bindings and namespace aliases. */
function importedAs(src: ts.SourceFile, module: string, name: string) {
  const direct = new Set<string>();
  const namespaces = new Set<string>();
  for (const stmt of src.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    if (stmt.moduleSpecifier.text !== module) continue;
    const bindings = stmt.importClause?.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    else for (const el of bindings.elements) {
      if ((el.propertyName ?? el.name).text === name) direct.add(el.name.text);
    }
  }
  const isCall = (call: ts.CallExpression) => {
    const callee = call.expression;
    if (ts.isIdentifier(callee)) return direct.has(callee.text);
    return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
      && namespaces.has(callee.expression.text) && callee.name.text === name;
  };
  /**
   * Every use of the binding that is NOT a direct call `name(...)` or
   * `ns.name(...)`: an alias (`const f = safeFetch`), `.call`/`.apply`, an
   * element access, parentheses or `!` around the callee. Each one could call
   * the function out of the checker's sight, so each one fails the test.
   */
  const indirectUses = (root: ts.SourceFile): ts.Node[] => nodes(root, ts.isIdentifier).filter(id => {
    if (ts.findAncestor(id, ts.isImportDeclaration)) return false;
    const parent = id.parent;
    if (direct.has(id.text)) return !(ts.isCallExpression(parent) && parent.expression === id);
    if (!namespaces.has(id.text)) return false;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === id) {
      if (parent.name.text !== name) return false; // another export of the module
      return !(ts.isCallExpression(parent.parent) && parent.parent.expression === parent);
    }
    return true; // the namespace object itself escapes: an element access, a spread, an argument
  });
  return { isCall, indirectUses };
}

function keyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) {
    return name.text.toLowerCase();
  }
  return null; // computed or numeric: not readable as a header name
}

/**
 * The value of `name` in an object literal, or why it cannot be read.
 * A spread or a computed key might set `name` without the checker seeing it,
 * so either one makes the whole literal unreadable.
 */
function member(obj: ts.ObjectLiteralExpression, name: string): { value?: ts.Expression; unreadable?: string } {
  let value: ts.Expression | undefined;
  for (const p of obj.properties) {
    if (ts.isSpreadAssignment(p)) return { unreadable: "a spread" };
    if (ts.isShorthandPropertyAssignment(p)) {
      if (p.name.text.toLowerCase() === name) return { unreadable: `a shorthand ${p.name.text}` };
      continue;
    }
    if (!p.name) continue;
    const key = keyName(p.name);
    if (key === null) return { unreadable: "a computed key" };
    if (key !== name) continue;
    if (!ts.isPropertyAssignment(p)) return { unreadable: `a ${name} accessor or method` };
    value = p.initializer;
  }
  return { value };
}

/** Does this Accept value let the site answer with any content type? */
function acceptsAnything(accept: string): boolean {
  return accept.split(",").some(part => {
    const [range, ...params] = part.split(";").map(s => s.trim());
    if (range !== "*/*") return false;
    const q = params.find(p => /^q\s*=/i.test(p));
    if (q === undefined) return true;
    const value = Number(q.split("=")[1]);
    return value > 0 && value <= 1; // RFC 9110 §12.4.2: q is 0 to 1
  });
}

const scanned = DIRS.flatMap(({ dir, prefix, lib }) =>
  readdirSync(dir).filter(f => f.endsWith(".ts") && !f.endsWith(".test.ts")).map(name => {
    const file = prefix + name;
    const src = ts.createSourceFile(file, readFileSync(new URL(name, dir), "utf8"), ts.ScriptTarget.Latest, true);
    const target = importedAs(src, `${lib}upstream-result.js`, "targetUnavailable");
    const safeFetch = importedAs(src, `${lib}safe-fetch.js`, "safeFetch");
    const calls = nodes(src, ts.isCallExpression);
    const messages = statusMessages(src);
    const selected = calls.some(target.isCall) || setsTargetFault(src)
      || messages.some(m => excused(m) && !exemptIn(file).has(m));
    return { file, src, messages, selected, fetches: calls.filter(safeFetch.isCall), indirect: safeFetch.indirectUses(src) };
  }),
).sort((a, b) => a.file.localeCompare(b.file));
const files = scanned.filter(f => f.selected);

describe("a tool that files a site's status as the target's sends an Accept the site cannot refuse", () => {
  it("finds exactly the tools that file a site's status as the target's", () => {
    expect(files.map(f => f.file)).toEqual(EXPECTED_FILES);
  });

  it("keeps an exemption only while its message is still built and still excused", () => {
    for (const [file, entries] of Object.entries(NEVER_A_4XX)) {
      const messages = scanned.find(f => f.file === file)?.messages ?? [];
      for (const { message } of entries) {
        expect(messages, `${file}: exempted message no longer built`).toContain(message);
        expect(excused(message), `${file}: exempted message no longer excused, so drop the exemption`).toBe(true);
      }
    }
  });

  it("reads a status message the way the classifiers do", () => {
    expect(excused("URL returned HTTP 406. The server is reachable but returned an error.")).toBe(true);
    expect(excused("Failed to fetch invoice from URL: HTTP 406")).toBe(true);
    expect(excused("The registry returned an unexpected response (HTTP 406).")).toBe(false);
  });

  it("reads an Accept value the way a server does", () => {
    expect(acceptsAnything("*/*")).toBe(true);
    expect(acceptsAnything("text/html, */*;q=0.8")).toBe(true);
    expect(acceptsAnything("text/html,application/xhtml+xml,*/*; q=0.1")).toBe(true);
    expect(acceptsAnything("text/html")).toBe(false);
    expect(acceptsAnything("text/html, */*;q=0")).toBe(false);
    expect(acceptsAnything("text/html, */*;q=0.0")).toBe(false);
    expect(acceptsAnything("text/*")).toBe(false);
    expect(acceptsAnything("text/html, */*;q=5")).toBe(false);
  });

  // page-speed-test makes no safeFetch call of its own, so the check per call
  // below has nothing to read. What it does send is checked here instead: the
  // first look is web-provider's, whose calls are read below, and the browser
  // sends its own Accept as long as nothing overrides the page's headers
  // (lib/lighthouse/worker.test.ts reads that Accept off a real Chrome).
  it("page-speed-test asks through web-provider's first look and a browser with its own headers", () => {
    const source = (file: string) => scanned.find(f => f.file === file)!.src;
    const tool = source("page-speed-test.ts");
    const firstLook = importedAs(tool, "./lib/web-provider.js", "assertPlainPreflightAllowed");
    expect(nodes(tool, ts.isCallExpression).filter(firstLook.isCall)).toHaveLength(1);
    expect(firstLook.indirectUses(tool)).toEqual([]);
    expect(files.map(f => f.file)).toContain("lib/web-provider.ts");
    for (const file of ["page-speed-test.ts", "lib/lighthouse/engine.ts", "lib/lighthouse/worker.ts"]) {
      const src = source(file);
      const words = [...nodes(src, ts.isIdentifier), ...nodes(src, ts.isStringLiteralLike)].map(n => n.text);
      expect(words.filter(w => /^(?:fetch|safeFetch|accept|extraHeaders|fulfillRequest|continueRequest)$|setExtraHTTPHeaders/i.test(w)), `${file}: another request, or a changed header`).toEqual([]);
      // A request the browser holds goes on as the browser made it.
      const continues = nodes(src, ts.isCallExpression).filter(c => ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === "continue");
      expect(continues.flatMap(c => [...c.arguments]), `${file}: a continued request is rewritten`).toEqual([]);
    }
  });

  for (const { file, src, fetches, indirect } of files) {
    const at = (n: ts.Node) => `${file}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
    it(`${file}: every safeFetch accepts */*`, () => {
      expect(fetches.length, `${file}: direct safeFetch calls`).toBe(EXPECTED_CALLS[file]);
      for (const use of indirect) {
        expect.fail(`${at(use)}: safeFetch is used other than as a direct call, so its Accept cannot be verified`);
      }
      let passing = 0;
      for (const call of fetches) {
        const where = at(call);
        expect(call.arguments.some(ts.isSpreadElement), `${where}: spread arguments hide the options`).toBe(false);
        const init = call.arguments[1];
        if (!init) continue;
        expect(ts.isObjectLiteralExpression(init), `${where}: options must be an object literal to verify`).toBe(true);
        const callerHeaders = member(init as ts.ObjectLiteralExpression, "callerheaders");
        if (callerHeaders.value !== undefined || callerHeaders.unreadable !== undefined) passing++;
        const headers = member(init as ts.ObjectLiteralExpression, "headers");
        expect(headers.unreadable, `${where}: options contain ${headers.unreadable}, which hides the headers`).toBeUndefined();
        if (!headers.value) continue;
        expect(ts.isObjectLiteralExpression(headers.value), `${where}: headers must be an object literal to verify`).toBe(true);
        const accept = member(headers.value as ts.ObjectLiteralExpression, "accept");
        expect(accept.unreadable, `${where}: headers contain ${accept.unreadable}, which hides Accept`).toBeUndefined();
        if (!accept.value) continue;
        expect(ts.isStringLiteralLike(accept.value), `${where}: Accept must be a string literal to verify`).toBe(true);
        expect(acceptsAnything((accept.value as ts.StringLiteralLike).text), `${where}: Accept must allow */*`).toBe(true);
      }
      expect(passing, `${file}: safeFetch calls that pass callerHeaders`).toBe(PASSES_CUSTOMER_HEADERS[file] ?? 0);
    });
  }
});
