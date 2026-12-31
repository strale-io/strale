import { COUNTRIES, resolveCountryAlpha2 } from "./iso-3166.js";

/**
 * Which country an invoice's seller or buyer is in.
 *
 * Read from what the invoice states, in this order: a country field, the end
 * of the address (a name, or a two-letter code that can only be a country), the
 * country prefix of the VAT number. Null when none of them settles it. Nothing is inferred from
 * a town, a currency or a phone number: the caller is told that the country is
 * unknown instead.
 */
export type InvoiceParty = "vendor" | "buyer";

const camel = (field: string) => field.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const countryFields = (...parties: string[]) =>
  parties.flatMap((p) => [`${p}_country`, `${p}_country_code`]).flatMap((field) => [field, camel(field)]);
const COUNTRY_FIELDS: Record<InvoiceParty, readonly string[]> = {
  vendor: countryFields("vendor", "seller", "supplier"),
  buyer: countryFields("buyer", "customer"),
};

/** What a country calls itself, where that is not its English name. */
const OWN_NAMES: Record<string, string> = {
  osterreich: "AT", belgie: "BE", belgique: "BE", belgien: "BE", "българия": "BG", "κυπρος": "CY", cesko: "CZ", "ceska republika": "CZ",
  deutschland: "DE", danmark: "DK", eesti: "EE", "ελλαδα": "GR", "ελλας": "GR", hellas: "GR", ellada: "GR", espana: "ES", suomi: "FI",
  hrvatska: "HR", magyarorszag: "HU", eire: "IE", "republic of ireland": "IE", italia: "IT", lietuva: "LT", latvija: "LV", nederland: "NL",
  polska: "PL", slovenija: "SI", slovensko: "SK", sverige: "SE", schweiz: "CH", suisse: "CH", svizzera: "CH", norge: "NO",
  "united states of america": "US", brasil: "BR",
};
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/** VAT prefixes that are not the country's ISO code. XI is Northern Ireland. */
const VAT_ONLY_CODES: Readonly<Record<string, string>> = { EL: "GR", XI: "GB" };
const countryByCode = (code: string) => VAT_ONLY_CODES[code] ?? resolveCountryAlpha2(code);

/**
 * A country's name, not its code: "DE", "CA" and "IL" at the end of an address
 * are also Delaware, California and Illinois. Georgia is a US state as well.
 * A name in two languages counts when both name the same country.
 */
function countryByName(text: string): string | null {
  const names = fold(text).split("/");
  const found = new Set(names.map((part) => {
    const name = part.trim().replace(/^the /, "").replace(/[\s.]+$/, "");
    if (["usa", "u.s.a", "u.s", "uk", "u.k", "uae"].includes(name)) return resolveCountryAlpha2(name.replace(/\./g, ""));
    if (name.length <= 3 || name === "georgia") return null;
    return OWN_NAMES[name] ?? resolveCountryAlpha2(name);
  }));
  return found.size === 1 ? [...found][0] : null;
}

const CONTACT_LABEL = "telephone|telefono|telefon|telefax|tel|phone|fax|mobile|mobil|mob|e-?mail|mail|website|web";
/** The end of the address, without the phone numbers, email and web addresses that follow it on many invoices. */
const withoutContact = (address: string) =>
  address
    .slice(-500)
    .replace(/\S+@\S+|(?:https?:\/\/|www\.)\S+/gi, " ")
    .replace(new RegExp(`(?<![\\p{L}\\d])(?:${CONTACT_LABEL})(?=[\\s.:]*(?:[+(\\d,;\\n]|$))[\\s.:]*[\\d+() /.-]*`, "giu"), " ")
    .replace(/\+\d[\d() /.-]{5,}/g, " ");

/** Words before a country's name that make it a street, a state or a town: "New Jersey", "Corso Italia". */
const NOT_THE_COUNTRY_AFTER = new Set((
  "new little west east port of de del della di du da do des via viale corso piazza largo avenida avda av avenue ave " +
  "calle carrer rue place plaza paseo rua boulevard blvd bd"
).split(" "));

/** The two-letter codes that end addresses in the US, Canada and Australia. */
const US_STATES = new Set((
  "AL AK AZ AR CA CO CT DC DE FL GA HI IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT NC ND NE NH NJ NM NV NY OH OK OR PA RI SC SD " +
  "TN TX UT VA VT WA WI WV WY"
).split(" "));
const OTHER_STATES = new Set("AB BC MB NB NL NS NT NU ON PE QC SK YT SA WA".split(" "));

/** "Attn: Kathy Ireland" names a person. */
const partsOf = (text: string) =>
  text.split(/[,;|\n]/).map((part) => part.trim()).filter((part) => part && !/^(?:attn|attention|c\/o|contact)\b/i.test(part));
const withoutNumbers = (part: string) => part.split(/\s+/).filter((word) => !/\d/.test(word)).join(" ");

/**
 * The country named at the end of an address: "…, 164 40 Kista, Sweden",
 * "10115 Berlin Germany", "Germany (DE)", "Singapore 048616"; or by the prefix
 * of its postcode: "DE-10115 Berlin".
 */
function countryOfAddress(address: string): string | null {
  const text = withoutContact(address).replace(/\((?!UK|USA|UAE)[A-Z]{2,3}\)/g, " ").replace(/[()]/g, " ").replace(/\s*\/\s*/g, "/");
  // A part that is only a postcode is not the country.
  const last = partsOf(text).filter((part) => withoutNumbers(part)).at(-1);
  if (!last) return null;
  const whole = countryByName(withoutNumbers(last));
  if (whole) return whole;
  const words = last.split(/\s+/);
  for (let i = 1; i < words.length; i++) {
    const name = words.slice(i).join(" ");
    const country = /\d/.test(name) ? null : countryByName(name);
    if (country && !NOT_THE_COUNTRY_AFTER.has(fold(words[i - 1]))) return country;
  }
  if (/\bSingapore\s+\d{6}$/i.test(text.trim())) return "SG";
  // "CA-90210 Beverly Hills" is a US address; "Wilmington, DE-19801" has no town after the postcode.
  const postcode = /(?:^|[,;|\n])\s*([A-Z]{2})-(?:\d{4,6}|\d{3} \d{2})(\s+[\p{L}]{2})?/u.exec(text);
  if (!postcode) return null;
  const [, code, town] = postcode;
  if (US_STATES.has(code) ? code !== "DE" || !town : code === "NO" && !town) return null;
  return countryByCode(code);
}

/** How the postcode and town before a code show that it is a country and not a US, Canadian or Australian state. */
const POSTCODE_BEFORE: Readonly<Record<string, RegExp>> = {
  DE: /^\d{5} \D+$/, NL: /^\d{4} ?[A-Z]{2} \D+$/, SK: /^\d{3} ?\d{2} \D+$/, MT: / [A-Z]{3} ?\d{4}$/,
};
const US_STREET = /\b(?:street|st|road|rd|avenue|ave|highway|hwy|boulevard|blvd|drive|dr|lane|ln|way|route|pike|parkway|pkwy)\b/i;

/**
 * The two-letter code that ends an address, "Barcelona, ES", where it can only
 * be a country. A code that is also a state needs the country's own postcode
 * before the town. Italian, Brazilian and Indian addresses end with codes too;
 * a tax number or postcode of those countries tells them apart.
 */
function countryOfAddressCode(address: string, vat: string): string | null {
  const text = withoutContact(address);
  const parts = partsOf(text);
  const code = parts.at(-1)?.replace(/\.$/, "") ?? "";
  if (!/^[A-Z]{2}$/.test(code) || parts.length < 2) return null;
  const town = parts.at(-2)!;
  const country = countryByCode(code);
  if (country && countryByName(withoutNumbers(town)) === country) return country;
  if (US_STATES.has(code) || OTHER_STATES.has(code)) {
    if (!POSTCODE_BEFORE[code]?.test(town) || US_STREET.test(town)) return null;
  }
  if (/\b\d{5}-\d{3}\b/.test(text) || (/\b\d{6}\b/.test(text) && !["RO", "SG", "CN"].includes(code))) return null;
  if (/^\d{8}\/?\d{6}$|^\d{2}[A-Z]{5}\d{4}/.test(vat)) return null;
  // Novara (NO) and Chieti (CH) have five-digit postcodes, Norway and Switzerland four.
  if ((code === "NO" || code === "CH") && /\d{5}/.test(town)) return null;
  return country;
}

/** Every EU member's VAT prefix is its ISO code, except Greece's EL. GR is a common mistake for it. */
const EU_VAT_PREFIXES: ReadonlyMap<string, string> = new Map([
  ...COUNTRIES.filter((c) => c.eu_member).map((c): [string, string] => [c.alpha_2, c.alpha_2]),
  ["EL", "GR"],
]);

/**
 * The country a VAT number names, also when the number has the wrong length.
 * After the prefix comes a digit; Austria, Spain and France may have a letter
 * or two first. A Mexican tax number also starts with letters, with a date after
 * them, so one of that shape counts only when it is a complete VAT number, and
 * "No. 123456789" is not Norwegian.
 */
function countryOfVatNumber(vat: string, hasOwnForm: (vat: string) => boolean): string | null {
  if (/^NO\d{9}MVA$/.test(vat)) return "NO";
  if (/^CHE\d/.test(vat)) return "CH";
  if (/^(GB|XI)\d/.test(vat)) return "GB";
  const eu = EU_VAT_PREFIXES.get(vat.slice(0, 2));
  if (!eu) return null;
  if (hasOwnForm(vat)) return eu;
  const mexican = /^[A-Z]{3,4}\d\d(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[A-Z0-9]{3}$/.test(vat);
  return !mexican && /^(ATU|ES[A-Z]|FR[A-Z0-9]{2}|[A-Z]{2})\d/.test(vat) ? eu : null;
}

/** ISO alpha-2, or null when nothing on the invoice settles it. `hasOwnForm` tells whether a number has its prefix's full VAT form. */
export function invoicePartyCountry(
  invoice: Record<string, unknown>,
  party: InvoiceParty,
  vat: string,
  hasOwnForm: (vat: string) => boolean,
): string | null {
  const address = invoice[`${party}_address`];
  const parts = address && typeof address === "object" ? (address as Record<string, unknown>) : {};
  const stated = [...COUNTRY_FIELDS[party].map((field) => invoice[field]), parts.country, parts.country_code, parts.countryCode];
  for (const value of stated) {
    if (typeof value !== "string") continue;
    const country = countryByCode(value.trim().toUpperCase()) ?? countryOfAddress(value);
    if (country) return country;
  }
  const text = typeof address === "string" ? address.trim() : "";
  const named = countryOfAddress(text);
  if (named) return named;
  const byNumber = countryOfVatNumber(vat, hasOwnForm);
  // Beside an Italian number the code is a province: "Firenze, FI". Otherwise the address goes before the number.
  return byNumber === "IT" ? "IT" : countryOfAddressCode(text, vat) ?? byNumber;
}

export const isEuCountry = (code: string | null) => COUNTRIES.some((c) => c.alpha_2 === code && c.eu_member);
export const countryName = (code: string) => COUNTRIES.find((c) => c.alpha_2 === code)?.name ?? code;
