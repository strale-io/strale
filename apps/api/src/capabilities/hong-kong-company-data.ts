import { registerCapability, type CapabilityInput } from "./index.js";
import { currentCallCost, remainingCallMs, setCostDeadline } from "../lib/call-cost.js";
import { CapabilityRefusalError, inputRefusal } from "../lib/capability-refusal.js";
import { HONG_KONG_MAX_BUDGET_SECONDS, HONG_KONG_MIN_TIMEOUT_SECONDS } from "../lib/do/timeout.js";
import { companiesNamed, narrowerStarts, plainStart, readName, sentStart, theCompanyNamed, type ListedCompany } from "../lib/hong-kong-company-name.js";
import { readErrorTextTruncated, readTextWithLimit, MAX_FETCHED_API_RESPONSE_BYTES } from "../lib/resource-limits.js";
import { fetchUnavailable, httpUnavailable, UpstreamUnavailableError } from "../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";

/**
 * hong-kong-company-data: one company from the open data of the Hong Kong
 * Companies Registry, by its number or by its exact name.
 *
 * Two lists, no key, updated daily: live local companies, and companies
 * registered abroad that have a place of business in Hong Kong. Terms, and the
 * founder's yes to their liability clause (Hong Kong only):
 * docs/strategy/2026-12-24-hong-kong-register-approval.md.
 *
 * What the interface does, tested on 2026-12-24 and not in its documentation:
 *  - Every request it cannot answer gets the same HTTP 400 page, whether no
 *    company matches or the service is out of order. So a 400 counts as "no
 *    match" only when a search with a known answer, sent right after it, works
 *    and the same question then gets the 400 again.
 *  - Names work with "begins_with" only, on the local list only. "equal" on a
 *    name and every name search on the foreign list fail.
 *  - A name search shows 100 companies at most and does not say that it cut.
 *  - "&", dots and commas work in a name search ("SUN HUNG KAI & CO."), but
 *    "A.S. WATSON" got the 400 page, so a name with a sign in it can be written
 *    another way than its bearer writes it.
 *  - It answers in 1 to 7 seconds as a rule and has spells of 40 seconds and more.
 */

const UPSTREAM = "Hong Kong Companies Registry open data (data.cr.gov.hk)";
const API = "https://data.cr.gov.hk/cr/api/api/v1/api_builder/json";
/** A name search never shows more companies than this. */
const LIST_LIMIT = 100;
/** Kept free before the caller's own deadline, so that a slow register ends as such, and the one retry of the platform within the same time. */
const SPARE_MS = 5_000;
/** All reads of one call together. */
const CALL_MS = HONG_KONG_MAX_BUDGET_SECONDS * 1000 - SPARE_MS;
/** Milliseconds pass between the platform's clock and this one: exactly the least time is enough. */
const TOLERANCE_MS = 1_000;

type List = "local" | "foreign";
type Key = "Brn" | "Comp_name";

/**
 * Searches with a known answer: CLP Holdings by number and by name, the foreign
 * company that the register's documentation has as its example, and the Bank of
 * East Asia for a search with a comma in it. Should one of them leave the
 * register, every "no match" of its kind becomes a failure: choose another.
 */
const KNOWN = {
  numbers: [["local", "Brn", "21318567", "21318567"], ["foreign", "Brn", "75698252", "75698252"]],
  names: [["local", "Comp_name", "CLP HOLDINGS LIMITED", "21318567"]],
  commaNames: [["local", "Comp_name", "BANK OF EAST ASIA, LIMITED", "00047436"]],
} as const satisfies Record<string, ReadonlyArray<readonly [List, Key, string, string]>>;

const ATTRIBUTION =
  "Source: Companies Registry, the Government of the Hong Kong Special Administrative Region, via DATA.GOV.HK. " +
  "The Government and the Companies Registry own the intellectual property rights in the data.";

type Row = Record<string, string | null> & { Brn: string };

/** The register's numbers: eight digits, or C and seven digits. */
const NUMBER = /^(?:\d{8}|C\d{7})$/;

/** Every record has all of these, with NULL or nothing in them where there is no value. Without one of them the register has changed. */
const KEYS: Record<List, readonly string[]> = {
  local: ["Brn", "English_Company_Name", "Chinese_Company_Name", "Company_Type", "Address_of_Registered_Office", "Date_of_Incorporation", "Re-domiciliation_Date"],
  foreign: [
    "Brn", "Corporate_Name", "Other_Corporate_Name_s", "Approved_name_for_carrying_on_business_in_H.K._Corporate",
    "Approved_name_for_carrying_on_business_in_H.K._Other_Corporate", "Company_Type", "Principal_Place_of_Business_in_H.K.", "Place_of_Incorporation", "Date_of_Registration",
  ],
};
const isRecordOf = (list: List, row: unknown): row is Row =>
  typeof row === "object" && row !== null && NUMBER.test((row as Row).Brn) &&
  KEYS[list].every((key) => (row as Row)[key] === null || typeof (row as Row)[key] === "string");

const slow = (cause?: unknown) => new UpstreamUnavailableError(
  UPSTREAM, "it did not answer in time. This register is sometimes slow for a while; the same call can be sent again.", { code: "timeout", retryable: false, laterMayWork: true, cause },
);
const unreadable = (detail: string, cause?: unknown) => new UpstreamUnavailableError(UPSTREAM, detail, { code: "unparseable", retryable: false, cause });

type Search = (list: List, key: Key, value: string) => Promise<Row[] | null>;

/** Reads for one call, within one time limit. A read gives null for the register's HTTP 400 page. */
function openRegister(): Search {
  const left = remainingCallMs(CALL_MS + SPARE_MS);
  if (left + TOLERANCE_MS < HONG_KONG_MIN_TIMEOUT_SECONDS * 1000) {
    // Not seen by a caller whose first attempt used the time: the platform then gives that attempt's own failure.
    throw new CapabilityRefusalError(
      `'timeout_seconds' must be at least ${HONG_KONG_MIN_TIMEOUT_SECONDS} for this lookup, and this call had ${Math.round(left / 1000)} seconds left. The register often takes several seconds, so it was not asked.`,
      {
        field: "timeout_seconds",
        fix: `Send 'timeout_seconds' between ${HONG_KONG_MIN_TIMEOUT_SECONDS} and 60, or leave it out. On POST /v1/do/batch it is per item, and later items also share the batch's time.`,
        retryable: false,
      },
    );
  }
  // A caller may allow up to 60 seconds. The platform's retry then still belongs to the same CALL_MS.
  if (currentCallCost()?.deadline !== undefined) setCostDeadline(left);
  const end = Date.now() + Math.min(CALL_MS, left - SPARE_MS);
  return async (list, key, value) => {
    const ms = end - Date.now();
    if (ms <= 0) throw slow();
    const operator = key === "Brn" ? "equal" : "begins_with";
    const url = `${API}/${list}/search?query[0][key1]=${key}&query[0][key2]=${operator}&query[0][key3]=${encodeURIComponent(value)}&format=json`;
    let response: Response;
    let text: string;
    try {
      // unguarded-fetch-ok: the register's own fixed address, never a caller URL
      response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT },
        signal: AbortSignal.timeout(ms),
      });
      text = response.ok ? await readTextWithLimit(response, MAX_FETCHED_API_RESPONSE_BYTES) : await readErrorTextTruncated(response);
    } catch (err) {
      const failure = fetchUnavailable(UPSTREAM, err);
      throw failure instanceof UpstreamUnavailableError && failure.code === "timeout" ? slow(err) : failure;
    }
    if (response.status === 400 && text.includes("Registered Office Address") && text.includes("400 Error")) return null;
    if (!response.ok) throw httpUnavailable(UPSTREAM, response.status);
    let rows: unknown;
    try {
      rows = JSON.parse(text);
    } catch (err) {
      throw unreadable("the answer was no JSON.", err);
    }
    if (!Array.isArray(rows) || !rows.every((row) => isRecordOf(list, row))) throw unreadable("the answer was no list of companies in the form it documents.");
    return rows;
  };
}

/** The register's 400 page means "no match" only while these searches, which have an answer, get one. */
async function confirmRegisterAnswers(search: Search, kind: keyof typeof KNOWN): Promise<void> {
  const answers = await Promise.all(KNOWN[kind].map(async ([list, key, value, number]) =>
    (await search(list, key, value))?.some((row) => row.Brn === number) ?? false));
  if (answers.includes(false)) {
    throw new UpstreamUnavailableError(UPSTREAM, "it answers no search right now, not even one for a company it holds. The same call can be sent again later.", { code: "HTTP 400" });
  }
}

// ── input ───────────────────────────────────────────────────────────────────

const isSent = (value: unknown) => value !== undefined && value !== null && !(typeof value === "string" && !value.trim());

/** Values that say "nothing". A closed list, compared with the whole value: "TBC Limited" is a name. */
const PLACEHOLDER = /^(?:unknown|n a|na|none|null|nil|undefined|tbc|tbd|not available|not applicable|not provided|test)?$/;
const isPlaceholder = (value: string) => PLACEHOLDER.test(value.toLowerCase().replace(/[\s/\\._\-–—<>()[\]{}"'?*]+/g, " ").trim());

function readNumber(value: unknown): string {
  const text = typeof value === "string" || typeof value === "number" ? String(value).normalize("NFKC").replace(/\s+/g, "").toUpperCase() : null;
  if (text !== null && NUMBER.test(text)) return text;
  const shown = text === null ? "a value that is neither text nor a number" : `"${String(value).trim().slice(0, 80)}"`;
  const digits = text?.replace(/[-/.]/g, "") ?? "";
  const why = /^\d{9,}[A-Z\d]*$/.test(digits)
    ? " A longer number is that of a certificate, with the branch and the expiry date added; it is not cut to size here."
    : /^\d{1,7}$/.test(digits)
      ? " A shorter number is either the older company number (CR number), which this register cannot be searched by, or a business registration number without its leading zeros."
      : "";
  throw inputRefusal(
    `'business_registration_number' must be the eight digits of a Hong Kong business registration number, or C and seven digits where the register writes it so. It was sent as ${shown}.${why}`,
    "business_registration_number",
    "Send 'business_registration_number' as text with all eight digits, leading zeros too, e.g. 21318567, or leave it out and send 'company_name'.",
  );
}

function readAskedName(value: unknown): string {
  const text = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (isPlaceholder(text) || !/\p{L}/u.test(text) || readName(text).base.length < 2) {
    throw inputRefusal(
      "'company_name' must be the registered name of one Hong Kong company, in English or Chinese, at least two characters long without its legal form.",
      "company_name",
      "Send 'company_name' as the full registered name, e.g. CLP Holdings Limited, or send 'business_registration_number' instead.",
    );
  }
  if (text.length > 300) {
    throw inputRefusal("'company_name' must be 300 characters or less.", "company_name", "Send 'company_name' as the registered name only, without other text.");
  }
  return text;
}

// ── the register's records ──────────────────────────────────────────────────

/** Text as the register gives it. It writes the word NULL where a company has no such name. */
function textOf(row: Row, key: string): string | null {
  const text = row[key]?.trim();
  return !text || text === "NULL" ? null : text;
}

function dateOf(row: Row, key: string): string | null {
  const text = textOf(row, key);
  if (text === null) return null;
  const [, day, month, year] = /^(\d{2})-(\d{2})-(\d{4})$/.exec(text) ?? [];
  const iso = `${year}-${month}-${day}`;
  const time = Date.parse(`${iso}T00:00:00Z`);
  if (!day || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== iso) throw unreadable(`${key} was no date.`);
  return iso;
}

function needed<T>(value: T | null, what: string): T {
  if (value === null) throw unreadable(`the record gave no ${what}.`);
  return value;
}

const listed = (row: Row): ListedCompany => ({
  number: String(row.Brn),
  english: textOf(row, "English_Company_Name"),
  chinese: textOf(row, "Chinese_Company_Name"),
});

const NOTHING = {
  registered_office_address: null, date_of_incorporation: null, re_domiciliation_date: null, english_name: null, chinese_name: null,
  other_corporate_name: null, approved_name_in_hong_kong: null, approved_other_name_in_hong_kong: null,
  principal_place_of_business: null, place_of_incorporation: null, date_of_registration: null,
};

function localCompany(row: Row) {
  const english = textOf(row, "English_Company_Name");
  const chinese = textOf(row, "Chinese_Company_Name");
  return {
    ...NOTHING,
    company_name: needed(english ?? chinese, "name"),
    english_name: english,
    chinese_name: chinese,
    register_list: "live local companies",
    company_type: needed(textOf(row, "Company_Type"), "company type"),
    registered_office_address: textOf(row, "Address_of_Registered_Office"),
    date_of_incorporation: dateOf(row, "Date_of_Incorporation"),
    re_domiciliation_date: dateOf(row, "Re-domiciliation_Date"),
  };
}

function foreignCompany(row: Row) {
  return {
    ...NOTHING,
    company_name: needed(textOf(row, "Corporate_Name") ?? textOf(row, "Other_Corporate_Name_s"), "name"),
    other_corporate_name: textOf(row, "Other_Corporate_Name_s"),
    approved_name_in_hong_kong: textOf(row, "Approved_name_for_carrying_on_business_in_H.K._Corporate"),
    approved_other_name_in_hong_kong: textOf(row, "Approved_name_for_carrying_on_business_in_H.K._Other_Corporate"),
    register_list: "registered non-Hong Kong companies",
    company_type: needed(textOf(row, "Company_Type"), "company type"),
    principal_place_of_business: textOf(row, "Principal_Place_of_Business_in_H.K."),
    place_of_incorporation: textOf(row, "Place_of_Incorporation"),
    date_of_registration: dateOf(row, "Date_of_Registration"),
  };
}

// ── the two ways to ask ─────────────────────────────────────────────────────

interface Answer {
  number: string;
  list: List;
  company: ReturnType<typeof localCompany> | ReturnType<typeof foreignCompany>;
}

async function byNumber(search: Search, number: string): Promise<Answer> {
  const ask = async (list: List): Promise<Answer | null> => {
    const rows = await search(list, "Brn", number);
    if (rows === null || rows.length === 0) return null;
    if (rows.length !== 1 || rows[0].Brn !== number) throw unreadable("the record was not that of the number asked for.");
    return { number, list, company: list === "local" ? localCompany(rows[0]) : foreignCompany(rows[0]) };
  };
  let answer = (await ask("local")) ?? (await ask("foreign"));
  if (answer === null) {
    await confirmRegisterAnswers(search, "numbers");
    const [local, foreign] = await Promise.all([ask("local"), ask("foreign")]);
    answer = local ?? foreign;
  }
  if (answer !== null) return answer;
  throw new CapabilityRefusalError(
    `No confident Hong Kong company match for number ${number}: it is on neither list of the Companies Registry's open data, live local companies and registered non-Hong Kong companies. ` +
    "The lists leave out companies that were dissolved or struck off, so this does not show that the company never existed.",
    { field: "business_registration_number", fix: "Check the number on the company's own papers and send 'business_registration_number' again, or send 'company_name'." },
  );
}

async function byName(search: Search, asked: string): Promise<Answer> {
  const want = readName(asked);
  const rows: Row[] = [];
  /**
   * The companies whose name begins with each of these; null for the 400 page, once it came again after a known search worked.
   * With that second look goes `other`, another way to write a start that got the 400 page.
   */
  const read = async (starts: readonly string[], other: readonly string[] = []): Promise<(Row[] | null)[]> => {
    const ask = (start: string) => search("local", "Comp_name", start);
    let lists = await Promise.all(starts.map(ask));
    if (lists.includes(null)) {
      await confirmRegisterAnswers(search, starts.some((start, i) => lists[i] === null && start.includes(",")) ? "commaNames" : "names");
      lists = await Promise.all([...lists.map((list, i) => list ?? ask(starts[i])), ...other.map(ask)]);
    }
    for (const row of lists.flatMap((list) => list ?? [])) {
      const seen = rows.find((r) => r.Brn === row.Brn);
      if (seen === undefined) rows.push(row);
      else if (KEYS.local.some((key) => seen[key] !== row[key])) throw unreadable("it gave two different records with one number.");
    }
    return lists;
  };
  const isCut = (list: Row[] | null) => list !== null && list.length >= LIST_LIMIT;
  const companies = () => rows.map(listed).filter((c) => (c.english ?? c.chinese) !== null);

  let cut = (await read([want.base], sentStart(asked, want))).some(isCut);
  if (cut && want.form !== null) {
    // Together these hold every company with the name. One of them empty is usual; all of them empty says nothing, and the first list stays cut.
    const lists = await read(narrowerStarts(want));
    cut = lists.some(isCut) || lists.every((list) => list === null);
  } else if (!cut && companiesNamed(want, companies()).length === 0) {
    // For close names, and for a name with a sign in it that the register does not find as it was sent.
    const start = plainStart(want);
    if (start !== null) cut = isCut((await read([start]))[0]);
  }
  const { number } = theCompanyNamed(asked, { companies: companies(), cut });
  return { number, list: "local", company: localCompany(rows.find((row) => row.Brn === number)!) };
}

registerCapability("hong-kong-company-data", async (input: CapabilityInput) => {
  const hasNumber = isSent(input.business_registration_number);
  if (!hasNumber && !isSent(input.company_name)) {
    throw inputRefusal(
      "'business_registration_number' must be sent, or 'company_name'.",
      "business_registration_number",
      "Send 'business_registration_number' with the eight digits, e.g. 21318567, or send 'company_name' with the full registered name.",
    );
  }
  // The number decides when both are sent; the name is then not looked at.
  const number = hasNumber ? readNumber(input.business_registration_number) : null;
  const name = number === null ? readAskedName(input.company_name) : "";
  const search = openRegister();
  const answer = number !== null ? await byNumber(search, number) : await byName(search, name);
  const { company } = answer;

  const retrievedAt = new Date().toISOString();
  return {
    output: {
      business_registration_number: answer.number,
      company_name: company.company_name,
      english_name: company.english_name,
      chinese_name: company.chinese_name,
      other_corporate_name: company.other_corporate_name,
      approved_name_in_hong_kong: company.approved_name_in_hong_kong,
      approved_other_name_in_hong_kong: company.approved_other_name_in_hong_kong,
      register_list: company.register_list,
      company_type: company.company_type,
      registered_office_address: company.registered_office_address,
      principal_place_of_business: company.principal_place_of_business,
      place_of_incorporation: company.place_of_incorporation,
      date_of_incorporation: company.date_of_incorporation,
      re_domiciliation_date: company.re_domiciliation_date,
      date_of_registration: company.date_of_registration,
      jurisdiction: "HK",
      matched_by: number !== null ? "business_registration_number" : "company_name",
      retrieved_at: retrievedAt,
      attribution: ATTRIBUTION,
    },
    provenance: {
      source: UPSTREAM,
      source_url: "https://data.gov.hk/en-data/dataset/hk-cr-crdata-list-addr",
      fetched_at: retrievedAt,
      acquisition_method: "direct_api" as const,
      primary_source_reference: `${API}/${answer.list}/search?query[0][key1]=Brn&query[0][key2]=equal&query[0][key3]=${answer.number}&format=json`,
      license: "DATA.GOV.HK terms and conditions of use, version 1.2",
      license_url: "https://data.gov.hk/en/terms-and-conditions",
      attribution: ATTRIBUTION,
      source_note: "The register updates the data daily. Provided as is, without warranty.",
    },
  };
});
