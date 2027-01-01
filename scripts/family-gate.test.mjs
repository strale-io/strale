/** Faults planted in a real tool. The gate must turn down every one, and let the rest of the batch through. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse, stringify } from "yaml";
import { main as build } from "../apps/api/scripts/families-build.ts";
import { loadSource, loadTool, parseSettings, toolFiles, withRecording } from "../apps/api/src/families/registry.ts";
import { sentencesOf } from "../apps/api/src/families/free-text.ts";
import { loadRecording } from "../apps/api/src/families/recordings.ts";
import { card, cardFingerprint, checkDuplicates, checkFamilyTool, run, subject } from "./family-gate.mjs";
import { loadContext, loadManifests } from "./new-tools-lib.mjs";

const REPO = resolve(import.meta.dirname, "..");
const SLUG = "eu-regional-unemployment-rate";
const source = loadSource("eurostat");
const [ELECTRICITY, HOTEL, LABOUR] = ["eu-business-electricity-price", "eu-hotel-occupancy", "eu-hourly-labour-cost"];
const settings = (slug = SLUG) => parse(readFileSync(join(REPO, `apps/api/src/families/eurostat/tools/${slug}.yaml`), "utf8"));
const tools = toolFiles("eurostat").map(file => loadTool("eurostat", file.replace(".yaml", "")));
const manifests = loadManifests(REPO).map(m => m.manifest);
const context = await loadContext(REPO);
/** A reader who believes everything, so that what is left is what the code finds by itself. */
const believes = tool => ({ fingerprint: cardFingerprint(tool), read_by: "agent testreader", read_at: "2027-01-01", says: "A reading made up for this test, long enough to count as one." });

/** The real tool, its settings written out the way the changed ones are, so that only a change can void its reading. */
const written = () => withRecording(parseSettings("eurostat", SLUG, stringify(settings()), source), loadRecording("eurostat", SLUG));

/** Everything the gate finds, for a tool whose settings or recorded answers were changed. */
async function report({ of = SLUG, change = () => {}, answers = text => text, recordedAt, tool: bend = tool => tool, context: bendContext = c => c, reading = believes } = {}) {
  const changed = settings(of);
  change(changed);
  const recording = JSON.parse(answers(JSON.stringify(loadRecording("eurostat", of))));
  if (recordedAt) recording.recorded_at = recordedAt;
  const tool = bend(withRecording(parseSettings("eurostat", changed.slug, stringify(changed), source), recording));
  return checkFamilyTool(tool, { recording, reading: reading(tool), tools, manifests, context: bendContext(context) });
}
const findings = async options => (await report(options)).map(([code]) => code);
/** What the gate says, whether it turns the tool down at its settings or at its answers. */
const refusal = async options => { try { return (await report(options)).map(f => f.join(": ")).join("\n"); } catch (error) { return `SETTINGS: ${error.message}`; } };
const fixed = (dimension, code) => s => { s.config.fixed[dimension] = code; };
/** The publisher answers the changed question too, as it would when recorded again. */
const answering = (from, to, value) => text => text.replaceAll(from[0], to[0]).replaceAll(from[1], to[1]).replaceAll(/"value":\{"0":[\d.]+\}/g, `"value":{"0":${value}}`);
/** The engine, with its output changed on the way out. */
const output = change => tool => ({ ...tool, engine: { ...tool.engine, run: async (...args) => { const got = await tool.engine.run(...args); return { ...got, output: { ...got.output, ...change } }; } } });

for (const { settings: { slug } } of tools) test(`${slug} passes`, async () => assert.deepEqual(await report({ of: slug }), []));

// ── a settings file that says something the publisher does not ──────────────

const every = (key, value) => s => { for (const a of s.known_answers) a.expect[key] = value; };
const PLANTS = {
  "two options swapped": [{ of: ELECTRICITY, change: s => { const o = s.config.choice.options; s.config.choice.options = { ...o, MWH_LT20: "MWH70000-149999", "MWH70000-149999": "MWH_LT20" }; } }, /SETTINGS: .*options/],
  "two options' figures swapped": [{ of: ELECTRICITY, change: s => { const [a, b] = [s.known_answers[3].expect, s.known_answers[6].expect]; [a.value, b.value] = [b.value, a.value]; } }, /WRONG_ANSWER: known answer 4/],
  "an option that does not exist": [{ of: ELECTRICITY, change: s => { s.config.choice.options[0] = "NOPE"; } }, /SETTINGS: .*NOPE/],
  "an option nobody asked for": [{ of: ELECTRICITY, change: s => { s.known_answers.splice(3, 1); } }, /OPTION_NOT_PROVEN: no known answer asks for energy_consumption MWH_LT20/],
  "an untested default": [{ of: ELECTRICITY, change: s => { s.config.choice.default = "MWH20-499"; s.known_answers = s.known_answers.filter(a => a.input.energy_consumption !== "MWH20-499"); } }, /NO_RECORDING: known answer 1/],
  "a monthly table described as yearly": [{ of: HOTEL, change: s => { s.question = "How full were hotels in this country last year?"; } }, /FREE_TEXT: question says "year", and there is one figure per month/],
  "a description of its own": [{ of: HOTEL, change: s => { s.description = "How full hotels were over the whole year"; } }, /SETTINGS: .*Unrecognized key/],
  "a unit of its own": [{ of: LABOUR, change: s => { s.config.unit = "EUR per month"; } }, /SETTINGS: .*Unrecognized key/],
  "euro per month for an hourly figure": [{ of: LABOUR, change: every("unit", "EUR per month") }, /WRONG_ANSWER: .*expected unit "EUR per month", and the tool gave "EUR per hour worked"/],
  "euro per month in the question": [{ of: LABOUR, change: s => { s.question = "What does a worker cost employers per month in this country?"; } }, /FREE_TEXT: question says "month"/],
  "EUR million": [{ of: LABOUR, change: every("unit", "EUR million") }, /WRONG_ANSWER: .*expected unit "EUR million"/],
  "million euro in the name": [{ of: LABOUR, change: s => { s.name = "EU Labour Cost in Million Euro"; } }, /FREE_TEXT: name says "million"/],
  "a level described as a change": [{ change: s => { s.question = "How many percentage points did unemployment rise in this European region?"; } }, /FREE_TEXT: question says "rise"/],
  "an hourly price, from a kilowatt-hour": [{ of: ELECTRICITY, change: s => { s.search_tags[0] = "hourly electricity price"; } }, /FREE_TEXT: .*says "hourly", and the unit is EUR per kWh/],
  "households on the business table": [{ of: ELECTRICITY, change: s => { s.question = "What do households in this country pay for electricity per kWh?"; } }, /FREE_TEXT: question says "household"/],
  "VAT on the table without it": [{ of: ELECTRICITY, change: s => { s.question = "What do companies in this country pay for electricity per kWh with VAT?"; } }, /FREE_TEXT: question says "vat"/],
  "an old figure sold as live": [{ of: ELECTRICITY, change: s => { s.question = "What is today's live electricity price for companies in this country per kWh?"; } }, /FREE_TEXT: question says "today's"/i],
  "an hourly figure called the total wage bill": [{ of: LABOUR, change: s => { s.question = "What is the total yearly wage bill of employers in this country?"; } }, /FREE_TEXT: question says "total"/],
  "the publisher's remark dropped": [{ tool: output({ note: null }) }, /WRONG_ANSWER: known answer 2 .*expected note "definition differs/],
  "another place beside the figure": [{ tool: output({ place_name: "France" }) }, /WRONG_ANSWER: .*expected place_name "Stockholm", and the tool gave "France"/],
  "another definition beside the figure": [{ tool: output({ definition: { sex: "Females" } }) }, /WRONG_NAMES: .*"Females" is not in the publisher's answer/],
  "the same figure through a sibling table": [{ of: HOTEL, change: s => {
    s.slug = "european-lodging-fill-level"; s.name = "European Lodging Fill Level"; s.config.dataset = "tour_occ_anor";
    for (const a of s.known_answers) a.seen_at = a.seen_at.replace("tour_occ_mnor", "tour_occ_anor");
  }, answers: text => text.replaceAll("tour_occ_mnor", "tour_occ_anor").replaceAll("TOUR_OCC_MNOR", "TOUR_OCC_ANOR") }, /DUPLICATE: reads the same figure as eu-hotel-occupancy/],
  "a slipped digit in the price": [{ change: s => { s.price_cents = 300; } }, /SETTINGS: .*is a digit wrong/],
  "misleading search tags": [{ of: ELECTRICITY, change: s => { s.search_tags = ["day-ahead spot price", "electricity tariff quote", "supplier comparison"]; } }, /"spot"[\s\S]*"tariff", "quote"[\s\S]*"supplier", "comparison"/],
  "percentage points for percent": [{ change: every("unit", "percentage points") }, /WRONG_ANSWER: .*expected unit "percentage points"/],
  "their own name for a code": [{ change: s => { s.config.fixed.age = { "Y15-74": "From 20 to 64 years" }; } }, /SETTINGS: .*age/],
  "one sex and one age named, on a figure for everyone": [{ change: s => { s.name = "EU Youth Joblessness of Women"; } }, /FREE_TEXT: name says "women"[\s\S]*name says "youth"/],
  "a limitation that quotes what the explanatory page does not say": [{ of: LABOUR, change: s => { s.limitations[0].source_says[2] = "The survey covers small businesses with 10 or more employees."; } }, /FREE_TEXT: limitation .* quotes "The survey covers small businesses.*not a whole sentence on the table's saved explanatory page/],
  "a clipped quote that says the opposite of its sentence": [{ of: LABOUR, change: s => { s.limitations = [{ title: "Small businesses", text: "The levels cover small businesses.", category: "coverage", severity: "info", source_says: ["The statistical unit can be the enterprise or the local unit, with 10 or more employees.", "cover small businesses."] }]; } }, /FREE_TEXT: limitation .*quotes "cover small businesses\.", which is not a whole sentence/],
  "a limitation with no quote behind it": [{ of: LABOUR, change: s => { delete s.limitations[0].source_says; } }, /FREE_TEXT: limitation .*says "small"[\s\S]*says "10"/],
  "a limitation that says more than it quotes": [{ of: LABOUR, change: s => { s.limitations[0].text += " It covers 250 women in Norway."; } }, /FREE_TEXT: limitation .*says "women"[\s\S]*says "250"[\s\S]*"norway".* nor in what it quotes/],
  "a quote where no explanatory page is saved": [{ change: s => { s.limitations = settings(LABOUR).limitations; } }, /FREE_TEXT: limitation .*no explanatory page is saved for this table/],
  "a name that borrows a limitation's quote": [{ of: LABOUR, change: s => { s.name = "EU Small Business Labour Cost"; } }, /FREE_TEXT: name says "small"/],
  "a narrower age in a limitation": [{ change: s => { s.limitations = [{ title: "Who is counted", text: "People aged 15 to 24 in the region.", category: "coverage", severity: "info" }]; } }, /FREE_TEXT: limitation .*says "24"/],
};
for (const [name, [options, reason]] of Object.entries(PLANTS)) test(`turns down ${name}`, async () => assert.match(await refusal(options), reason));

test("a figure invented in both the settings and the recording gets past the code, and voids the reading", async () => {
  const invented = { change: s => { s.known_answers[0].expect.value = 1.9; }, answers: text => text.replace('"value":{"0":9.1}', '"value":{"0":1.9}') };
  assert.deepEqual(await findings(invented), [], "if code can tell now, say so in the guide");
  const earlier = believes(written());
  assert.deepEqual(await findings({ ...invented, reading: () => earlier }), ["READING_OUTDATED"]);
});

test("needs a second reader's reading of exactly this card", async () => {
  assert.deepEqual(await findings({ reading: () => undefined }), ["NOT_READ"]);
  assert.deepEqual(await findings({ reading: tool => ({ ...believes(tool), says: "fine" }) }), ["READING_INCOMPLETE"]);
  for (const read_by of [undefined, "", "independent second reader, 1 January 2027"]) assert.deepEqual(await findings({ reading: tool => ({ ...believes(tool), read_by }) }), ["READING_INCOMPLETE"]);
  const earlier = believes(written());
  assert.deepEqual(await findings({ reading: () => earlier }), []);
  assert.deepEqual(await findings({ change: s => { s.question = "What is the yearly unemployment rate in this European region?"; }, reading: () => earlier }), ["READING_OUTDATED"]);
});

test("no description hides a split of the figure, or offers one the tool does not have", () => {
  const described = slug => tools.find(t => t.settings.slug === slug).wording.description;
  assert.match(described(ELECTRICITY), /by country and annual use \(default 500-1999 MWh\)/);
  assert.match(described(LABOUR), /by country and activity \(default industry, construction and services except public administration\)/);
  assert.match(described(HOTEL), /^Net occupancy rate of bedrooms in hotels and similar accommodation\. Monthly, percent, by country\. /);
  assert.match(described(SLUG), /^Unemployment rates by NUTS 2 region: all education levels, from 15 to 74 years\./);
});

test("the card puts our words beside the publisher's", () => {
  const text = card(tools.find(t => t.settings.slug === SLUG));
  for (const part of ["EU Regional Unemployment Rate", "one figure per year", "€0.03 per call", "Unemployment rates by", "From 15 to 74 years", "9.1 percent, 2025, Stockholm, no remark", "https://ec.europa.eu/eurostat/api/"]) assert.ok(text.includes(part), `${part}\n${text}`);
});

test("the card shows each quote whole, with the page it is from", () => {
  const text = card(tools.find(t => t.settings.slug === LABOUR));
  for (const part of ["Although the labour cost indices cover all units in the NACE sections considered, the basis from the labour cost survey does not cover small businesses.", "https://ec.europa.eu/eurostat/cache/metadata/en/lc_lci_lev_esms.htm"]) assert.ok(text.includes(part), `${part}\n${text}`);
});

test("a quote is a whole sentence of a saved page", () => {
  const page = `<h3>Who is counted</h3><p>The survey, i.e. The Big One, does not\u00a0cover <b>small</b> businesses. It asks &quot;why&quot;.</p>
    <p>These are left out:</p><p>Small firms with staff.</p><p>Not covered are</p><p>Farms with staff.</p><p>It follows Reg. Two of 1999, see para. Nine of it.</p><p>Not counted are</p><ul><li>Firms with no staff at all.</li><li>Farms.</li></ul><table><td>No</td><td>Farms are counted too.</td></table>`;
  assert.deepEqual([...sentencesOf(page)], ["Who is counted The survey, i.e. The Big One, does not cover small businesses.", 'It asks "why".', "These are left out: Small firms with staff.", "Not covered are Farms with staff.", "It follows Reg. Two of 1999, see para. Nine of it."]);
});

test("the engine may not quote what the page does not say either", async () => {
  const quoting = tool => ({ ...tool, wording: { ...tool.wording, quotes: ["The net occupancy rate of bedrooms counts beds."] } });
  assert.match(await refusal({ of: HOTEL, tool: quoting }), /FREE_TEXT: the engine quotes "The net occupancy rate of bedrooms counts beds\.", which is not a whole sentence/);
});

test("the engine's words for what an amount is per must be in a sentence it quotes", async () => {
  const quoting = quotes => tool => ({ ...tool, wording: { ...tool.wording, quotes } });
  const hourly = 'The data covered in the LCI collection relate to total average hourly labour costs and to the labour cost categories "wages and salaries" and "employers\' social security contributions plus taxes paid minus subsidies received by the employer".';
  for (const quotes of [[hourly], []]) assert.match(await refusal({ of: LABOUR, tool: quoting(quotes) }), /^FREE_TEXT: the engine says "hour worked", and none of the sentences it quotes does$/);
});

test("wrong unit", async () => {
  // Eurostat starts to use the same code for something else.
  assert.match(await refusal({ answers: text => text.replaceAll('"PC":"Percentage"', '"PC":"Per mille"') }), /SETTINGS: .*"Per mille"/);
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
  assert.match(await refusal({ change: fixed("sex", "F") }), /SETTINGS: .*code F in sex/);
  assert.ok((await findings({ change: fixed("sex", "F"),
    answers: answering(["sex=T&", '{"T":0},"label":{"T":"Total"}'], ["sex=F&", '{"F":0},"label":{"F":"Females"}'], 6.1) })).includes("WRONG_ANSWER"));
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

test("compares 500 tools with each other in under five seconds", () => {
  const many = Array.from({ length: 500 }, (_, i) => ({ ...tools[0], settings: { ...tools[0].settings, slug: `tool-${i}`, name: `Figure number${i}x` }, engine: { ...tools[0].engine, measures: () => [`figure ${i}`] } }));
  const all = [...manifests, ...many.map(t => t.settings)];
  const start = performance.now();
  for (const tool of many) assert.deepEqual(checkDuplicates(tool, many, all), []);
  const took = performance.now() - start;
  assert.ok(took < 5000, `${Math.round(took)} ms`);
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
  // As for new tools: the terms record does not name them before the batch has run.
  const termsPath = at("apps/api/src/lib/vendor-terms.data.json");
  const terms = JSON.parse(readFileSync(termsPath, "utf8"));
  const eurostat = terms.find(r => r.vendor === "Eurostat");
  eurostat.capabilities = ["eurostat-data"];
  writeFileSync(termsPath, `${JSON.stringify(terms, null, 2)}\n`);
  // Someone reads the others first. The one with a wrong figure cannot be read: its card is about to change.
  const says = ["--read-by", "agent testreader", "--says", "A reading made up for this test, long enough to count as one."];
  for (const slug of [ELECTRICITY, HOTEL, LABOUR, SLUG]) await run(root, ["--slug", slug, ...says]);
  assert.equal(existsSync(join(dir, `readings/${HOTEL}.yaml`)), true);
  const { ok, lines, passed } = await run(root, ["--batch"]);
  const said = lines.join("\n");
  assert.equal(ok, false);
  assert.match(said, /FAIL bad-price\n {2}SETTINGS: price_cents/);
  assert.match(said, new RegExp(`FAIL ${SLUG}: .*\\n {2}WRONG_ANSWER: known answer 1 .*expected value 9\\.2, and the tool gave 9\\.1`));
  assert.ok(passed.length >= 2, said);
  for (const slug of passed) assert.ok(existsSync(at(`manifests/${slug}.yaml`)), slug);
  for (const slug of ["bad-price", SLUG]) assert.ok(!existsSync(at(`manifests/${slug}.yaml`)), slug);
  writeFileSync(join(dir, `tools/${SLUG}.yaml`), good);
  rmSync(join(dir, "tools/bad-price.yaml"));
});
