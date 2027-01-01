#!/usr/bin/env -S npx tsx
/**
 * What a family tool must prove before it reaches main.
 *
 *   npm run families:gate                          every family tool, on its recorded answers; what CI runs
 *   npm run families:gate -- --slug <slug>         one tool
 *   npm run families:gate -- --live [--slug ...]   ask the publisher, and record what it answers
 *   npm run families:gate -- --batch               write the manifests of the tools that pass, leave the rest out
 *
 * Judges each tool on its own and lists everything wrong with it, so one bad
 * tool never holds up the others. The conditions of the standing approval
 * (terms, tests, website, text, price) are not repeated here: they are the ones
 * in new-tools-lib.mjs, run on the manifest the settings produce.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { buildManifest, main as build } from "../apps/api/scripts/families-build.ts";
import { familyExecutor, familyNames, loadSource, loadTool, toolFiles } from "../apps/api/src/families/registry.ts";
import { loadRecording, recordingPath, replay, unlimited } from "../apps/api/src/families/recordings.ts";
import { createSourceFetch } from "../apps/api/src/families/source-fetch.ts";
import { safeFetch } from "../apps/api/src/lib/safe-fetch.ts";
import { checkTool, loadContext, loadManifests } from "./new-tools-lib.mjs";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const attempt = async run => { try { return { output: (await run()).output }; } catch (error) { return { error }; } };
const brief = ({ output, error }) => output ? `answered ${output.value} ${output.unit} for ${output.period}` : `said "${error.message}"`;

/** Months from a period such as 2025, 2025-S1 or 2025-08 (its last month) to a day. */
function monthsOld(period, day) {
  const [year, part] = period.split("-");
  const last = !part ? 12 : part.startsWith("S") ? Number(part[1]) * 6 : Number(part);
  const at = new Date(day);
  return (at.getUTCFullYear() - Number(year)) * 12 + at.getUTCMonth() + 1 - last;
}
/** How old the newest known answer may be when it is recorded, by the form of its date. */
const FRESH = period => (/-\d\d$/.test(period) ? 9 : period.includes("-") ? 15 : 24);

/** The tool on the source's answers. `recording` may be undefined. */
export async function checkAnswers(tool, recording) {
  const out = [];
  const fail = (code, detail) => out.push([code, detail]);
  const { settings, source, engine, config } = tool;
  for (const [i, a] of settings.known_answers.entries()) {
    if (!source.seen_at_prefixes.some(p => a.seen_at.startsWith(p))) fail("SEEN_AT", `known answer ${i + 1}: ${a.seen_at} is not one of the publisher's own pages listed in source.yaml`);
    else if (!a.seen_at.includes(config.dataset)) fail("SEEN_AT", `known answer ${i + 1}: the address does not name the table ${config.dataset}`);
  }
  if (new Set(settings.known_answers.map(a => JSON.stringify(a.input))).size < 3) fail("KNOWN_ANSWERS", "needs at least three different questions");
  if (!recording) return [...out, ["NO_RECORDING", `no recorded answers; run npm run families:gate -- --live --slug ${settings.slug}`]];

  const { fetch, unrecorded } = replay(source, recording);
  const call = familyExecutor(tool, fetch);
  for (const [i, { input, expect }] of settings.known_answers.entries()) {
    const got = await attempt(() => call(input));
    if (unrecorded.length) { fail("NO_RECORDING", `known answer ${i + 1} now asks ${unrecorded.pop()}, which was never recorded: run with --live`); continue; }
    if (!got.output || Object.entries(expect).some(([key, value]) => !same(got.output[key], value))) {
      fail("WRONG_ANSWER", `known answer ${i + 1} ${JSON.stringify(input)}: expected ${expect.value} ${expect.unit} for ${expect.period}, and the tool ${brief(got)}`);
      continue;
    }
    const empty = engine.guaranteed(config).filter(f => got.output[f] === undefined || got.output[f] === null);
    if (empty.length) fail("INCOMPLETE", `known answer ${i + 1}: no ${empty.join(", ")}`);
  }
  const newest = settings.known_answers.map(a => a.expect.period).sort((a, b) => monthsOld(a, recording.recorded_at) - monthsOld(b, recording.recorded_at))[0];
  if (monthsOld(newest, recording.recorded_at) > FRESH(newest)) fail("STALE", `the newest known answer is for ${newest}, old when it was recorded on ${recording.recorded_at.slice(0, 10)}: has the publisher stopped this table?`);

  const nothing = await attempt(() => call(settings.not_found.input));
  if (unrecorded.length) fail("NO_RECORDING", `not_found now asks ${unrecorded.pop()}, which was never recorded: run with --live`);
  else if (nothing.error?.name !== "NoFigureError") fail("NOT_FOUND", `${JSON.stringify(settings.not_found.input)} has no figure, and the tool ${brief(nothing)}. It must say so, after asking the publisher, and never answer zero`);

  const broken = { "an HTTP 503": async () => new Response("down", { status: 503 }), "no answer": async () => { throw new Error("socket hang up"); }, "a web page": async () => new Response("<html>", { status: 200 }) };
  for (const [what, request] of Object.entries(broken)) {
    const got = await attempt(() => familyExecutor(tool, createSourceFetch(source, { request, takeSlot: unlimited }))(settings.known_answers[0].input));
    if (got.error?.name !== "UpstreamUnavailableError") fail("SOURCE_DOWN", `after ${what} from the publisher the tool ${brief(got)}. It must say the source is unavailable`);
  }
  return out;
}

/** Words that name a place, a date or a unit: they never make a new tool. */
const SAME_TOOL_WORDS = new Set(["eu", "european", "europe", "union", "country", "countries", "national", "regional", "region", "city", "yearly", "annual", "monthly", "quarterly", "daily",
  "latest", "current", "euro", "eur", "usd", "dollar", "percent", "rate", "the", "a", "an", "of", "in", "by", "for", "per", "and", "official", "lookup", "check", "data"]);
const regionNames = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
const places = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].flatMap((a, _, all) => all.map(b => regionNames.of(a + b)?.toLowerCase())).filter(Boolean)
  .concat(["swedish", "norwegian", "danish", "finnish", "german", "french", "spanish", "italian", "dutch", "polish", "british", "uk", "us"]);
export function subject(name) {
  let text = ` ${name.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  for (const place of places) text = text.replaceAll(` ${place} `, " ");
  return [...new Set(text.split(" ").filter(w => w && !SAME_TOOL_WORDS.has(w) && !/^\d+$/.test(w)))].sort().join(" ");
}

/** Tools that differ only by place, date or unit. `manifests` are all tools on sale or coming. */
export function checkDuplicates(tool, tools, manifests) {
  const mine = new Set(tool.engine.measures(tool.config));
  const slug = tool.settings.slug;
  const out = [];
  for (const other of tools) {
    if (other.settings.slug === slug || other.family !== tool.family) continue;
    if (other.engine.measures(other.config).some(m => mine.has(m))) out.push(["DUPLICATE", `reads the same figure as ${other.settings.slug}. Another place, date or unit is a question to that tool, not a new one`]);
  }
  const about = subject(tool.settings.name);
  for (const m of manifests) {
    if (m.slug !== slug && !tools.some(t => t.settings.slug === m.slug) && about && subject(m.name ?? "") === about) out.push(["DUPLICATE", `its name says the same as ${m.slug} ("${m.name}")`]);
  }
  return out;
}

/** Every finding for one tool, as [code, detail]. */
export async function checkFamilyTool(tool, { recording, tools, manifests, context }) {
  const out = [...await checkAnswers(tool, recording), ...checkDuplicates(tool, tools, manifests)];
  if (out.some(([code]) => code === "NO_RECORDING" || code === "WRONG_ANSWER")) return out;
  const slug = tool.settings.slug;
  const manifest = parseYaml(await buildManifest(tool, recording));
  for (const f of checkTool({ slug, manifest, file: `manifests/${slug}.yaml` }, context)) out.push([`${f.condition} ${f.code}`, f.detail]);
  return out;
}

/** Ask the publisher every question of one tool, slowly, and keep the answers. Runs on a developer's machine, so it does not call itself the service. */
async function record(root, tool) {
  const answers = {};
  const request = (url, init) => safeFetch(url, { ...init, headers: { ...init.headers, "User-Agent": "statistics-check/1.0" } });
  const fetch = createSourceFetch(tool.source, { takeSlot: unlimited, request });
  const call = familyExecutor(tool, async (table, filters) => {
    const answer = await fetch(table, filters);
    answers[answer.url] = { status: answer.status, body: answer.body };
    await new Promise(done => setTimeout(done, 3000));
    return answer;
  });
  for (const input of [...tool.settings.known_answers.map(a => a.input), tool.settings.not_found.input]) {
    const { error } = await attempt(() => call(input));
    if (error?.name === "UpstreamUnavailableError") throw new Error(`${tool.source.name} did not answer for ${tool.settings.slug}, so nothing was recorded: ${error.message} ${error.cause?.message ?? ""}`);
  }
  const path = recordingPath(tool.family, tool.settings.slug, join(root, "apps/api/src/families"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ recorded_at: new Date().toISOString(), answers })}\n`);
  return Object.keys(answers).length;
}

export async function run(root, args = []) {
  const only = args.includes("--slug") ? args[args.indexOf("--slug") + 1] : undefined;
  const dir = join(root, "apps/api/src/families");
  const lines = [], tools = [], failed = new Set();
  for (const family of familyNames(dir)) {
    const source = loadSource(family, dir);
    for (const file of toolFiles(family, dir)) {
      const slug = file.replace(/\.yaml$/, "");
      try { tools.push(loadTool(family, slug, dir, source)); }
      catch (error) { if (!only || only === slug) { failed.add(slug); lines.push(`FAIL ${slug}`, `  SETTINGS: ${error.message}`); } }
    }
  }
  const selected = tools.filter(t => !only || t.settings.slug === only);
  if (!selected.length && !failed.size) return { ok: false, lines: [only ? `FAIL no family tool is called "${only}"` : "FAIL found no family tools"], passed: [] };
  if (args.includes("--live")) for (const tool of selected) lines.push(`asked ${tool.source.name} ${await record(root, tool)} questions for ${tool.settings.slug}`);

  const context = await loadContext(root);
  // The build adds a tool to these two registers itself, so before it has run they are not missing it.
  if (args.includes("--batch")) for (const { source, settings: { slug } } of tools) {
    if (!context.packaged.has(slug)) context.pending.set(slug, ["strale-capabilities"]);
    const record = context.terms.find(r => r.vendor === source.terms_record);
    if (record && !record.capabilities.includes(slug)) record.capabilities.push(slug);
  }
  const manifests = loadManifests(root).map(m => m.manifest);
  const passed = [];
  for (const tool of selected) {
    const slug = tool.settings.slug;
    const findings = await checkFamilyTool(tool, { recording: loadRecording(tool.family, slug, dir), tools, manifests, context });
    if (findings.length) failed.add(slug); else passed.push(slug);
    lines.push(`${findings.length ? "FAIL" : "ok  "} ${slug}: ${tool.settings.question}`, ...findings.map(([code, detail]) => `  ${code}: ${detail}`));
  }
  if (args.includes("--batch")) {
    const unproven = tools.map(t => t.settings.slug).filter(slug => !passed.includes(slug));
    lines.push(...(await build([], root, new Set([...unproven, ...failed]))).lines);
    if (failed.size) lines.push(`left out, so fix or remove their settings files before the pull request: ${[...failed].join(", ")}`);
  }
  lines.push(`family-gate: ${passed.length} passed, ${failed.size} turned down`);
  return { ok: !failed.size, lines, passed, failed };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await run(resolve(dirname(fileURLToPath(import.meta.url)), ".."), process.argv.slice(2));
  console.log(result.lines.join("\n"));
  process.exit(result.ok ? 0 : 1);
}
