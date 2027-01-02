/**
 * "Check a list": upload a CSV of email addresses, IBANs or websites, see the
 * most it can cost, pay from the Strale balance, download the file with the
 * answers added.
 *
 * It sells nothing new. Every check is an ordinary POST /v1/do call to a tool
 * already on sale, at that tool's own price, and a call that fails is not
 * charged (lib/lists/runner.ts). Email has two tools on sale, one address a
 * call or up to 100, and the account's free monthly calls cover only the first:
 * a list takes whichever makes the whole list cheaper with those counted, so
 * nobody pays more here than through the tool itself.
 *
 * VAT numbers are left out: the EU's VAT service (VIES) publishes no right to
 * volume use and blocks addresses it finds abusive, so a file of 1,000 of them
 * needs an answer from its operator first. Domain registration checks are left
 * out because the registries behind them limit automated volume. The three
 * tools below have no supplier: IBAN is arithmetic, email is DNS, and a website
 * is one HEAD request to the site itself.
 */
import { getDomain } from "tldts";
import { toFetchUrl } from "../target-input.js";

/**
 * The one launch switch, for the API and the website (apps/web reads this
 * constant at build through code-facts.ts). 0: every /v1/lists route answers
 * 404, nothing runs, /check-a-list is not built and the API document does not
 * name the routes. Switched on by the founder on 2027-01-02. Switching it off is
 * this one constant; stored files are deleted all the same (jobs/check-lists.ts).
 */
export const CHECK_A_LIST_LIVE = 1;

export function checkAListLive(): boolean {
  return Number(CHECK_A_LIST_LIVE) === 1;
}

/** Most data rows one file may carry, blank rows between them included. */
export const LIST_MAX_ROWS = 1_000;
/** Largest file, in bytes: the same as the body limit every /v1 route has. */
export const LIST_MAX_FILE_BYTES = 1_048_576;
export const LIST_MAX_COLUMNS = 200;
/** Addresses one email-validate-bulk call takes. */
export const LIST_GROUP_SIZE = 100;
/** Longer than any address, IBAN or web address worth checking. */
export const LIST_MAX_VALUE_CHARS = 2_048;
/** One added cell of the download, so 1,000 answers stay a file of a known size. */
export const LIST_MAX_ANSWER_CHARS = 2_048;
/** Lists one account may keep at a time, whatever their state. */
export const LIST_MAX_STORED_PER_ACCOUNT = 20;

/** Days a file and its results are kept after upload. Then both are deleted. */
export const LIST_KEEP_DAYS = 7;
/** Days an upload's Idempotency-Key keeps its meaning. Only its hash outlives the list. */
export const LIST_KEY_DAYS = 90;
/** Hours a file that was priced but never started is kept. */
export const LIST_QUOTE_KEEP_HOURS = 24;
/** A started list that has not finished by then stops, and can be continued. */
export const LIST_RUN_HOURS = 24;

/** Calls one list may have in flight, and starts per second. They do not count against the account's own calls per second. */
export const LIST_ACCOUNT_CONCURRENCY = 4;
export const LIST_ACCOUNT_STARTS_PER_SECOND = 4;
/** Calls all lists together may have in flight. */
export const LIST_GLOBAL_CONCURRENCY = 8;
/** One website gets one request at a time from all lists together, and at most one in this many seconds. */
export const LIST_SITE_SECONDS = 1;

export type ListCheck = "email" | "iban" | "website";

/** What one value got out of a call that succeeded. */
export type ValueAnswer = { cells: string[] } | { error: string };

export interface ListTool {
  check: ListCheck;
  slug: string;
  /** Most values one call takes. The price is per call. */
  perCall: number;
  /** The tool's input for these values. */
  input(values: readonly string[]): Record<string, unknown>;
  /** One answer per value, in order. */
  answers(output: Record<string, unknown>, values: readonly string[]): ValueAnswer[];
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
  /** What a row says when whoever had to answer did not. The tool's own text for that is written for developers. */
  noAnswer: string;
  /** The website a call goes to, for LIST_SITE_SECONDS. Null where no site is called. */
  site(value: string): string | null;
}

const text = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : "");

const noSite = () => null;
const MAIL_NOT_LOOKED_UP = "The domain's mail settings could not be looked up.";

/** The tool asks the domain's DNS, never the mailbox, so no cell says the address exists. */
function emailCells(o: Record<string, unknown>): string[] {
  if (o.format_valid === false) return ["Not valid", "This is not written as an email address.", "", ""];
  const shared = o.is_role_address === true ? "Yes" : "No";
  if (o.has_mx_records !== true) return ["Not valid", text(o.reason) ? "The domain says it accepts no email." : "The domain has no mail server.", shared, text(o.did_you_mean)];
  if (o.is_disposable === true) return ["Disposable", "The domain hands out temporary addresses.", shared, ""];
  return ["Domain accepts email", "", shared, ""];
}

const emailList = {
  check: "email",
  noun: "email address",
  plural: "email addresses",
  headerWords: ["email", "e-mail", "mail", "epost", "e-post"],
  looksRight(value) {
    const v = value.trim();
    const at = v.indexOf("@");
    return at > 0 && at === v.lastIndexOf("@") && !/\s/.test(v) && /[^.]\.[^.]/.test(v.slice(at + 1));
  },
  isValue: (v) => v.includes("@"),
  normalise: (v) => v.trim().toLowerCase(),
  columns: ["Strale result", "Strale reason", "Strale shared inbox", "Strale did you mean"],
  noAnswer: MAIL_NOT_LOOKED_UP,
  site: noSite,
} satisfies Partial<ListTool>;

const tools: readonly ListTool[] = [
  {
    ...emailList,
    slug: "email-validate",
    perCall: 1,
    input: ([email]) => ({ email }),
    answers: (o) => [{ cells: emailCells(o) }],
  },
  {
    ...emailList,
    slug: "email-validate-bulk",
    perCall: LIST_GROUP_SIZE,
    input: (values) => ({ emails: values }),
    answers(o, values) {
      const found = new Map((Array.isArray(o.results) ? (o.results as Record<string, unknown>[]) : []).map((r) => [String(r.email).toLowerCase(), r]));
      return values.map((v) => {
        const one = found.get(v);
        // The group is paid for once any of its domains answered, so a row that got no answer is not called free.
        return !one || one.mx_checked === false ? { error: MAIL_NOT_LOOKED_UP } : { cells: emailCells(one) };
      });
    },
  },
  {
    check: "iban",
    slug: "iban-validate",
    perCall: 1,
    input: ([iban]) => ({ iban }),
    noun: "IBAN",
    plural: "IBANs",
    headerWords: ["iban", "bank account", "account number", "kontonummer", "account"],
    looksRight: (v) => /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(v.replace(/[\s-]/g, "").toUpperCase()),
    isValue: (v) => /^[A-Z]{2}\d/i.test(v.trim()),
    normalise: (v) => v.replace(/[\s-]/g, "").toUpperCase(),
    columns: ["Strale result", "Strale reason", "Strale country", "Strale bank code"],
    noAnswer: "The check did not finish.",
    site: noSite,
    answers(o) {
      // Arithmetic only: nothing here says the account is open or whose it is.
      const error = text(o.error);
      const reason = o.valid === true ? "" : !error || error.includes("mod-97") ? "The check digits do not match." : error;
      return [{ cells: [o.valid === true ? "Valid IBAN" : "Not a valid IBAN", reason, text(o.country_code), text(o.bank_code)] }];
    },
  },
  {
    check: "website",
    slug: "url-health-check",
    perCall: 1,
    input: ([url]) => ({ url }),
    noun: "website",
    plural: "websites",
    headerWords: ["website", "web site", "domain", "url", "homepage", "web", "site", "hemsida"],
    looksRight: looksLikeWebsite,
    isValue: (v) => !/\s/.test(v.trim()) && /\S\.\S/.test(v),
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
    site(value) {
      try {
        const { hostname } = new URL(toFetchUrl(value));
        return (getDomain(hostname, { allowPrivateDomains: true }) ?? hostname).slice(0, 253);
      } catch {
        return null; // No address, so no request: the tool refuses it.
      }
    },
    answers(o) {
      const status = text(o.status_code);
      return [{ cells: [o.is_up === true ? "Website answers" : "Website answers with an error", o.is_up === true ? "" : `The site answered with HTTP status ${status}.`,
        text(o.final_url), status] }];
    },
  },
];

function looksLikeWebsite(value: string): boolean {
  const v = value.trim();
  if (!v.includes(".") || /\s/.test(v) || v.includes("@")) return false;
  try {
    const u = new URL(toFetchUrl(v));
    return /^https?:$/.test(u.protocol) && /\.[a-z][a-z0-9-]{1,62}\.?$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/** The last added column, on every list. */
export const CHECKED_AT_COLUMN = "Strale checked at (UTC)";

/** The tools on sale for one kind of check. All but what a call takes and gives back is the same for each. */
export function listTools(check: string): readonly ListTool[] {
  return tools.filter((t) => t.check === check);
}
export function listToolBySlug(slug: string): ListTool | null {
  return tools.find((t) => t.slug === slug) ?? null;
}
export const LIST_CHECKS: readonly ListCheck[] = [...new Set(tools.map((t) => t.check))];
