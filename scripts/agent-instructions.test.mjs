import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { checkAgentInstructions, PROTOCOLS_DIR } from "./check-agent-instructions.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// A copy of the real instruction files, changed by `mutate`, then checked.
function codesAfter(mutate) {
  const root = mkdtempSync(join(tmpdir(), "agent-instructions-"));
  try {
    const agents = readFileSync(join(repo, "AGENTS.md"), "utf8");
    const paths = new Set(["AGENTS.md", "CLAUDE.md", PROTOCOLS_DIR]);
    for (const line of agents.split(/\r?\n/).filter((l) => l.startsWith("|"))) {
      for (const m of line.matchAll(/`([^`\s]+\.md)`/g)) if (m[1].includes("/") || /^(REVIEW|WORKTREES)\.md$/.test(m[1])) paths.add(m[1]);
    }
    for (const path of paths) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      cpSync(join(repo, path), join(root, path), { recursive: true });
    }
    const edit = (path, fn) => writeFileSync(join(root, path), fn(readFileSync(join(root, path), "utf8")));
    mutate({ root, edit });
    return checkAgentInstructions(root).map((f) => f.code);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the repository's instruction files are clean", () => {
  assert.deepEqual(checkAgentInstructions(repo), []);
  assert.deepEqual(codesAfter(() => {}), []);
});

for (const [name, code, mutate] of [
  ["CLAUDE.md no longer imports AGENTS.md", "IMPORT_MISSING", ({ edit }) => edit("CLAUDE.md", (t) => t.replace("@AGENTS.md", ""))],
  ["a required decision id is dropped", "REQUIRED_PROTOCOL_UNROUTED", ({ edit }) => edit("AGENTS.md", (t) => t.replace("(DEC-20260504-B)", ""))],
  ["a rule file is deleted", "ROUTE_BROKEN", ({ root }) => rmSync(join(root, PROTOCOLS_DIR, "WIRE_SHAPE_TRUST_ENDPOINTS.md"))],
  ["a required rule file loses its text", "REQUIRED_PROTOCOL_TEXT_MISSING", ({ root }) => writeFileSync(join(root, PROTOCOLS_DIR, "BULK_OPERATION_DEPLOY.md"), "")],
  ["a new rule file has no pointer", "PROTOCOL_UNROUTED", ({ root }) => writeFileSync(join(root, PROTOCOLS_DIR, "NEW_RULE.md"), "# New rule\n")],
  ["a rule file is marked inactive", "PROTOCOL_INACTIVE", ({ edit }) => edit(`${PROTOCOLS_DIR}/DESIGN_TOKENS.md`, (t) => t.replace("authority_active: true", "authority_active: false"))],
  ["AGENTS.md grows past its limit", "INSTRUCTIONS_TOO_LONG", ({ edit }) => edit("AGENTS.md", (t) => t + "x".repeat(12_000))],
  ["the rules folder is empty", "NO_PROTOCOL_FILES", ({ root }) => rmSync(join(root, PROTOCOLS_DIR), { recursive: true })],
]) {
  test(`fails when ${name}`, () => {
    const codes = codesAfter(mutate);
    assert.ok(codes.includes(code), `expected ${code}, got ${codes.join(", ") || "no findings"}`);
  });
}
