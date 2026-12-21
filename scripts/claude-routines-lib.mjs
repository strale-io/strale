// Validation for config/claude-routines.yaml (the Strale scheduled tasks as data).
// Schema check plus the rule the schema cannot express: a prompt carries no
// session id, trigger id or account name, so any account can recreate the task.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import Ajv2020 from "ajv/dist/2020.js";
import { repoRootFrom } from "./program-tracks-lib.mjs";

export const ROUTINES_PATH = "config/claude-routines.yaml";
const SCHEMA_PATH = "config/claude-routines.schema.json";

const FORBIDDEN = [
  { code: "SESSION_ID_IN_PROMPT", re: /session_[0-9A-Za-z]{8,}/ },
  { code: "TRIGGER_ID_IN_PROMPT", re: /trig_[0-9A-Za-z]{6,}/ },
  { code: "ACCOUNT_NAME_IN_PROMPT", re: /hotmail-ra|\b1fg\b|\bgmail-account\b|\bhotmail\b/i },
];

export function checkRoutinesDoc(doc, schema) {
  const findings = [];
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  if (!validate(doc)) {
    for (const e of validate.errors ?? []) findings.push({ code: "SCHEMA", detail: `${e.instancePath || "/"} ${e.message}` });
    return findings;
  }
  const seen = new Set();
  for (const r of doc.routines) {
    if (seen.has(r.id)) findings.push({ code: "DUPLICATE_ID", detail: r.id });
    seen.add(r.id);
    for (const { code, re } of FORBIDDEN) {
      for (const field of ["prompt", "name", "purpose", "note"]) {
        if (typeof r[field] === "string" && re.test(r[field])) findings.push({ code, detail: `${r.id}.${field}` });
      }
    }
  }
  return findings;
}

export function checkRoutines(root = repoRootFrom(import.meta.url)) {
  const doc = parseYaml(readFileSync(resolve(root, ROUTINES_PATH), "utf8"));
  const schema = JSON.parse(readFileSync(resolve(root, SCHEMA_PATH), "utf8"));
  return { findings: checkRoutinesDoc(doc, schema), doc };
}
