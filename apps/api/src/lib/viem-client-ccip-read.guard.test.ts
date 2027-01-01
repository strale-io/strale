/**
 * Every viem client says what it does with offchain (CCIP-read, EIP-3668)
 * lookups. State it explicitly so the limits are a choice. Use
 * `createEnsGateway()` (lib/ens-gateway.ts) where offchain names must resolve, for
 * both `ccipRead` and `transport`, and `false` elsewhere.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

const CREATES = /^create(?:Public|Wallet|Test)?Client$/;

/**
 * The uses of viem's client functions in `source`, each with whether it is a
 * call that states `ccipRead`: as `false`, or as the shared gateway client's,
 * which then also gives the transport. Read from the syntax tree, so that the
 * name it is imported under, type arguments and comments make no difference.
 * It reads one file at a time and does not follow a value into another.
 */
function clientUses(source: string): boolean[] {
  const file = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true);
  const named = new Set<string>();
  const namespaces = new Set<string>();
  const makers = new Set<string>();
  const gatewayTypes = new Set<string>();
  for (const statement of file.statements) {
    const from = ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement) ? statement.moduleSpecifier : undefined;
    if (!from || !ts.isStringLiteral(from)) continue;
    const viem = /^viem(?:\/|$)/.test(from.text);
    const bindings = ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings : undefined;
    if (bindings && ts.isNamespaceImport(bindings) && viem) namespaces.add(bindings.name.text);
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const { name, propertyName } of bindings.elements) {
      const imported = (propertyName ?? name).text;
      if (viem && CREATES.test(imported)) named.add(name.text);
      if (/\/ens-gateway\.js$/.test(from.text) && imported === "createEnsGateway") makers.add(name.text);
      if (/\/ens-gateway\.js$/.test(from.text) && imported === "EnsGateway") gatewayTypes.add(name.text);
    }
  }

  const all: ts.Node[] = [];
  const visit = (node: ts.Node) => void (all.push(node), ts.forEachChild(node, visit));
  visit(file);

  /** Every declaration of `name` in the file is a shared gateway client, and nothing is assigned to it or to a property of it. */
  const isGateway = (name: string) => {
    const declared = all.filter((n): n is ts.ParameterDeclaration | ts.VariableDeclaration | ts.BindingElement =>
      (ts.isParameter(n) || ts.isVariableDeclaration(n) || ts.isBindingElement(n)) && n.name.getText() === name);
    const assigned = all.some((n) => {
      if (!ts.isBinaryExpression(n)) return false;
      const { kind } = n.operatorToken;
      if (kind < ts.SyntaxKind.FirstAssignment || kind > ts.SyntaxKind.LastAssignment) return false;
      const to = ts.isPropertyAccessExpression(n.left) || ts.isElementAccessExpression(n.left) ? n.left.expression : n.left;
      return to.getText() === name;
    });
    return !assigned && declared.length > 0 && declared.every((n) => {
      if (ts.isBindingElement(n)) return false;
      if (n.initializer) return ts.isCallExpression(n.initializer) && makers.has(n.initializer.expression.getText());
      return ts.isParameter(n) && n.type !== undefined && gatewayTypes.has(n.type.getText());
    });
  };
  /** The value of `key`, when the object itself gives it once and nothing after it can replace it. */
  const valueOf = (object: ts.ObjectLiteralExpression, key: string) => {
    const at = object.properties.findIndex((p) => ts.isPropertyAssignment(p) && p.name.getText() === key);
    const after = object.properties.slice(at + 1);
    if (at < 0 || after.some((p) => !p.name || ts.isComputedPropertyName(p.name) || p.name.getText().replace(/["']/g, "") === key)) return undefined;
    return (object.properties[at] as ts.PropertyAssignment).initializer;
  };
  const states = (call: ts.CallExpression) => {
    const options = call.arguments[0];
    if (!options || !ts.isObjectLiteralExpression(options)) return false;
    const value = valueOf(options, "ccipRead");
    if (value?.kind === ts.SyntaxKind.FalseKeyword) return true;
    if (!value || !ts.isPropertyAccessExpression(value) || value.name.text !== "ccipRead" || !ts.isIdentifier(value.expression)) return false;
    const transport = valueOf(options, "transport");
    return isGateway(value.expression.text) && transport !== undefined && ts.isCallExpression(transport)
      && transport.expression.getText() === `${value.expression.text}.transport`;
  };

  const uses: boolean[] = [];
  for (const node of all) {
    // `import("viem")`, `require("viem")` and `export ... from "viem"` hand the functions on unseen.
    if (ts.isCallExpression(node) && /^(?:import|require)$/.test(node.expression.getText()) && /^["'`]viem["'`/]/.test(node.arguments[0]?.getText() ?? "")) uses.push(false);
    if (ts.isExportDeclaration(node) && /^["']viem["'/]/.test(node.moduleSpecifier?.getText() ?? "") && !node.isTypeOnly) uses.push(false);
    const inNamespace = ts.isIdentifier(node) && namespaces.has(node.text) && !ts.isNamespaceImport(node.parent);
    if (inNamespace && ts.isPropertyAccessExpression(node.parent) && !CREATES.test(node.parent.name.text)) continue;
    if (!inNamespace && !(ts.isIdentifier(node) && named.has(node.text) && !ts.isImportSpecifier(node.parent))) continue;
    const callee = inNamespace && ts.isPropertyAccessExpression(node.parent) ? node.parent : node;
    uses.push(ts.isCallExpression(callee.parent) && callee.parent.expression === callee && states(callee.parent));
  }
  return uses;
}

describe("viem clients", () => {
  it("all say what ccipRead is", () => {
    const files = sources(SRC).map((path) => ({ path: relative(SRC, path), uses: [] as boolean[], source: readFileSync(path, "utf8") }));
    for (const file of files) if (/["'`]viem["'`/]/.test(file.source)) file.uses = clientUses(file.source);
    expect(files.flatMap(({ uses }) => uses).length).toBeGreaterThanOrEqual(3);
    expect(files.filter(({ uses }) => uses.includes(false)).map(({ path }) => path)).toEqual([]);
  });

  const IMPORTS = 'import { createPublicClient, http } from "viem";\nimport { createEnsGateway, type EnsGateway } from "../lib/ens-gateway.js";\n';
  const GATEWAY = "const gateway = createEnsGateway();\n";
  const shared = "ccipRead: gateway.ccipRead, transport: gateway.transport(http(url))";

  it.each([
    ["false", "createPublicClient({ ccipRead: false, transport: http(url) })"],
    ["false, with type arguments", "createPublicClient<Transport>({ transport: http(url), ccipRead: false })"],
    ["false, after a spread", "createPublicClient({ ...options, ccipRead: false })"],
    ["the shared gateway client", `${GATEWAY}createPublicClient({ ${shared} })`],
    ["the shared gateway client as a parameter", `function make(gateway: EnsGateway) { return createPublicClient({ ${shared} }); }`],
  ])("the check accepts %s", (_what, code) => expect(clientUses(IMPORTS + code)).toEqual([true]));

  it.each([
    ["nothing", "createPublicClient({ transport: http(url) })"],
    ["undefined", "createPublicClient({ ccipRead: undefined })"],
    ["an empty object", "createPublicClient({ ccipRead: {} })"],
    ["another request function", "createPublicClient({ ccipRead: { request } })"],
    ["a comment", "createPublicClient({ transport: http(url) /* ccipRead: false, */ })"],
    ["a nested object", "createPublicClient({ batch: { ccipRead: false }, transport: http(url) })"],
    ["a spread after it", "createPublicClient({ ccipRead: false, ...options })"],
    ["a second value after it", 'createPublicClient({ ccipRead: false, "ccipRead": undefined })'],
    ["a shorthand", "const ccipRead = undefined;\ncreatePublicClient({ ccipRead })"],
    ["options from elsewhere", "createPublicClient(options)"],
    ["type arguments", "createPublicClient<Transport>({ transport: http(url) })"],
    ["a local object named gateway", `const gateway = { ccipRead: undefined };\ncreatePublicClient({ ${shared} })`],
    ["an unknown gateway", `createPublicClient({ ${shared} })`],
    ["the shared gateway client without its transport", `${GATEWAY}createPublicClient({ ccipRead: gateway.ccipRead, transport: http(url) })`],
    ["a gateway that is replaced", `let gateway = createEnsGateway();\ngateway = other;\ncreatePublicClient({ ${shared} })`],
    ["a gateway whose ccipRead is replaced", `${GATEWAY}gateway.ccipRead = undefined;\ncreatePublicClient({ ${shared} })`],
    ["the function under another name", "const make = createPublicClient"],
  ])("the check refuses %s", (_what, code) => expect(clientUses(IMPORTS + code)).toEqual([false]));

  it.each([
    ["a renamed import", 'import { createPublicClient as make } from "viem";\nmake({ transport });'],
    ["a namespace import", 'import * as viem from "viem";\nviem.createPublicClient({ transport });'],
    ["a dynamic import", 'const { createPublicClient } = await import("viem");'],
    ["a require call", 'const { createPublicClient } = require("viem");'],
    ["a re-export", 'export { createPublicClient } from "viem";'],
  ])("the check sees %s", (_what, code) => expect(clientUses(code)).toContain(false));
});
