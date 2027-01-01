#!/usr/bin/env node
// Builds apps/api/src/capabilities/lib/person-name-words.data.json, the words that
// person-name.ts tells apart from names. Run by hand, never by CI or the API:
//
//   node apps/api/scripts/person-name-words.mjs <folder>
//
// <folder> holds three downloads and keeps the answers from Wikidata, so that a
// second run asks it nothing. Wikidata refuses now and then; run it again to go on:
//   scowl/     unpacked scowl-2020.12.07.tar.gz from wordlist.aspell.net (free use, its notice is kept in the output)
//   names.csv  Names_2010Census.csv from census.gov, "Frequently Occurring Surnames from the 2010 Census" (public domain)
//   places.geojson  ne_10m_populated_places_simple.geojson from naturalearthdata.com (public domain)
//   wikidata/  made by this script from query.wikidata.org (CC0)
//
// Three lists come out:
//   ordinary  common English words, without those that are a surname of many people
//   whole     words and places in 13 languages that begin or end with a given name ("dilemma"),
//             without those that are names themselves, or that split into a given name and a surname
//   places    places and companies of two or three words that hold a given name but do not begin with one
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const folder = process.argv[2];
if (!folder) throw new Error("usage: person-name-words.mjs <folder with the downloads>");
const lib = fileURLToPath(new URL("../src/capabilities/lib/", import.meta.url));

// ─── What person-name.ts already knows ───────────────────────────────────────
const code = readFileSync(join(lib, "person-name.ts"), "utf8");
const list = name => [...new RegExp(`const ${name} = \\(\n([\\s\\S]*?)\n\\)`).exec(code)[1].matchAll(/"([^"]*)"/g)].map(m => m[1]).join("").split(" ");
const common4 = list("COMMON_NAMES"), nordicAndTurkish = list("NORDIC_AND_TURKISH_NAMES");
const given = new Set([...common4, ...nordicAndTurkish]);
const long = [...common4.filter(name => name.length >= 4), ...nordicAndTurkish.filter(name => name.length >= 5)];
const SAINT = /(?:^| )(?:saint|san|santa|santo|sao|st) /;

const plain = word => word.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ø/g, "o").replace(/ł/g, "l").replace(/ı/g, "i").replace(/ð/g, "d").replace(/þ/g, "th").replace(/æ/g, "ae");
const split = text => plain(text ?? "").split(/[^\p{L}]+/u).filter(Boolean);
const rests = word => long.filter(name => word.length >= name.length + 3)
  .flatMap(name => [...(word.startsWith(name) ? [word.slice(name.length)] : []), ...(word.endsWith(name) ? [word.slice(0, -name.length)] : [])]);

// ─── The sources ─────────────────────────────────────────────────────────────
const inUs = new Map(readFileSync(join(folder, "names.csv"), "latin1").split("\n").slice(1).map(line => line.split(","))
  .filter(row => row[2] && row[0] !== "ALL OTHER NAMES").map(row => [row[0].toLowerCase(), Number(row[2])]));

/** SCOWL's words, each with its level: 10 is the most common, 95 the rarest. */
function scowl(kinds, highest) {
  const levels = new Map();
  for (const file of readdirSync(join(folder, "scowl/final"))) {
    const [kind, level] = file.split(".");
    if (!kinds.includes(kind) || Number(level) > highest) continue;
    for (const word of readFileSync(join(folder, "scowl/final", file), "latin1").split("\n").map(w => w.trim()).filter(Boolean)) {
      if (!(levels.get(word) <= Number(level))) levels.set(word, Number(level));
    }
  }
  return levels;
}

async function wikidata(name, query) {
  mkdirSync(join(folder, "wikidata"), { recursive: true });
  // Named after the question too, so that other words never get an old answer.
  const file = join(folder, "wikidata", `${name}-${createHash("sha256").update(query).digest("hex").slice(0, 12)}.json`);
  if (!existsSync(file)) {
    const response = await fetch("https://query.wikidata.org/sparql", {
      method: "POST", body: new URLSearchParams({ query }),
      headers: { Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "word-list-builder/1.0" },
    });
    if (!response.ok) throw new Error(`Wikidata answered ${response.status} for ${name}; run again later`);
    const rows = (await response.json()).results.bindings.map(row => [row.w.value, Number(row.n?.value ?? 0)]);
    writeFileSync(file, JSON.stringify(rows));
    await new Promise(done => setTimeout(done, 700));
  }
  return JSON.parse(readFileSync(file, "utf8"));
}

/** How many people on Wikidata have each word as their family name (P734) or given name (P735). */
async function people(label, words, property, kind) {
  const counts = new Map();
  for (let at = 0; at < words.length; at += 400) {
    const values = words.slice(at, at + 400).map(w => w[0].toUpperCase() + w.slice(1)).flatMap(w => [`"${w}"@en`, `"${w}"@mul`]).join(" ");
    // The hint keeps the order as written. Without it some of these run into Wikidata's limit of a minute.
    const rows = await wikidata(`${label}-${at}`, `SELECT ?w (COUNT(DISTINCT ?h) AS ?n) WHERE { hint:Query hint:optimizer "None" . VALUES ?w { ${values} } ?f rdfs:label ?w . ?f wdt:P31/wdt:P279* wd:${kind} . ?h wdt:${property} ?f } GROUP BY ?w`);
    for (const [w, n] of rows) counts.set(w.toLowerCase(), Math.max(n, counts.get(w.toLowerCase()) ?? 0));
  }
  return word => counts.get(word) ?? 0;
}

// ─── Ordinary words ──────────────────────────────────────────────────────────
const english = new Map();
for (const [word, level] of scowl(["english-words", "american-words", "british-words"], 70)) {
  if (/^[a-z]+$/.test(plain(word)) && !(english.get(plain(word)) <= level)) english.set(plain(word), level);
}
// Up to level 20 a word is so common that a surname of up to 5,000 Americans ("music") does not stop it.
const words = [...english].filter(([word, level]) => word.length >= 3 && !given.has(word) && (inUs.get(word) ?? 0) < (level <= 20 ? 5_000 : 300) && level <= 35).map(([word]) => word);
const familyName = await people("ordinary-family", words, "P734", "Q101352");
const ordinary = new Set(words.filter(word => familyName(word) < 20));
for (const word of [...scowl(["english-abbreviations"], 60).keys(), ...scowl(["english-proper-names", "english-upper"], 50).keys()]) {
  if (/^[A-Z]{3,}$/.test(word) && !inUs.has(plain(word)) && !given.has(plain(word))) ordinary.add(plain(word));
}

// ─── Whole words ─────────────────────────────────────────────────────────────
const whole = new Map();
/** `known`: a country, a large city or a very common word, which stays even if it is somebody's name too. */
function add(word, known, trusted = known) {
  if (!/^\p{L}+$/u.test(word) || given.has(word) || rests(word).length === 0) return;
  if (!trusted && rests(word).some(rest => inUs.has(rest))) return;
  whole.set(word, known || whole.get(word) === true);
}
for (const [word, level] of english) add(word, false, level <= 70);
for (const [word, level] of scowl(["english-upper"], 70)) add(plain(word), level <= 35);
const LANGUAGES = { de: "Q188", fr: "Q150", es: "Q1321", sv: "Q9027", nl: "Q7411", it: "Q652", pt: "Q5146", da: "Q9035", nb: "Q9043", nn: "Q25164", fi: "Q1412", pl: "Q809", cs: "Q9056" };
for (const [code2, item] of Object.entries(LANGUAGES)) {
  const lemmas = await wikidata(`words-${code2}`, `SELECT DISTINCT ?w WHERE { VALUES ?c { wd:Q1084 wd:Q34698 wd:Q24905 wd:Q380057 } ?l dct:language wd:${item}; wikibase:lexicalCategory ?c; wikibase:lemma ?w }`);
  for (const [lemma] of lemmas) add(plain(lemma), false);
}

const phrases = new Set();
const phrase = parts => { if (parts.length > 1 && parts.length <= 3 && parts.some(p => given.has(p) || rests(p).length > 0)) phrases.add(parts.join(" ")); };
const named = new Set([...scowl(["english-proper-names"], 50).keys()].map(plain));
for (const { properties: p } of JSON.parse(readFileSync(join(folder, "places.geojson"), "utf8")).features) {
  for (const name of [p.name, p.nameascii]) {
    const one = split(name).join("");
    add(one, p.pop_max >= 50_000 || named.has(one));
    if (p.pop_max >= 100_000) phrase(split(name));
  }
  const country = split(p.adm0name);
  if (country.length === 1) add(country[0], true);
  for (const part of split(p.adm1name)) add(part, false);
}
// Companies and brands with an article in 20 or more Wikipedias.
const KINDS = "Q4830453 Q6881511 Q891723 Q46970 Q431289 Q786820 Q1616075 Q131734 Q507619 Q167270 Q18388277 Q1331793 Q7397 Q35127 Q3220391";
for (const [name, articles] of await wikidata("companies", `SELECT DISTINCT ?w (?s AS ?n) WHERE { VALUES ?c { ${KINDS.split(" ").map(k => `wd:${k}`).join(" ")} } ?i wdt:P31 ?c; wikibase:sitelinks ?s; rdfs:label ?w. FILTER(?s >= 20 && LANG(?w) IN ("en","mul")) }`)) {
  phrase(split(name));
  if (split(name).length === 1) add(split(name)[0], articles >= 50);
}
const isFamily = await people("whole-family", [...whole.keys()].sort(), "P734", "Q101352");
const isGiven = await people("whole-given", [...whole.keys()].sort(), "P735", "Q202444");
for (const [word, known] of whole) {
  if (ordinary.has(word) || (!known && (isGiven(word) >= 20 || (isFamily(word) >= 20 && !(english.get(word) <= 35))))) whole.delete(word);
}

// ─── Phrases that could not be somebody's name, in either order ───────────────
const common = word => (inUs.get(word) ?? 0) >= 5_000 || familyName(word) >= 20;
for (const text of phrases) {
  const parts = text.split(" ");
  // person-name.ts has a rule of its own for "San Francisco".
  const person = SAINT.test(text) || given.has(parts[0]) || rests(parts[0]).length > 0 || common(parts[0])
    || parts.some(p => given.has(p) && parts.some(other => other !== p && !given.has(other) && common(other)));
  if (person) phrases.delete(text);
}

/** One line for each first letter, so that a change is readable. */
const byLetter = set => Object.values(Object.groupBy([...set].sort(), word => word[0])).map(list => list.join(" "));
const sources = [
  "SCOWL 2020.12.07. Copyright 2000-2016 by Kevin Atkinson. Permission to use, copy, modify, distribute and sell these word lists, the associated scripts, the output created from the scripts, and its documentation for any purpose is hereby granted without fee, provided that the above copyright notice appears in all copies and that both that copyright notice and this permission notice appear in supporting documentation. Kevin Atkinson makes no representations about the suitability of this array for any purpose. It is provided \"as is\" without express or implied warranty.",
  "US Census Bureau, Frequently Occurring Surnames from the 2010 Census: public domain",
  "Natural Earth, populated places: public domain",
  "Wikidata: CC0",
];
writeFileSync(join(lib, "person-name-words.data.json"), `${JSON.stringify({ sources, ordinary: byLetter(ordinary), whole: byLetter(whole.keys()), places: [...phrases].sort() }, null, 1)}\n`);
console.log(`${ordinary.size} ordinary words, ${whole.size} whole words, ${phrases.size} places and companies`);
