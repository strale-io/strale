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
 * It reports only what the source proves. An answer it cannot follow is counted
 * as unread, never as clean: one built by a helper in another file, one with a
 * spread it cannot resolve, a variable that is assigned again, handed to a
 * function or has a key deleted, a guaranteed field whose value can be
 * undefined, or an object that is not plainly an answer (no literal
 * `provenance`). It reads which keys are there, not what a value such as
 * `row.name` turns out to be at run time.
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

/** Keys an object is certain to have, keys that may come out undefined, and whether anything else is unclear. */
interface Keys { names: Set<string>; maybe: Set<string>; open: boolean }

function unwrap(node: ts.Expression): ts.Expression {
  while (
    ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) || ts.isAwaitExpression(node)
  ) node = node.expression;
  return node;
}

function nameOf(name: ts.PropertyName): string | null {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null;
}

function binds(name: ts.BindingName, text: string): boolean {
  if (ts.isIdentifier(name)) return name.text === text;
  return name.elements.some((e) => ts.isBindingElement(e) && binds(e.name, text));
}

/** What an identifier refers to: the nearest declaration of that name, walking outwards, whatever its kind. */
function declarationOf(id: ts.Identifier): ts.Node | null {
  for (let scope: ts.Node | undefined = id.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope)) {
      const parameter = scope.parameters.find((p) => binds(p.name as ts.BindingName, id.text));
      if (parameter) return parameter;
    }
    if (ts.isCatchClause(scope) && scope.variableDeclaration && binds(scope.variableDeclaration.name, id.text)) return scope.variableDeclaration;
    const lists: ts.VariableDeclarationList[] = [];
    if ((ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope)) && scope.initializer && ts.isVariableDeclarationList(scope.initializer)) {
      lists.push(scope.initializer);
    }
    const statements = ts.isBlock(scope) || ts.isSourceFile(scope) ? scope.statements
      : ts.isCaseBlock(scope) ? scope.clauses.flatMap((clause) => [...clause.statements]) : [];
    for (const statement of statements) {
      if (ts.isVariableStatement(statement)) lists.push(statement.declarationList);
      if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === id.text) return statement;
    }
    for (const list of lists) {
      const found = list.declarations.find((d) => binds(d.name, id.text));
      if (found) return found;
    }
  }
  return null;
}

/** Can the source be seen to give undefined here? Such a key is not in the JSON the customer receives. */
function mayBeUndefined(expression: ts.Expression, depth = 0): boolean {
  const node = unwrap(expression);
  if (depth > 6) return true;
  if (ts.isVoidExpression(node)) return true;
  if (ts.isConditionalExpression(node)) return mayBeUndefined(node.whenTrue, depth + 1) || mayBeUndefined(node.whenFalse, depth + 1);
  if (ts.isBinaryExpression(node)) {
    const kind = node.operatorToken.kind;
    if (kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken) return mayBeUndefined(node.right, depth + 1);
    if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return mayBeUndefined(node.left, depth + 1) || mayBeUndefined(node.right, depth + 1);
    return false;
  }
  if (ts.isIdentifier(node)) {
    if (node.text === "undefined") return true;
    const declaration = declarationOf(node);
    if (!declaration || !ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name)) return false;
    return declaration.initializer
      ? mayBeUndefined(declaration.initializer, depth + 1)
      : /\bundefined\b/.test(declaration.type?.getText() ?? "");
  }
  return ts.isOptionalChain(node);
}

const isAssignment = (kind: ts.SyntaxKind) => kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;

/** What the rest of the file does to a variable: gives it a new value, or may change its keys. */
function treatment(id: ts.Identifier, declaration: ts.VariableDeclaration): "reassigned" | "changed" | "left alone" {
  const isIt = (n: ts.Node) => {
    const inner = ts.isExpression(n) ? unwrap(n) : n;
    return ts.isIdentifier(inner) && inner.text === id.text && declarationOf(inner) === declaration;
  };
  const isItsKey = (n: ts.Expression) => {
    const inner = unwrap(n);
    return (ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner)) && isIt(inner.expression);
  };
  let reassigned = false;
  let changed = false;
  const visit = (n: ts.Node): void => {
    if (ts.isBinaryExpression(n) && isAssignment(n.operatorToken.kind)) {
      const target = unwrap(n.left);
      // `[out] = …` and `({ out } = …)` count as assigning `out`.
      const pattern = ts.isArrayLiteralExpression(target) || ts.isObjectLiteralExpression(target);
      if (isIt(target) || (pattern && new RegExp(`\\b${id.text}\\b`).test(target.getText()))) reassigned = true;
      // A second name for the same object can change it too.
      if (isItsKey(target) || isIt(n.right)) changed = true;
    }
    if (ts.isDeleteExpression(n) && isItsKey(n.expression)) changed = true;
    if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && (n.arguments ?? []).some(isIt)) changed = true;
    if (ts.isVariableDeclaration(n) && n.initializer && isIt(n.initializer)) changed = true;
    ts.forEachChild(n, visit);
  };
  visit(id.getSourceFile());
  return reassigned ? "reassigned" : changed ? "changed" : "left alone";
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
    if (!declaration || !ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name) || !declaration.initializer) return null;
    const what = treatment(node, declaration);
    if (what === "reassigned") return null;
    const keys = keysOf(declaration.initializer, depth + 1);
    return keys && what === "changed" ? keys.map((k) => ({ ...k, open: true })) : keys;
  }
  if (!ts.isObjectLiteralExpression(node)) return null;

  let sets: Keys[] = [{ names: new Set(), maybe: new Set(), open: false }];
  for (const member of node.properties) {
    if (ts.isSpreadAssignment(member)) {
      const spread = keysOf(member.expression, depth + 1);
      sets = spread
        ? sets.flatMap((s) => spread.map((k) => ({
            names: new Set([...[...s.names].filter((name) => !k.maybe.has(name)), ...k.names]),
            maybe: new Set([...[...s.maybe].filter((name) => !k.names.has(name)), ...k.maybe]),
            open: s.open || k.open,
          })))
        : sets.map((s) => ({ ...s, open: true }));
      continue;
    }
    const name = member.name ? nameOf(member.name) : null;
    const value = ts.isPropertyAssignment(member) ? unwrap(member.initializer) : ts.isShorthandPropertyAssignment(member) ? member.name : null;
    for (const s of sets) {
      if (name === null) {
        s.open = true;
        continue;
      }
      s.names.delete(name);
      s.maybe.delete(name);
      // `x: undefined` is a missing key; `x: a ? 1 : undefined` may be one.
      if (value && ts.isIdentifier(value) && value.text === "undefined") continue;
      (value && mayBeUndefined(value) ? s.maybe : s.names).add(name);
    }
  }
  return sets;
}

/** lib/time-limit.ts: these return what the function given first returns. */
const RETURNS_ITS_FIRST_ARGUMENT = new Set(["withTimeLimit", "withinOneCall"]);

const propertyOf = (node: ts.ObjectLiteralExpression, name: string) => node.properties.find((p) => p.name && nameOf(p.name) === name);

/**
 * How many ways out of the registered executor do not end in an object with an
 * `output` key in this file. Calls to the file's own functions are followed.
 */
function unseenReturns(file: ts.SourceFile): number {
  let unseen = 0;
  const done = new Set<ts.Node>();
  const functionBehind = (expression: ts.Expression): ts.Node | null => {
    const node = unwrap(expression);
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return node;
    if (!ts.isIdentifier(node)) return null;
    const declaration = declarationOf(node);
    if (declaration && ts.isFunctionDeclaration(declaration)) return declaration;
    return declaration && ts.isVariableDeclaration(declaration) && declaration.initializer ? functionBehind(declaration.initializer) : null;
  };
  const result = (expression: ts.Expression): void => {
    const node = unwrap(expression);
    if (ts.isConditionalExpression(node)) {
      result(node.whenTrue);
      result(node.whenFalse);
    } else if (ts.isObjectLiteralExpression(node)) {
      if (!propertyOf(node, "output")) unseen++;
    } else {
      const passesOn = ts.isCallExpression(node) && ts.isIdentifier(node.expression) && RETURNS_ITS_FIRST_ARGUMENT.has(node.expression.text);
      const called = ts.isCallExpression(node) ? functionBehind(passesOn ? node.arguments[0]! : node.expression) : null;
      if (called) follow(called);
      else unseen++;
    }
  };
  const follow = (fn: ts.Node): void => {
    const body = (fn as ts.FunctionLikeDeclaration).body;
    if (!body || done.has(fn)) return;
    done.add(fn);
    if (!ts.isBlock(body)) return result(body);
    const visit = (n: ts.Node): void => {
      if (ts.isFunctionLike(n)) return;
      if (ts.isReturnStatement(n)) {
        if (n.expression) result(n.expression);
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(body);
  };
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "registerCapability" && n.arguments[1]) {
      const executor = functionBehind(n.arguments[1]);
      if (executor) follow(executor);
      else unseen++;
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return unseen;
}

/** Compare every answer in one executor source with its guaranteed fields. */
export function scanSource(source: string, guaranteed: string[], fileName = "executor.ts"): PathScan {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const top = [...new Set(guaranteed.map((field) => field.split(".")[0]!))];
  const result: PathScan = { missing: [], where: [], read: 0, unread: 0 };
  const missing = new Set<string>();

  const visit = (node: ts.Node): void => {
    // An answer is an object literal with `output` and `provenance`. One
    // without `provenance` may be an answer, so it is not passed as clean.
    const output = ts.isObjectLiteralExpression(node) ? propertyOf(node, "output") : undefined;
    if (output) {
      const value = ts.isPropertyAssignment(output) ? output.initializer : ts.isShorthandPropertyAssignment(output) ? output.name : null;
      const sets = value && propertyOf(node as ts.ObjectLiteralExpression, "provenance") ? keysOf(value) : null;
      const lacking = new Set<string>();
      let unclear = sets === null;
      for (const keys of sets ?? []) {
        if (keys.open) unclear = true;
        for (const field of top) {
          if (keys.names.has(field)) continue;
          if (keys.maybe.has(field)) unclear = true;
          else if (!keys.open) lacking.add(field);
        }
      }
      if (unclear) result.unread++;
      else result.read++;
      if (lacking.size) {
        const line = file.getLineAndCharacterOfPosition(output.getStart()).line + 1;
        result.where.push(`${fileName}:${line}: ${[...lacking].sort().join(", ")}`);
        for (const field of lacking) missing.add(field);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  result.unread += unseenReturns(file);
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
