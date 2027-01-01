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

const BUILDER = /^(?:buildBrowserlessRequestUrl|buildBrowserlessSocketUrl)$/;
const BROWSER_PACKAGE = /puppeteer|playwright/;
const ENV_ADDRESS = /^process\.env(?:\.BROWSERLESS_URL|\[["'`]BROWSERLESS_URL["'`]\])$/;

/** The places in `source` that use the service's address, or a browser of their own, without a builder. */
function strayRoutes(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const report = (node: ts.Node, what: string) =>
    found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}`);
  const isAddress = (node: ts.Node) => ENV_ADDRESS.test(node.getText()) || /^getBrowserlessConfig\(\)$/.test(node.getText());

  /** Report every use of `name` in `scope` that is not a builder's first argument or a check that it is there. */
  const follow = (name: string, scope: ts.Node): void => {
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && BUILDER.test(node.expression.getText()) && node.arguments[0]?.getText() === name) {
        return node.arguments.slice(1).forEach(visit);
      }
      if (ts.isIdentifier(node) && node.text === name) {
        const { parent } = node;
        const isName = (ts.isVariableDeclaration(parent) || ts.isBindingElement(parent) || ts.isPropertyAssignment(parent)) &&
          (parent.name === node || (ts.isBindingElement(parent) && parent.propertyName === node));
        const isMember = ts.isPropertyAccessExpression(parent) && parent.name === node;
        if (!isName && !isMember && !ts.isPrefixUnaryExpression(parent)) report(node, "uses the service's address without a builder");
      }
      ts.forEachChild(node, visit);
    };
    visit(scope);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "getBrowserlessConfig") return; // hands the address out
    if (ts.isImportDeclaration(node) && BROWSER_PACKAGE.test(node.moduleSpecifier.getText())
      || ts.isCallExpression(node) && /^(?:import|require)$/.test(node.expression.getText()) && BROWSER_PACKAGE.test(node.arguments[0]?.getText() ?? "")) {
      if (file !== SOCKET_CLIENT) report(node, "drives a browser of its own");
    }
    if (isAddress(node)) {
      const { parent } = node;
      if (!ts.isVariableDeclaration(parent)) report(node, "uses the service's address without a builder");
      else {
        let scope: ts.Node = parent;
        while (!ts.isSourceFile(scope) && !ts.isFunctionLike(scope)) scope = scope.parent;
        const names = ts.isIdentifier(parent.name)
          ? [parent.name.text]
          : [...parent.name.elements].flatMap((part) =>
            ts.isBindingElement(part) && (part.propertyName ?? part.name).getText() === "url" ? [part.name.getText()] : []);
        for (const name of names) follow(name, scope);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

const sources = (): Array<[string, string]> =>
  readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.[cm]?[jt]s$/.test(entry.name) && !/\.(?:test|d)\.[cm]?ts$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [relative(SRC, path).replaceAll("\\", "/"), readFileSync(path, "utf8")]);

describe("one set of page-loading rules for all browser tools", () => {
  it("no source reaches the browser service around the shared builders", () => {
    const named = sources().filter(([, source]) => /BROWSERLESS_URL|getBrowserlessConfig|puppeteer|playwright/.test(source));
    expect(named.map(([file]) => file)).toEqual(expect.arrayContaining(["capabilities/lib/web-provider.ts", "capabilities/screenshot-url.ts", SOCKET_CLIENT]));
    expect(named.filter(([file]) => !LOADS_NO_PAGE.has(file)).flatMap(([file, source]) => strayRoutes(file, source))).toEqual([]);
  });

  it("recognises a route that goes around them", () => {
    for (const source of [
      "const { url: base, key } = getBrowserlessConfig();\nawait fetch(`${base}/screenshot?token=${key}`);",
      "const { url } = getBrowserlessConfig();\nawait fetch(url + '/pdf');",
      "const base = process.env.BROWSERLESS_URL;\nif (!base) throw new Error();\nawait fetch(new URL('/content', base));",
      "await fetch(`${process.env.BROWSERLESS_URL}/function`);",
      "const config = getBrowserlessConfig();\nawait fetch(config.url);",
      "import puppeteer from 'puppeteer-core';",
      "const { chromium } = await import('playwright');",
    ]) expect(strayRoutes("capabilities/new-tool.ts", source), source).toHaveLength(1);
    expect(strayRoutes("capabilities/new-tool.ts",
      "const { url, key } = getBrowserlessConfig();\nawait browserlessFetch(buildBrowserlessRequestUrl(url, '/pdf', key), {});")).toEqual([]);
  });

  it("browserlessFetch takes only an address that carries the rules", async () => {
    expect(PAGE_LOADING_RULES.map((rule) => rule.slice(0, rule.indexOf("=")))).toEqual([
      "--host-resolver-rules", "--proxy-pac-url", "--webrtc-ip-handling-policy",
    ]);
    expect(PAGE_LOADING_RULES.at(-1)).toBe("--webrtc-ip-handling-policy=disable_non_proxied_udp");
    const asked: string[] = [];
    const network = async (url: string | URL) => { asked.push(String(url)); return new Response("ok"); };
    await expect(browserlessFetch("http://browser.test/screenshot?token=t", {}, 1, network)).rejects.toThrow("buildBrowserlessRequestUrl");
    expect(asked).toEqual([]);
    for (const url of [buildBrowserlessRequestUrl("http://browser.test", "/pdf", "t"), buildBrowserlessSocketUrl("http://browser.test", "t", 1)]) {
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
