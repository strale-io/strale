// The "Account setup" block of session orientation. Names only: it reports which
// per-account variables are missing and never prints a value. It cannot see
// scheduled tasks, so it names the routines the account should have and leaves
// the comparison with list_triggers to the session.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Cloud environment variables Strale work needs from the account's environment
// (docs/operations/claude-account-switch.md, "Environment variables").
export const ACCOUNT_ENV_NAMES = ["BWS_ACCESS_TOKEN", "BWS_SERVER_URL", "WOW_BUS_REPO", "WOW_ACCOUNT_LABEL"];

export function missingAccountEnv(env, names = ACCOUNT_ENV_NAMES) {
  return names.filter((n) => !String(env?.[n] ?? "").trim());
}

// Names of the routines in config/claude-routines.yaml, read without a YAML
// parser so orientation works before `npm ci`: entries are `  - id: <name>`.
export function routineIds(root) {
  const file = join(root, "config", "claude-routines.yaml");
  if (!existsSync(file)) return [];
  return [...readFileSync(file, "utf8").matchAll(/^  - id: ([a-z][a-z0-9-]*)\s*$/gm)].map((m) => m[1]);
}

export function accountSetupLines(env, root) {
  const missing = missingAccountEnv(env);
  const ids = routineIds(root);
  const lines = [];
  if (missing.length) {
    lines.push(`Account setup: MISSING ${missing.join(", ")} on this account's environment (docs/operations/claude-account-switch.md says what each one breaks)`);
  } else {
    lines.push("Account setup: environment variables present (names checked, values never shown)");
  }
  if (ids.length) {
    lines.push(`  Routines this account should have (config/claude-routines.yaml): ${ids.join(", ")}. Compare with list_triggers; recreate any missing one from the file.`);
  }
  return lines;
}
