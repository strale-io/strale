/**
 * Company names as the Hong Kong Companies Registry's open data writes them, and
 * the comparison that decides whether a search shows exactly one company with
 * the name a caller sent.
 *
 * A name counts as the same only when every character is the same, apart from
 * capitals, spacing and full-width letters. Two parts are read apart: the legal
 * form at the end, and the article, which the register writes at the end
 * ("EXAMPLE BANK LIMITED -THE-"). Either one decides when it was sent, and does
 * not matter when it was left out, as long as a single company has the name.
 * Another way to write a name ("&" or "and", a dot more or less) is only close.
 */
import { classifyNameMatch, nameCandidateRefusal } from "./company-name-match.js";
import { MAX_REFUSAL_CANDIDATES } from "./capability-refusal.js";

type Form = "limited" | "company limited";

export interface HongKongName {
  /** Capitals, one space between words, without the legal form and the article. */
  base: string;
  form: Form | null;
  article: boolean;
  chinese: boolean;
}

export const isChinese = (text: string): boolean => /\p{Script=Han}/u.test(text);
const tidy = (text: string) => text.normalize("NFKC").trim().replace(/\s+/g, " ").toUpperCase();

export function readName(name: string): HongKongName {
  let base = tidy(name);
  if (isChinese(base)) {
    const form: Form | null = /.有限公司$/u.test(base) ? "limited" : null;
    return { base: form ? base.slice(0, -4).trim() : base, form, article: false, chinese: true };
  }
  const written = base;
  base = base.replace(/ -THE-$/, "");
  let article = base !== written;
  if (!article && /^THE(?: |$)/.test(base)) {
    article = true;
    base = base.slice(4);
  }
  for (const [form, ending] of [["company limited", /^(.+) (?:CO\.?|COMPANY),? ?(?:LIMITED|LTD\.?)$/], ["limited", /^(.+?),? (?:LIMITED|LTD\.?)$/]] as const) {
    const start = ending.exec(base)?.[1];
    if (start) return { base: start, form, article, chinese: false };
  }
  return { base, form: null, article, chinese: false };
}

const same = (want: HongKongName, has: HongKongName) =>
  has.base === want.base && (want.form === null || has.form === want.form) && (!want.article || has.article);

/** What to ask the register for: names that begin with this. */
export const searchStart = (want: HongKongName): string => want.base;

/** Narrower starts for a list that was cut, together covering every company with the name in the form that was sent. */
export function narrowerStarts({ base, form, chinese }: HongKongName): string[] {
  if (form === null) return [];
  if (chinese) return [`${base}有限公司`];
  return form === "company limited" ? [`${base} CO`] : [`${base} LIMITED`, `${base}, LIMITED`];
}

/** The part before the first sign that is often written another way. Used to find close names; null when too short to help. */
export function plainStart(want: HongKongName): string | null {
  const start = (/^[\p{L}\p{N} ]+/u.exec(want.base.replace(/ AND .*$/, ""))?.[0] ?? "").trim();
  return start !== want.base && start.length >= (want.chinese ? 2 : 3) ? start : null;
}

export interface ListedCompany {
  number: string;
  /** The names the register gives, English first. Never empty. */
  names: string[];
}

export interface NameSearch {
  companies: readonly ListedCompany[];
  /** True when the register held names back, so that a company with the name can be absent from `companies`. */
  cut: boolean;
}

/** The register's name in the language that was asked in, for a comparison and for a refusal. */
const nameFor = (want: HongKongName, company: ListedCompany) =>
  company.names.find((n) => isChinese(n) === want.chinese) ?? company.names[0];

export const companiesNamed = (want: HongKongName, companies: readonly ListedCompany[]): ListedCompany[] =>
  [...new Map(companies.map((c) => [c.number, c])).values()].filter((c) => c.names.some((n) => same(want, readName(n))));

const SEND = "Send the number of the right company as 'business_registration_number'.";
const quote = (name: string) => `"${name.length > 160 ? `${name.slice(0, 160)}…` : name}"`;

/** The one company called `asked`. Refuses, uncharged, unless the search shows that there is exactly one. */
export function theCompanyNamed(asked: string, { companies, cut }: NameSearch): ListedCompany {
  const want = readName(asked);
  const exact = companiesNamed(want, companies);
  if (exact.length === 1 && !cut) return exact[0];

  const list = (some: readonly ListedCompany[]) =>
    some.slice(0, MAX_REFUSAL_CANDIDATES).map((c) => `${nameFor(want, c)} (${c.number})`).join("; ");
  const refuse = (message: string, some: readonly ListedCompany[], match: "exact" | "close") =>
    nameCandidateRefusal(`${message} ${SEND}`, "business_registration_number", some.map((c) => ({ name: nameFor(want, c), id: c.number, match })));
  const held = `the register has more names that begin like this than it shows${want.form === null ? " (the legal form, such as Limited, narrows the search)" : ""}`;

  if (exact.length > 1) {
    throw refuse(`Ambiguous Hong Kong company name ${quote(asked)}: ${exact.length} live companies found have it: ${list(exact)}.`, exact, "exact");
  }
  if (exact.length === 1) {
    throw refuse(`Ambiguous Hong Kong company name ${quote(asked)}: one company found has it, and ${held}, so another one can have it too: ${list(exact)}.`, exact, "exact");
  }
  const close = [...new Map(companies.map((c) => [c.number, c])).values()].filter((c) => {
    const has = readName(nameFor(want, c));
    return has.base === want.base || classifyNameMatch(asked, nameFor(want, c)).match_confidence !== "low";
  });
  const none = `No confident Hong Kong company match for ${quote(asked)}: no live local company found has exactly this name${cut ? `, and ${held}` : ""}.`;
  if (close.length > 0) throw refuse(`${none} Close names: ${list(close)}.`, close, "close");
  throw nameCandidateRefusal(
    `${none} Send the full registered name with its legal form, or the company's eight-digit number as 'business_registration_number'. A company registered abroad can only be looked up by its number.`,
    undefined, [],
  );
}
