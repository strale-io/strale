import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { API_MAP, checkAgentInstructions, ENFORCERS, PROTOCOLS_DIR } from "./check-agent-instructions.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// A copy of the real instruction files, changed by `mutate`, then checked.
function codesAfter(mutate) {
  const root = mkdtempSync(join(tmpdir(), "agent-instructions-"));
  try {
    const agents = readFileSync(join(repo, "AGENTS.md"), "utf8");
    const paths = new Set(["AGENTS.md", "CLAUDE.md", "REVIEW.md", "WORKTREES.md", PROTOCOLS_DIR, ".claude/skills", ".agents/skills", ...ENFORCERS]);
    for (const m of agents.matchAll(/`([\w.@/-]+)`/g)) {
      for (const path of [m[1], `apps/api/src/lib/${m[1]}`]) if (existsSync(join(repo, path)) && /[./]/.test(m[1])) paths.add(path);
    }
    // The API map names files and folders; an empty stand-in for each is enough.
    for (const m of readFileSync(join(repo, API_MAP), "utf8").matchAll(/`([\w.@/-]+)`/g)) {
      for (const path of [m[1], `apps/api/src/${m[1]}`]) if (existsSync(join(repo, path)) && /[./]/.test(m[1])) {
        mkdirSync(join(root, path.endsWith("/") ? path : dirname(path)), { recursive: true });
        if (!path.endsWith("/")) writeFileSync(join(root, path), "");
      }
    }
    paths.add(API_MAP);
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
  ["a rule file is emptied", "RULE_TEXT_LOST", ({ root }) => writeFileSync(join(root, PROTOCOLS_DIR, "SHARED_CHECKOUT_RULE.md"), "")],
  ["a required rule is cut to its id", "RULE_TEXT_LOST", ({ root }) => writeFileSync(join(root, PROTOCOLS_DIR, "BULK_OPERATION_DEPLOY.md"), "DEC-20260504-B")],
  ["the always-apply rules are removed", "RULES_MISSING", ({ edit }) => edit("AGENTS.md", (t) => t.replace(/## Rules that always apply[\s\S]*?(?=\n## )/, ""))],
  ["the decision list is emptied", "DECISIONS_MISSING", ({ root }) => writeFileSync(join(root, "docs/decisions/ACTIVE.md"), "")],
  ["the charter is deleted", "ROUTE_BROKEN", ({ root }) => rmSync(join(root, "docs/company/CHARTER.md"))],
  ["a named source file does not exist", "ROUTE_BROKEN", ({ edit }) => edit("AGENTS.md", (t) => t.replaceAll("vendor-terms.ts", "vendor-termz.ts"))],
  ["a named skill does not exist", "ROUTE_BROKEN", ({ edit }) => edit("AGENTS.md", (t) => t.replace("`vendor-switch` skill", "`vendor-swap` skill"))],
  ["a script that enforces a rule is deleted", "ENFORCER_MISSING", ({ root }) => rmSync(join(root, "scripts/guard-tree-integrity.mjs"))],
  ["the API map names a file that does not exist", "ROUTE_BROKEN", ({ edit }) => edit(API_MAP, (t) => t.replaceAll("lib/wallet-service.ts", "lib/wallet-servise.ts"))],
  ["the API map names a folder that does not exist", "ROUTE_BROKEN", ({ edit }) => edit(API_MAP, (t) => t.replaceAll("`capabilities/`", "`capabilitys/`"))],
  ["the API map is deleted", "ROUTE_BROKEN", ({ root }) => rmSync(join(root, API_MAP))],
  ["the API map is emptied", "EMPTY_INPUT", ({ root }) => writeFileSync(join(root, API_MAP), "")],
  ["the rules folder is empty", "EMPTY_INPUT", ({ root }) => rmSync(join(root, PROTOCOLS_DIR), { recursive: true })],
]) {
  test(`fails when ${name}`, () => {
    const codes = codesAfter(mutate);
    assert.ok(codes.includes(code), `expected ${code}, got ${codes.join(", ") || "no findings"}`);
  });
}
