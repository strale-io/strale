import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit, ResourceLimitError } from "../lib/resource-limits.js";
import { readBoundedInt } from "../lib/capability-input.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";
import { cleanPhrase, spellings, straight } from "./lib/openfda-phrase.js";

/**
 * us-drug-label-lookup — the text of US drug labels (prescription and
 * over-the-counter) by brand name, generic name or NDC, from openFDA.
 *
 * Data rule DEC-20261023-A, preferred lane: openFDA's terms dedicate the data
 * to the public domain (CC0 1.0) unless a warning in the documentation says
 * otherwise, and the drug label pages carry none (lib/vendor-terms.data.json).
 *
 * Two thirds of the label records have no `openfda` block: 178,780 of 266,277
 * on 2026-12-24, among them labels of drugs on sale. Brand, generic name,
 * manufacturer, route and NDC exist only in that block, so a search on names
 * alone would sell "no label" for a drug that has one. Two requests therefore,
 * which never return the same label twice:
 *   1. labels the FDA marks as an original packager's that carry the name or NDC;
 *   2. other labels that carry it, and labels without the block whose
 *      own text has the words. The product text also lists inactive
 *      ingredients, so those rows say how they were found.
 *
 * The FDA names a combination its own way: "hydrocodone and acetaminophen" is
 * on file as "HYDROCODONE BITARTRATE AND ACETAMINOPHEN". A name is therefore
 * searched whole and, when it joins several, also by its parts, all of which
 * must match. Wider matches are said so on the label (ingredients_not_named,
 * ingredients_with_longer_name).
 *
 * A phrase also matches inside a longer name: "estradiol" is in ETHINYL
 * ESTRADIOL and "trastuzumab" in TRASTUZUMAB EMTANSINE, both other drugs. When
 * the newest labels hold such a name and there are more, up to three further
 * requests find the labels with the name itself, which then come first.
 *
 * Failure rule (lib/upstream-result.ts): openFDA answers "no matches" with
 * HTTP 404 and code NOT_FOUND, which is an answer. Every request must answer
 * or the call throws UpstreamUnavailableError, unbilled. The keyless allowance
 * (240 a minute, 1,000 a day per IP address) is shared with the other openFDA
 * tools; a used up allowance answers 429 and is unbilled too.
 */

const LABELS = "https://api.fda.gov/drug/label.json";
const SOURCE = "openFDA drug labels";
const TIMEOUT_MS = 10_000;
/** For all requests of one call together. */
const CALL_TIMEOUT_MS = 20_000;
/** One label can be over 300 KB, and openFDA cannot leave sections out. */
const MAX_REPLY_BYTES = 16 * 1024 * 1024;
/** openFDA answers a longer address with HTTP 414: 8,150 characters worked and 8,273 did not (2026-12-24). */
const MAX_ADDRESS = 8_000;
const MAX_NAME_CHARACTERS = 120;
const MAX_NDC_CHARACTERS = 40;
const MAX_NAME_PARTS = 8;
const MAX_NDCS = 20;
const PRODUCT_TEXT_CHARACTERS = 300;
/** A boxed warning is the last thing to shorten, so it has its own, higher limit. */
const BOXED_WARNING_CHARACTERS = 10_000;

export const NOT_MEDICAL_ADVICE =
  "This is label text as companies submitted it to the FDA, not medical advice. The FDA has not verified it here: a label " +
  "may differ from the approved one or from the one on the product in hand, and most over-the-counter drugs are not " +
  "reviewed and approved by the FDA. Do not use it to make decisions about medical care; ask a doctor or pharmacist.";

export const ATTRIBUTION =
  "Data provided by the U.S. Food and Drug Administration (openFDA, open.fda.gov). The FDA does not validate " +
  "openFDA results and does not endorse Strale.";

type Row = Record<string, unknown>;

// ─── Input ───────────────────────────────────────────────────────────────────

export interface NdcForms {
  /** Labeler and product, as the FDA writes them: 0003-0894. */
  products: string[];
  /** With the package: 0003-0894-21. Empty when the caller gave no package. */
  packages: string[];
}

/** The value without the spaces around it. Runs before any pattern does, so that no pattern sees a long text. */
function bounded(raw: unknown, field: string, max: number): string {
  const text = (typeof raw === "string" ? raw : "").trim();
  if (text.length > max) throw new Error(`'${field}' must be at most ${max} characters.`);
  return text;
}

const NDC_HELP =
  "'ndc' must be a US National Drug Code with its hyphens, such as 0003-0894 or 0003-0894-21, or the 10 or 11 digits of a full code.";

/**
 * The FDA writes a code as 4-4-2, 5-3-2 or 5-4-1 digits. Billing systems write
 * 5-4-2, with a zero put in front of the short part, and barcodes leave the
 * hyphens out. Every reading that fits is searched: none is guessed.
 */
export function ndcForms(raw: unknown): NdcForms {
  const text = bounded(raw, "ndc", MAX_NDC_CHARACTERS).toUpperCase().replace(/^NDC[\s:#]*/, "").replace(/\s*[-\u2010-\u2015]\s*/g, "-");
  if (!/^[\d-]+$/.test(text)) throw new Error(NDC_HELP);
  let readings: string[][];
  if (/^\d{10}$/.test(text)) {
    readings = [[4, 4], [5, 3], [5, 4]].map(([a, b]) => [text.slice(0, a), text.slice(a, a + b), text.slice(a + b)]);
  } else {
    const parts = /^\d{11}$/.test(text) ? [text.slice(0, 5), text.slice(5, 9), text.slice(9)] : text.split("-");
    const shape = parts.map((p) => p.length).join("-");
    const withoutZero = parts.flatMap((p, i) => (p.startsWith("0") && p.length === [5, 4, 2][i] ? [parts.map((q, j) => (i === j ? q.slice(1) : q))] : []));
    if (["4-4-2", "5-3-2", "5-4-1", "4-4", "5-3"].includes(shape)) readings = [parts];
    else if (shape === "5-4") readings = [parts, ...withoutZero];
    else if (shape === "5-4-2" && withoutZero.length > 0) readings = withoutZero;
    else throw new Error(NDC_HELP);
  }
  const unique = (codes: string[]) => [...new Set(codes)];
  return {
    products: unique(readings.map((r) => r.slice(0, 2).join("-"))),
    packages: unique(readings.filter((r) => r.length === 3).map((r) => r.join("-"))),
  };
}

export interface LabelQuery {
  brand_name: string | null;
  /** The names a combined name joins; empty when it is one name. */
  brand_parts: string[];
  generic_name: string | null;
  generic_parts: string[];
  ndc: NdcForms | null;
}

function present(v: unknown): boolean {
  return v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");
}

/**
 * What joins the names in "aspirin w/ codeine", "sulfamethoxazole/trimethoprim"
 * or "hydrocodone-acetaminophen". Not a comma or slash between digits (1,000 or
 * 70/30), and a hyphen only with a space beside it or between two long words
 * (not in "co-trimoxazole").
 */
const JOINS = /\s+w\/\s*|\s*(?:[+&;]|(?<!\d)[/,]|[/,](?!\d))\s*(?:(?:and|with|plus)\s+)?|\s+(?:and|with|plus)\s+|\s+-\s*|-\s+|(?<=\p{L}{5})-(?=\p{L}{5})/iu;
/** Hyphens and dashes as they come out of word processors, and the minus sign. */
const DASHES = /[\u2010-\u2015\u2212]/g;

/** Runs on the name as the caller wrote it: cleanPhrase, which has accepted it by now, drops the "/" and "+". */
function nameParts(raw: unknown): string[] {
  const parts = straight(raw).replace(DASHES, "-").split(JOINS)
    .map((part) => part.replace(/[^\p{L}\p{N}'.\- ]/gu, " ").replace(/\s+/g, " ").trim())
    .filter((part) => /[\p{L}\p{N}]/u.test(part));
  const unique = [...new Set(parts)];
  return unique.length > 1 ? unique : [];
}

function readName(raw: unknown, field: string): { name: string | null; parts: string[] } {
  if (!present(raw)) return { name: null, parts: [] };
  const text = bounded(raw, field, MAX_NAME_CHARACTERS);
  // "'field' must be ..." is how the platform knows a refusal of the caller's input from a fault (lib/capability-refusal.ts).
  // cleanPhrase words this one differently, and callers were then told to retry.
  if (text.replace(/[^\p{L}\p{N}]/gu, "").length < 2) throw new Error(`'${field}' must be at least 2 letters or digits.`);
  const name = cleanPhrase(text, field);
  const parts = nameParts(text);
  if (parts.length > MAX_NAME_PARTS) {
    throw new Error(`'${field}' must be at most ${MAX_NAME_PARTS} joined names, and this one joins ${parts.length}. Give fewer of them, or the NDC.`);
  }
  return { name, parts };
}

export function readQuery(input: CapabilityInput): LabelQuery {
  const brand = readName(input.brand_name, "brand_name");
  const generic = readName(input.generic_name, "generic_name");
  const q: LabelQuery = {
    brand_name: brand.name,
    brand_parts: brand.parts,
    generic_name: generic.name,
    generic_parts: generic.parts,
    ndc: present(input.ndc) ? ndcForms(input.ndc) : null,
  };
  if (!q.brand_name && !q.generic_name && !q.ndc) {
    throw new Error("Provide 'brand_name' (e.g. Eliquis), 'generic_name' (e.g. apixaban) or 'ndc' (e.g. 0003-0894).");
  }
  return q;
}

// ─── Search expressions ──────────────────────────────────────────────────────

/** Any of the phrases in any of these fields. Values are cleaned above, so no quote can end a phrase. */
function anyOf(fields: string[], values: string[]): string {
  return `(${fields.flatMap((f) => values.map((v) => `${f}:"${v}"`)).join(" OR ")})`;
}

/** The FDA's data writes these both ways: "SERTRALINE HCL" and "SERTRALINE HYDROCHLORIDE". */
const SHORT_SALTS = new Map([["hcl", "hydrochloride"], ["hbr", "hydrobromide"]]);
const LONG_SALTS = new Map([...SHORT_SALTS].map(([short, long]) => [long, short]));
const swapWords = (name: string, table: Map<string, string>) => name.replace(/[a-z]+/gi, (word) => table.get(word.toLowerCase()) ?? word);

/**
 * FDA records write "Childrens Tylenol" and "Dr Scholls", but also "Dr. Reddy's";
 * and a salt in full or in short, whichever the caller typed.
 */
function written(name: string): string[] {
  const salts = [name, swapWords(name, SHORT_SALTS), swapWords(name, LONG_SALTS)];
  return [...new Set(salts.flatMap((n) => [n, n.replace(/'/g, "")]).flatMap(spellings))];
}

/** The whole name as a phrase, or every part of it. The whole stays, for a name that is one thing: "estrogens, conjugated". */
function named(fields: string[], whole: string, parts: string[]): string {
  const phrase = anyOf(fields, written(whole));
  return parts.length === 0 ? phrase : `(${phrase} OR (${parts.map((part) => anyOf(fields, written(part))).join(" AND ")}))`;
}

export function searches(q: LabelQuery): { byData: string; original: string; other: string } {
  const byData = [
    q.brand_name && named(["openfda.brand_name"], q.brand_name, q.brand_parts),
    q.generic_name && named(["openfda.generic_name", "openfda.substance_name"], q.generic_name, q.generic_parts),
    q.ndc &&
      `(${[
        anyOf(["openfda.product_ndc.exact"], q.ndc.products),
        ...(q.ndc.packages.length > 0 ? [anyOf(["openfda.package_ndc.exact"], q.ndc.packages)] : []),
      ].join(" OR ")})`,
  ].filter(Boolean).join(" AND ");
  const inText = [
    q.brand_name && named(["spl_product_data_elements"], q.brand_name, q.brand_parts),
    q.generic_name && named(["spl_product_data_elements"], q.generic_name, q.generic_parts),
    q.ndc && anyOf(["package_label_principal_display_panel", "how_supplied", "how_supplied_table"], q.ndc.products),
  ].filter(Boolean).join(" AND ");
  return {
    byData,
    original: `${byData} AND openfda.is_original_packager:true`,
    other: `(${byData} AND _missing_:openfda.is_original_packager) OR (_missing_:openfda.brand_name AND ${inText})`,
  };
}

// ─── Source ──────────────────────────────────────────────────────────────────

interface OpenFdaResult {
  total: number;
  rows: Row[];
  lastUpdated: string | null;
}

/**
 * openFDA answers both limits with the same code, and only a long Retry-After
 * tells them apart: 18,876 seconds when the daily allowance was used up
 * (2026-12-24). A short one can be the last of the day's wait too.
 */
function allowanceUsedUp(res: Response): string {
  const seconds = Number(res.headers.get("retry-after") ?? NaN);
  if (seconds > 120) {
    return `HTTP 429: the shared keyless allowance of 1,000 requests a day is used up. openFDA asks to retry in ${seconds < 5400 ? `${Math.ceil(seconds / 60)} minutes` : `${Math.ceil(seconds / 3600)} hours`}.`;
  }
  return "HTTP 429: a shared keyless allowance is used up, either 240 requests a minute or 1,000 a day. " +
    (seconds > 0 ? `openFDA asks to retry in ${Math.ceil(seconds)} seconds.` : "Retry in a few minutes; if it fails again, it is the daily one.");
}

type Params = Record<string, string | number>;
const address = (params: Params) => `${LABELS}?${Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&")}`;
const labelParams = (search: string, limit: number): Params => ({ search, sort: "effective_time:desc", limit });
const fits = (search: string, limit: number) => address(labelParams(search, limit)).length <= MAX_ADDRESS;

/** One request; null when openFDA answers that nothing matches. */
async function ask(params: Params, deadline: AbortSignal): Promise<Row | null> {
  let res: Response;
  try {
    // The caller's values only reach quoted phrases in the search expression.
    // unguarded-fetch-ok: fixed api.fda.gov host
    res = await fetch(address(params), {
      headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), deadline]),
    });
  } catch (err) {
    throw fetchUnavailable(SOURCE, err);
  }
  if (res.status === 429) {
    throw new UpstreamUnavailableError(SOURCE, allowanceUsedUp(res), { code: "HTTP 429", retryable: true });
  }
  if (!res.ok && res.status !== 404) throw httpUnavailable(SOURCE, res.status);

  let body: Row;
  try {
    body = await readJsonWithLimit<Row>(res, MAX_REPLY_BYTES);
  } catch (err) {
    // A 404 page that is not openFDA's JSON is a missing endpoint, not "none".
    if (res.status === 404) throw httpUnavailable(SOURCE, 404);
    // ResourceLimitError is a refusal of the caller's request; the size of this reply is not the caller's doing.
    if (err instanceof ResourceLimitError) {
      throw new UpstreamUnavailableError(SOURCE, "the reply was larger than 16 MB and was not read.", { code: "oversized", retryable: false, cause: err });
    }
    throw fetchUnavailable(SOURCE, err);
  }
  if (res.status === 404) {
    if (obj(body?.error).code === "NOT_FOUND") return null;
    throw httpUnavailable(SOURCE, 404);
  }
  if (!Array.isArray(body?.results)) throw notAList();
  return body;
}

const notAList = () => new UpstreamUnavailableError(SOURCE, "the reply was not a list of records.", { code: "unparseable", retryable: false });

async function findLabels(search: string, limit: number, deadline: AbortSignal): Promise<OpenFdaResult> {
  const body = await ask(labelParams(search, limit), deadline);
  if (!body) return { total: 0, rows: [], lastUpdated: null };
  const meta = obj(body.meta);
  const total = obj(meta.results).total;
  if (!Array.isArray(body.results) || typeof total !== "number") throw notAList();
  if (total > 0 !== body.results.length > 0) {
    throw new UpstreamUnavailableError(SOURCE, `the reply counts ${total} records and holds ${body.results.length}.`, { code: "inconsistent", retryable: true });
  }
  return { total, rows: body.results.map(obj), lastUpdated: str(meta.last_updated) };
}

/** Every active ingredient name on the labels a search matches, the most frequent first. */
async function substanceNames(search: string, deadline: AbortSignal): Promise<string[]> {
  const body = await ask({ search, count: "openfda.substance_name.exact", limit: 1000 }, deadline);
  return ((body?.results ?? []) as unknown[]).map((row) => str(obj(row).term)).filter((term): term is string => term !== null);
}

// ─── Mapping ─────────────────────────────────────────────────────────────────

function str(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

function obj(v: unknown): Row {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : {};
}

function strings(v: unknown): string[] {
  return (Array.isArray(v) ? v : [v]).map(str).filter((s): s is string => s !== null);
}

/** Nothing there: no value, a blank text, or a list of only those. Content in a form we do not know is still content. */
function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === "string" ? v.trim() === "" : Array.isArray(v) && v.every((item) => item === null || (typeof item === "string" && item.trim() === "")));
}

/** Cuts at a space where there is one near the end, and never inside a character. */
function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max + 1);
  const space = head.search(/\s\S*$/);
  return (space > max * 0.8 ? head.slice(0, space) : head.slice(0, max).replace(/[\uD800-\uDBFF]$/, "")).trimEnd();
}

export interface LabelSection {
  text: string;
  /** The label's own section names, as openFDA has them. */
  from: string[];
  characters: number;
  cut: boolean;
}

/** The sections in order, leaving out one whose words an earlier one already has. */
export function section(r: Row, names: string[], max: number): LabelSection | null {
  const squash = (s: string) => s.replace(/\s+/g, " ");
  let text = "";
  const from: string[] = [];
  for (const name of names) {
    for (const part of strings(r[name])) {
      if (squash(text).includes(squash(part))) continue;
      text += (text ? "\n\n" : "") + part;
      if (!from.includes(name)) from.push(name);
    }
  }
  if (!text) return null;
  const shown = shorten(text, max);
  return { text: shown, from, characters: text.length, cut: shown.length < text.length };
}

/**
 * Over-the-counter labels split their warnings. Many repeat the parts inside
 * `warnings`; others put one line there ("For external use only") and the rest
 * only in the parts.
 */
const WARNING_SECTIONS = [
  "warnings_and_cautions", "warnings", "do_not_use", "ask_doctor", "ask_doctor_or_pharmacist", "when_using", "stop_use",
  "pregnancy_or_breast_feeding", "keep_out_of_reach_of_children",
];
/** Where a label without any of those can still have them; the names are openFDA's. */
const MAY_HOLD_WARNINGS = ["precautions", "general_precautions", "contraindications", "user_safety_warnings", "safe_handling_warning", "spl_unclassified_section"];
/** Not a section of the label: identifiers, the block openFDA adds, and the product text. */
const NOT_SECTIONS = new Set(["set_id", "id", "version", "effective_time", "openfda", "spl_product_data_elements"]);

function labelDate(v: unknown): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(str(v) ?? "");
  return m ? `${m[1]}-${m[2]}-${m[3]}` : str(v);
}

const wordsOf = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((word) => SHORT_SALTS.get(word) ?? word);
const phraseIn = (phrase: string[], text: string[]) => ` ${text.join(" ")} `.includes(` ${phrase.join(" ")} `);

/** What a drug crystallises with, and the FDA's "UNSPECIFIED FORM". */
const SOLVATES = new Set((
  "anhydrous dihydrate form glycol glycolate hemihydrate hemipentahydrate heptahydrate hexahydrate monohydrate pentahydrate propanediol propylene " +
  "sesquihydrate solvate tetrahydrate trihydrate unspecified").split(" "));
/**
 * Words that make a name longer without naming another drug. The first four
 * lines are from the USAN Council's list "Modifiers for Pharmaceutical Salts,
 * Esters, and Radicals" (ama-assn.org, read 2026-12-24), as far as they stand
 * in the FDA's active ingredient names of that day; the rest, and the solvates
 * above, are from those same names. A product with another salt or ester can
 * still differ in dose and use (haloperidol and its decanoate), so one that the
 * caller did not name is said on the label (addedSalts). Left out, and so shown
 * as a longer name: names of insulins (glargine), mofetil, alafenamide, pegol,
 * benzathine, and choline (CHOLINE FENOFIBRATE).
 */
const SALTS_AND_ESTERS = new Set((
  "acetate acetonide axetil benzoate besylate butyrate calcium camsylate chloride cilexetil citrate edisylate enanthate erbumine esylate etabonate " +
  "etexilate fumarate gluconate hexacetonide hyclate hydrobromide hydrochloride iodide kamedoxomil lactate laurylsulfate maleate medoxomil " +
  "meglumine mesylate nitrate olamine pamoate phosphate pivalate potassium propionate proxetil sodium stearate succinate sulfate tartrate tosylate " +
  "trifenatate valerate xinafoate " +
  "adipate arginine besilate bisulfate bitartrate bromide caproate carbonate cypionate decanoate dihydrochloride dimeglumine dimesylate " +
  "diphosphate dipotassium dipropionate disodium ditosylate epolamine ethanolate ethylsuccinate furoate hemifumarate hippurate isethionate lactobionate " +
  "lysine magnesium malate methylsulfate oxalate palmitate strontium tromethamine undecanoate zinc").split(" "));

/** A biologic's four letters that mean nothing: TRASTUZUMAB-STRF is trastuzumab. */
const withoutSuffix = (substance: string) => substance.replace(/-[a-z]{4}$/i, "");

/**
 * How an active ingredient name of the FDA's compares with one the caller gave.
 * "exact" allows for a salt, ester or form on either side: "metoprolol" is
 * METOPROLOL TARTRATE, "conjugated estrogens" is ESTROGENS, CONJUGATED, and
 * "insulin human regular" is INSULIN HUMAN. "longer" has other words too, so it
 * can be another drug: ETHINYL ESTRADIOL for "estradiol".
 */
function compareName(substance: string, part: string[], callersWords: Set<string>): "exact" | "longer" | null {
  const s = wordsOf(withoutSuffix(substance));
  if (s.length > 0 && s.every((word) => part.includes(word))) return "exact";
  if (!part.every((word) => s.includes(word))) return null;
  const more = s.filter((word) => !callersWords.has(word));
  if (more.length === 0) return "exact";
  // A name that is itself only such a word ("zinc") is not the same as every salt that has it.
  const salts = more.filter((word) => !SOLVATES.has(word));
  return salts.length === 0 || (salts.every((word) => SALTS_AND_ESTERS.has(word)) && !part.every((word) => SALTS_AND_ESTERS.has(word))) ? "exact" : "longer";
}

const namesGiven = (q: LabelQuery) => (q.generic_parts.length > 0 ? q.generic_parts : q.generic_name ? [q.generic_name] : []);
/** Every word of the generic name, in each way it is searched. */
const wordsGiven = (q: LabelQuery) => new Set([...namesGiven(q), ...(q.generic_name ? [q.generic_name] : [])].flatMap(written).flatMap(wordsOf));

/** For each name the caller gave, the FDA's names that are the same and those that are longer. */
function compareIngredients(substances: string[], q: LabelQuery) {
  const callersWords = wordsGiven(q);
  return namesGiven(q).map((name) => {
    const spelled = written(name).map(wordsOf);
    const having = (kind: "exact" | "longer") => substances.filter((s) => spelled.some((part) => compareName(s, part, callersWords) === kind));
    // Next to ETHINYL ESTRADIOL, ESTRADIOL is not "ethinyl estradiol" but another ingredient.
    const covers = (s: string) => {
      const theirs = wordsOf(withoutSuffix(s));
      return spelled.some((part) => part.every((word) => theirs.includes(word) || SALTS_AND_ESTERS.has(word) || SOLVATES.has(word)));
    };
    const exact = having("exact");
    return { exact: exact.some(covers) ? exact.filter(covers) : exact, longer: having("longer") };
  });
}

/** The salts and esters in the FDA's names for the ingredients the caller named, where the caller gave none or another word. */
export function addedSalts(substances: string[], q: LabelQuery): { words: string[]; names: string[] } {
  const callersWords = wordsGiven(q);
  const added = (name: string) =>
    name.split(/[^a-z0-9]+/i).filter((word) => wordsOf(word).some((w) => SALTS_AND_ESTERS.has(w) && !callersWords.has(w))).map((word) => word.toUpperCase());
  const names = [...new Set(compareIngredients(substances, q).flatMap((p) => p.exact))].filter((name) => added(name).length > 0);
  return { words: [...new Set(names.flatMap(added))], names };
}

/** The label's active ingredients that the generic name does not cover, and those it covers only as part of a longer name. */
export function ingredientsBeyondName(substances: string[], q: LabelQuery): { not_named: string[]; longer: string[] } {
  const parts = compareIngredients(substances, q);
  const exact = new Set(parts.flatMap((p) => p.exact));
  const longer = substances.filter((s) => !exact.has(s) && parts.some((p) => p.longer.includes(s)));
  return { not_named: substances.filter((s) => !exact.has(s) && !longer.includes(s)), longer };
}

/** The names to compare for a label: its active ingredients or, where the FDA lists none, the drugs in its generic name. */
function drugNames(fda: Row): string[] {
  const substances = strings(fda.substance_name);
  if (substances.length > 0) return substances;
  return strings(fda.generic_name).flatMap((name) => {
    const parts = nameParts(name);
    return parts.length > 0 ? parts : [name];
  });
}

/**
 * Labels with the ingredient itself before labels with a longer or another name
 * for it. The first page holds only the newest labels, which can all be of the
 * other kind, so the rest are asked for by the FDA's own names. The order stays
 * as it was when no label has the name itself ("insulin"), and when the request
 * for them cannot name all the FDA's names and so may not have found them all.
 */
async function ingredientItselfFirst(q: LabelQuery, limit: number, pages: OpenFdaResult[], legs: string[], byData: string, deadline: AbortSignal) {
  const rows = pages.flatMap((p) => p.rows);
  const unchanged = { rows, reordered: false };
  const asGiven = (names: string[]) => compareIngredients(names, q).every((p) => p.exact.length > 0);
  const listed = (r: Row) => strings(obj(r.openfda).substance_name);
  const itself = (r: Row) => listed(r).length > 0 && asGiven(listed(r));
  const differs = (r: Row) => drugNames(obj(r.openfda)).length > 0 && !asGiven(drugNames(obj(r.openfda)));
  if (!q.generic_name || !rows.some(differs)) return unchanged;
  // Enough of them already, in the usual order.
  if (rows.length >= limit && rows.slice(0, limit).every(itself)) return unchanged;

  const incomplete = (p: OpenFdaResult) => p.total > p.rows.length && !p.rows.every(itself);
  const known = pages.some(incomplete) ? await substanceNames(byData, deadline) : rows.flatMap(listed);
  const names = compareIngredients([...new Set(known)], q).map((p) => p.exact);
  if (names.some((exact) => exact.length === 0)) return unchanged;

  const withNames = (leg: string, count: number) =>
    `(${leg}) AND ` +
    names
      .map((exact) => `(${exact.slice(0, count).map((name) => `openfda.substance_name.exact:"${name.replace(/["\\]/g, "\\$&")}"`).join(" OR ")})`)
      .join(" AND ");
  const idOf = (r: Row) => str(r.id) ?? str(r.set_id);
  const first: Row[] = [];
  for (const [i, page] of pages.entries()) {
    if (first.length >= limit) break;
    const own = page.rows.filter(itself);
    if (!incomplete(page)) {
      first.push(...own);
      continue;
    }
    // Twenty names a part, the most frequent ones, or as many as the address has room for.
    let count = 20;
    while (count > 0 && !fits(withNames(legs[i], count), limit)) count--;
    if (count === 0) return unchanged;
    const found = (await findLabels(withNames(legs[i], count), limit, deadline)).rows;
    if (found.length < limit && names.some((exact) => exact.length > count)) return unchanged;
    const ids = new Set(found.map(idOf));
    first.push(...found, ...own.filter((r) => !ids.has(idOf(r))));
  }
  if (first.length === 0) return unchanged;
  const rest = rows.filter((r) => !itself(r));
  return { rows: [...first, ...rest.filter((r) => !differs(r)), ...rest.filter(differs)], reordered: true };
}

/** Whether the label's brand name is the caller's, holds more words ("Tylenol PM" for "Tylenol"), or only has its parts. */
export function brandNameMatch(names: string[], q: LabelQuery): "same" | "longer" | "parts" | null {
  if (!q.brand_name) return null;
  const whole = written(q.brand_name).map(wordsOf);
  const theirs = names.flatMap(written).map(wordsOf);
  if (theirs.some((name) => whole.some((w) => w.join(" ") === name.join(" ")))) return "same";
  return theirs.some((name) => whole.some((w) => phraseIn(w, name))) ? "longer" : "parts";
}

export function mapLabel(r: Row, q: LabelQuery, max: number) {
  const fda = obj(r.openfda);
  const identified = strings(fda.brand_name).length > 0;
  const wanted = q.ndc ? [...q.ndc.packages, ...q.ndc.products] : [];
  const ndcs = [...new Set([...strings(fda.product_ndc), ...strings(fda.package_ndc)])];
  const sections = {
    boxed_warning: section(r, ["boxed_warning"], Math.max(max, BOXED_WARNING_CHARACTERS)),
    indications: section(r, ["indications_and_usage"], max),
    warnings: section(r, WARNING_SECTIONS, max),
    // The strengths on an over-the-counter label.
    active_ingredient_text: section(r, ["active_ingredient"], max),
    // An over-the-counter label has its interactions under "Ask a doctor or pharmacist before use if you are".
    interactions: section(r, strings(r.drug_interactions).length > 0 ? ["drug_interactions"] : ["ask_doctor_or_pharmacist"], max),
  };
  const used = new Set([...Object.values(sections).flatMap((s) => s?.from ?? []), ...WARNING_SECTIONS]);
  // openFDA repeats a section's tables under "<section>_table". Without the section itself, the table is all there is.
  const tableOnly = Object.keys(r).filter((k) => {
    const its = r[k.slice(0, -"_table".length)];
    return k.endsWith("_table") && strings(its).length === 0 && !(isEmpty(r[k]) && isEmpty(its));
  });
  const others = Object.keys(r).filter((k) => !NOT_SECTIONS.has(k) && !used.has(k) && !isEmpty(r[k]) && (!k.endsWith("_table") || tableOnly.includes(k)));

  const notes: string[] = [];
  if (tableOnly.includes("boxed_warning_table")) {
    notes.push("This label has a boxed warning, but the FDA's record holds it only as a table, which is not returned here. Read it on the label itself.");
  }
  const otherTables = tableOnly.filter((k) => k !== "boxed_warning_table");
  if (otherTables.length > 0) {
    notes.push(`The FDA's record holds these sections only as tables, which are not returned here: ${otherTables.map((k) => k.slice(0, -"_table".length)).join(", ")}.`);
  }
  if (!identified) {
    notes.push(
      "Found by words in the label's own text: the FDA attaches no name, manufacturer, route or NDC data to this record. " +
        (q.brand_name || q.generic_name
          ? "product_text is the start of its list of products and all their ingredients, inactive ones included, so check that this is the drug you meant, and whether it has more ingredients than you named."
          : "The code may be cited in the text for another product, so check that this is the drug you meant."),
    );
  }
  const substances = strings(fda.substance_name);
  const compared = drugNames(fda);
  const beyond = q.generic_name && compared.length > 0 ? ingredientsBeyondName(compared, q) : null;
  // A generic name can hold strengths and forms, so it does not show what else is in the product.
  const notNamed = substances.length > 0 ? (beyond?.not_named ?? null) : null;
  if (beyond && beyond.longer.length > 0) {
    notes.push(
      `The FDA's data names a drug on this label with more words than the generic name you gave: ${beyond.longer.join("; ")}. ` +
        "It can be another drug, or a form of the one you meant.",
    );
  }
  const salts = addedSalts(compared, q);
  if (salts.words.length > 0) {
    notes.push(`The FDA's name adds ${salts.words.join(", ")} to the generic name you gave (${salts.names.join("; ")}). Salts and esters can differ in dose and use.`);
  }
  if (notNamed && notNamed.length > 0) {
    notes.push(
      `The FDA lists ${notNamed.length === 1 ? "an active ingredient" : `${notNamed.length} active ingredients`} for this label that the generic name you gave does not cover; ` +
        "see ingredients_not_named. It can be another ingredient, or another name for the same one.",
    );
  }
  if (identified && q.generic_name && substances.length === 0) {
    notes.push("The FDA's data lists no active ingredients for this label, so it does not show whether there are more than you named.");
  }
  const brandMatch = identified && q.brand_name ? brandNameMatch(strings(fda.brand_name), q) : null;
  if (brandMatch === "longer") {
    notes.push("The FDA's brand name for this label has more words than the one you gave, so it can be another product of the same brand, with other ingredients. Compare brand_names and active_ingredients.");
  } else if (brandMatch === "parts") {
    notes.push("The parts of the brand name you gave are on this label, but not as one name. Compare brand_names with the product you mean.");
  }
  if (identified && q.ndc && q.ndc.packages.length > 0 && !q.ndc.packages.some((p) => ndcs.includes(p))) {
    notes.push(`This label lists the product but not the package code you gave.`);
  }
  if (!sections.interactions && !tableOnly.includes("drug_interactions_table") && others.includes("precautions")) {
    notes.push("This label has no interactions section of its own. Its Precautions section, which is not returned here, may cover them.");
  }
  const elsewhere = MAY_HOLD_WARNINGS.filter((name) => others.includes(name));
  if (!sections.warnings && !WARNING_SECTIONS.some((name) => tableOnly.includes(`${name}_table`)) && elsewhere.length > 0) {
    notes.push(`This label has no warnings section of its own. These sections, which are not returned here, may hold warnings: ${elsewhere.join(", ")}.`);
  }

  return {
    set_id: str(r.set_id),
    label_version: str(r.version),
    label_date: labelDate(r.effective_time),
    found_by: identified ? "fda_name_data" : "label_text",
    brand_names: strings(fda.brand_name),
    generic_names: strings(fda.generic_name),
    active_ingredients: substances,
    ingredients_not_named: notNamed,
    ingredients_with_longer_name: beyond?.longer ?? null,
    brand_name_match: brandMatch,
    product_text: identified ? null : section(r, ["spl_product_data_elements"], PRODUCT_TEXT_CHARACTERS),
    manufacturer: strings(fda.manufacturer_name).join("; ") || null,
    packager:
      fda.is_original_packager !== undefined ? "original" : strings(fda.original_packager_product_ndc).length > 0 ? "repackager" : null,
    routes: strings(fda.route),
    product_type: strings(fda.product_type).join("; ") || null,
    application_numbers: strings(fda.application_number),
    ndcs: [...ndcs.filter((n) => wanted.includes(n)), ...ndcs.filter((n) => !wanted.includes(n))].slice(0, MAX_NDCS),
    ndcs_total: ndcs.length,
    ...sections,
    other_sections: others,
    notes,
  };
}

// ─── Answer ──────────────────────────────────────────────────────────────────

registerCapability("us-drug-label-lookup", async (input: CapabilityInput) => {
  const q = readQuery(input);
  const limit = readBoundedInt(input.limit, "limit", { min: 1, max: 5, fallback: 3 });
  const max = readBoundedInt(input.section_characters, "section_characters", { min: 200, max: 20_000, fallback: 3_000 });

  const search = searches(q);
  // The second is the longest address without the FDA's own names, which are fitted to the room left.
  if (![search.original, search.other].every((s) => fits(s, limit))) {
    const longer = (q.generic_name ?? "").length >= (q.brand_name ?? "").length ? "generic_name" : "brand_name";
    throw new Error(`'${longer}' must be shorter: these names make a search that is too long for openFDA. Give a shorter name, fewer ingredients, or the NDC alone.`);
  }
  // Every request must answer: half an answer would read as "no other label" for the rest.
  const deadline = AbortSignal.timeout(CALL_TIMEOUT_MS);
  const [original, other] = await Promise.all([findLabels(search.original, limit, deadline), findLabels(search.other, limit, deadline)]);
  const total = original.total + other.total;
  const { rows, reordered } = await ingredientItselfFirst(q, limit, [original, other], [search.original, search.other], search.byData, deadline);
  const labels = rows.slice(0, limit).map((r) => mapLabel(r, q, max));

  const parts: string[] = [];
  if (total === 0) {
    parts.push(
      "No US drug label with these words or this code was found. That does not mean the drug does not exist or is not sold in the US.",
    );
  } else if (total === 1) {
    parts.push("1 label matches.");
  } else {
    parts.push(
      `${total} labels match${total > labels.length ? `; ${labels.length} of them ${labels.length === 1 ? "is" : "are"} shown` : ""}. ` +
        "They are separate labels, from different companies or for different products, and can differ in strength, form and text. " +
        "None has been chosen for you: compare the name, manufacturer and NDC with the product you mean.",
      reordered
        ? "Labels for the ingredient as you named it, its salts and esters included, come first, then labels for which the FDA lists no ingredients, then labels with a longer or another " +
          "name for it. In each group those the FDA's data marks as an original packager's come before the others, each newest first. " +
          `Of all matches, ${original.total} are marked as that; for labels without name data the FDA's data does not say.`
        : other.total === 0
          ? "The FDA's data marks all of them as an original packager's. Newest first."
          : original.total === 0
            ? "The FDA's data marks none of these as an original packager's; for labels without name data it does not say. Newest first."
            : `Those the FDA's data marks as an original packager's (${original.total}) come first, newest first. The rest (${other.total}), also newest ` +
              "first, are not marked as that; for labels without name data the FDA's data does not say.",
    );
  }
  const longer = labels.filter((l) => l.ingredients_with_longer_name && l.ingredients_with_longer_name.length > 0).length;
  if (longer > 0) {
    parts.push(
      `${longer} of the ${labels.length} shown ${longer === 1 ? "names" : "name"} a drug with more words than the generic name you gave, which can be another drug; see ingredients_with_longer_name.`,
    );
  }
  const wider = labels.filter((l) => l.ingredients_not_named && l.ingredients_not_named.length > 0).length;
  if (wider > 0) {
    parts.push(`${wider} of the ${labels.length} shown ${wider === 1 ? "has" : "have"} active ingredients that the generic name you gave does not cover; see ingredients_not_named.`);
  }
  const otherBrand = labels.filter((l) => l.brand_name_match === "longer" || l.brand_name_match === "parts").length;
  if (otherBrand > 0) {
    parts.push(`${otherBrand} of the ${labels.length} shown ${otherBrand === 1 ? "has" : "have"} a brand name that is not exactly the one you gave; see brand_name_match.`);
  }
  if (labels.some((l) => l.found_by === "label_text")) {
    parts.push("At least one label was found only by words in its own text, so it can be another drug that mentions them; see its notes.");
  }
  if ((q.brand_name || q.generic_name) && labels.every((l) => l.found_by === "label_text")) {
    parts.push("Names are matched as written, and US names differ from others: paracetamol is acetaminophen on a US label. Try the other kind of name, or the NDC. Write a combination with \"and\" between its ingredients.");
  }

  return {
    output: {
      query: { brand_name: q.brand_name, brand_name_parts: q.brand_parts, generic_name: q.generic_name, generic_name_parts: q.generic_parts, ndc_searched: q.ndc ? [...q.ndc.packages, ...q.ndc.products] : [] },
      result: total > 0 ? "found" : "not_found",
      summary: parts.join(" "),
      not_medical_advice: NOT_MEDICAL_ADVICE,
      labels_total: total,
      labels_from_original_packager: original.total,
      labels_returned: labels.length,
      labels,
      data_as_of: original.lastUpdated ?? other.lastUpdated,
      attribution: ATTRIBUTION,
    },
    provenance: {
      source: "openFDA drug labels (U.S. Food and Drug Administration)",
      fetched_at: new Date().toISOString(),
    },
  };
});
