#!/usr/bin/env node
/**
 * Typecheck ratchet for API test files (audit item 1.5 / finding A1).
 *
 * `tsconfig.json` excludes every `*.test.ts` and `src/test-helpers/**`, so
 * ~580 test files were never typechecked. `tsconfig.test.json` includes them;
 * this script runs it and enforces ONE SLICE at a time against a per-file
 * error-count baseline (`test-typecheck-baseline.json`) that can only shrink:
 *
 *   - a file in the slice with MORE errors than its baseline  -> fail
 *   - a file in the slice with errors that is not in baseline -> fail
 *   - fewer errors than baseline                              -> pass, and
 *     say so; run with --update to lock the lower number in
 *   - --update refuses to raise any number or add a file
 *
 * Widening the slice (add a prefix to SLICES) means baselining that slice's
 * current errors in the same change; errors outside the slice are reported
 * as a count only.
 *
 * Usage:  node scripts/check-test-typecheck.mjs [--update] [--from <tsc-output-file>]
 *         (--from reads saved `tsc --pretty false` output instead of running tsc)
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const apiRoot = resolve(here, "..");
const baselinePath = resolve(apiRoot, "test-typecheck-baseline.json");

// Slice 1: library tests and the shared test helpers. Add the next prefix
// (e.g. "src/routes/") here, with its baseline, to widen the net.
export const SLICES = ["src/lib/", "src/test-helpers/"];

export function inSlice(file) {
  return SLICES.some((p) => file.startsWith(p));
}

export function parseErrors(output) {
  const counts = {};
  for (const line of output.split(/\r?\n/)) {
    const m = line.match(/^(.+?)\(\d+,\d+\): error TS\d+:/);
    if (m) counts[m[1].replace(/\\/g, "/")] = (counts[m[1].replace(/\\/g, "/")] ?? 0) + 1;
  }
  return counts;
}

export function compare(current, baseline) {
  const failures = [];
  const improved = [];
  for (const [file, n] of Object.entries(current)) {
    const b = baseline[file];
    if (b === undefined) failures.push(`${file}: ${n} new error(s), file is not in the baseline`);
    else if (n > b) failures.push(`${file}: ${n} error(s), baseline allows ${b}`);
    else if (n < b) improved.push(`${file}: ${n} (baseline ${b})`);
  }
  for (const [file, b] of Object.entries(baseline)) {
    if (!(file in current)) improved.push(`${file}: 0 (baseline ${b})`);
  }
  return { failures, improved };
}

function main() {
  const args = process.argv.slice(2);
  const update = args.includes("--update");
  const fromIdx = args.indexOf("--from");
  let output;
  if (fromIdx !== -1) {
    output = readFileSync(args[fromIdx + 1], "utf8");
  } else {
    const r = spawnSync("npx", ["tsc", "-p", "tsconfig.test.json", "--pretty", "false"], {
      cwd: apiRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    });
    if (r.error) { console.error(`could not run tsc: ${r.error.message}`); process.exit(1); }
    output = (r.stdout ?? "") + (r.stderr ?? "");
    // tsc exits 2 when it reports errors. Anything else with no parsed
    // errors (e.g. a config error) must not read as a clean pass.
    if (r.status !== 0 && !/error TS\d+:/.test(output)) {
      console.error(output); console.error("tsc failed without reporting type errors"); process.exit(1);
    }
  }

  const all = parseErrors(output);
  const current = Object.fromEntries(Object.entries(all).filter(([f]) => inSlice(f) && /\.test\.ts$|^src\/test-helpers\//.test(f)));
  const outside = Object.entries(all).filter(([f]) => !inSlice(f)).reduce((a, [, n]) => a + n, 0);
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8")).files;
  const total = (o) => Object.values(o).reduce((a, n) => a + n, 0);

  console.log(`Test typecheck slice ${SLICES.join(", ")}: ${total(current)} error(s) now, baseline ${total(baseline)}. Outside the slice (not enforced yet): ${outside}.`);
  const { failures, improved } = compare(current, baseline);

  if (update) {
    if (failures.length) { console.error("--update refuses to raise the baseline:\n  " + failures.join("\n  ")); process.exit(1); }
    writeFileSync(baselinePath, JSON.stringify({ slice: SLICES, files: Object.fromEntries(Object.entries(current).sort()) }, null, 2) + "\n");
    console.log(`Baseline lowered to ${total(current)}.`);
    return;
  }
  if (failures.length) {
    console.error("Type errors in test files grew:\n  " + failures.join("\n  "));
    console.error("Fix the new errors. The baseline only goes down.");
    process.exit(1);
  }
  if (improved.length) {
    console.log("Fewer errors than the baseline. Lock it in: node scripts/check-test-typecheck.mjs --update\n  " + improved.join("\n  "));
  }
  console.log("✓ Test typecheck within baseline.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
