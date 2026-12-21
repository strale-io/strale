import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkRoutines, checkRoutinesDoc } from "./claude-routines-lib.mjs";

const schema = JSON.parse(readFileSync(new URL("../config/claude-routines.schema.json", import.meta.url), "utf8"));
const good = () => ({
  schema_version: 1,
  routines: [{
    id: "x-task", name: "X task", cron: "CRON_TZ=Europe/Stockholm 7 * * * *", runs_in: "cloud",
    purpose: "A purpose long enough.", prompt: "Do the thing for this session. ".repeat(4),
  }],
});

test("the real register passes", () => {
  const { findings, doc } = checkRoutines();
  assert.deepEqual(findings, []);
  assert.ok(doc.routines.some((r) => r.id === "strale-master-health-check"));
  assert.ok(doc.routines.some((r) => r.id === "strale-daily-run"));
});
test("a clean entry passes", () => assert.deepEqual(checkRoutinesDoc(good(), schema), []));
test("a session id in a prompt is refused", () => {
  const d = good(); d.routines[0].prompt += " session_01CR5YPsyHpCgqVKcS7bGmQt";
  assert.equal(checkRoutinesDoc(d, schema)[0].code, "SESSION_ID_IN_PROMPT");
});
test("a trigger id is refused", () => {
  const d = good(); d.routines[0].prompt += " trig_01ABCDEFG";
  assert.equal(checkRoutinesDoc(d, schema)[0].code, "TRIGGER_ID_IN_PROMPT");
});
test("an account name is refused", () => {
  const d = good(); d.routines[0].prompt += " on hotmail-ra";
  assert.equal(checkRoutinesDoc(d, schema)[0].code, "ACCOUNT_NAME_IN_PROMPT");
});
test("a UTC cron is refused", () => {
  const d = good(); d.routines[0].cron = "7 * * * *";
  assert.equal(checkRoutinesDoc(d, schema)[0].code, "SCHEMA");
});
test("duplicate ids are refused", () => {
  const d = good(); d.routines.push({ ...d.routines[0] });
  assert.equal(checkRoutinesDoc(d, schema)[0].code, "DUPLICATE_ID");
});
test("prompt constraints hold", () => {
  const { doc } = checkRoutines();
  const by = Object.fromEntries(doc.routines.map((r) => [r.id, r.prompt]));
  const h = by["strale-master-health-check"], d = by["strale-daily-run"];
  for (const t of ["never send", "lease --check", "nothing flagged"]) assert.ok(h.includes(t), t);
  for (const t of ["no database connection", "never send", "never fake"]) assert.ok(d.includes(t), t);
});
