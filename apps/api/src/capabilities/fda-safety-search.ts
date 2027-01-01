import { registerCapability, type CapabilityInput } from "./index.js";
import { ResourceLimitError, readJsonWithLimit } from "../lib/resource-limits.js";
import { readBoundedInt } from "../lib/capability-input.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";
import { resolveCountryAlpha2 } from "./lib/iso-3166.js";
import { cleanPhrase, companyPhrases, endsInLegalForm, onlyLegalForm, shorterName, spellings, straight, tellsAFirm } from "./lib/openfda-phrase.js";
import { US_STATES } from "./lib/us-states.js";

// openFDA enforcement (recall) reports — free, keyless. Covers the three
// product domains the FDA regulates; CPSC consumer goods are a different
// authority and are served by us-product-recall-search.
// Verified live 2026-09-05 (drug/device/food enforcement all answered; a
// no-match query returns HTTP 404 NOT_FOUND, which is a result, not a fault).
//
// The one `query` can be a product, an ingredient, a reason or a firm, and
// openFDA matches exact phrases: "Radiometer A/S" finds 0 device recalls and
// "Radiometer" 51 (2026-12-24). So the words are searched as given in all three
// text fields, and a firm's name is also searched without its legal form in the
// firm field: "apple" is in 451 food descriptions, which are not the recalls of
// Apple Inc. Only a name of several words before a form such as Inc. goes to all
// three ("DePuy Synthes" is in 70 device reports, never as the firm).
const API = "https://api.fda.gov";
const SOURCE = "openFDA enforcement reports";
/**
 * Largest reply to read. A record can carry megabytes of serial numbers in a field that is not returned here: the 50
 * newest Abbott device reports are 8.4 MB, one of them 5.2 MB (2026-12-24), above the platform's usual 4 MiB.
 */
const MAX_REPLY_BYTES = 16 * 1024 * 1024;
const USER_AGENT = "Strale/1.0 (support@strale.io)";
/** A higher `limit` is lowered to this, as in our other searches; the summary says so when there are more. */
const MAX_RETURNED = 50;

// F-0-006 Bucket D: the caller's search terms are embedded in the query string
// of a hardcoded third-party API (api.fda.gov). The one caller-controlled path
// segment is `domain`, refused unless it is drug, device or food, so the
// connection target is never user-controlled — no SSRF surface, so validateUrl
// is not required.

const DOMAINS = new Set(["drug", "device", "food"]);
const CLASSIFICATIONS = new Map<string, string>([
  ["1", "Class I"], ["i", "Class I"], ["class i", "Class I"],
  ["2", "Class II"], ["ii", "Class II"], ["class ii", "Class II"],
  ["3", "Class III"], ["iii", "Class III"], ["class iii", "Class III"],
]);

interface Enforcement {
  recall_number?: string;
  status?: string;
  classification?: string;
  product_description?: string;
  reason_for_recall?: string;
  recalling_firm?: string;
  recall_initiation_date?: string;
  report_date?: string;
  distribution_pattern?: string;
  voluntary_mandated?: string;
  product_quantity?: string;
  city?: string;
  state?: string;
  country?: string;
  code_info?: string;
}
interface FdaResponse {
  meta?: { results?: { total?: number; skip?: number; limit?: number } };
  results?: Enforcement[];
  error?: { code?: string; message?: string };
}

/** openFDA dates are bare YYYYMMDD strings. */
export function formatFdaDate(v?: string): string | null {
  if (!v || !/^\d{8}$/.test(v)) return null;
  return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
}

/**
 * The words as openFDA can take them. It answers ! # $ ; ? ^ | ~ and any symbol outside ASCII with HTTP 400, inside a
 * phrase too (measured 2026-12-24), and quotes and backslashes would end the phrase. The other punctuation stays:
 * "10,000" is one word in its index and "10 000" two. Only the semicolon is kept for a moment: a firm's name can end there.
 */
const readable = (raw: string) =>
  straight(raw).replace(/[\u2010-\u2015]/g, "-").replace(/["\\~?!#$|^]|[^\p{L}\p{N} -~]/gu, " ").replace(/\s+/g, " ").replace(/^[\s;]+|[\s;]+$/g, "");
const searchText = (text: string) => text.replace(/;/g, " ").replace(/\s+/g, " ").trim();

/** "Kalman Health & Wellness, Inc. dba Essential Wellness Pharmacy" names one firm twice. */
const ALSO_KNOWN_AS = /[\s,;(]+(?:d\.?\s?[/.]?b\.?\s?[/.]?a\.?|doing business as|t\/a|trading as|[fa]\.?\/?k\.?\/?a\.?|formerly(?: known as)?)[\s:]+/i;

/**
 * Who owns the firm: "DePuy Synthes, a division of Johnson & Johnson". Only
 * behind a comma or bracket: in "Diagnostics Division of Abbott Laboratories"
 * the owner is the telling part. The owner is not looked up too, because all of
 * its recalls would then be counted as answers about the firm.
 */
const OWNER = /\s*[,;(]\s*(?:(?:(?:(?:an?|the)\s+)?(?:[\w-]+\s+){0,3}(?:division|subsidiary|affiliate)|(?:an?|the)\s+(?:[\w-]+\s+){0,3}(?:unit|brand|member|part))\s+of|(?:[\w-]+\s+)?owned by)\s.*$|\s*,\s*an?\s[^,]+\s(?:company|brand|business|subsidiary|division|unit)[\s.)]*$/i;
/** A second name, a place or a short form in brackets: "Baxter (Gambro)", "Karl Storz (Tuttlingen)". */
const IN_BRACKETS = /\s*\(([^()]*)\)/g;

/**
 * The few legal forms that are nothing else in a name or a product. What stands before one is safe to look for in
 * product texts, and what follows needs no comma: "Medtronic Inc. Minneapolis MN".
 */
const CLEAR_ENDING = /[\s,]+(?:inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|gmbh)[\s.,]*$/i;
/** Where a name can end and an address begin: "Covidien LP, Mansfield", "Covidien LP - Mansfield". */
const BREAKS = /\s*[,;(]\s*|\s+-\s+|\s+/g;

/** The name up to and with a legal form, wherever more follows one: "DiaSorin S.r.l., Saluggia, Italy". */
const upToForms = (name: string): string[] =>
  [...name.matchAll(BREAKS)].filter((at) => /[^\s,.)]/.test(name.slice(at.index + at[0].length)))
    .map((at) => [at[0].trim(), name.slice(0, at.index)]).filter(([mark, before]) => (mark ? endsInLegalForm(before) : CLEAR_ENDING.test(before))).map(([, before]) => before);

/** "MN", "MN 55432", "Minnesota", "Switzerland", "USA", "PR". Not "Turkey", which is a food here, and no other code: "Ca" is calcium. */
function isStateOrCountry(text: string): boolean {
  const place = text.replace(/[\s.]+\d{5}(?:-\d{4})?$|[\s.)]+$/g, "").trim();
  if (Object.hasOwn(US_STATES, place)) return true;
  return Object.values(US_STATES).some((state) => state.toLowerCase() === place.toLowerCase())
    || (/^(?:US|USA|PR|UK|U\.S|U\.S\.A)$|^(?!turkey$)[^\d]{4,}$/i.test(place) && resolveCountryAlpha2(place) !== null);
}

/** The name before an address without a legal form: "Medtronic, Minneapolis, MN". Only if the last part is a state or country. */
function upToAddress(name: string): string[] {
  const [first, ...rest] = name.split(/\s*[,;]\s*/);
  const end = rest[rest.length - 1] ?? "";
  // "medtronic, minneapolis, mn": small letters are a state only where nothing has a capital and a town stands before them.
  return isStateOrCountry(rest.length > 1 && !/[A-Z]/.test(name) ? end.toUpperCase() : end) ? [first] : [];
}

/** What can stand before the name on file: "The Kroger Company", "Koninklijke Philips N.V.", "OOO ...". */
const LEADING = /^(?:the|koninklijke|kabushiki kaisha|ooo|oao|zao|tov|pt|sarl|s\.a\.r\.l\.)\s+/i;
/** Words that name no firm, besides those `tellsAFirm` knows. */
const EVERYDAY = new Set(
  ("food foods drug drugs drink drinks beverage beverages medicine medicines pharmacy pharmacies nutrition supplement supplements vitamin vitamins " +
    "hospital hospitals clinic clinics clinical farm farms bakery bakeries kitchen kitchens market markets store stores brand brands natural organic organics wellness generic whole fresh frozen " +
    "blood sterile tablet tablets capsule capsules injection cream ice milk water juice tea coffee spice spices sugar salt oil oils cheese butter egg eggs " +
    "chicken beef pork meat fish seafood fruit fruits vegetable vegetables salad bread rice pasta nut nuts sauce soup candy chocolate snack snacks " +
    "peanut peanuts almond almonds cashew cashews walnut walnuts pecan pecans pistachio pistachios sesame wheat flour grain cereal corn soy honey syrup " +
    "onion onions garlic pepper tomato tomatoes potato potatoes lettuce spinach sprout sprouts cucumber cucumbers mushroom mushrooms carrot carrots " +
    "berry berries melon melons turkey ham sausage bacon jerky deli shrimp salmon tuna oyster oysters cookie cookies cake cakes pie pizza noodle noodles " +
    "tortilla tortillas sandwich sandwiches yogurt dairy infant formula baby pet " +
    "catheter catheters implant implants syringe syringes needle needles glove gloves mask masks monitor monitors pump pumps ventilator ventilators stent stents " +
    "lens lenses wheelchair wheelchairs bed beds battery batteries test tests kit kits reagent reagents scanner scanners laser lasers ultrasound xray oxygen " +
    "insulin glucose respiratory cardiac mobility optical vision infusion wound bandage bandages mouthwash sanitizer vaccine vaccines").split(" "),
);

export interface FirmNames {
  /** Safe to look for in product texts and recall reasons too: "DePuy Synthes" from "DePuy Synthes, Inc.". */
  anywhere: string[];
  /** For the firm field only, where what was cut may have been part of a product: "SARS-CoV-2 Ag", "Heparin Sodium (porcine)". */
  firmOnly: string[];
}

/**
 * The shorter forms of a firm's name to look for. After every cut, what is left
 * must still tell a firm from others, or the name stays as typed: "Hospital
 * Corporation of America" is not "Hospital".
 */
export function firmPhrases(query: string): FirmNames {
  const tidy = (names: string[]) =>
    [...new Set(names.map((n) => (n.includes("(") ? n : n.replace(/\)/g, "")).replace(LEADING, "").replace(/^[\s,;.(]+|[\s,;(&]+$/g, "")).map(searchText).filter((n) => tellsAFirm(n, EVERYDAY)))];
  const cut = (name: string, rest = name) => (tellsAFirm(rest, EVERYDAY) ? rest.trim() : name);
  const anywhere: string[] = [], firmOnly: string[] = [];
  for (const typed of query.split(ALSO_KNOWN_AS)) {
    const own = cut(typed.trim(), typed.replace(OWNER, ""));
    const plain = cut(own, own.replace(IN_BRACKETS, ""));
    // "Peanut Corporation" could be any firm of that trade, "Peanut Corporation of America" is one.
    const name = cut(plain, [...upToForms(plain), ...upToAddress(plain)].find((n) => tellsAFirm(n, EVERYDAY)));
    if (plain === own && (own !== typed.trim() || CLEAR_ENDING.test(name))) anywhere.push(name.replace(CLEAR_ENDING, ""));
    // "BD (Becton Dickinson)": the name is in the brackets.
    const inFull = /^[A-Z0-9&.\s-]{1,6}(?=\s*\()/.test(own) ? [...own.matchAll(IN_BRACKETS)].map((m) => m[1]) : [];
    const shorter = tidy([name, ...inFull].filter((n) => !onlyLegalForm(n)).flatMap(companyPhrases));
    // "Corn Products International, Inc., Westchester, IL" says too little without its form, but its address still goes.
    firmOnly.push(...(shorter.length > 0 ? shorter : [name]));
  }
  const severalWords = tidy(anywhere).filter((n) => asWords(n).trim().includes(" "));
  return { anywhere: severalWords, firmOnly: tidy([...anywhere, ...firmOnly]).filter((n) => !severalWords.includes(n)) };
}

/** "Dr Reddys" is on file once and "Dr. Reddy's" 165 times, so each final s is also tried with an apostrophe, and without. */
function possessives(phrase: string): string[] {
  const words = phrase.split(" ");
  const other = (w: string) => (/'s$/i.test(w) ? w.replace(/'(?=s$)/i, "") : /^\p{L}{3,}[^\W_s]s$/iu.test(w) ? `${w.slice(0, -1)}'s` : null);
  return [phrase, ...words.flatMap((w, i) => {
    const alt = other(w);
    return alt === null ? [] : [[...words.slice(0, i), alt, ...words.slice(i + 1)].join(" ")];
  }).slice(0, 3)];
}

/** Every way of writing the phrases that openFDA would treat as different words. */
const allSpellings = (phrases: string[], withPossessives = true) =>
  [...new Set((withPossessives ? phrases.flatMap(possessives) : phrases).flatMap(spellings))];
/** Longest expression to send: openFDA took 7,500 characters and refused 8,500 (HTTP 414, 2026-12-24). Initials, accents and "&" multiply; the apostrophe forms go first, and what is still longer is refused. */
const MAX_EXPRESSION = 7000;

export interface Searched {
  /** Searched in the product description, the recall reason and the firm name: the words as given first. */
  words: string[];
  /** Searched in the firm name only: shorter forms that can be something else in a product text. */
  firm_names: string[];
}

/** The words of a text, spaced, so that a phrase is found only at whole words. */
const asWords = (text: string) =>
  ` ${text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

export function readSearch(raw: unknown, firmNamesOnly = false): Searched {
  // US labels write micrograms as mcg, and openFDA takes no Greek letter.
  const typed = (typeof raw === "string" ? raw : "").replace(/[\u00B5\u03BC](?=g\b)/g, "mc").replace(/[\u00B5\u03BC]/g, "u");
  const text = readable(typed), words = searchText(text);
  if (words.replace(/[^\p{L}\p{N}]/gu, "").length < 2) {
    throw new Error("'query' must be at least 2 characters besides quotes — a product name, ingredient, firm or recall reason.");
  }
  cleanPhrase(typed, "query"); // refuses what openFDA cannot search
  if (onlyLegalForm(words)) {
    throw new Error("'query' must be more than a legal form such as Inc. or GmbH: give the firm's name, a product, an ingredient or a recall reason.");
  }
  const { anywhere, firmOnly } = firmPhrases(text);
  const others = (names: string[]) => names.filter((n) => n.toLowerCase() !== words.toLowerCase());
  return firmNamesOnly
    ? { words: [], firm_names: [words, ...others([...anywhere, ...firmOnly])] }
    : { words: [words, ...others(anywhere)], firm_names: others(firmOnly) };
}

const TEXT_FIELDS = ["product_description", "reason_for_recall", "recalling_firm"] as const;

/**
 * Build the `search` expression. openFDA's operators (`+AND+`, `+OR+`) must
 * stay literal, so the term is percent-encoded per clause and the clauses are
 * joined by hand — URLSearchParams would encode the operators too.
 */
export function buildSearch(searched: Searched, classification: string | null, withPossessives = true): string {
  const everywhere = allSpellings(searched.words, withPossessives);
  const firmOnly = allSpellings(searched.firm_names, withPossessives).filter((s) => !everywhere.includes(s));
  const clauses = [
    ...TEXT_FIELDS.flatMap((f) => everywhere.map((s) => `${f}:"${s}"`)),
    ...firmOnly.map((s) => `recalling_firm:"${s}"`),
  ]
    .map((c) => encodeURIComponent(c))
    .join("+OR+");
  if (clauses.length > MAX_EXPRESSION) {
    if (withPossessives) return buildSearch(searched, classification, false);
    throw new Error("'query' must be simpler: its initials, accents and \"&\" can be written in too many ways to search for them all. Send one name, or fewer words.");
  }
  const base = `(${clauses})`;
  if (!classification) return base;
  return `${base}+AND+${encodeURIComponent(`classification:"${classification}"`)}`;
}

/** Which fields hold the words, so a firm's own recalls can be told from recalls that only mention it. */
export function matchedIn(r: Enforcement, searched: Searched): string[] {
  const everywhere = allSpellings(searched.words).map(asWords);
  const firm = [...everywhere, ...allSpellings(searched.firm_names).map(asWords)];
  return TEXT_FIELDS.filter((f) => {
    const text = asWords(r[f] ?? "");
    return (f === "recalling_firm" ? firm : everywhere).some((p) => text.includes(p));
  });
}

/** What was searched and what the count does and does not say. */
function summarise(searched: Searched, domain: string, classification: string | null, total: number, returned: number): string {
  const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(" or ");
  const others = [...DOMAINS].filter((d) => d !== domain).join(" or ");
  const firmNamesOnly = searched.words.length === 0;
  const parts = [
    `${total} FDA ${domain} enforcement report${total === 1 ? "" : "s"}${classification ? ` in ${classification}` : ""} ` +
      `${total === 1 ? "matches" : "match"}${total > returned ? ` (showing the newest ${returned}${returned === MAX_RETURNED ? ", the most one call returns" : ""})` : ""}.`,
    "Searched for " + [
      ...(searched.words.length > 0 ? [`${quoted(searched.words)} in product descriptions, recall reasons and firm names`] : []),
      ...(searched.firm_names.length > 0 ? [`${quoted(searched.firm_names)} in firm names only`] : []),
    ].join(", and for ") + ".",
    `Only ${domain} reports were searched, not ${others}.`,
  ];
  if (total > 0) {
    parts.push(
      firmNamesOnly
        ? "The count is of reports whose firm name has these words, so it can include other firms that share them, and leaves out reports " +
          "that use another name or only mention the firm."
        : "The count is of reports with these words, so it can include other firms and products that share or mention them, and leaves out " +
          "reports that use another name. matched_in shows where the words are; firm_only: true counts only reports whose firm name has these words.",
    );
  } else {
    const last = firmNamesOnly ? null : searched.firm_names.at(-1);
    const shorter = last ?? shorterName([...searched.words, ...searched.firm_names].at(-1)!);
    parts.push(
      "This does not show that there has been no recall: the FDA may use another name or spelling, and a recent recall may " +
        "not be in these reports yet." + (firmNamesOnly ? " Reports that only mention the firm were not searched." : "") + (shorter ? ` Fewer words can find more, such as "${shorter}".` : ""),
    );
  }
  return parts.join(" ");
}

registerCapability("fda-safety-search", async (input: CapabilityInput) => {
  const term = typeof input.query === "string" ? input.query.trim() : "";
  if (![undefined, null, "", true, false, "true", "false"].includes(input.firm_only as string)) {
    throw new Error("'firm_only' must be true or false.");
  }
  const searched = readSearch(term, String(input.firm_only) === "true");

  const domain = input.domain === undefined || input.domain === null || input.domain === ""
    ? "drug"
    : String(input.domain).trim().toLowerCase();
  if (!DOMAINS.has(domain)) {
    throw new Error("'domain' must be one of: drug, device, food.");
  }

  let classification: string | null = null;
  if (input.classification !== undefined && input.classification !== null && input.classification !== "") {
    const key = String(input.classification).trim().toLowerCase();
    const mapped = CLASSIFICATIONS.get(key);
    if (!mapped) {
      throw new Error("'classification' must be one of: 1, 2, 3 (or Class I, Class II, Class III).");
    }
    classification = mapped;
  }

  const limit = readBoundedInt(input.limit, "limit", { min: 1, max: MAX_RETURNED, fallback: 10 });
  const url = `${API}/${domain}/enforcement.json?search=${buildSearch(searched, classification)}&sort=report_date:desc&limit=${limit}`;

  // The only caller-controlled path segment is `domain`, refused above unless it
  // is drug, device or food; the search expression is percent-encoded per clause.
  // unguarded-fetch-ok: fixed api.fda.gov host
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  }).catch((err: unknown) => { throw fetchUnavailable(SOURCE, err); });

  const answer = (total: number, recalls: Array<Record<string, unknown>>) => ({
    output: {
      query: term,
      domain,
      classification,
      searched,
      summary: summarise(searched, domain, classification, total, recalls.length),
      total_results: total,
      returned: recalls.length,
      recalls,
    },
    provenance: {
      source: `openFDA ${domain} enforcement reports (U.S. Food and Drug Administration)`,
      fetched_at: new Date().toISOString(),
    },
  });

  // openFDA signals an empty result set with 404 NOT_FOUND. Anything else at
  // 404 would be a genuinely missing endpoint, which the body distinguishes.
  if (res.status === 404) {
    const body = await readJsonWithLimit<FdaResponse>(res).catch(() => { throw httpUnavailable(SOURCE, 404); });
    if (body?.error?.code === "NOT_FOUND") {
      return answer(0, []);
    }
    throw httpUnavailable(SOURCE, 404);
  }
  if (res.status === 429) {
    throw new UpstreamUnavailableError(
      SOURCE,
      "HTTP 429: the shared keyless allowance (240 requests a minute, 1,000 a day) is used up; retry later.",
      { code: "HTTP 429" },
    );
  }
  if (!res.ok) throw httpUnavailable(SOURCE, res.status);

  // An error object or a body without the list and its count must never read as "0 recalls".
  const unreadable = (cause?: unknown) =>
    new UpstreamUnavailableError(SOURCE, "the reply held no list of recalls; retry shortly.", { code: "unparseable", cause });
  const data = await readJsonWithLimit<FdaResponse | null>(res, MAX_REPLY_BYTES).catch((cause: unknown) => {
    // One recall that is too long on its own is not the caller's doing: no lower limit would help.
    if (cause instanceof ResourceLimitError && limit === 1) {
      throw new UpstreamUnavailableError(SOURCE, "the reply was larger than 16 MB and was not read.", { code: "oversized", retryable: false, cause });
    }
    if (cause instanceof ResourceLimitError) throw new Error("'limit' must be lower for this search: these recalls carry very long lists of serial numbers.");
    throw unreadable(cause);
  });
  const total = data?.meta?.results?.total;
  if (!data || data.error || !Array.isArray(data.results) || typeof total !== "number") throw unreadable();
  const isRecord = (r: unknown) => typeof r === "object" && r !== null && TEXT_FIELDS.every((f) => typeof ((r as Enforcement)[f] ?? "") === "string");
  if (!data.results.every(isRecord) || total < data.results.length || (total > 0 && data.results.length === 0)) throw unreadable();
  const recalls = data.results.map((r) => ({
    recall_number: r.recall_number ?? null,
    status: r.status ?? null,
    classification: r.classification ?? null,
    product_description: r.product_description ?? null,
    reason_for_recall: r.reason_for_recall ?? null,
    recalling_firm: r.recalling_firm ?? null,
    matched_in: matchedIn(r, searched),
    recall_initiation_date: formatFdaDate(r.recall_initiation_date),
    report_date: formatFdaDate(r.report_date),
    distribution_pattern: r.distribution_pattern ?? null,
    voluntary_or_mandated: r.voluntary_mandated ?? null,
    product_quantity: r.product_quantity ?? null,
    code_info: r.code_info ?? null,
    firm_city: r.city ?? null,
    firm_state: r.state ?? null,
    firm_country: r.country ?? null,
  }));

  return answer(total, recalls);
});
