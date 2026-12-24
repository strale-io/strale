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
    attribution: `Source: Oesterreichische Nationalbank (OeNB), www.oenb.at, SEPA-Zahlungsverkehrs-Verzeichnis of ${OENB_BANKS_AS_OF}, used under CC BY 4.0 (terms of use of www.oenb.at, section 2.2). Strale kept the bank code, name and BIC of each entry.`,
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

type Names = Map<string, Set<string>>;
/** Per list: the names of each full BIC (11 characters), and of each first 8 characters. */
const NAMES_BY_BIC = (Object.keys(LISTS) as Country[]).map((country) => {
  const full: Names = new Map();
  const first8: Names = new Map();
  const put = (map: Names, key: string, name: string) => map.set(key, (map.get(key) ?? new Set()).add(name));
  for (const [name, bic] of Object.values(LISTS[country]) as [string, string | null][]) {
    if (!bic) continue;
    put(full, bic.padEnd(11, "X"), name);
    // "(Hoofdkas)" is the Belgian central bank's main cash office, not another bank.
    put(first8, bic.slice(0, 8), name.replace(/ \(Hoofdkas\)$/, ""));
  }
  return { country, full, first8 };
});

/**
 * The bank behind a BIC and the list that names it, or null when no list
 * settles it. Many Austrian banks share the first 8 characters and differ only
 * in the branch part, so an unknown branch is named only when all of them are
 * one bank. A list speaks for the branches of its own country only: the
 * Austrian one holds TEAMDE71TAT, the Austrian branch of a German bank, and
 * must not name that branch for the head office, TEAMDE71XXX.
 */
export function bankByBic(bic: string): { name: string; country: Country } | null {
  for (const { country, full, first8 } of NAMES_BY_BIC) {
    const names = full.get(bic.padEnd(11, "X")) ?? (bic.slice(4, 6) === country ? first8.get(bic.slice(0, 8)) : undefined);
    if (names) return names.size === 1 ? { name: [...names][0], country } : null;
  }
  return null;
}
