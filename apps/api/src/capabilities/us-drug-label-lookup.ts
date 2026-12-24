import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { readBoundedInt } from "../lib/capability-input.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";
import { cleanPhrase, spellings } from "./lib/openfda-phrase.js";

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
 *   1. labels of the original packager that carry the name or NDC;
 *   2. repackagers' labels that carry it, and labels without the block whose
 *      own text has the words. The product text also lists inactive
 *      ingredients, so those rows say how they were found.
 *
 * Failure rule (lib/upstream-result.ts): openFDA answers "no matches" with
 * HTTP 404 and code NOT_FOUND, which is an answer. Both requests must answer
 * or the call throws UpstreamUnavailableError, unbilled. The keyless allowance
 * (240 a minute, 1,000 a day per IP address) is shared with the other openFDA
 * tools; a used up allowance answers 429 and is unbilled too.
 */

const LABELS = "https://api.fda.gov/drug/label.json";
const SOURCE = "openFDA drug labels";
const TIMEOUT_MS = 10_000;
/** One label can be over 300 KB, and openFDA cannot leave sections out. */
const MAX_REPLY_BYTES = 16 * 1024 * 1024;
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

const NDC_HELP =
  "'ndc' must be a US National Drug Code with its hyphens, such as 0003-0894 or 0003-0894-21, or the 10 or 11 digits of a full code.";

/**
 * The FDA writes a code as 4-4-2, 5-3-2 or 5-4-1 digits. Billing systems write
 * 5-4-2, with a zero put in front of the short part, and barcodes leave the
 * hyphens out. Every reading that fits is searched: none is guessed.
 */
export function ndcForms(raw: unknown): NdcForms {
  const text = (typeof raw === "string" ? raw : "").trim().toUpperCase().replace(/^NDC[\s:#]*/, "").replace(/\s*[-\u2010-\u2015]\s*/g, "-");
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
  generic_name: string | null;
  ndc: NdcForms | null;
}

function present(v: unknown): boolean {
  return v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");
}

export function readQuery(input: CapabilityInput): LabelQuery {
  const q: LabelQuery = {
    brand_name: present(input.brand_name) ? cleanPhrase(input.brand_name, "brand_name") : null,
    generic_name: present(input.generic_name) ? cleanPhrase(input.generic_name, "generic_name") : null,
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

/** FDA records write "Childrens Tylenol" and "Dr Scholls", but also "Dr. Reddy's". */
function written(name: string): string[] {
  return [...new Set([name, name.replace(/'/g, "")].flatMap(spellings))];
}

export function searches(q: LabelQuery): { original: string; other: string } {
  const named = [
    q.brand_name && anyOf(["openfda.brand_name"], written(q.brand_name)),
    q.generic_name && anyOf(["openfda.generic_name", "openfda.substance_name"], written(q.generic_name)),
    q.ndc &&
      `(${[
        anyOf(["openfda.product_ndc.exact"], q.ndc.products),
        ...(q.ndc.packages.length > 0 ? [anyOf(["openfda.package_ndc.exact"], q.ndc.packages)] : []),
      ].join(" OR ")})`,
  ].filter(Boolean).join(" AND ");
  const inText = [
    q.brand_name && anyOf(["spl_product_data_elements"], written(q.brand_name)),
    q.generic_name && anyOf(["spl_product_data_elements"], written(q.generic_name)),
    q.ndc && anyOf(["package_label_principal_display_panel", "how_supplied", "how_supplied_table"], q.ndc.products),
  ].filter(Boolean).join(" AND ");
  return {
    original: `${named} AND openfda.is_original_packager:true`,
    other: `(${named} AND _missing_:openfda.is_original_packager) OR (_missing_:openfda.brand_name AND ${inText})`,
  };
}

// ─── Source ──────────────────────────────────────────────────────────────────

interface OpenFdaResult {
  total: number;
  rows: Row[];
  lastUpdated: string | null;
}

async function openFda(search: string, limit: number): Promise<OpenFdaResult> {
  const params = [`search=${encodeURIComponent(search)}`, `sort=${encodeURIComponent("effective_time:desc")}`, `limit=${limit}`].join("&");
  let res: Response;
  try {
    // The caller's values only reach quoted phrases in the search expression.
    // unguarded-fetch-ok: fixed api.fda.gov host
    res = await fetch(`${LABELS}?${params}`, {
      headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw fetchUnavailable(SOURCE, err);
  }
  if (res.status === 429) {
    throw new UpstreamUnavailableError(
      SOURCE,
      "HTTP 429: the shared keyless allowance (240 requests a minute, 1,000 a day) is used up; retry later.",
      { code: "HTTP 429", retryable: true },
    );
  }
  if (!res.ok && res.status !== 404) throw httpUnavailable(SOURCE, res.status);

  let body: Row;
  try {
    body = await readJsonWithLimit<Row>(res, MAX_REPLY_BYTES);
  } catch (err) {
    // A 404 page that is not openFDA's JSON is a missing endpoint, not "none".
    if (res.status === 404) throw httpUnavailable(SOURCE, 404);
    throw fetchUnavailable(SOURCE, err);
  }
  if (res.status === 404) {
    if (obj(body?.error).code === "NOT_FOUND") return { total: 0, rows: [], lastUpdated: null };
    throw httpUnavailable(SOURCE, 404);
  }
  const meta = obj(body?.meta);
  const total = obj(meta.results).total;
  if (!Array.isArray(body?.results) || typeof total !== "number") {
    throw new UpstreamUnavailableError(SOURCE, "the reply was not a list of records.", { code: "unparseable", retryable: false });
  }
  return { total, rows: body.results.map(obj), lastUpdated: str(meta.last_updated) };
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
/** Not a section of the label: identifiers, the block openFDA adds, and the product text. */
const NOT_SECTIONS = new Set(["set_id", "id", "version", "effective_time", "openfda", "spl_product_data_elements"]);

function labelDate(v: unknown): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(str(v) ?? "");
  return m ? `${m[1]}-${m[2]}-${m[3]}` : str(v);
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
    // An over-the-counter label has its interactions under "Ask a doctor or pharmacist before use if you are".
    interactions: section(r, strings(r.drug_interactions).length > 0 ? ["drug_interactions"] : ["ask_doctor_or_pharmacist"], max),
  };
  const used = new Set([...Object.values(sections).flatMap((s) => s?.from ?? []), ...WARNING_SECTIONS]);
  const others = Object.keys(r).filter((k) => !NOT_SECTIONS.has(k) && !k.endsWith("_table") && !used.has(k));

  const notes: string[] = [];
  if (!identified) {
    notes.push(
      "Found by words in the label's own text: the FDA attaches no name, manufacturer, route or NDC data to this record. " +
        (q.brand_name || q.generic_name
          ? "product_text lists the product and all its ingredients, inactive ones included, so check that this is the drug you meant."
          : "The code may be cited in the text for another product, so check that this is the drug you meant."),
    );
  }
  if (identified && q.ndc && q.ndc.packages.length > 0 && !q.ndc.packages.some((p) => ndcs.includes(p))) {
    notes.push(`This label lists the product but not the package code you gave.`);
  }
  if (!sections.interactions && others.includes("precautions")) {
    notes.push("This label has no interactions section of its own. Its Precautions section, which is not returned here, may cover them.");
  }
  if (!sections.warnings && others.includes("precautions")) {
    notes.push("This label has no warnings section of its own. Its Precautions section, which is not returned here, may cover them.");
  }

  const text = strings(r.spl_product_data_elements).join(" ");
  return {
    set_id: str(r.set_id),
    label_version: str(r.version),
    label_date: labelDate(r.effective_time),
    found_by: identified ? "fda_name_data" : "label_text",
    brand_names: strings(fda.brand_name),
    generic_names: strings(fda.generic_name),
    active_ingredients: strings(fda.substance_name),
    active_ingredient_text: section(r, ["active_ingredient"], max)?.text ?? null,
    product_text: identified ? null : shorten(text, PRODUCT_TEXT_CHARACTERS) || null,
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
  // Both must answer: half an answer would read as "no other label" for the rest.
  const [original, other] = await Promise.all([openFda(search.original, limit), openFda(search.other, limit)]);
  const total = original.total + other.total;
  const labels = [...original.rows, ...other.rows].slice(0, limit).map((r) => mapLabel(r, q, max));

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
      other.total === 0
        ? "All are from an original packager, newest first."
        : original.total === 0
          ? "None is from an original packager: they are repackagers' labels, or labels the FDA attaches no name data to, newest first."
          : `Those from an original packager (${original.total}) come first, newest first. The rest (${other.total}), also newest first, are ` +
            "repackagers' labels, or labels the FDA attaches no name data to.",
    );
  }
  if (labels.some((l) => l.found_by === "label_text")) {
    parts.push("At least one label was found only by words in its own text, so it can be another drug that mentions them; see its notes.");
  }
  if ((q.brand_name || q.generic_name) && labels.every((l) => l.found_by === "label_text")) {
    parts.push("Names are matched as written, and US names differ from others: paracetamol is acetaminophen on a US label. Try the other kind of name, or the NDC.");
  }

  return {
    output: {
      query: { brand_name: q.brand_name, generic_name: q.generic_name, ndc_searched: q.ndc ? [...q.ndc.packages, ...q.ndc.products] : [] },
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
