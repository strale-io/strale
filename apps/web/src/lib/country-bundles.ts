// Titles and descriptions of the company-check bundles that exist once per country.
import { COUNTRY_BUNDLE } from "../content/search-titles-compliance.ts";
import type { SearchTitle } from "../content/search-titles.ts";
import type { Solution } from "./types.ts";

/**
 * The per-country families. Every check in the title and the description is there only because the bundle's own
 * description names it. Null, so the plain name stays, when too few of them are left to say what the bundle does.
 */
export function countryBundle(s: Pick<Solution, "slug" | "name" | "description">): { words: SearchTitle; description: string } | null {
  const family = s.slug.match(COUNTRY_BUNDLE)?.[1];
  const [name, country] = s.name.split(" — ");
  if (!family || !country) return null;
  const d = s.description;
  const named = (re: RegExp, words: string) => (re.test(d) ? [words] : []);
  const list = (xs: string[]) => xs.join(", ").replace(/, ([^,]+)$/, " and $1");
  const built = (covers: string[], opening: string | undefined, checks: string[]) =>
    opening && covers.length > 0 && checks.length > 1 ? { words: [`${name} API — ${country}`, covers.join(", ")] as SearchTitle, description: `${opening}: ${list(checks)}.` } : null;

  // US bundles look a company up among SEC filers, which is not a company registry.
  const filer = /\bSEC\b/.test(d);
  if (family === "invoice-verify") {
    const from = d.match(/^Fraud detection for (invoices from [^.]+? companies)\./)?.[1];
    const payment = d.match(/\bpayment details \(([^)]+)\)/)?.[1].split(/,\s*/) ?? [];
    return built(["invoice checks"], from && `Checks for ${from}`, [
      ...(filer ? ["the company among SEC filers"] : named(/\binvoicing company exists\b/, "the company")), ...payment,
      ...named(/\bsanctions\b/, "sanctions"), ...named(/\badverse media\b/, "adverse media"), ...named(/\bsender domain\b/, "sender domain"),
    ]);
  }
  const opening = d.match(/^((?:Quick|Comprehensive) verification of an? [^.]+? company)\./)?.[1];
  const lookup = (words: string) => (filer ? ["SEC filer lookup"] : named(/\b(?:official registry|registry verification)\b/i, words));
  const short = [...(filer ? ["SEC lookup"] : lookup("registry")), ...named(/\bsanctions\b/, "sanctions")];
  if (family === "kyb-essentials") {
    return built([...short, ...(filer ? [] : named(/\bLEI status\b/, "LEI"))], opening, [
      ...lookup("official registry"), ...named(/\bVAT registration\b/, "VAT registration"), ...named(/\bsanctions lists\b/, "sanctions lists"),
      ...named(/\bLEI status\b/, "LEI status"), ...named(/\bBODACC\b/, "BODACC insolvency notices"),
    ]);
  }
  // Who the PEP screening covers differs by country, so the description says it and the title leaves PEP out.
  const pep = d.match(/\bPEP screening of (?:up to \d+ company officers|a contact person you name)/)?.[0].replace("company officers", "officers");
  return built([...short, ...(filer ? [] : named(/\badverse media\b/, "media"))], opening, [
    ...lookup("registry"), ...named(/\bsanctions\b/, "sanctions"), ...named(/\badverse media\b/, "adverse media"), ...(pep ? [pep] : []), ...named(/\brisk narrative\b/, "a risk narrative"),
  ]);
}
