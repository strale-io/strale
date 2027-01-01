/**
 * "Check a list": upload a CSV of email addresses, IBANs or websites, see the
 * most it can cost, pay from the Strale balance, download the file with the
 * answers added.
 *
 * It sells nothing new. Each distinct value is one ordinary POST /v1/do call
 * to a tool already on sale, at that tool's own price, and a call that fails
 * is not charged (lib/lists/runner.ts).
 *
 * VAT numbers are left out: the EU's VAT service (VIES) publishes no right to
 * volume use and blocks addresses it finds abusive, so a file of 1,000 of them
 * needs an answer from its operator first. Domain registration checks are left
 * out because the registries behind them limit automated volume. The three
 * tools below have no supplier: IBAN is arithmetic, email is DNS, and a website
 * is one HEAD request to the site itself.
 */
import { toFetchUrl } from "../target-input.js";

/**
 * The one launch switch, for the API and the website (apps/web reads this
 * constant at build through code-facts.ts). 0: every /v1/lists route answers
 * 404, nothing runs, and /check-a-list is not built. Turning it on is the
 * founder's: the page makes new public statements.
 */
export const CHECK_A_LIST_LIVE = 0;

export function checkAListLive(): boolean {
  return Number(CHECK_A_LIST_LIVE) === 1;
}

/** Most data rows one file may carry. */
export const LIST_MAX_ROWS = 1_000;
/** Largest file, in bytes: the same as the body limit every /v1 route has. */
export const LIST_MAX_FILE_BYTES = 1_048_576;
export const LIST_MAX_COLUMNS = 200;
/** Longer than any address, IBAN or web address worth checking. */
export const LIST_MAX_VALUE_CHARS = 2_048;
/** Lists one account may keep at a time, whatever their state. */
export const LIST_MAX_STORED_PER_ACCOUNT = 20;

/** Days a file and its results are kept after upload. Then both are deleted. */
export const LIST_KEEP_DAYS = 7;
/** Hours a file that was priced but never started is kept. */
export const LIST_QUOTE_KEEP_HOURS = 24;
/** A started list that has not finished by then stops, and can be continued. */
export const LIST_RUN_HOURS = 24;

/** Calls one list may have in flight, and starts per second. They do not count against the account's own calls per second. */
export const LIST_ACCOUNT_CONCURRENCY = 4;
export const LIST_ACCOUNT_STARTS_PER_SECOND = 4;
/** Calls all lists together may have in flight. */
export const LIST_GLOBAL_CONCURRENCY = 8;

export type ListCheck = "email" | "iban" | "website";

export interface ListTool {
  check: ListCheck;
  slug: string;
  /** The tool's input field the value goes in. */
  field: string;
  /** What one value is called, for messages. */
  noun: string;
  plural: string;
  /** Header words that name the column, lower case, most specific first. */
  headerWords: readonly string[];
  /** Does this cell look like the thing? Used to find the column and the header, never to refuse a row. */
  looksRight(value: string): boolean;
  /** Is this first cell a value, however badly written, and not a column name? A file without a header loses no row. */
  isValue(cell: string): boolean;
  /** Two cells that ask the same question get the same key, and are checked and charged once. */
  normalise(value: string): string;
  /** Headers of the added columns, and the cells for one answer. */
  columns: readonly string[];
  cells(output: Record<string, unknown>): string[];
  /** What a row says when whoever had to answer did not. The tool's own text for that is written for developers. */
  noAnswer: string;
}

const text = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : "");

const tools: readonly ListTool[] = [
  {
    check: "email",
    slug: "email-validate",
    field: "email",
    noun: "email address",
    plural: "email addresses",
    headerWords: ["email", "e-mail", "mail", "epost", "e-post"],
    looksRight: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()),
    isValue: (v) => v.includes("@"),
    normalise: (v) => v.trim().toLowerCase(),
    columns: ["Strale result", "Strale reason", "Strale shared inbox", "Strale did you mean"],
    noAnswer: "The domain's mail settings could not be looked up.",
    cells(o) {
      // The tool asks the domain's DNS, never the mailbox, so no cell says the address exists.
      if (o.format_valid === false) return ["Not valid", "This is not written as an email address.", "", ""];
      const shared = o.is_role_address === true ? "Yes" : "No";
      if (o.has_mx_records !== true) return ["Not valid", "The domain has no mail server.", shared, text(o.did_you_mean)];
      if (o.is_disposable === true) return ["Disposable", "The domain hands out temporary addresses.", shared, ""];
      return ["Domain accepts email", "", shared, ""];
    },
  },
  {
    check: "iban",
    slug: "iban-validate",
    field: "iban",
    noun: "IBAN",
    plural: "IBANs",
    headerWords: ["iban", "bank account", "account number", "kontonummer", "account"],
    looksRight: (v) => /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(v.replace(/[\s-]/g, "").toUpperCase()),
    isValue: (v) => /^[A-Z]{2}\d/i.test(v.trim()),
    normalise: (v) => v.replace(/[\s-]/g, "").toUpperCase(),
    columns: ["Strale result", "Strale reason", "Strale country", "Strale bank code"],
    noAnswer: "The check did not finish.",
    cells(o) {
      // Arithmetic only: nothing here says the account is open or whose it is.
      const error = text(o.error);
      const reason = o.valid === true ? "" : !error || error.includes("mod-97") ? "The check digits do not match." : error;
      return [o.valid === true ? "Valid IBAN" : "Not a valid IBAN", reason, text(o.country_code), text(o.bank_code)];
    },
  },
  {
    check: "website",
    slug: "url-health-check",
    field: "url",
    noun: "website",
    plural: "websites",
    headerWords: ["website", "web site", "domain", "url", "homepage", "web", "site", "hemsida"],
    looksRight: looksLikeWebsite,
    isValue: (v) => /^\S+\.\S+$/.test(v.trim()),
    normalise(v) {
      try {
        const u = new URL(toFetchUrl(v));
        u.hash = "";
        return u.href;
      } catch {
        return v.trim();
      }
    },
    columns: ["Strale result", "Strale reason", "Strale final address", "Strale HTTP status"],
    noAnswer: "The website did not answer.",
    cells(o) {
      const status = text(o.status_code);
      return [o.is_up === true ? "Website answers" : "Website answers with an error", o.is_up === true ? "" : `The site answered with HTTP status ${status}.`,
        text(o.final_url), status];
    },
  },
];

function looksLikeWebsite(value: string): boolean {
  const v = value.trim();
  if (!v || /\s/.test(v) || v.includes("@")) return false;
  try {
    const u = new URL(toFetchUrl(v));
    return /^https?:$/.test(u.protocol) && /\.[a-z][a-z0-9-]{1,62}\.?$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/** The last added column, on every list. */
export const CHECKED_AT_COLUMN = "Strale checked at (UTC)";

export function listTool(check: string): ListTool | null {
  return tools.find((t) => t.check === check) ?? null;
}
export function listToolBySlug(slug: string): ListTool | null {
  return tools.find((t) => t.slug === slug) ?? null;
}
export const LIST_CHECKS: readonly ListCheck[] = tools.map((t) => t.check);
