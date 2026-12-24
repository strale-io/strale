/**
 * Austria's and Belgium's official bank-code lists, used by iban-to-bank and
 * bank-bic-lookup. The rows are in bank-lists.data.json, built by
 * scripts/build-bank-lists.py from the two central banks' own files. The terms
 * checks are in vendor-terms.data.json; both ask for the credit below.
 */
import LISTS from "./bank-lists.data.json" with { type: "json" };

/** The dates the two files give themselves. */
export const OENB_BANKS_AS_OF = "2026-12-23";
export const NBB_BANKS_AS_OF = "2026-12-11";

type Country = keyof typeof LISTS;
export type ListedBank = { name: string; bic: string | null };

/** Provenance fields for an answer that rests on one of the lists. */
export const BANK_LIST_CREDIT: Readonly<Record<Country, { upstream_vendor: string; attribution: string; license_url: string }>> = {
  AT: {
    upstream_vendor: "oenb",
    attribution: `Source: Oesterreichische Nationalbank (OeNB), www.oenb.at, SEPA-Zahlungsverkehrs-Verzeichnis of ${OENB_BANKS_AS_OF}, licensed under CC BY 4.0. Strale kept the bank code, name and BIC of each entry.`,
    license_url: "https://creativecommons.org/licenses/by/4.0/",
  },
  BE: {
    upstream_vendor: "nbb",
    attribution: `Source: National Bank of Belgium (NBB), list of bank identification codes, version of ${NBB_BANKS_AS_OF}. The list is also available free of charge on the NBB's website, www.nbb.be.`,
    license_url: "https://www.nbb.be/en/disclaimer-and-legal-information/copyright-and-use-information",
  },
};

export function isListCountry(country: string): country is Country {
  return Object.hasOwn(LISTS, country);
}

/** The bank that holds a national bank code, or null when the list has none. */
export function bankByCode(country: string, code: string): ListedBank | null {
  if (!isListCountry(country)) return null;
  const banks = LISTS[country] as unknown as Record<string, [string, string | null]>;
  if (!Object.hasOwn(banks, code)) return null;
  const [name, bic] = banks[code];
  return { name, bic };
}

/** BIC (11 characters) to the names the list gives it. */
const NAMES_BY_BIC = new Map<string, Set<string>>();
/** The first 8 characters to every name under them. */
const NAMES_BY_BIC8 = new Map<string, Set<string>>();
for (const banks of Object.values(LISTS)) {
  for (const [name, bic] of Object.values(banks) as [string, string | null][]) {
    if (!bic) continue;
    for (const [map, key] of [[NAMES_BY_BIC, bic.padEnd(11, "X")], [NAMES_BY_BIC8, bic.slice(0, 8)]] as const) {
      map.set(key, (map.get(key) ?? new Set()).add(name));
    }
  }
}

/**
 * The bank behind an Austrian or Belgian BIC, or null when the list does not
 * settle it. Many Austrian banks share the first 8 characters and differ only
 * in the branch part, so an unknown branch is named only when all of them are
 * one bank.
 */
export function bankNameByBic(bic: string): string | null {
  const names = NAMES_BY_BIC.get(bic.padEnd(11, "X")) ?? NAMES_BY_BIC8.get(bic.slice(0, 8));
  return names?.size === 1 ? [...names][0] : null;
}
