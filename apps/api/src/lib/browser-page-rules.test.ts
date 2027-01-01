/**
 * Every browser tool loads pages under one set of rules (browserless-launch.ts).
 * These tests fail when a route to the browser service does not carry them.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { BLOCKED_NETWORKS } from "./blocked-networks.js";
import { PAGE_LOADING_RULES, buildBrowserlessRequestUrl, buildBrowserlessSocketUrl } from "./browserless-launch.js";
import { browserlessFetch } from "./metered-vendor-fetch.js";
import { isBlockedIp } from "./url-validator.js";

const SRC = resolve(import.meta.dirname, "..");

/** Reachability checks: they ask the service whether it answers and load no page. */
const LOADS_NO_PAGE = new Set(["lib/chromium-health.ts", "lib/dependency-health.ts", "lib/vendor-control-tower.ts"]);
/** Drives the browser over the socket address page-speed-test hands it. */
const SOCKET_CLIENT = "capabilities/lib/lighthouse/worker.ts";

const GUARDED = ["getBrowserlessConfig", "buildBrowserlessRequestUrl", "buildBrowserlessSocketUrl", "browserlessFetch"];
const MENTIONS = /BROWSERLESS_URL|[bB]rowserless(?:Config|RequestUrl|SocketUrl|Fetch)|puppeteer|playwright/;
const BROWSER_PACKAGE = /puppeteer|playwright/;
const ADDRESS = "uses the service's address outside the builders";
const BUILT = "uses a built address outside browserlessFetch";

/**
 * The places in `source` that use the service's address, or a browser of their
 * own, in any way but the allowed one: the address goes into a builder, and
 * what the builder gives goes unchanged into browserlessFetch (or, as
 * `browserWSEndpoint`, to the socket client). Read from the syntax tree, so
 * the name something is imported under makes no difference. It reads one file
 * at a time; an address handed on to another file is itself reported.
 */
function strayRoutes(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const all: ts.Node[] = [];
  const collect = (node: ts.Node) => void (all.push(node), ts.forEachChild(node, collect));
  ts.forEachChild(tree, collect);

  const found = new Map<number, string>();
  const report = (node: ts.Node, what: string) =>
    void found.set(tree.getLineAndCharacterOfPosition(node.getStart()).line + 1, what);

  /** What this file calls the guarded functions, from imports and from `const { a: b } = await import()`. */
  const called = new Map(GUARDED.map((name) => [name, name]));
  for (const node of all) {
    if (!(ts.isImportSpecifier(node) || ts.isBindingElement(node)) || !ts.isIdentifier(node.name)) continue;
    const original = node.propertyName?.getText().replace(/["'`]/g, "") ?? node.name.text;
    if (GUARDED.includes(original)) called.set(node.name.text, original);
  }
  /** The guarded function a call calls, by itself or as a member of something. */
  const callee = (node: ts.Node): string | undefined => {
    if (!ts.isCallExpression(node)) return undefined;
    const what = node.expression;
    if (ts.isIdentifier(what)) return called.get(what.text);
    return ts.isPropertyAccessExpression(what) && GUARDED.includes(what.name.text) ? what.name.text : undefined;
  };
  const builds = (node: ts.Node) => callee(node)?.startsWith("buildBrowserless") === true;
  const isFirst = (node: ts.Node) => ts.isCallExpression(node.parent) && node.parent.arguments[0] === node;

  /** Every other mention of `name` in the function (or file) that declares it. */
  const mentions = (name: ts.Identifier) => {
    let scope: ts.Node = name.parent;
    while (!ts.isSourceFile(scope) && !ts.isFunctionLike(scope)) scope = scope.parent;
    return all.filter((node) => ts.isIdentifier(node) && node !== name && node.text === name.text
      && node.pos >= scope.pos && node.end <= scope.end
      // `x.name` and `{ name: x }` are about something else.
      && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
      && !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)
      && !(ts.isBindingElement(node.parent) && node.parent.propertyName === node));
  };

  /** A value goes where `allowed` says, or into a constant whose every mention does. */
  const hold = (value: ts.Node, allowed: (use: ts.Node) => boolean, what: string): void => {
    if (allowed(value)) return;
    const { parent } = value;
    const isConstant = ts.isVariableDeclaration(parent) && parent.initializer === value && (parent.parent.flags & ts.NodeFlags.Const) !== 0;
    if (!isConstant) return report(value, what);
    const names: ts.Identifier[] = [];
    if (ts.isIdentifier(parent.name)) names.push(parent.name);
    else for (const part of parent.name.elements) {
      if (!ts.isBindingElement(part)) continue;
      if (part.dotDotDotToken || !ts.isIdentifier(part.name)) report(part, what);
      else if ((part.propertyName ?? part.name).getText() !== "key") names.push(part.name);
    }
    for (const name of names) for (const use of mentions(name)) if (!allowed(use)) report(use, what);
  };
  /** Into a builder, or a check that it is there. */
  const addressMayGo = (use: ts.Node) => (builds(use.parent) && isFirst(use))
    || (ts.isPrefixUnaryExpression(use.parent) && use.parent.operator === ts.SyntaxKind.ExclamationToken);
  /** Into browserlessFetch, to the socket client, or `new URL(built).host`, which names the service. */
  const builtMayGo = (use: ts.Node) => {
    const { parent } = use;
    if (callee(parent) === "browserlessFetch" && isFirst(use)) return true;
    if (ts.isPropertyAssignment(parent) && parent.initializer === use) return parent.name.getText() === "browserWSEndpoint";
    return ts.isNewExpression(parent) && parent.expression.getText() === "URL" && parent.arguments?.length === 1
      && ts.isPropertyAccessExpression(parent.parent) && parent.parent.name.text === "host";
  };

  for (const node of all) {
    const { parent } = node;
    const text = ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : "";
    const isMember = ts.isPropertyAccessExpression(parent) && parent.name === node;

    if (text === "BROWSERLESS_URL") {
      // getBrowserlessConfig hands the address out; its callers are held below.
      if (ts.findAncestor(node, (up) => ts.isFunctionDeclaration(up) && up.name?.text === "getBrowserlessConfig")) continue;
      if (isMember || (ts.isElementAccessExpression(parent) && parent.argumentExpression === node)) hold(parent, addressMayGo, ADDRESS);
      else if (ts.isIdentifier(node)) report(node, ADDRESS);
    }
    if (callee(node) === "getBrowserlessConfig") hold(node, addressMayGo, ADDRESS);
    if (builds(node)) hold(node, builtMayGo, BUILT);

    // A guarded function is declared, imported, passed on under its own name, or called.
    if (GUARDED.includes(text) || (ts.isIdentifier(node) && called.has(text) && !isMember)) {
      const used = isMember ? parent : node;
      const isFine = (ts.isCallExpression(used.parent) && used.parent.expression === used)
        || ts.isImportSpecifier(parent)
        || (ts.isBindingElement(parent) && ts.isIdentifier(node))
        || (ts.isExportSpecifier(parent) && !parent.propertyName)
        || (ts.isFunctionDeclaration(parent) && parent.name === node);
      if (!isFine) report(node, "takes a function that reaches the service without calling it");
    }

    const from = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
      : ts.isCallExpression(node) && /^(?:import|require)$/.test(node.expression.getText()) ? node.arguments[0] : undefined;
    if (from && BROWSER_PACKAGE.test(from.getText()) && file !== SOCKET_CLIENT) report(node, "drives a browser of its own");
  }
  return [...found].map(([line, what]) => `${file}:${line} ${what}`);
}

const sources = (): Array<[string, string]> =>
  readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.[cm]?[jt]s$/.test(entry.name) && !/\.(?:test|d)\.[cm]?ts$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [relative(SRC, path).replaceAll("\\", "/"), readFileSync(path, "utf8")]);

describe("one set of page-loading rules for all browser tools", () => {
  it("no source reaches the browser service around the shared builders", () => {
    const named = sources().filter(([, source]) => MENTIONS.test(source));
    expect(named.map(([file]) => file)).toEqual(expect.arrayContaining(["capabilities/lib/web-provider.ts", "capabilities/screenshot-url.ts", SOCKET_CLIENT]));
    expect(named.filter(([file]) => !LOADS_NO_PAGE.has(file)).flatMap(([file, source]) => strayRoutes(file, source))).toEqual([]);
  });

  const CONFIG = "const { url, key } = getBrowserlessConfig();\n";
  const BUILD = `${CONFIG}const built = buildBrowserlessRequestUrl(url, "/pdf", key);\n`;

  it.each([
    ["the address in a template", "const { url: base, key } = getBrowserlessConfig();\nawait fetch(`${base}/screenshot?token=${key}`);"],
    ["the address in a sum", `${CONFIG}await fetch(url + "/pdf");`],
    ["the address in a URL", "const base = process.env.BROWSERLESS_URL;\nif (!base) throw new Error();\nawait fetch(new URL('/content', base));"],
    ["the variable itself", "await fetch(`${process.env.BROWSERLESS_URL}/function`);"],
    ["the variable in brackets", "await fetch(process.env['BROWSERLESS_URL'] + '/pdf');"],
    ["the variable taken out of its object", "const { BROWSERLESS_URL } = settings;"],
    ["the variable from another object", "await fetch(settings.BROWSERLESS_URL + '/pdf');"],
    ["the whole config", "const config = getBrowserlessConfig();\nawait fetch(config.url);"],
    ["the config under another name", 'import { getBrowserlessConfig as settings } from "./lib/web-provider.js";\nconst { url } = settings();\nawait fetch(url + "/pdf");'],
    ["the config under another name, imported later", 'const { getBrowserlessConfig: settings } = await import("./lib/web-provider.js");\nconst { url } = settings();\nawait fetch(url);'],
    ["the config from a namespace", 'import * as web from "./lib/web-provider.js";\nawait fetch(web.getBrowserlessConfig().url + "/pdf");'],
    ["the config function as a value", "const settings = getBrowserlessConfig;"],
    ["the config function by its text", 'await fetch(web["getBrowserlessConfig"]().url);'],
    ["the config function passed on under another name", 'export { getBrowserlessConfig as settings } from "./lib/web-provider.js";'],
    ["a built address in plain fetch", `${BUILD}await fetch(built);`],
    ["a built address cut short in plain fetch", `${BUILD}await fetch(built.split("&")[0]);`],
    ["a built address cut short at once", `${CONFIG}await fetch(buildBrowserlessRequestUrl(url, "/pdf", key).split("&")[0]);`],
    ["a built address cut short in browserlessFetch", `${BUILD}await browserlessFetch(built.split("&")[0], {});`],
    ["a built address with something added", `${BUILD}await browserlessFetch(built + "&--x=y", {});`],
    ["a built address under a second name", `${BUILD}const again = built;`],
    ["a built address that can change", `${CONFIG}let built = buildBrowserlessRequestUrl(url, "/pdf", key);`],
    ["a built address handed on", `${CONFIG}const address = () => buildBrowserlessRequestUrl(url, "/pdf", key);`],
    ["a browser of its own", "import puppeteer from 'puppeteer-core';"],
    ["a browser of its own, imported later", "const { chromium } = await import('playwright');"],
  ])("the check refuses %s", (_what, source) => expect(strayRoutes("capabilities/new-tool.ts", source)).toHaveLength(1));

  it.each([
    ["the builder and browserlessFetch", `${CONFIG}await browserlessFetch(buildBrowserlessRequestUrl(url, "/pdf", key), {});`],
    ["a built address in a constant", `${BUILD}const host = new URL(built).host;\nawait browserlessFetch(built, {});`],
    ["the variable, once it is there", 'const base = process.env.BROWSERLESS_URL;\nif (!base) throw new Error("BROWSERLESS_URL is required");\nawait browserlessFetch(buildBrowserlessRequestUrl(base, "/pdf", key), {});'],
    ["the shared functions under other names", `import { browserlessFetch as ask } from "../lib/metered-vendor-fetch.js";\nconst { buildBrowserlessRequestUrl: make } = await import("../lib/browserless-launch.js");\n${CONFIG}await ask(make(url, "/pdf", key), {});`],
  ])("the check accepts %s", (_what, source) => expect(strayRoutes("capabilities/new-tool.ts", source)).toEqual([]));

  it("browserlessFetch takes only an address exactly as the builders make it", async () => {
    expect(PAGE_LOADING_RULES.map((rule) => rule.slice(0, rule.indexOf("=")))).toEqual([
      "--host-resolver-rules", "--proxy-pac-url", "--webrtc-ip-handling-policy",
    ]);
    expect(PAGE_LOADING_RULES.at(-1)).toBe("--webrtc-ip-handling-policy=disable_non_proxied_udp");
    const asked: string[] = [];
    const network = async (url: string | URL) => { asked.push(String(url)); return new Response("ok"); };
    const built = buildBrowserlessRequestUrl("http://browser.test", "/pdf", "t");
    for (const address of [
      "http://browser.test/screenshot?token=t",
      `${built}&--host-resolver-rules=`,
      `${built}#`,
      built.replace("?token=t&", "?token=t&--host-resolver-rules=&"),
      built.replace("headless=new&", ""),
      built.split("&--webrtc")[0]!,
    ]) await expect(browserlessFetch(address, {}, 1, network)).rejects.toThrow("buildBrowserlessRequestUrl");
    expect(asked).toEqual([]);
    for (const url of [built, buildBrowserlessSocketUrl("http://browser.test", "t", 1)]) {
      await browserlessFetch(url, {}, 1, network);
      const query = new URL(url).searchParams;
      // The address rules only run in Chrome's full headless mode.
      expect(query.get("headless")).toBe("new");
      for (const rule of PAGE_LOADING_RULES) {
        const at = rule.indexOf("=");
        expect(query.get(rule.slice(0, at))).toBe(rule.slice(at + 1));
      }
    }
    expect(asked).toHaveLength(2);
  });
});

describe("the address rules", () => {
  const script = Buffer.from(PAGE_LOADING_RULES.find((rule) => rule.startsWith("--proxy-pac-url="))!.split("base64,")[1]!, "base64").toString();
  /** Runs the browser's script with the lookup answered here and the range check done by url-validator. */
  const decide = (host: string, answer: string) => runInNewContext(`${script}\nFindProxyForURL("http://x/", host)`, {
    host,
    isPlainHostName: (name: string) => !name.includes("."),
    dnsResolveEx: () => answer,
    isInNetEx: (address: string, range: string) => {
      expect(BLOCKED_NETWORKS).toContain(range);
      expect(range.includes(":"), "Chrome finds every IPv4 address inside ::/8").toBe(address.includes(":"));
      return isBlockedIp(address);
    },
  }) as string;

  it("let a public address through and refuse everything else", () => {
    expect(decide("example.com", "93.184.216.34")).toBe("DIRECT");
    expect(decide("example.com", "2606:2800:220:1::1;93.184.216.34")).toBe("DIRECT");
    for (const [host, answer] of [
      ["example.com", "10.0.0.1"], ["example.com", "fd12::1"], ["example.com", "93.184.216.34;192.168.0.1"],
      ["example.com", ""], ["printer", "93.184.216.34"], ["::1", "::1"],
    ] as const) expect(decide(host, answer), `${host} ${answer}`).toMatch(/^PROXY 0\.0\.0\.0:/);
  });
});
