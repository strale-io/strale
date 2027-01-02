import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACCOUNT_ENV_NAMES, accountSetupLines, missingAccountEnv, routineIds } from "./orient-account.mjs";

const SECRET = "super-secret-value-123";
const full = () => Object.fromEntries(ACCOUNT_ENV_NAMES.map((n) => [n, SECRET]));
const rootWith = (yaml) => {
  const root = mkdtempSync(join(tmpdir(), "orient-"));
  if (yaml !== null) { mkdirSync(join(root, "config")); writeFileSync(join(root, "config", "claude-routines.yaml"), yaml); }
  return root;
};
const YAML = "routines:\n  - id: a-task\n    name: A\n  - id: b-task\n    name: B\n";

test("all present: at most 3 lines, no value printed", () => {
  const lines = accountSetupLines(full(), rootWith(YAML));
  assert.ok(lines.length <= 3);
  assert.ok(!lines.join("\n").includes(SECRET));
  assert.match(lines[0], /present/);
});
test("missing ones are named, present ones are not", () => {
  const env = full(); delete env.WOW_ACCOUNT_LABEL; env.BWS_SERVER_URL = "  ";
  const text = accountSetupLines(env, rootWith(YAML)).join("\n");
  assert.match(text, /MISSING BWS_SERVER_URL, WOW_ACCOUNT_LABEL/);
  assert.ok(!text.includes("BWS_ACCESS_TOKEN"));
  assert.ok(!text.includes(SECRET));
});
test("routine ids are listed and the comparison is left to the session", () => {
  assert.deepEqual(routineIds(rootWith(YAML)), ["a-task", "b-task"]);
  assert.match(accountSetupLines(full(), rootWith(YAML))[1], /a-task, b-task.*list_triggers/);
});
test("no routines file: still works", () => {
  assert.deepEqual(routineIds(rootWith(null)), []);
  assert.equal(accountSetupLines({}, rootWith(null)).length, 1);
  assert.deepEqual(missingAccountEnv({}), ACCOUNT_ENV_NAMES);
});
test("the real routines file lists every routine of the master account", () => {
  assert.deepEqual(routineIds(new URL("../..", import.meta.url).pathname), [
    "strale-master-health-check", "strale-daily-run", "strale-driver", "strale-scout", "strale-fixer",
  ]);
});
