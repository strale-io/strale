/**
 * Finds answers that leave out a field the manifest guarantees.
 *
 * An executor often has more than one way to answer: the normal one, and a
 * second for "not found", "invalid" or "could not reach it". The live monitor
 * (lib/piggyback-monitor.ts) only notices a second answer that lacks a
 * guaranteed field once enough customers have received it, which is how
 * uptime-check's "down" answer came to light on 2026-12-23. This reads the
 * source instead: every `output:` an executor file returns, compared with the
 * effective guarantee (the corrected contract where one exists, else the
 * manifest), using the sentinel's rule that a null field is present and only a
 * missing key is a fault.
 *
 * It reports only what the source proves. An output it cannot follow (built by
 * a helper, or spreading a value it cannot resolve) is counted as unread, never
 * as clean.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { CAPABILITY_OUTPUT_CONTRACTS } from "../lib/capability-output-contracts.js";
import { loadManifest, MANIFESTS_DIR } from "./known-answer-contract.js";

const CAPABILITIES_DIR = resolve(import.meta.dirname, "../capabilities");

export interface PathScan {
  /** Guaranteed fields missing from at least one answer, sorted. */
  missing: string[];
  /** `file line: fields` for each answer that lacks some. */
  where: string[];
  /** Answers read in full, and answers the scan could not follow. */
  read: number;
  unread: number;
}

/** Keys an object is certain to have, and whether other keys may come from somewhere unseen. */
interface Keys { names: Set<string>; open: boolean }

function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) {
    node = node.expression;
  }
  return node;
}

function nameOf(name: ts.PropertyName): string | null {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null;
}

/** The nearest enclosing-scope `const x = …` for an identifier, by walking outwards. */
function declarationOf(id: ts.Identifier): ts.VariableDeclaration | null {
  for (let scope: ts.Node | undefined = id.parent; scope; scope = scope.parent) {
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isCaseClause(scope)) continue;
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const found = statement.declarationList.declarations.find((d) => ts.isIdentifier(d.name) && d.name.text === id.text);
      if (found) return found;
    }
  }
  return null;
}

/** Every key set an expression can evaluate to (a conditional has two), or null when it cannot be followed. */
function keysOf(expression: ts.Expression, depth = 0): Keys[] | null {
  const node = unwrap(expression);
  if (depth > 6) return null;
  if (ts.isConditionalExpression(node)) {
    const [a, b] = [keysOf(node.whenTrue, depth + 1), keysOf(node.whenFalse, depth + 1)];
    return a && b ? [...a, ...b] : null;
  }
  if (ts.isIdentifier(node)) {
    const declaration = declarationOf(node);
    if (!declaration?.initializer) return null;
    const keys = keysOf(declaration.initializer, depth + 1);
    if (!keys) return null;
    // `out.x = …` or `out[k] = …` anywhere, or handing `out` to a function,
    // may add keys. Treat such an object as open rather than guess the order.
    let touched = false;
    const visit = (n: ts.Node): void => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const target = n.left;
        if ((ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) && unwrap(target.expression).getText() === node.text) touched = true;
      }
      if (ts.isCallExpression(n) && n.arguments.some((arg) => ts.isIdentifier(arg) && arg.text === node.text)) touched = true;
      if (ts.isAsExpression(n) && n.expression.getText() === node.text && n.parent && ts.isVariableDeclaration(n.parent)) touched = true;
      ts.forEachChild(n, visit);
    };
    visit(node.getSourceFile());
    return touched ? keys.map((k) => ({ ...k, open: true })) : keys;
  }
  if (!ts.isObjectLiteralExpression(node)) return null;

  let sets: Keys[] = [{ names: new Set(), open: false }];
  for (const property of node.properties) {
    if (ts.isSpreadAssignment(property)) {
      const spread = keysOf(property.expression, depth + 1);
      sets = spread
        ? sets.flatMap((s) => spread.map((k) => ({ names: new Set([...s.names, ...k.names]), open: s.open || k.open })))
        : sets.map((s) => ({ ...s, open: true }));
      continue;
    }
    const name = property.name ? nameOf(property.name) : null;
    for (const s of sets) {
      if (name === null) s.open = true;
      else if (!(ts.isPropertyAssignment(property) && property.initializer.getText() === "undefined")) s.names.add(name);
    }
  }
  return sets;
}

/** Compare every answer in one executor source with its guaranteed fields. */
export function scanSource(source: string, guaranteed: string[], fileName = "executor.ts"): PathScan {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const top = [...new Set(guaranteed.map((field) => field.split(".")[0]!))];
  const result: PathScan = { missing: [], where: [], read: 0, unread: 0 };
  const missing = new Set<string>();

  const visit = (node: ts.Node): void => {
    // An answer is an object literal with both `output` and `provenance`.
    if (ts.isObjectLiteralExpression(node)) {
      const find = (name: string) => node.properties.find((p) => p.name && nameOf(p.name) === name);
      const output = find("output");
      if (output && find("provenance")) {
        const value = ts.isPropertyAssignment(output) ? output.initializer : ts.isShorthandPropertyAssignment(output) ? output.name : null;
        const sets = value ? keysOf(value) : null;
        if (!sets) result.unread++;
        else {
          const lacking = new Set<string>();
          let open = false;
          for (const keys of sets) {
            if (keys.open) open = true;
            else for (const field of top) if (!keys.names.has(field)) lacking.add(field);
          }
          if (open) result.unread++;
          else result.read++;
          if (lacking.size) {
            const line = file.getLineAndCharacterOfPosition(output.getStart()).line + 1;
            result.where.push(`${fileName}:${line}: ${[...lacking].sort().join(", ")}`);
            for (const field of lacking) missing.add(field);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  result.missing = [...missing].sort();
  return result;
}

/** Scan every capability that has both a manifest and an executor file of its own. */
export function scanCatalogue(): Map<string, PathScan> {
  const scans = new Map<string, PathScan>();
  for (const entry of readdirSync(MANIFESTS_DIR).sort()) {
    if (!entry.endsWith(".yaml")) continue;
    const slug = entry.slice(0, -5);
    const path = resolve(CAPABILITIES_DIR, `${slug}.ts`);
    if (!existsSync(path)) continue;
    const reliability = CAPABILITY_OUTPUT_CONTRACTS[slug]?.reliability ?? loadManifest(slug).output_field_reliability ?? {};
    const guaranteed = Object.keys(reliability).filter((field) => reliability[field] === "guaranteed");
    scans.set(slug, scanSource(readFileSync(path, "utf8"), guaranteed, `${slug}.ts`));
  }
  return scans;
}
