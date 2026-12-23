import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { readBoundedInt } from "../lib/capability-input.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";

/**
 * us-vehicle-recall-search — NHTSA safety recalls for a make and model, or one
 * recall campaign, from the "Recalls Data" dataset on data.transportation.gov.
 *
 * Data rule DEC-20261023-A, preferred lane: an official open dataset whose
 * licence field says "Public Domain U.S. Government", read per call through
 * the keyless Socrata (SODA 2) API with attribution. NHTSA's own API at
 * api.nhtsa.gov is deliberately not used: its reuse terms were not found.
 *
 * The dataset has no make, model or model-year column. The recall text names
 * them ("certain 2020–2022 Escape and 2021-2024 Bronco Sport vehicles"), so
 * this tool matches the text and says how sure the match is:
 *   - model_year_match "stated": the text gives years for this model, and the
 *     requested year is one of them.
 *   - model_year_match "unclear": the text names the model but gives no years
 *     that can be tied to it. Kept, never dropped.
 *   - Recalls that tie only other years to the model are left out and counted.
 * Measured on the dataset on 2026-12-23: from 2009 about nine in ten vehicle
 * recall texts state a year, nearly all from 2013; before 2008 few do, and
 * many name no model at all. So an empty result is "no recall text names this
 * model", never "no recalls".
 *
 * Makes are written several ways ("Harley-Davidson", "Harley Davidson"), so a
 * make is compared with its separators removed, then checked as a whole word.
 * A make that no recall names is reported as such, not as "no recalls".
 *
 * Failure rule (lib/upstream-result.ts): a source that does not answer is
 * never read as "no recalls". It throws UpstreamUnavailableError, unbilled.
 */

const DATASET_URL = "https://data.transportation.gov/resource/6axg-epim.json";
const LABEL = "NHTSA Recalls Data (data.transportation.gov)";
const TIMEOUT_MS = 12_000;

/** The most rows one search reads. `truncated` says when it, or `limit`, left matches out. */
export const MAX_ROWS = 1000;
/** Rows read to see whether a make is in the dataset at all. */
const MAKE_CHECK_ROWS = 200;
/** One recall number has at most 27 parts in the dataset (2026-12-23). */
export const MAX_CAMPAIGN_ROWS = 200;

export const ATTRIBUTION =
  "Source: U.S. Department of Transportation, National Highway Traffic Safety Administration (NHTSA), " +
  "Recalls Data, via data.transportation.gov. Strale is not affiliated with or endorsed by NHTSA.";

export const COVERAGE_NOTE =
  "A recall covers a group of vehicles, often only some of a model year. This does not show whether one specific " +
  "car is affected or already repaired. For that, check its VIN with NHTSA (nhtsa.gov/recalls) or a dealer.";

const FIELDS = [
  "report_received_date",
  "nhtsa_id",
  "recall_link",
  "manufacturer",
  "subject",
  "component",
  "mfr_campaign_number",
  "recall_type",
  "potentially_affected",
  "defect_summary",
  "consequence_summary",
  "corrective_action",
  "fire_risk_when_parked",
  "do_not_drive",
  "completion_rate",
] as const;

type Row = Record<string, unknown>;

// ─── Input ───────────────────────────────────────────────────────────────────

export type RecallQuery =
  | { kind: "campaign"; campaign: string }
  | { kind: "vehicle"; make: string; model: string; year: number | null; limit: number };

function present(v: unknown): boolean {
  return v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");
}

/**
 * "26V782", "26v-782" → "26V782"; "NHTSA 26V782000" → "26V782000". The short
 * form is kept short: some recalls are filed in parts, and 99V333 exists only
 * as 99V333001 and 99V333002. In 2021 NHTSA also used a letter in place of the
 * sixth digit (21V00A000).
 */
export function normalizeCampaign(raw: unknown): string {
  const text = typeof raw === "string" ? raw : "";
  const cleaned = text.trim().toUpperCase().replace(/^NHTSA/, "").replace(/[\s\-#:.]/g, "");
  if (!/^\d{2}[VETCI]\d{2}[0-9A-Z](?:\d{3})?$/.test(cleaned)) {
    throw new Error("'campaign_number' must be an NHTSA recall number, such as 26V782 or 26V782000.");
  }
  return cleaned;
}

/** Upper-cased, with everything but letters, digits and separators removed. */
function cleanName(raw: unknown, field: string): string {
  const text = typeof raw === "string" || typeof raw === "number" ? String(raw) : "";
  const cleaned = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9.\- ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const letters = cleaned.replace(/[^A-Z0-9]/g, "");
  if (letters.length < 2) {
    throw new Error(`'${field}' must have at least 2 letters or digits${field === "model" ? " (write Mazda3 or 3 Series, not 3)" : ""}.`);
  }
  if (cleaned.length > 60) throw new Error(`'${field}' must be at most 60 characters.`);
  return cleaned;
}

export function readQuery(input: CapabilityInput): RecallQuery {
  const vehicleGiven = present(input.make) || present(input.model);
  if (present(input.campaign_number)) {
    if (vehicleGiven || present(input.model_year)) {
      throw new Error("Give 'campaign_number' on its own, or 'make' and 'model' (with 'model_year'), not both.");
    }
    return { kind: "campaign", campaign: normalizeCampaign(input.campaign_number) };
  }
  if (!present(input.make) || !present(input.model)) {
    throw new Error("Provide 'make' and 'model' (e.g. Ford, Escape), with 'model_year' if known, or a 'campaign_number' (e.g. 26V782).");
  }
  let year: number | null = null;
  if (present(input.model_year)) {
    // Refused, never clamped: a clamped year would answer about another car.
    const newest = new Date().getUTCFullYear() + 2;
    const text = String(input.model_year).trim();
    year = Number(text);
    if (!/^\d{4}$/.test(text) || year < 1950 || year > newest) {
      throw new Error(`'model_year' must be a four-digit year from 1950 to ${newest}.`);
    }
  }
  return {
    kind: "vehicle",
    make: cleanName(input.make, "make"),
    model: cleanName(input.model, "model"),
    year,
    limit: readBoundedInt(input.limit, "limit", { min: 1, max: 100, fallback: 25 }),
  };
}

// ─── Name matching ───────────────────────────────────────────────────────────

/** One word in the dataset, so "Chrysler" as a whole word misses it. The second is its own misspelling. */
const DAIMLER_CHRYSLER = ["DAIMLERCHRYSLER", "DAILMERCHRYSLER"];

/**
 * Other names a recall may use for a make: a short form, or the company that
 * files its recalls. "General Motors is recalling certain 2014 Malibu
 * vehicles" need not say Chevrolet, and the model must match as well.
 */
const MAKE_NAMES: Record<string, string[]> = {
  CHEVY: ["CHEVROLET", "GENERAL MOTORS"],
  CHEVROLET: ["CHEVY", "GENERAL MOTORS"],
  GMC: ["GENERAL MOTORS"],
  BUICK: ["GENERAL MOTORS"],
  CADILLAC: ["GENERAL MOTORS"],
  PONTIAC: ["GENERAL MOTORS"],
  SATURN: ["GENERAL MOTORS"],
  OLDSMOBILE: ["GENERAL MOTORS"],
  DODGE: ["CHRYSLER", ...DAIMLER_CHRYSLER, "FCA US"],
  JEEP: ["CHRYSLER", ...DAIMLER_CHRYSLER, "FCA US"],
  RAM: ["CHRYSLER", ...DAIMLER_CHRYSLER, "FCA US"],
  CHRYSLER: [...DAIMLER_CHRYSLER, "FCA US"],
  LINCOLN: ["FORD"],
  MERCURY: ["FORD"],
  LEXUS: ["TOYOTA"],
  SCION: ["TOYOTA"],
  ACURA: ["HONDA"],
  INFINITI: ["NISSAN"],
  GENESIS: ["HYUNDAI"],
  VW: ["VOLKSWAGEN"],
  VOLKSWAGEN: ["VW"],
  AUDI: ["VOLKSWAGEN"],
  MINI: ["BMW"],
};

export function makeNames(make: string): string[] {
  return [...new Set([make, ...(MAKE_NAMES[squash(make)] ?? [])])];
}

/** The characters a make's name can be written with, or without. */
const SEPARATORS = ["-", " ", ".", "&", "/", "'"];

/** "HARLEY-DAVIDSON", "HARLEY DAVIDSON" and "HARLEYDAVIDSON" → "HARLEYDAVIDSON". */
function squash(name: string): string {
  return name.replace(/[^A-Z0-9]/g, "");
}

/** Is this name in the text as a whole word, whichever separators either is written with? */
export function namesMake(text: string, name: string): boolean {
  const body = squash(name).split("").join("[-\\s.&/']*");
  // Real texts also run a year into the name and use a plural: "2011Cadillac", "Jeeps".
  return new RegExp(`(?<![A-Z])${body}S?(?![A-Z0-9])`).test(text.toUpperCase());
}

/** A name as its runs of letters and digits: "F-150" → ["F", "150"]. */
function chunks(name: string): string[] {
  return name.match(/[A-Z]+|\d+/g) ?? [];
}

/**
 * The spellings to ask the dataset for. Makers write F-150, F150 and F 150,
 * and CR-V for what a caller types as CRV.
 */
export function modelSpellings(model: string): string[] {
  const parts = chunks(model);
  if (parts.length === 1) {
    const word = parts[0];
    // A bare two- or three-letter model (CRV, HRV, CHR) may carry a hyphen.
    if (/^[A-Z]{2,3}$/.test(word)) {
      return [word, ...Array.from({ length: word.length - 1 }, (_, i) => `${word.slice(0, i + 1)}-${word.slice(i + 1)}`)];
    }
    return [word];
  }
  // Two joins cover real model names; a longer name keeps its first two free.
  let out = [parts[0]];
  parts.slice(1).forEach((part, i) => {
    const seps = i < 2 ? ["", "-", " "] : [" "];
    out = out.flatMap((head) => seps.map((s) => `${head}${s}${part}`));
  });
  if (model.includes(".")) out.push(model);
  return [...new Set(out)];
}

/** Matches the model as a whole word, whatever joins its parts. */
export function modelPattern(model: string): RegExp {
  const parts = chunks(model);
  const single = parts.length === 1 && /^[A-Z]{2,3}$/.test(parts[0]);
  const body = single ? parts[0].split("").join("-?") : parts.join("[-\\s.]*");
  return new RegExp(`(?<![A-Z0-9])${body}(?![A-Z0-9])`, "g");
}

/** A SoQL string literal. Callers pass cleaned names; quotes are doubled regardless. */
function lit(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** A column in capitals with the separators removed, to compare with a squashed name. */
function squashedColumn(column: string): string {
  return SEPARATORS.reduce((expr, sep) => `replace(${expr},${lit(sep)},'')`, `upper(${column})`);
}

/** Candidates only: "RAM" is also inside "PROGRAM", so namesMake() checks each row read. */
export function makeWhere(names: string[]): string {
  return names
    .flatMap((n) => ["manufacturer", "defect_summary"].map((c) => `${squashedColumn(c)} like ${lit(`%${squash(n)}%`)}`))
    .join(" or ");
}

export function vehicleWhere(make: string, model: string): string {
  const models = modelSpellings(model).map((m) => `upper(defect_summary) like ${lit(`%${m}%`)}`);
  return `(${makeWhere(makeNames(make))}) and (${models.join(" or ")})`;
}

// ─── Model years in the recall text ──────────────────────────────────────────

const MONTH = "(?:JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER|JAN|FEB|MAR|APR|JUN|JUL|AUG|SEPT|SEP|OCT|NOV|DEC)";
/** Build dates ("October 22, 1999", "July 2005", "10/22/1999") are not model years. */
const BUILD_DATE = new RegExp(`\\b${MONTH}\\.?\\s+(?:\\d{1,2}(?:ST|ND|RD|TH)?\\s*,?\\s*)?(?:19|20)\\d{2}\\b|\\b\\d{1,2}/\\d{1,2}/\\d{2,4}\\b`, "g");
const YEAR = "(?:19[5-9]\\d|20[0-4]\\d)";
const YEAR_SPAN = `${YEAR}(?:\\s*(?:-|THROUGH|THRU|TO)\\s*${YEAR})?(?![\\d-]*[A-Z0-9])`;
/** Spans with only list words between them are one list: "2015, 2017-2018 and 2020". */
const YEAR_LIST = new RegExp(`(?<![A-Z0-9])${YEAR_SPAN}(?:(?:\\s*,\\s*AND\\s+|\\s*[,&/]\\s*|\\s+AND\\s+)(?:MY\\s*)?${YEAR_SPAN})*`, "g");

function listCovers(list: string, year: number): boolean {
  for (const m of list.matchAll(new RegExp(`(${YEAR})(?:\\s*(?:-|THROUGH|THRU|TO)\\s*(${YEAR}))?`, "g"))) {
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (year >= from && year <= to) return true;
  }
  return false;
}

export type YearMatch = "stated" | "unclear" | "other_years";

/**
 * Upper-case a recall text and split it into sentences. A full stop inside a
 * number ("2.0L") or a model name ("ID.4") is not an end.
 */
function sentences(text: string): string[] {
  return text
    .toUpperCase()
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(BUILD_DATE, " ")
    .split(/\.\s+/);
}

/** Does the text name this model at all, as a whole word? */
export function namesModel(text: string, model: string): boolean {
  const re = modelPattern(model);
  return sentences(text).some((s) => s.search(re) !== -1);
}

/**
 * Does the text tie the requested model year to this model? The years that
 * apply to a model are the last ones written before it in the same sentence.
 * A sentence that names the model with no years before it decides nothing.
 */
export function yearMatch(text: string, model: string, year: number): YearMatch {
  let sawOtherYears = false;
  let undecided = false;
  for (const sentence of sentences(text)) {
    const lists = [...sentence.matchAll(YEAR_LIST)].map((m) => ({ end: m.index + m[0].length, text: m[0] }));
    for (const named of sentence.matchAll(modelPattern(model))) {
      const before = lists.filter((l) => l.end <= named.index).at(-1);
      if (before) {
        if (listCovers(before.text, year)) return "stated";
        sawOtherYears = true;
      } else if (lists.length > 0) {
        // Years follow the model ("Escape vehicles, model years 2001-2004"),
        // but may belong to the next vehicle named. Do not guess.
        undecided = true;
      }
    }
  }
  return sawOtherYears && !undecided ? "other_years" : "unclear";
}

// ─── Source ──────────────────────────────────────────────────────────────────

/** Encode SoQL parameters with %20 for spaces (URLSearchParams would write +). */
function encodeParams(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
}

async function soda(params: Record<string, string>): Promise<{ rows: Row[]; lastModified: string | null }> {
  let res: Response;
  try {
    // The caller's values only reach quoted SoQL literals, cleaned above.
    // unguarded-fetch-ok: fixed data.transportation.gov host
    res = await fetch(`${DATASET_URL}?${encodeParams(params)}`, {
      headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw fetchUnavailable(LABEL, err);
  }
  if (res.status === 429) {
    throw new UpstreamUnavailableError(LABEL, "HTTP 429: the keyless shared request pool is throttling; retry shortly.", {
      code: "HTTP 429",
      retryable: true,
    });
  }
  if (!res.ok) throw httpUnavailable(LABEL, res.status);
  let body: unknown;
  try {
    body = await readJsonWithLimit<unknown>(res);
  } catch (err) {
    throw fetchUnavailable(LABEL, err);
  }
  if (!Array.isArray(body)) {
    throw new UpstreamUnavailableError(LABEL, "the reply was not a list of records.", { code: "unparseable", retryable: false });
  }
  const modified = Date.parse(res.headers.get("last-modified") ?? "");
  return {
    rows: body.filter((r): r is Row => typeof r === "object" && r !== null && !Array.isArray(r)),
    lastModified: Number.isNaN(modified) ? null : new Date(modified).toISOString(),
  };
}

// ─── Mapping ─────────────────────────────────────────────────────────────────

function str(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

function num(v: unknown): number | null {
  const s = str(v);
  const n = s === null ? NaN : Number(s);
  return Number.isFinite(n) ? n : null;
}

function yesNo(v: unknown): boolean | null {
  const s = str(v)?.toUpperCase();
  return s === "YES" ? true : s === "NO" ? false : null;
}

function mapRecall(r: Row, match: "stated" | "unclear" | null) {
  const link = r.recall_link as { url?: unknown } | null | undefined;
  return {
    campaign_number: str(r.nhtsa_id),
    report_received_date: str(r.report_received_date)?.slice(0, 10) ?? null,
    manufacturer: str(r.manufacturer),
    recall_type: str(r.recall_type),
    subject: str(r.subject),
    component: str(r.component),
    model_year_match: match,
    defect_summary: str(r.defect_summary),
    consequence_summary: str(r.consequence_summary),
    corrective_action: str(r.corrective_action),
    do_not_drive: yesNo(r.do_not_drive),
    fire_risk_when_parked: yesNo(r.fire_risk_when_parked),
    potentially_affected: num(r.potentially_affected),
    completion_rate: num(r.completion_rate),
    // Older rows hold "NR (Not Reported)" here.
    manufacturer_campaign_number: /^NR\b/i.test(str(r.mfr_campaign_number) ?? "") ? null : str(r.mfr_campaign_number),
    nhtsa_url: str(link?.url),
  };
}

function rowNamesMake(r: Row, names: string[]): boolean {
  return names.some((n) => namesMake(str(r.manufacturer) ?? "", n) || namesMake(str(r.defect_summary) ?? "", n));
}

/** False only when the whole candidate list was read and no recall names the make. */
async function makeMayBeInDataset(make: string): Promise<boolean> {
  const { rows } = await soda({
    $where: makeWhere([make]),
    $select: "manufacturer,defect_summary",
    $limit: String(MAKE_CHECK_ROWS),
  });
  return rows.length >= MAKE_CHECK_ROWS || rows.some((r) => rowNamesMake(r, [make]));
}

const plural = (n: number) => `${n} recall${n === 1 ? "" : "s"}`;

registerCapability("us-vehicle-recall-search", async (input: CapabilityInput) => {
  const q = readQuery(input);
  const fixed = { coverage_note: COVERAGE_NOTE, attribution: ATTRIBUTION };
  const provenance = () => ({
    source: "NHTSA Recalls Data (dataset 6axg-epim, data.transportation.gov)",
    fetched_at: new Date().toISOString(),
  });

  if (q.kind === "campaign") {
    // By prefix, so that a recall filed in parts is found under its short number.
    const prefix = q.campaign.slice(0, 6);
    const reply = await soda({
      $where: `starts_with(nhtsa_id,${lit(prefix)})`,
      $select: FIELDS.join(","),
      $order: "nhtsa_id",
      $limit: String(MAX_CAMPAIGN_ROWS),
    });
    const lastModified = reply.lastModified;
    const exact = reply.rows.filter((r) => str(r.nhtsa_id) === q.campaign);
    // "99V333000" is how a whole recall is usually written, so it gets the parts too when there is no such row.
    const whole = q.campaign === prefix || (exact.length === 0 && q.campaign === `${prefix}000`);
    const rows = whole ? reply.rows : exact;
    const numbers = reply.rows.map((r) => str(r.nhtsa_id)).join(", ");
    let summary: string;
    if (rows.length === 1) summary = `NHTSA recall ${str(rows[0].nhtsa_id)} is in the dataset.`;
    else if (rows.length > 1) summary = `NHTSA recall ${prefix} is in the dataset in ${rows.length} parts: ${numbers}.`;
    else summary = `The dataset has no recall numbered ${q.campaign}.`;
    if (reply.rows.length > rows.length) {
      summary += ` ${rows.length > 0 ? "All recalls" : "It does have recalls"} that start with ${prefix}: ${numbers}.`;
    }
    const truncated = reply.rows.length >= MAX_CAMPAIGN_ROWS;
    return {
      output: {
        query: { campaign_number: q.campaign, make: null, model: null, model_year: null },
        result: rows.length > 0 ? "found" : "not_found",
        summary,
        total_matches: rows.length,
        stated_year_matches: null,
        unclear_year_matches: null,
        excluded_other_years: null,
        returned: rows.length,
        truncated,
        recalls: rows.map((r) => mapRecall(r, null)),
        data_as_of: lastModified,
        ...fixed,
      },
      provenance: provenance(),
    };
  }

  const { rows, lastModified } = await soda({
    $where: vehicleWhere(q.make, q.model),
    $select: FIELDS.join(","),
    $order: "report_received_date DESC",
    $limit: String(MAX_ROWS),
  });
  const capped = rows.length >= MAX_ROWS;
  const makes = makeNames(q.make);
  const named = rows.filter((r) => rowNamesMake(r, makes) && namesModel(str(r.defect_summary) ?? "", q.model));
  // Nothing named: say whether it is the model or the make that is missing.
  const makeMissing = named.length === 0 && !capped && !(await makeMayBeInDataset(q.make));
  const year = q.year;
  const judged = named.map((row) => ({
    row,
    match: year === null ? null : yearMatch(str(row.defect_summary) ?? "", q.model, year),
  }));
  const excluded = judged.filter((j) => j.match === "other_years").length;
  const stated = judged.filter((j) => j.match === "stated");
  const unclear = judged.filter((j) => j.match === "unclear");
  const kept = year === null ? judged : [...stated, ...unclear];
  const vehicle = `${q.make} ${q.model}`;

  let result: "found" | "possible_matches_only" | "not_found" | "make_not_in_dataset";
  let summary: string;
  if (makeMissing) {
    result = "make_not_in_dataset";
    summary = `No recall in the dataset names the make ${q.make}, so this does not say whether ${vehicle} was recalled. Check the spelling, or try the company that files its recalls.`;
  } else if (named.length === 0) {
    result = "not_found";
    summary = `No recall text in the dataset names ${vehicle}.`;
  } else if (year === null) {
    result = "found";
    summary = `${plural(kept.length)} name${kept.length === 1 ? "s" : ""} ${vehicle}, for any model year.`;
  } else {
    result = stated.length > 0 ? "found" : unclear.length > 0 ? "possible_matches_only" : "not_found";
    summary = `${plural(stated.length)} state${stated.length === 1 ? "s" : ""} model year ${year} for ${vehicle}.`;
    if (unclear.length > 0) summary += ` Another ${plural(unclear.length)} name${unclear.length === 1 ? "s" : ""} the model without a clear model year; read the text.`;
    if (excluded > 0) summary += ` ${plural(excluded)} for other model years left out.`;
  }
  if (result === "not_found") {
    summary += " This is not proof that there are no recalls: recall texts from before about 2008 often name no model or year.";
  }
  if (kept.length > q.limit) summary += ` The list holds only the first ${q.limit}; raise limit for more.`;
  if (capped) summary += ` Only the newest ${MAX_ROWS} candidate recalls were read; use a more specific model name.`;

  const recalls = kept
    .slice(0, q.limit)
    .map((j) => mapRecall(j.row, j.match === "stated" || j.match === "unclear" ? j.match : null));
  return {
    output: {
      query: { campaign_number: null, make: q.make, model: q.model, model_year: year },
      result,
      summary,
      total_matches: kept.length,
      stated_year_matches: year === null ? null : stated.length,
      unclear_year_matches: year === null ? null : unclear.length,
      excluded_other_years: year === null ? null : excluded,
      returned: recalls.length,
      truncated: capped || kept.length > q.limit,
      recalls,
      data_as_of: lastModified,
      ...fixed,
    },
    provenance: provenance(),
  };
});
