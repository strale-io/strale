/**
 * The country a caller sent with a company number or name. A register of one
 * country can hold another company with the same digits or the same name, so a
 * call that names another country is refused before any read.
 */
import { inputRefusal } from "./capability-refusal.js";
import { quoteFound } from "./register-number.js";

let namesCache: Set<string> | null = null;
function countryNames(): Set<string> {
  if (namesCache) return namesCache;
  const display = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  namesCache = new Set(letters.flatMap((a) => letters.map((b) => display.of(a + b)?.toUpperCase() ?? "")).filter(Boolean));
  return namesCache;
}

/** Whether a country field says one of `own`, a part of it ("GB-ENG"), or nothing. `own` is in capitals, its two-letter code first. */
export function isOwnCountry(value: unknown, own: readonly string[]): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== "string") return false;
  const text = value.trim().toUpperCase();
  return text === "" || own.includes(text) || text.startsWith(`${own[0]}-`);
}

/** The country sent with a call, when it is another one than `own`. */
export function otherCountryThan(input: Record<string, unknown>, own: readonly string[]): string | null {
  for (const field of ["country_code", "country", "jurisdiction"]) {
    const raw = input[field];
    if (typeof raw !== "string" || isOwnCountry(raw, own)) continue;
    const name = raw.trim().toUpperCase();
    if (/^[A-Z]{2,3}(?:-[A-Z0-9]{1,3})?$/.test(name) || countryNames().has(name)) return raw.trim();
  }
  return null;
}

export interface OwnRegister {
  /** "Norwegian" */
  adjective: string;
  /** What the country is called in a country field, in capitals, its two-letter code first. */
  own: readonly string[];
  /** The input field that takes a company's number. */
  idField: string;
}

/** Refuses, before any read, a call that names another country than the register's. */
export function refuseOtherCountry(input: Record<string, unknown>, { adjective, own, idField }: OwnRegister): void {
  const country = otherCountryThan(input, own);
  if (!country) return;
  throw inputRefusal(
    `'${idField}' must be the number of a company on the ${adjective} register, but the call was sent with the country "${quoteFound(country)}". Only the ${adjective} register is searched here, by number and by name.`,
    idField,
    `Send '${idField}' as the number of a company on the ${adjective} register, without another country.`,
  );
}
