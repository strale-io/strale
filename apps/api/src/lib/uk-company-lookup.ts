/**
 * Finds one company on the UK register for the tools that answer about it
 * (beneficial-ownership-lookup, uk-companies-house-officers, uk-company-data,
 * uk-filing-events).
 *
 * By number the lookup is exact. By name it answers only when one company has
 * the name asked for, legal form, case and punctuation aside. A company whose
 * name is only close is never answered for: the caller gets its name and number
 * and sends the number. Whether a company is active or dissolved never decides.
 */
import { remainingCallMs } from "./call-cost.js";
import { inputRefusal, MAX_REFUSAL_CANDIDATES } from "./capability-refusal.js";
import { classifyNameMatch, foldDiacritics, nameCandidateRefusal } from "./company-name-match.js";
import { isDayInDigits, saysOtherNumber } from "./name-in-number-field.js";
import { digitClusters, hasOwnLabel, normaliseSeparators, quoteFound, REGISTRATION_NUMBER } from "./register-number.js";
import { readJsonWithLimit } from "./resource-limits.js";
import { otherCountry, UK_NUMBER_PREFIXES, ukCompanyNumberFrom } from "./uk-company-number.js";
import { fetchUnavailable, httpUnavailable, UpstreamUnavailableError } from "./upstream-result.js";

const API = "https://api.company-information.service.gov.uk";
/** The most Companies House returns at once: https://forum.companieshouse.gov.uk/t/max-number-of-officers-capped-at-100/2682 */
export const PAGE_SIZE = 100;
/** One read may take this long, and all reads of one call together `CALL_MS`. The API answers a call within 30 s. */
const READ_MS = 10_000;
const CALL_MS = 25_000;
/** Kept free before the caller's own deadline, so that the register's failure is the answer and not a cut call. */
const SPARE_MS = 1_000;

export interface UkCompany {
  number: string;
  name: string;
  /** Companies House's own status word, or null when the record has none. */
  status: string | null;
  /** The register's whole record of the company. */
  record: UkRecord;
  /** The company's name in the search, when it was found by name; null when it was found by number. */
  foundAs: string | null;
}

/** The fields of a company profile that the tools read. Any of them can be left out by the register. */
export type UkRecord = Partial<{
  company_name: string;
  company_number: string;
  company_status: string;
  type: string;
  jurisdiction: string;
  date_of_creation: string;
  date_of_cessation: string;
  sic_codes: string[];
  has_charges: boolean;
  registered_office_address: Partial<Record<"address_line_1" | "address_line_2" | "locality" | "postal_code" | "country", string>>;
}>;

export const unreadable = (label: string, detail: string) =>
  new UpstreamUnavailableError(`Companies House ${label}`, detail, { code: "unparseable", retryable: false });
export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export interface RegisterList<T> {
  items: T[];
  /** How many entries the register says the list has. */
  total: number;
  /** The register's own count of officers who have left, when it gives one. */
  ended: number | null;
}

export interface Register {
  /** One resource, or null when it answers 404. Any other failure is the register's, an answer that is not a JSON object included. */
  read<T extends object>(path: string, label: string): Promise<Partial<T> | null>;
  /** A list resource, page by page, `maxPages` at most. Null when the register has no such list for the company. */
  list<T>(path: string, label: string, maxPages: number): Promise<RegisterList<T> | null>;
}

/** The Companies House register for one call. Its reads share one time budget. */
export function openRegister(): Register {
  let end: number;
  try {
    end = Date.now() + remainingCallMs(CALL_MS + SPARE_MS) - SPARE_MS;
  } catch {
    end = 0; // The call's own deadline has passed.
  }

  const read: Register["read"] = async <T extends object>(path: string, label: string) => {
    const key = process.env.COMPANIES_HOUSE_API_KEY;
    if (!key) throw new Error("COMPANIES_HOUSE_API_KEY is required.");
    const upstream = `Companies House ${label}`;
    const ms = Math.min(READ_MS, end - Date.now());
    if (ms <= 0) throw new UpstreamUnavailableError(upstream, "no time is left to read it; the register has been slow.", { code: "timeout" });
    let body: unknown;
    try {
      const response = await fetch(`${API}${path}`, {
        headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}` },
        signal: AbortSignal.timeout(ms),
      });
      if (response.status === 404) return null;
      if (!response.ok) throw httpUnavailable(upstream, response.status);
      body = await readJsonWithLimit<unknown>(response);
    } catch (err) {
      throw fetchUnavailable(upstream, err);
    }
    if (!isObject(body)) throw unreadable(label, "the answer is not a record.");
    return body as Partial<T>;
  };

  const list: Register["list"] = async <T>(path: string, label: string, maxPages: number) => {
    const items: T[] = [];
    let total = 0;
    let ended: number | null = null;
    for (let page = 0; page < maxPages; page += 1) {
      const start = page === 0 ? "" : `&start_index=${items.length}`;
      const data = await read<{ items: T[]; total_results: number; start_index: number; resigned_count: number }>(
        `${path}?items_per_page=${PAGE_SIZE}${start}`, label,
      );
      if (!data && page === 0) return null;
      // Without its items and its total, an answer cannot be told from an empty or a cut list.
      if (!data || !Array.isArray(data.items) || !data.items.every(isObject) || typeof data.total_results !== "number") {
        throw unreadable(label, "the answer has no list or no total.");
      }
      // The register says where a page starts. Entries that were read before are not counted again.
      if ((data.start_index ?? items.length) !== items.length) throw unreadable(label, "a page starts at another entry than the one asked for.");
      items.push(...data.items);
      total = data.total_results;
      ended = typeof data.resigned_count === "number" ? data.resigned_count : null;
      if (items.length >= total) break;
      if (data.items.length === 0) throw unreadable(label, `the list ends after ${items.length} of ${total} entries.`);
    }
    return { items, total, ended };
  };

  return { read, list };
}

/** Legal forms as they end a name on the UK register, the Welsh ones included, each with the form it stands for. */
const LEGAL_FORMS: ReadonlyArray<[RegExp, string]> = [
  [/ (?:public limited company|plc|p l c|cwmni cyfyngedig cyhoeddus|ccc)$/, "plc"],
  [/ (?:limited liability partnership|llp|l l p|partneriaeth atebolrwydd cyfyngedig|pac)$/, "llp"],
  [/ (?:limited partnership|lp|l p|partneriaeth cyfyngedig)$/, "lp"],
  [/ (?:community interest company|cic|c i c|cwmni buddiant cymunedol|cbc)$/, "cic"],
  [/ (?:unlimited|anghyfyngedig)$/, "unlimited"],
  [/ (?:limited|ltd|l t d|cyfyngedig|cyf)$/, "ltd"],
];

/** Short forms that other names end in as well: "Sample PAC" can be SAMPLE LLP and SAMPLE PAC LIMITED. */
const FORM_OR_WORD = / (?:ccc|pac|cbc|lp)$/;

/** The words of a text in small letters, without punctuation and accents, after one space. */
const wordsOf = (text: string) =>
  ` ${foldDiacritics(text.toLowerCase())}`
    .replace(/['’‘`´]/g, "")
    .replace(/&|(?<=[\p{L}\p{N}])\+(?=[\p{L}\p{N}])|(?<=\s)\+(?=\s)/gu, " and ")
    .replace(/[^\p{L}\p{N}\p{S}#%@*]+/gu, " ")
    .trimEnd();
/** "J.D. Example" and "JD Example": initials are written with and without dots. */
const joinInitials = (words: string) => words.replace(/(?<!\S)\p{L}(?: \p{L})+(?!\S)/gu, (letters) => letters.replace(/ /g, ""));

/**
 * A company name without case, punctuation, accents and legal form, and the
 * form it had. Symbols are part of the name ("$ample" is not "Ample", "C++" is
 * not "C"), except that "&", and a "+" between two words, stand for AND.
 */
export function readUkCompanyName(name: string): { base: string; form: string | null } {
  const text = wordsOf(name);
  const found = LEGAL_FORMS.find(([ending]) => ending.test(text));
  const base = joinInitials((found ? text.replace(found[0], "") : text).trim());
  // Punctuation or a legal form is the whole name ("!!! Ltd"): compared as it was written.
  if (!base) return { base: name.trim().toLowerCase(), form: null };
  return { base, form: found ? found[1] : null };
}

/** The most words a legal form in LEGAL_FORMS has. */
const FORM_WORDS = 3;

/** Whether a legal form stands anywhere in a text: "Holdings Limited", "(UK) Ltd, London". */
function holdsLegalForm(text: string): boolean {
  const words = text.split(/\s+/).filter(Boolean);
  return words.some((_, start) =>
    Array.from({ length: FORM_WORDS }, (_, n) => readUkCompanyName(`x ${words.slice(start, start + n + 1).join(" ")}`))
      .some(({ base, form }) => base === "x" && form !== null),
  );
}

/** What is written around a company number and says no more than that it is one. */
const NUMBER_WORDS: ReadonlySet<string> = new Set([
  "company", "co", "no", "nr", "n", "number", "reg", "registration", "registered", "crn", "coh", "gb", "uk",
]);
const PREFIXES: ReadonlySet<string> = new Set(UK_NUMBER_PREFIXES.map((prefix) => prefix.toLowerCase()));
const OWN_NAMES = ["CRN", "COH", "Companies House", REGISTRATION_NUMBER];
const isNumberWord = (word: string) => NUMBER_WORDS.has(word) || PREFIXES.has(word);

/** A prefix that belongs to the digits after it: "SC", "SC no. ". NO and NR say "number" just as well. */
const PREFIX_AT_END = new RegExp(`(?<![\\p{L}\\d])(?:${UK_NUMBER_PREFIXES.filter((prefix) => !/^N[OR]$/.test(prefix)).join("|")})[ .:#/-]*(?:(?:no|nr|n°|number)[ .:#]*)?$`, "iu");
/** What sets a number apart from the name after it: "02010123 - Sample Ltd", "(02010123) Sample Ltd". */
const SEPARATOR_AT_START = /^ ?(?:[,;:|)\n]| -|-(?=\s))/;

/** Whether a text is one company name with its legal form at the end, and no other number: not "Sample Ltd, London" or "Sample Ltd and Other Ltd". */
function isOneName(text: string): boolean {
  const { base, form } = readUkCompanyName(text);
  return form !== null && !holdsLegalForm(base) && !digitClusters(text).some((c) => c.digits.length >= 6);
}

/**
 * The company number in a text, or null when it holds none or when the digits
 * belong to a name: "Sample 2010123 (UK) Ltd" is not company 02010123.
 *
 * Digits are the number when only words such as "company no." stand with them,
 * or when the register's own name for the number stands right before them. In a
 * text with other words they are it when they come right after a company name
 * that ends in its legal form ("Example Ltd 9999999"), or when they are written
 * in full ("SC999999", eight digits from 0) and do not stand in the middle of
 * a name. A legal form after them makes them part of a name, unless a number in
 * full opens the text and a separator and one name follow. A day ("05112024")
 * and digits after "account", "VAT" and the like are never it.
 */
export function companyNumberIn(raw: string, input: Record<string, unknown>): string | null {
  const plain = raw.replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0));
  // First, since it also refuses a text that is too long to hold a number.
  const number = ukCompanyNumberFrom(plain, input);
  if (number === null) return null;
  const text = normaliseSeparators(plain);
  if ((text.toLowerCase().match(/\p{L}+/gu) ?? []).every(isNumberWord)) return number;

  const significant = (digits: string) => digits.replace(/^0+/, "");
  const wanted = significant(number.replace(/\D/g, ""));
  return digitClusters(text).some((c) => {
    // "CRN 09999999 10115 Berlin": the eight digits that open a longer group.
    const digits = [c.digits, c.text.match(/^\d{8}(?= )/)?.[0]].find((d) => d !== undefined && significant(d) === wanted);
    if (digits === undefined) return false;
    const before = text.slice(0, c.index);
    const after = text.slice(c.index + c.text.length);
    const beforeNumber = before.replace(PREFIX_AT_END, "");
    if (saysOtherNumber(beforeNumber)) return false;
    if (hasOwnLabel(c.before, OWN_NAMES)) return true;
    if (isDayInDigits(digits)) return false;

    const inFull = /\D/.test(number) || /^0\d{7}$/.test(digits);
    const words = beforeNumber.split(/[\s,;:()#.-]+/).filter(Boolean);
    const name = [...words];
    while (name.length > 0 && isNumberWord(name[name.length - 1].toLowerCase())) name.pop();
    if (name.length === 0 && inFull && SEPARATOR_AT_START.test(after) && isOneName(after.replace(SEPARATOR_AT_START, ""))) return true;
    if (holdsLegalForm(after)) return false;
    if (readUkCompanyName(name.join(" ")).form !== null) return true;
    // "Sample 08001234 Taxis": words on both sides, and nothing that sets the digits apart from them.
    const inside = name.length > 0 && name.length === words.length && /[\p{L}\p{N}] $/u.test(beforeNumber) && /^ \p{L}/u.test(after);
    return inFull && !inside;
  }) ? number : null;
}

interface SearchHit { title?: string; company_number?: string; company_status?: string }
const listed = (hits: SearchHit[]) =>
  hits.slice(0, MAX_REFUSAL_CANDIDATES)
    .map((h) => `${h.title} (${h.company_number}${h.company_status ? `, ${h.company_status}` : ""})`)
    .join("; ");
const SEND_NUMBER = "Send 'company_number' with the Companies House number of the intended company.";

/** The first hits of the company search, and whether they are all of them, each with a name and a number. A search always has an answer, so a 404 is a failure too. */
async function search(register: Register, query: string): Promise<{ hits: SearchHit[]; all: boolean }> {
  const found = await register.read<{ items: SearchHit[]; total_results: number }>(
    `/search/companies?${query}&items_per_page=${PAGE_SIZE}`, "search",
  );
  if (!Array.isArray(found?.items) || !found.items.every(isObject)) throw unreadable("search", "the answer has no list of companies.");
  const hits = found.items.filter((h) => h.title && h.company_number);
  return { hits, all: typeof found.total_results === "number" && hits.length >= found.total_results };
}

/**
 * The one company called `asked`. Refuses, uncharged, when there
 * is none or more than one. A common name has more hits than one page. A second
 * company with the name could then be further down, so the search is asked again
 * for the names the register holds as equal to this one:
 * https://developer-specs.company-information.service.gov.uk/companies-house-public-data-api/reference/search/search-companies
 */
async function companyByName(register: Register, asked: string): Promise<{ number: string; title: string }> {
  const q = `q=${encodeURIComponent(asked)}`;
  const { hits, all } = await search(register, q);
  if (!all) {
    const seen = new Set(hits.map((h) => h.company_number));
    const equal = await search(register, `${q}&restrictions=legally-equivalent-company-name`);
    // Nothing is left to ask: a second company with the name could be in the part that was not given.
    if (!equal.all) throw unreadable("search for equal names", "the answer does not show every company it counts.");
    hits.push(...equal.hits.filter((h) => !seen.has(h.company_number)));
  }
  const want = readUkCompanyName(asked);
  const words = wordsOf(asked);
  const wholeName = FORM_OR_WORD.test(words) ? joinInitials(words.trim()) : null;
  const quoted = `"${asked.length > 160 ? `${asked.slice(0, 160)}…` : asked}"`;
  const same = hits.filter((h) => {
    const has = readUkCompanyName(h.title!);
    // The form decides when the caller gave one: X LTD and X PLC are two companies.
    return has.base === wholeName || (has.base === want.base && (want.form === null || has.form === want.form));
  });
  if (same.length === 1) return { number: same[0].company_number!, title: same[0].title! };

  const asCandidates = (list: SearchHit[], match: "exact" | "close") => list.map((h) => ({ name: h.title, id: h.company_number, match }));
  if (same.length > 1) {
    throw nameCandidateRefusal(
      `Ambiguous UK company name ${quoted}: ${same.length} companies on the register have it: ${listed(same)}. ${SEND_NUMBER}`,
      "company_number", asCandidates(same, "exact"),
    );
  }
  const close = hits.filter((h) => readUkCompanyName(h.title!).base === want.base || classifyNameMatch(asked, h.title!).match_confidence !== "low");
  if (close.length > 0) {
    throw nameCandidateRefusal(
      `No confident Companies House match for ${quoted}: no company found has exactly this name. Close names: ${listed(close)}. ${SEND_NUMBER}`,
      "company_number", asCandidates(close, "close"),
    );
  }
  // Other names are text only. As data, an agent would resend one of them (see pickByName).
  throw nameCandidateRefusal(
    `No confident Companies House match for ${quoted}: no company found has this name or one close to it.` +
      `${hits.length > 0 ? ` The search gave: ${listed(hits)}.` : ""} ${SEND_NUMBER}`,
    undefined, [],
  );
}

/**
 * What the caller sent about the company. `number` is the value of
 * company_number as it came; `name` a company name; `text` free text that may
 * hold either.
 */
export interface UkCompanyAsked { number?: unknown; name?: string; text?: string }

/** Null and blank text are how clients send a field they have nothing for. */
const isSent = (value: unknown) => value !== undefined && value !== null && !(typeof value === "string" && !value.trim());

/**
 * The number in company_number, or null when none was sent. A value without a
 * number is refused before any read. As a name, "N/A" or "unknown" would find a
 * company that is called so, and the name sent beside it would be passed over.
 */
function numberSent(value: unknown, input: Record<string, unknown>): string | null {
  if (!isSent(value)) return null;
  const text = typeof value === "string" || typeof value === "number" ? String(value).trim() : null;
  const number = text === null ? null : companyNumberIn(text, input);
  if (number) return number;
  const shown = text === null ? "a value that is neither text nor a number" : `"${text.length > 80 ? `${text.slice(0, 80)}…` : text}"`;
  throw inputRefusal(
    `'company_number' must be a UK company number, and it was sent as ${shown}. ` +
      "Send a UK company number (8 digits with the leading zeros, or a two-letter prefix and 6 digits), or leave 'company_number' out and send 'company_name'.",
    "company_number",
    "Send 'company_number' as a UK Companies House number, or leave it out and send 'company_name' as the registered company name.",
  );
}

/** Refuses, before any read, a name that was sent with another country: this register can hold another company with that name. */
function refuseOtherCountry(input: Record<string, unknown>): void {
  const country = otherCountry(input);
  if (!country) return;
  throw inputRefusal(
    `'company_name' must be the name of a company on the UK register, but it was sent with the country "${quoteFound(country)}". Only the UK register is searched here.`,
    "company_name",
    "Send 'company_name' as the name of a company on the UK register, without another country, or send its 'company_number'.",
  );
}

/**
 * The company meant, from the register's own record. A company_number decides
 * when it is sent. Digits in a `name` with words are part of the name:
 * "Sample 2010123 Limited" is not company 02010123.
 */
export async function findUkCompany(register: Register, asked: UkCompanyAsked, input: Record<string, unknown>): Promise<UkCompany> {
  let number = numberSent(asked.number, input);
  let foundAs: string | null = null;
  if (!number) {
    const text = asked.name || asked.text || "";
    const isName = Boolean(asked.name) && /\p{L}{3}/u.test(text);
    number = isName ? null : companyNumberIn(text, input);
    if (!number) {
      refuseOtherCountry(input);
      ({ number, title: foundAs } = await companyByName(register, text));
    }
  }
  const profile = await register.read<UkRecord>(
    `/company/${encodeURIComponent(number)}`, "company profile",
  );
  if (!profile) {
    throw inputRefusal(
      `'company_number' must be a company on the UK register, and Companies House has no company with the number ${number}.`,
      "company_number",
      "Send 'company_number' as the Companies House number of a company on the UK register.",
    );
  }
  if (!profile.company_name) {
    throw unreadable("company profile", "the answer has no company name.");
  }
  if (profile.company_number !== number) {
    throw unreadable("company profile", "the answer is not the record of the company number that was asked for.");
  }
  return { number, name: profile.company_name, status: profile.company_status ?? null, record: profile, foundAs };
}

/** Whether any of these fields was sent with content. */
export const anySent = (...values: unknown[]): boolean => values.some(isSent);

/** The first input field that holds text or a number. */
export function firstText(...values: unknown[]): string {
  return values.map((v) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "")).find(Boolean) ?? "";
}
