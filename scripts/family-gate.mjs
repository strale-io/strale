#!/usr/bin/env -S npx tsx
/**
 * What a family tool must prove before it reaches main.
 *
 *   npm run families:gate                          every family tool, on its recorded answers; what CI runs
 *   npm run families:gate -- --slug <slug>         one tool
 *   npm run families:gate -- --live [--slug ...]   ask the publisher what is not recorded yet, and keep what it answers
 *   npm run families:gate -- --batch               write the manifests of the tools that pass, leave the rest out
 *   npm run families:gate -- --slug <slug> --read-by "agent <id>" --says "<what the figure is, in the reader's own words>"
 *                                                  keep a second reader's reading of the tool's card
 *
 * Judges each tool on its own and lists everything wrong with it, so one bad
 * tool never holds up the others. The conditions of the standing approval
 * (terms, tests, website, text, price) are not repeated here: they are the ones
 * in new-tools-lib.mjs, run on the manifest the settings produce.
 *
 * Code cannot tell whether our sentence means what the publisher's table means,
 * or whether a figure in the recording is the one on the publisher's page. So
 * every tool also needs a reading: someone who did not write the settings
 * compares the two sides of its card and opens the addresses on it. The reading
 * holds only for the exact settings, recording and wording that were read.
 * Nothing here can check who the reader was; the review of the pull request must.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml, stringify } from "yaml";
import { buildManifest, main as build } from "../apps/api/scripts/families-build.ts";
import { freeTextProblems } from "../apps/api/src/families/free-text.ts";
import { familyExecutor, familyNames, loadDraft, loadSource, toolFiles, withRecording } from "../apps/api/src/families/registry.ts";
import { loadRecording, recordingPath, replay, unlimited } from "../apps/api/src/families/recordings.ts";
import { fingerprint } from "../apps/api/src/families/settings.ts";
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

/** The tool on the source's answers. */
export async function checkAnswers(tool, recording) {
  const out = [];
  const fail = (code, detail) => out.push([code, detail]);
  const { settings, source, engine, config } = tool;
  for (const [i, a] of settings.known_answers.entries()) {
    if (!source.seen_at_prefixes.some(p => a.seen_at.startsWith(p))) fail("SEEN_AT", `known answer ${i + 1}: ${a.seen_at} is not one of the publisher's own pages listed in source.yaml`);
    else if (!a.seen_at.includes(config.dataset)) fail("SEEN_AT", `known answer ${i + 1}: the address does not name the table ${config.dataset}`);
  }
  if (new Set(settings.known_answers.map(a => JSON.stringify(a.input))).size < 3) fail("KNOWN_ANSWERS", "needs at least three different questions");
  // A choice nobody asked for is a code nobody has seen answer.
  for (const [name, { enum: options = [], default: usual }] of Object.entries(engine.inputSchema(config, tool.facts).properties)) {
    for (const option of options) if (!settings.known_answers.some(a => (a.input[name] ?? usual) === option)) fail("OPTION_NOT_PROVEN", `no known answer asks for ${name} ${option}`);
  }

  const { fetch, unrecorded } = replay(source, recording);
  const call = familyExecutor(tool, fetch);
  for (const [i, { input, expect }] of settings.known_answers.entries()) {
    const got = await attempt(() => call(input));
    if (unrecorded.length) { fail("NO_RECORDING", `known answer ${i + 1} now asks ${unrecorded.pop()}, which was never recorded: run with --live`); continue; }
    if (!got.output) { fail("WRONG_ANSWER", `known answer ${i + 1} ${JSON.stringify(input)}: expected ${expect.value} ${expect.unit} for ${expect.period}, and the tool ${brief(got)}`); continue; }
    const wrong = Object.entries(expect).filter(([key, value]) => !same(got.output[key], value));
    if (wrong.length) { fail("WRONG_ANSWER", `known answer ${i + 1} ${JSON.stringify(input)}: ${wrong.map(([key, value]) => `expected ${key} ${JSON.stringify(value)}, and the tool gave ${JSON.stringify(got.output[key])}`).join("; ")}`); continue; }
    // The names beside the figure must be the ones in the very answer it was read from.
    const raw = JSON.stringify(recording.answers[got.output.source_url]?.body ?? null);
    const invented = [got.output.place_name, ...Object.values(got.output.definition ?? {})].filter(name => !raw.includes(JSON.stringify(name)));
    if (invented.length || !Object.keys(got.output.definition ?? {}).length) fail("WRONG_NAMES", `known answer ${i + 1}: ${invented.map(n => `"${n}"`).join(", ") || "the definition"} is not in the publisher's answer`);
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
const PLACES = new RegExp(` (?:${places.map(p => p.replace(/[^a-z0-9]+/g, " ").trim()).filter(Boolean).sort((a, b) => b.length - a.length).join("|")})(?= )`, "g");
const subjects = new Map();
/** What a name is about, without places, dates and units. Kept, because every tool is compared with every name. */
export function subject(name) {
  if (!subjects.has(name)) {
    const text = ` ${name.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `.replace(PLACES, " ");
    subjects.set(name, [...new Set(text.split(" ").filter(w => w && !SAME_TOOL_WORDS.has(w) && !/^\d+$/.test(w)))].sort().join(" "));
  }
  return subjects.get(name);
}

const measured = new WeakMap();
const measures = tool => measured.get(tool) ?? measured.set(tool, tool.engine.measures(tool.config, tool.facts)).get(tool);

/** Tools that differ only by place, date or unit. `manifests` are all tools on sale or coming. */
export function checkDuplicates(tool, tools, manifests) {
  const mine = new Set(measures(tool));
  const slug = tool.settings.slug;
  const out = [];
  for (const other of tools) {
    if (other.settings.slug === slug || other.family !== tool.family) continue;
    if (measures(other).some(m => mine.has(m))) out.push(["DUPLICATE", `reads the same figure as ${other.settings.slug}. Another place, date or unit is a question to that tool, not a new one`]);
  }
  const about = subject(tool.settings.name);
  for (const m of manifests) {
    if (m.slug !== slug && about && subject(m.name ?? "") === about) out.push(["DUPLICATE", `its name says the same as ${m.slug} ("${m.name}")`]);
  }
  return out;
}

/** What we say beside what the publisher says, for a person to compare. */
export function card({ settings, source, wording }) {
  const answers = settings.known_answers.map(({ input, expect, seen_at }) =>
    `    ${Object.values(input).join(", ")}: ${expect.value} ${expect.unit}, ${expect.period}, ${expect.place_name}, ${expect.note ?? "no remark"}\n      ${seen_at}`);
  const quoted = wording.quotes.length || (settings.limitations ?? []).some(l => l.source_says);
  return [
    "  We say",
    `    name:        ${settings.name}`,
    `    question:    ${settings.question}`,
    `    description: ${wording.description}`,
    `    unit:        ${wording.unit}, one figure per ${wording.period}`,
    `    price:       €${(settings.price_cents / 100).toFixed(2)} per call`,
    `    search tags: ${settings.search_tags.join("; ")}`,
    ...(settings.limitations ?? []).flatMap(l => [`    limitation:  ${l.title}. ${l.text}`, ...(l.source_says ?? []).map(quote => `      ${source.name} says: "${quote}"`)]),
    `  ${source.name} says`,
    `    title:       ${wording.title}`,
    ...wording.labels.map(label => `    ${label}`),
    ...wording.notes.map(note => `  Note: ${note}`),
    ...(quoted ? [`  Explanatory page of the table, for the sentences quoted here: ${wording.page}`] : []),
    ...wording.quotes.map(quote => `    "${quote}"`),
    "  Known answers, to compare with the publisher's page",
    ...answers,
  ].join("\n");
}

const readingPath = (dir, family, slug) => join(dir, family, "readings", `${slug}.yaml`);
/** What a reading is tied to: the settings, the recording and every word of the card. */
export const cardFingerprint = tool => fingerprint(tool.fingerprint, card(tool));
export function loadReading(dir, family, slug) {
  const path = readingPath(dir, family, slug);
  return existsSync(path) ? parseYaml(readFileSync(path, "utf8")) : undefined;
}

/** Has someone else compared this exact card with the publisher? */
export function checkReading(tool, reading) {
  const how = `Someone who did not write the settings compares the card below with the publisher's pages, then runs npm run families:gate -- --slug ${tool.settings.slug} --read-by "<agent or session, with its id>" --says "<what the figure is, in their own words>"`;
  if (!reading) return [["NOT_READ", `no second reader has compared it with the publisher. ${how}`]];
  if (reading.fingerprint !== cardFingerprint(tool)) return [["READING_OUTDATED", `its settings, recorded answers or wording changed after the reading of ${reading.read_at}. ${how}`]];
  if (!/\b(?:session|agent)[ _-]\w{8,}/i.test(reading.read_by ?? "")) return [["READING_INCOMPLETE", `the reading must name the session or agent that did it, such as "agent a1b2c3d4e5", so that the reviewer can look it up. It says "${reading.read_by ?? ""}"`]];
  if (String(reading.says ?? "").trim().length < 40) return [["READING_INCOMPLETE", "the reading must say, in at least 40 characters, what the figure is"]];
  return [];
}

/** The saved copy of the explanatory page that the recorded answers name, if there is one. */
function explanatoryPage({ family, wording }) {
  const path = join(dirname(fileURLToPath(import.meta.url)), `../apps/api/src/capabilities/__fixtures__/${family}`, basename(wording.page ?? "none"));
  return wording.page && existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/** Every finding for one tool, as [code, detail]. */
export async function checkFamilyTool(tool, { recording, reading, tools, manifests, context }) {
  const out = [...freeTextProblems(tool.settings, tool.wording, explanatoryPage(tool)).map(detail => ["FREE_TEXT", detail]), ...await checkAnswers(tool, recording),
    ...checkDuplicates(tool, tools, manifests), ...checkReading(tool, reading)];
  if (out.some(([code]) => code === "NO_RECORDING" || code === "WRONG_ANSWER")) return out;
  const slug = tool.settings.slug;
  const manifest = parseYaml(await buildManifest(tool, recording));
  for (const f of checkTool({ slug, manifest, file: `manifests/${slug}.yaml` }, context)) out.push([`${f.condition} ${f.code}`, f.detail]);
  return out;
}

/**
 * Ask the publisher the questions of one tool that have no recorded answer yet, slowly, and stop at the first refusal.
 * Answers already kept stay as they are: delete the recording to ask everything again. Runs on a developer's machine,
 * so it does not call itself the service.
 */
async function record(dir, draft) {
  const { engine, config, settings, source, family } = draft;
  const before = loadRecording(family, settings.slug, dir);
  const answers = {};
  let asked = 0;
  const request = async (url, init) => {
    const kept = before?.answers[url];
    if (kept) return new Response(JSON.stringify(kept.body), { status: kept.status });
    if (asked++) await new Promise(done => setTimeout(done, 4000));
    return safeFetch(url, { ...init, headers: { ...init.headers, "User-Agent": "statistics-check/1.0" } });
  };
  const fetch = createSourceFetch(source, { takeSlot: unlimited, request });
  const path = recordingPath(family, settings.slug, dir);
  mkdirSync(dirname(path), { recursive: true });
  for (const input of [...settings.known_answers.map(a => a.input), settings.not_found.input]) {
    const { table, filters } = engine.ask(config, input);
    let answer;
    try { answer = await fetch(table, filters); }
    catch (error) { throw new Error(`${source.name} did not answer for ${settings.slug}, so we stopped: ${error.message} ${error.cause?.message ?? ""}`); }
    if (answer.status !== 200) throw new Error(`${source.name} refused ${answer.url} (HTTP ${answer.status}), so we stopped`);
    answers[answer.url] = { status: answer.status, body: answer.body };
    // Written after each answer, so none has to be asked for twice. Kept ones keep their date, so an old one cannot pass for new.
    writeFileSync(path, `${JSON.stringify({ recorded_at: Object.keys(answers).some(url => before?.answers[url]) ? before.recorded_at : new Date().toISOString(), answers })}\n`);
  }
  return asked;
}

export async function run(root, args = []) {
  const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  const only = value("--slug");
  const dir = join(root, "apps/api/src/families");
  const lines = [], tools = [], failed = new Set();
  for (const family of familyNames(dir)) {
    const source = loadSource(family, dir);
    for (const file of toolFiles(family, dir)) {
      const slug = file.replace(/\.yaml$/, "");
      const wanted = !only || only === slug;
      try {
        const draft = loadDraft(family, slug, dir, source);
        if (wanted && args.includes("--live")) lines.push(`asked ${source.name} ${await record(dir, draft)} questions for ${slug}`);
        tools.push(withRecording(draft, loadRecording(family, slug, dir)));
      } catch (error) { if (wanted) { failed.add(slug); lines.push(`FAIL ${slug}`, `  SETTINGS: ${error.message}`); } }
    }
  }
  const selected = tools.filter(t => !only || t.settings.slug === only);
  if (!selected.length && !failed.size) return { ok: false, lines: [only ? `FAIL no family tool is called "${only}"` : "FAIL found no family tools"], passed: [] };
  if (value("--read-by") && (!only || !selected.length)) return { ok: false, lines: [...lines, "FAIL --read-by needs --slug, one tool at a time"], passed: [] };

  const context = await loadContext(root);
  // The build adds a tool to these two registers itself, so before it has run they are not missing it.
  if (args.includes("--batch") || value("--read-by")) for (const { source, settings: { slug } } of tools) {
    if (!context.packaged.has(slug)) context.pending.set(slug, ["strale-capabilities"]);
    const record = context.terms.find(r => r.vendor === source.terms_record);
    if (record && !record.capabilities.includes(slug)) record.capabilities.push(slug);
  }
  const manifests = loadManifests(root).map(m => m.manifest);
  const passed = [];
  for (const tool of selected) {
    const slug = tool.settings.slug;
    const given = value("--read-by") && { fingerprint: cardFingerprint(tool), read_by: value("--read-by"), read_at: new Date().toISOString().slice(0, 10), says: value("--says") ?? "" };
    const reading = given || loadReading(dir, tool.family, slug);
    const findings = await checkFamilyTool(tool, { recording: loadRecording(tool.family, slug, dir), reading, tools, manifests, context });
    // Kept only for a tool that passes everything else, so nobody reads a card that is about to change.
    if (given && !findings.length) {
      mkdirSync(dirname(readingPath(dir, tool.family, slug)), { recursive: true });
      writeFileSync(readingPath(dir, tool.family, slug), stringify(given));
    }
    if (findings.length) failed.add(slug); else passed.push(slug);
    lines.push(`${findings.length ? "FAIL" : "ok  "} ${slug}: ${tool.settings.question}`, ...findings.map(([code, detail]) => `  ${code}: ${detail}`));
    // The card is for the reader: shown while a reading is missing, and whenever one tool is asked about.
    if (only || checkReading(tool, reading).length) lines.push(card(tool));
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
