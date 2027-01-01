// Titles and descriptions of the company-check bundles that exist once per country.
import { COUNTRY_BUNDLE } from "../content/search-titles-compliance.ts";
import type { SearchTitle } from "../content/search-titles.ts";
import type { Solution } from "./types.ts";

/**
 * The per-country families. Both parts reuse the family's approved wording, and each description is
 * read from the bundle itself, so a country whose bundle has no VAT step or no register lookup does not claim one.
 */
export function countryBundle(s: Pick<Solution, "slug" | "name" | "description">): { words: SearchTitle; description: string } | null {
  const m = s.slug.match(COUNTRY_BUNDLE);
  const [family, country] = s.name.split(" — ");
  if (!m || !country) return null;
  const d = s.description;
  const company = d.match(/^(?:Quick|Comprehensive) verification of (an? [^.]+? company)\./)?.[1];
  const from = d.match(/^Fraud detection for (invoices from [^.]+? companies)\./)?.[1];
  const filer = /\bSEC\b/.test(d);
  const list = (xs: (string | false)[]) => xs.filter(Boolean).join(", ").replace(/, ([^,]+)$/, " and $1");
  const heading = `${family} API — ${country}`;
  if (m[1] === "kyb-essentials" && company) {
    return {
      words: [heading, filer ? "SEC lookup, sanctions" : "registry, sanctions, LEI"],
      description: `Quick verification of ${company}: ${list([filer ? "SEC filer lookup" : "official registry", /VAT registration/.test(d) && "VAT registration", "sanctions lists", "LEI status", /BODACC/.test(d) && "BODACC insolvency notices"])}.`,
    };
  }
  // Who the PEP screening covers differs by country, so the description says it and the title leaves PEP out.
  const pep = d.match(/\bPEP screening of (?:up to \d+ company officers|a contact person you name)/)?.[0];
  if (m[1] === "kyb-complete" && company && pep) {
    return {
      words: [heading, filer ? "SEC lookup, sanctions" : "registry, sanctions, media"],
      description: `Comprehensive verification of ${company}: ${filer ? "SEC filer lookup" : "registry"}, sanctions, adverse media, ${pep.replace("company officers", "officers")}, and a risk narrative.`,
    };
  }
  if (m[1] === "invoice-verify" && from) {
    return {
      words: [heading, "invoice fraud detection"],
      description: `Fraud detection for ${from}: checks ${list([filer ? "the company among SEC filers" : "the company", /VAT\)/.test(d) ? "IBAN, BIC, VAT" : "IBAN, BIC", "sanctions", "adverse media", "sender domain"])}.`,
    };
  }
  return null;
}
