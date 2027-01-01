/** Faults planted in a real tool. The gate must turn down every one, and let the rest of the batch through. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse, stringify } from "yaml";
import { main as build } from "../apps/api/scripts/families-build.ts";
import { loadSource, loadTool, parseTool, toolFiles } from "../apps/api/src/families/registry.ts";
import { loadRecording } from "../apps/api/src/families/recordings.ts";
import { checkFamilyTool, run, subject } from "./family-gate.mjs";
import { loadContext, loadManifests } from "./new-tools-lib.mjs";

const REPO = resolve(import.meta.dirname, "..");
const SLUG = "eu-regional-unemployment-rate";
const source = loadSource("eurostat");
const settings = () => parse(readFileSync(join(REPO, `apps/api/src/families/eurostat/tools/${SLUG}.yaml`), "utf8"));
const tools = toolFiles("eurostat").map(file => loadTool("eurostat", file.replace(".yaml", "")));
const manifests = loadManifests(REPO).map(m => m.manifest);
const context = await loadContext(REPO);

/** The codes of everything the gate finds, for a tool whose settings or recorded answers were changed. */
async function findings({ change = () => {}, answers = text => text, recordedAt, tool: bend = tool => tool, context: bendContext = c => c } = {}) {
  const changed = settings();
  change(changed);
  const tool = bend(parseTool("eurostat", changed.slug, stringify(changed), source));
  const recording = JSON.parse(answers(JSON.stringify(loadRecording("eurostat", SLUG))));
  if (recordedAt) recording.recorded_at = recordedAt;
  return (await checkFamilyTool(tool, { recording, tools, manifests, context: bendContext(context) })).map(([code]) => code);
}
const fixed = (dimension, code) => s => { s.config.fixed[dimension] = code; };
/** The publisher answers the changed question too, as it would when recorded again. */
const answering = (from, to, value) => text => text.replaceAll(from[0], to[0]).replaceAll(from[1], to[1]).replaceAll(/"value":\{"0":[\d.]+\}/g, `"value":{"0":${value}}`);

test("the real tool passes", async () => assert.deepEqual(await findings(), []));

test("wrong unit", async () => {
  await assert.rejects(findings({ change: s => { s.config.unit = "thousand people"; for (const a of s.known_answers) a.expect.unit = "thousand people"; } }), /not how we write Eurostat's unit PC/);
  assert.ok((await findings({ change: s => { s.known_answers[0].expect.unit = "percentage points"; } })).includes("WRONG_ANSWER"));
  // Eurostat starts to use the same code for something else.
  assert.ok((await findings({ answers: text => text.replaceAll('"PC":"Percentage"', '"PC":"Per mille"') })).includes("WRONG_ANSWER"));
});

test("old year", async () => {
  // The figure of another year under this year's date, in the settings and in the publisher's answer.
  assert.ok((await findings({ change: s => { s.known_answers[0].expect.value = 8.3; } })).includes("WRONG_ANSWER"));
  assert.ok((await findings({ answers: text => text.replaceAll('{"2025":0}', '{"2023":0}').replaceAll('{"2025":"2025"}', '{"2023":"2023"}') })).includes("WRONG_ANSWER"));
  // A table the publisher stopped: every known answer is right, and old.
  assert.ok((await findings({ recordedAt: "2029-06-01T00:00:00Z" })).includes("STALE"));
});

test("swapped code", async () => {
  // Not recorded yet, then recorded: women instead of everyone.
  assert.ok((await findings({ change: fixed("sex", { F: "Females" }) })).includes("NO_RECORDING"));
  assert.ok((await findings({ change: fixed("sex", { F: "Females" }),
    answers: text => answering(["sex=T&", '{"T":0},"label":{"T":"Total"}'], ["sex=F&", '{"F":0},"label":{"F":"Females"}'], 6.1)(text) })).includes("WRONG_ANSWER"));
  // The right name on the wrong code.
  assert.ok((await findings({ change: fixed("sex", { F: "Total" }),
    answers: text => answering(["sex=T&", '{"T":0},"label":{"T":"Total"}'], ["sex=F&", '{"F":0},"label":{"F":"Females"}'], 9.1)(text) })).includes("WRONG_ANSWER"));
});

test("missing value returned as zero", async () => {
  const zero = tool => ({ ...tool, engine: { ...tool.engine, run: async (...args) => {
    try { return await tool.engine.run(...args); }
    catch (error) { if (error.name !== "NoFigureError") throw error; return { output: { value: 0, unit: "percent", period: "2025" }, provenance: {} }; }
  } } });
  assert.ok((await findings({ tool: zero })).includes("NOT_FOUND"));
});

test("source trouble passed off as no figure", async () => {
  const quiet = tool => ({ ...tool, engine: { ...tool.engine, run: async (...args) => {
    try { return await tool.engine.run(...args); } catch { throw Object.assign(new Error("Not found"), { name: "NoFigureError" }); }
  } } });
  assert.ok((await findings({ tool: quiet })).includes("SOURCE_DOWN"));
});

test("missing terms sentence, and a tool the terms record does not list", async () => {
  const terms = change => c => ({ ...c, terms: c.terms.map(r => r.vendor === "Eurostat" ? { ...r, ...change } : r) });
  assert.deepEqual(await findings({ context: terms({ deciding_quote: undefined }) }), ["TERMS NO_DECIDING_QUOTE"]);
  assert.deepEqual(await findings({ context: terms({ resale: "unverified" }) }), ["TERMS RESALE_NOT_PERMITTED"]);
  assert.deepEqual(await findings({ context: terms({ capabilities: ["eurostat-data"] }) }), ["TERMS NOT_ON_TERMS_RECORD"]);
});

test("known answers nobody can look up, or that ask one thing three times", async () => {
  assert.ok((await findings({ change: s => { s.known_answers[0].seen_at = "https://example.com/lfst_r_lfu3rt"; } })).includes("SEEN_AT"));
  assert.ok((await findings({ change: s => { s.known_answers[0].seen_at = s.known_answers[0].seen_at.replace("lfst_r_lfu3rt", "une_rt_a"); } })).includes("SEEN_AT"));
  assert.ok((await findings({ change: s => { s.known_answers[1] = s.known_answers[0]; } })).includes("KNOWN_ANSWERS"));
});

test("the same tool for another place, date or unit", async () => {
  const copy = s => { s.slug = "swedish-regional-joblessness"; s.name = "Swedish Regional Joblessness 2025"; };
  assert.ok((await findings({ change: copy })).includes("DUPLICATE"));
  assert.equal(subject("Swedish Unemployment Rate 2025"), subject("EU Regional Unemployment Rate"));
  assert.equal(subject("Unemployment Rate Norway (monthly)"), subject("Unemployment in Finland"));
  assert.notEqual(subject("EU Business Electricity Price"), subject("EU Business Gas Price"));
});

// ── a whole batch, on a copy of the repository ──────────────────────────────

const root = mkdtempSync(join(tmpdir(), "family-gate-"));
after(() => rmSync(root, { recursive: true, force: true }));
const link = path => symlinkSync(join(REPO, path), join(root, path));
mkdirSync(join(root, "apps/api/src/lib"), { recursive: true });
mkdirSync(join(root, "docs/release"), { recursive: true });
for (const path of ["packages", "apps/web"]) link(path);
for (const name of readdirSync(join(REPO, "apps/api/src"))) if (!["lib", "families"].includes(name)) link(`apps/api/src/${name}`);
for (const name of readdirSync(join(REPO, "apps/api/src/lib"))) if (name !== "vendor-terms.data.json") link(`apps/api/src/lib/${name}`);
for (const path of ["manifests", "apps/api/src/families", "apps/api/src/lib/vendor-terms.data.json", "docs/release/pending-tool-releases.yaml"]) cpSync(join(REPO, path), join(root, path), { recursive: true });
const at = path => join(root, path);

test("a manifest edited by hand fails, and so does one without settings", async () => {
  assert.ok((await build(["--check"], root)).ok);
  const path = at(`manifests/${SLUG}.yaml`);
  const text = readFileSync(path, "utf8");
  writeFileSync(path, text.replace("price_cents: 3", "price_cents: 2"));
  const edited = await build(["--check"], root);
  assert.equal(edited.ok, false);
  assert.match(edited.lines.join("\n"), new RegExp(`FAIL manifests/${SLUG}.yaml: is not what the settings say`));
  writeFileSync(path, text);
  writeFileSync(at("manifests/stray.yaml"), "slug: stray\nfamily: eurostat\n");
  assert.match((await build(["--check"], root)).lines.join("\n"), /stray\.yaml: names a family but has no valid settings file/);
  rmSync(at("manifests/stray.yaml"));
});

test("a batch writes the tools that pass and leaves the others out, each with its reasons", async () => {
  const dir = at("apps/api/src/families/eurostat");
  const good = readFileSync(join(dir, `tools/${SLUG}.yaml`), "utf8");
  for (const slug of toolFiles("eurostat").map(f => f.replace(".yaml", ""))) rmSync(at(`manifests/${slug}.yaml`));
  writeFileSync(join(dir, "tools/bad-price.yaml"), good.replace(`slug: ${SLUG}`, "slug: bad-price").replace("price_cents: 3", "price_cents: 1"));
  writeFileSync(join(dir, `tools/${SLUG}.yaml`), good.replace("value: 9.1", "value: 9.2"));
  const { ok, lines, passed } = await run(root, ["--batch"]);
  const said = lines.join("\n");
  assert.equal(ok, false);
  assert.match(said, /FAIL bad-price\n {2}SETTINGS: price_cents/);
  assert.match(said, new RegExp(`FAIL ${SLUG}: .*\\n {2}WRONG_ANSWER: known answer 1 .*expected 9\\.2 percent for 2025, and the tool answered 9\\.1 percent for 2025`));
  assert.ok(passed.length >= 2, said);
  for (const slug of passed) assert.ok(existsSync(at(`manifests/${slug}.yaml`)), slug);
  for (const slug of ["bad-price", SLUG]) assert.ok(!existsSync(at(`manifests/${slug}.yaml`)), slug);
  writeFileSync(join(dir, `tools/${SLUG}.yaml`), good);
  rmSync(join(dir, "tools/bad-price.yaml"));
});
