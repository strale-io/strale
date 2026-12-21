#!/usr/bin/env node
// CLI: validates config/claude-routines.yaml against its schema and the
// no-ids-no-account-names rule. Exit 1 on any finding.
// Usage: node scripts/check-claude-routines.mjs
import { requireInputs } from "./require-inputs.mjs";
import { checkRoutines, ROUTINES_PATH } from "./claude-routines-lib.mjs";

const { findings, doc } = checkRoutines();
requireInputs(doc?.routines ?? [], "claude routines: entries");
console.log(`checked ${doc.routines.length} routines in ${ROUTINES_PATH}`);
if (findings.length === 0) console.log("ok   claude routines register");
else {
  console.log(`FAIL claude routines register (${findings.length} finding${findings.length === 1 ? "" : "s"})`);
  for (const f of findings) console.log(`  ${f.code} ${f.detail}`);
}
process.exit(findings.length === 0 ? 0 : 1);
