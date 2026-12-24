import { COUNTRIES, resolveCountryAlpha2 } from "./iso-3166.js";

/**
 * Which country an invoice says its seller or buyer is in.
 *
 * Read from what the invoice states, in this order: a country field, the end
 * of the address, the country prefix of the VAT number. Null when none of them
 * says so. Nothing is inferred from a town, a currency or a phone number: the
 * caller is told that the country is unknown instead.
 */
export type InvoiceParty = "vendor" | "buyer";

const COUNTRY_FIELDS: Record<InvoiceParty, readonly string[]> = {
  vendor: ["vendor_country", "vendor_country_code", "seller_country", "seller_country_code", "supplier_country", "supplier_country_code"],
  buyer: ["buyer_country", "buyer_country_code", "customer_country", "customer_country_code"],
};

/** What a country calls itself, where that is not its English name. */
const OWN_NAMES: Record<string, string> = {
  osterreich: "AT", belgie: "BE", belgique: "BE", belgien: "BE", "българия": "BG", "κυπρος": "CY", cesko: "CZ", "ceska republika": "CZ",
  deutschland: "DE", danmark: "DK", eesti: "EE", "ελλαδα": "GR", espana: "ES", suomi: "FI", hrvatska: "HR", magyarorszag: "HU",
  eire: "IE", "republic of ireland": "IE", italia: "IT", lietuva: "LT", latvija: "LV", nederland: "NL", polska: "PL",
  slovenija: "SI", slovensko: "SK", sverige: "SE", schweiz: "CH", suisse: "CH", svizzera: "CH", norge: "NO",
  "united states of america": "US",
};
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/**
 * A country's name, not its code: "DE", "CA" and "IL" at the end of an address
 * are also Delaware, California and Illinois. Georgia is a US state as well.
 */
function countryByName(text: string): string | null {
  const name = fold(text).replace(/^the /, "").replace(/[\s.]+$/, "");
  if (["usa", "u.s.a", "u.s", "uk", "u.k", "uae"].includes(name)) return resolveCountryAlpha2(name.replace(/\./g, ""));
  if (name.length <= 3 || name === "georgia") return null;
  return OWN_NAMES[name] ?? resolveCountryAlpha2(name);
}

/** The country named as the last part of an address: "…, 164 40 Kista, Sweden", "…, Singapore 048616". */
function countryOfAddress(address: string): string | null {
  // A part without its postcode; a part that is only a postcode is not the country.
  const parts = address.split(/[,;\n]/).map((part) => part.trim().split(/\s+/).filter((word) => !/\d/.test(word)).join(" "));
  const last = parts.filter(Boolean).at(-1);
  if (!last) return null;
  return countryByName(last) ?? (/\bSingapore\s+\d{6}$/i.test(address.trim()) ? "SG" : null);
}

/** Every EU member's VAT prefix is its ISO code, except Greece's EL. */
export const EU_VAT_PREFIXES: ReadonlyMap<string, string> = new Map(
  COUNTRIES.filter((c) => c.eu_member).map((c) => [c.alpha_2 === "GR" ? "EL" : c.alpha_2, c.alpha_2]),
);

/**
 * The country a VAT number names. The prefix has to be followed by a digit, or
 * the whole number has to have the country's form: a Mexican tax number starts
 * with letters too, and "No. 123456789" is not Norwegian.
 */
function countryOfVatNumber(vat: string, hasOwnForm: (vat: string) => boolean): string | null {
  if (/^NO\d{9}MVA$/.test(vat)) return "NO";
  if (/^CHE\d/.test(vat)) return "CH";
  if (/^GB\d/.test(vat)) return "GB";
  const eu = EU_VAT_PREFIXES.get(vat.slice(0, 2));
  return eu && (/^(ATU|[A-Z]{2})\d/.test(vat) || hasOwnForm(vat)) ? eu : null;
}

/** ISO alpha-2, or null when the invoice does not say. `hasOwnForm` tells whether a number has its prefix's full VAT form. */
export function invoicePartyCountry(
  invoice: Record<string, unknown>,
  party: InvoiceParty,
  vat: string,
  hasOwnForm: (vat: string) => boolean,
): string | null {
  const address = invoice[`${party}_address`];
  const parts = address && typeof address === "object" ? (address as Record<string, unknown>) : {};
  const stated = [...COUNTRY_FIELDS[party].map((field) => invoice[field]), parts.country, parts.country_code];
  for (const value of stated) {
    const country = typeof value === "string" ? countryByName(value) ?? resolveCountryAlpha2(value) : null;
    if (country) return country;
  }
  return (typeof address === "string" ? countryOfAddress(address) : null) ?? countryOfVatNumber(vat, hasOwnForm);
}

export const isEuCountry = (code: string | null) => COUNTRIES.some((c) => c.alpha_2 === code && c.eu_member);
export const countryName = (code: string) => COUNTRIES.find((c) => c.alpha_2 === code)?.name ?? code;
