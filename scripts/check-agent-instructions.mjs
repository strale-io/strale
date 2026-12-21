#!/usr/bin/env node
// Checks that the short instruction files still lead to every mandatory rule
// (DEC-20261221-D). AGENTS.md is the file both tools load: CLAUDE.md imports
// it, and its reading map sends a session to the full rule text in
// docs/governance/protocols/. A rule nothing points at is a rule nobody reads,
// so this runs on every pull request, docs-only ones included.
//
// It replaces protocols:check and protocols:coverage, which compared copies of
// the rules with CLAUDE.md.
//
// Usage: node scripts/check-agent-instructions.mjs [--json]
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PROTOCOLS_DIR = "docs/governance/protocols";

// Always-enforced protocols: the decision id and its file must share a map row.
// Add a pair here when a new one is adopted.
export const REQUIRED_PROTOCOLS = Object.freeze([
  ["DEC-20260320-B", "CAPABILITY_ONBOARDING.md"],
  ["DEC-20260422-A", "DISTRIBUTION_PR_INTEGRITY.md"],
  ["DEC-20260504-A", "AUDIT_FOLLOWUP_TEST_COVERAGE.md"],
  ["DEC-20260504-B", "BULK_OPERATION_DEPLOY.md"],
  ["DEC-20260504-C", "DEPLOY_MECHANISM_VERIFICATION.md"],
]);

// Files in the folder that need no row in the reading map.
export const UNROUTED = Object.freeze({
  "README.md": "index of the folder",
  "REVIEW_TEMPLATE.md": "a form, not a rule",
  "SCORING_INTEGRITY_RETIRED.md": "retired; its principle is a rule in AGENTS.md",
});

// Both files are loaded into every session. Detail belongs in the mapped files.
export const MAX_BYTES = Object.freeze({ "AGENTS.md": 12_000, "CLAUDE.md": 2_000 });

export function checkAgentInstructions(root) {
  const findings = [];
  const add = (code, path, detail) => findings.push({ code, path, detail });
  const read = (path) => (existsSync(resolve(root, path)) ? readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n") : null);

  const agents = read("AGENTS.md");
  const claude = read("CLAUDE.md");
  if (agents == null) add("INSTRUCTIONS_MISSING", "AGENTS.md", "file does not exist");
  if (claude == null) add("INSTRUCTIONS_MISSING", "CLAUDE.md", "file does not exist");
  if (agents == null || claude == null) return findings;

  if (claude.split("\n")[0].trim() !== "@AGENTS.md") {
    add("IMPORT_MISSING", "CLAUDE.md", "the first line must be @AGENTS.md");
  }
  for (const [path, text] of [["AGENTS.md", agents], ["CLAUDE.md", claude]]) {
    const bytes = Buffer.byteLength(text);
    if (bytes > MAX_BYTES[path]) {
      add("INSTRUCTIONS_TOO_LONG", path, `${bytes} bytes, limit ${MAX_BYTES[path]}; move detail to a file the reading map names`);
    }
  }

  const rows = agents.split("\n").filter((line) => line.startsWith("|"));
  const named = new Set();
  for (const row of rows) for (const m of row.matchAll(/`([^`\s]+\.md)`/g)) named.add(m[1]);
  for (const name of named) {
    const path = name.includes("/") || existsSync(resolve(root, name)) ? name : `${PROTOCOLS_DIR}/${name}`;
    if (!existsSync(resolve(root, path))) add("ROUTE_BROKEN", "AGENTS.md", `${name} does not exist (looked for ${path})`);
  }

  for (const [id, file] of REQUIRED_PROTOCOLS) {
    if (!rows.some((row) => row.includes(id) && row.includes(`\`${file}\``))) {
      add("REQUIRED_PROTOCOL_UNROUTED", "AGENTS.md", `no reading-map row names both ${id} and ${file}`);
    }
    if (!(read(`${PROTOCOLS_DIR}/${file}`) ?? "").includes(id)) {
      add("REQUIRED_PROTOCOL_TEXT_MISSING", `${PROTOCOLS_DIR}/${file}`, `missing, or does not name ${id}`);
    }
  }

  const dir = resolve(root, PROTOCOLS_DIR);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".md")).sort() : [];
  if (files.length === 0) add("NO_PROTOCOL_FILES", PROTOCOLS_DIR, "no rule files found");
  for (const file of files) {
    if (!named.has(file) && !agents.includes(`\`${file}\``) && !Object.hasOwn(UNROUTED, file)) {
      add("PROTOCOL_UNROUTED", `${PROTOCOLS_DIR}/${file}`, "AGENTS.md does not point to it");
    }
    if (/^authority_active: false$/m.test(read(`${PROTOCOLS_DIR}/${file}`))) {
      add("PROTOCOL_INACTIVE", `${PROTOCOLS_DIR}/${file}`, "files here are the authoritative text");
    }
  }
  return findings;
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const findings = checkAgentInstructions(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
  if (process.argv.includes("--json")) console.log(JSON.stringify({ ok: findings.length === 0, findings }, null, 2));
  else if (findings.length === 0) console.log("ok   agent instructions");
  else for (const f of findings) console.error(`FAIL ${f.code} ${f.path}: ${f.detail}`);
  process.exit(findings.length === 0 ? 0 : 1);
}
