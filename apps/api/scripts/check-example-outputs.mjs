// CI lint: a manifest's output_schema.example is what buyers and agents see in
// the catalogue as "what you get back". It must be a successful answer.
//
// 2026-12-21 audit finding #14: nine tools showed examples like
// "'test' is not a valid SQL statement" because the example had been captured
// from the health-check placeholder input. This check rejects such text.
//
// Ratchet: KNOWN_OFFENDERS lists tools that already had a bad example when the
// check was added. They are tolerated, not endorsed. An entry that no longer
// offends must be removed (the check fails on a stale entry), so the list only
// shrinks, and a NEW offender fails CI.
import { requireInputs } from "../../../scripts/require-inputs.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import yaml from "js-yaml";
import { exampleFailureHits } from "./lib/manifest-lint-rules.mjs";

export const KNOWN_OFFENDERS = [
  "csv-to-json",
  "cve-lookup",
  "error-explain",
  "log-parse",
  "prompt-optimize",
  "release-notes-generate",
  "sql-explain",
  "webhook-test-payload",
  "work-permit-requirements",
];

export function evaluate(examplesBySlug, known = KNOWN_OFFENDERS) {
  const problems = [];
  const offending = new Set();
  for (const [slug, example] of Object.entries(examplesBySlug)) {
    const hits = exampleFailureHits(example);
    if (hits.length === 0) continue;
    offending.add(slug);
    if (!known.includes(slug)) problems.push(`${slug}: example output reads like a failed or stubbed call — ${hits[0]}`);
  }
  for (const slug of known) {
    if (!offending.has(slug)) problems.push(`${slug}: listed in KNOWN_OFFENDERS but its example is clean now — remove it from the list`);
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = join(resolve(import.meta.dirname, "..", "..", ".."), "manifests");
  const examples = {};
  for (const f of requireInputs(readdirSync(dir).filter((n) => n.endsWith(".yaml")), "example outputs: manifests/*.yaml")) {
    let m;
    try {
      m = yaml.load(readFileSync(join(dir, f), "utf8"));
    } catch {
      continue; // malformed YAML is the onboarding gate's concern
    }
    if (m?.slug && m.output_schema?.example !== undefined) examples[m.slug] = m.output_schema.example;
  }
  const problems = evaluate(examples);
  if (problems.length === 0) {
    console.log(`[lint] example outputs: ${Object.keys(examples).length} examples OK.`);
  } else {
    console.error("[lint] example output problems:");
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
}
