import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { REGISTER_CHECKS, registerNumberFrom } from "../lib/register-number.js";
import { deriveVatFR } from "../lib/vat-derivation.js";
import { pickByName as pickByNameShared } from "../lib/company-name-match.js";
import { extractCompanyName } from "./lib/browserless-extract.js";

// French company data via recherche-entreprises.api.gouv.fr — FREE, no auth
const API = "https://recherche-entreprises.api.gouv.fr";

// SIREN: 9 digits; SIRET: 14 digits

// Cap directors at 50. Typical major French entities have 15-20 directors;
// the prior cap of 3 was empirically too aggressive (audit:
// apps/api/docs/fr-directors-truncation-2026-05-15.md). 50 covers the long
// tail without pathological payload growth, preserving directors_truncated /
// total_directors honesty for state entities, mutuelles, etc.
const DIRECTORS_CAP = 50;

/** A French VAT number: FR, two key characters and the SIREN. */
const VAT_WITH_SIREN_RE = /(?<![\p{L}\d])FR[ .-]?[0-9A-Z]{2}[ .-]?(\d{3}[ .-]?\d{3}[ .-]?\d{3})(?![\p{L}\d]|[ .-]\d)/iu;

function findSiren(input: string): string | null {
  // "RCS Paris B 999 999 998" is the older way to write a SIREN.
  const digits = registerNumberFrom(
    input,
    { lengths: [9, 14], names: ["SIREN", "SIRET"], labels: ["FR", "B"], same: (d) => d.slice(0, 9), groups: ["3-3-3", "3-3-3-5", "9-5"], holder: VAT_WITH_SIREN_RE, valid: REGISTER_CHECKS.french },
    "siren",
    "a 9-digit SIREN or 14-digit SIRET",
  );
  return digits && digits.slice(0, 9);
}


async function fetchResults(query: string, perPage: number): Promise<any[]> {
  const url = `${API}/search?q=${encodeURIComponent(query)}&page=1&per_page=${perPage}`;
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`French API returned HTTP ${response.status}`);
  const data = (await response.json()) as any;
  return Array.isArray(data?.results) ? data.results : [];
}

function shapeCompany(c: any): Record<string, unknown> {
  const siege = c.siege || {};

  // company_name and siren: null instead of "" when missing — empty string
  // implies "we got a value, it was empty" rather than "the source omitted
  // the field" (DEC-20260428-B).
  // Directors: cap at DIRECTORS_CAP (50). directors_truncated / total_directors
  // preserve honest disclosure for the rare 50+ case.
  const allDirectors = Array.isArray(c.dirigeants) ? c.dirigeants : [];
  const directors = allDirectors.slice(0, DIRECTORS_CAP).map((d: any) =>
    `${d.prenoms || ""} ${d.nom || ""}`.trim() + (d.qualite ? ` (${d.qualite})` : ""),
  );

  const status = c.etat_administratif === "A" ? "active" : c.etat_administratif === "C" ? "closed" : c.etat_administratif || "unknown";

  return {
    company_name: c.nom_complet || c.nom_raison_sociale || null,
    siren: c.siren || null,
    siret: siege.siret || null,
    business_type: c.nature_juridique || null,
    address: siege.adresse || siege.geo_adresse || null,
    city: siege.libelle_commune || null,
    postal_code: siege.code_postal || null,
    activity_code: c.activite_principale || siege.activite_principale || null,
    creation_date: c.date_creation || null,
    employee_range: c.tranche_effectif_salarie || null,
    status,
    // The source holds the administrative state only; a company in court-ordered liquidation is still "A".
    status_note: status === "active"
      ? "Open in the French business register. This does not show insolvency proceedings; use french-insolvency-check for those."
      : null,
    vat_number: c.siren ? deriveVatFR(c.siren) : null,
    directors,
    directors_truncated: allDirectors.length > DIRECTORS_CAP,
    total_directors: allDirectors.length,
  };
}

/**
 * Credit for the two registers behind the API: Insee's Sirene and INPI's RNE. Both licences ask for
 * the source and the date it was last updated. A company can also object to marketing use of its
 * data (Code de commerce, R.123-320); the answer passes that on.
 */
export function frenchCredit(c: any): Record<string, string> {
  const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? `, updated ${v.slice(0, 10)}` : "");
  return {
    attribution: `Insee, base Sirene${day(c?.date_mise_a_jour_insee)}; INPI, Registre national des entreprises${day(c?.date_mise_a_jour_rne)}.`,
    license: "Licence Ouverte 2.0 (Sirene); INPI RNE reuse licence",
    license_url: "https://github.com/etalab/licence-ouverte/blob/master/LO.md",
    ...(c?.opposition_diffusion_commerciale === true
      ? { source_note: "This company has objected to the use of its register data for marketing (Code de commerce, R.123-320)." }
      : {}),
  };
}

/** Identifier path — SIREN/SIRET is an exact key, so the single hit is authoritative. Unchanged behaviour. */
async function lookupBySiren(siren: string): Promise<any> {
  const results = await fetchResults(siren, 1);
  if (results.length === 0) {
    throw new Error(`No French company found matching "${siren}".`);
  }
  return results[0];
}

export interface FrNameResolution {
  company: any;
  matchConfidence: "exact" | "high";
}

/**
 * Name path: recherche-entreprises.api.gouv.fr's `/search` does its own
 * relevance scoring, but that relevance is not identity — searching "Total"
 * returns the small SAS literally named TOTAL ahead of any oil-major
 * subsidiary, and a generic query can surface an unrelated entity with a
 * partially-matching name. Taking results[0] unconditionally hands the
 * caller a different legal entity with no signal that it did (the #161
 * wrong-company class already fixed for NO/FI/EE/DE/CH). Score every
 * candidate in the page (max per_page = 25, API-enforced) and refuse when
 * nothing genuinely matches, same discipline as the sibling registries.
 *
 * Thin field-mapping wrapper: the bucket/score/refuse logic itself now lives
 * once in company-name-match.ts (consolidated 2026-08-14, was duplicated
 * four ways — see that module's pickByName doc comment). The shared function
 * hands back the winning candidate itself (`resolved.candidate`), so this
 * wrapper only renames it to the `{ company, matchConfidence }` shape
 * french-company-data.test.ts already exercises — no second scan needed.
 */
export function pickByName(query: string, results: any[]): FrNameResolution {
  const resolved = pickByNameShared(
    query,
    results,
    (c) => c?.nom_complet || c?.nom_raison_sociale,
    (c) => c?.siren,
    {
      subjectLabel: "French company",
      idField: "siren",
      disambiguationHint: "Provide the SIREN (9 digits) or SIRET (14 digits) to disambiguate.",
      noMatchLabel: "French registry",
      searchDescription: "recherche-entreprises.api.gouv.fr's search",
      noMatchHint: "Provide the SIREN (9 digits) or SIRET (14 digits) for an exact lookup.",
    },
  );
  return { company: resolved.candidate, matchConfidence: resolved.matchConfidence };
}

async function lookupByName(query: string): Promise<{ output: Record<string, unknown>; credit: Record<string, string>; matchConfidence: "exact" | "high" }> {
  const results = await fetchResults(query, 25);
  if (results.length === 0) {
    throw new Error(`No French company found matching "${query}".`);
  }
  const resolved = pickByName(query, results);
  return { output: shapeCompany(resolved.company), credit: frenchCredit(resolved.company), matchConfidence: resolved.matchConfidence };
}

registerCapability("french-company-data", async (input: CapabilityInput) => {
  const raw = (input.siren as string) ?? (input.company_name as string) ?? (input.task as string) ?? "";
  if (typeof raw !== "string" || !raw.trim()) {
    throw inputRefusal("'siren' or 'company_name' is required. Provide a SIREN (9 digits), SIRET (14 digits), or company name.", "siren", "Send 'siren' as a 9-digit SIREN or 14-digit SIRET, or 'company_name' as a company name.");
  }

  const trimmed = raw.trim();
  const siren = findSiren(trimmed);
  let output: Record<string, unknown>;
  let credit: Record<string, string>;
  if (siren) {
    const found = await lookupBySiren(siren);
    output = shapeCompany(found);
    credit = frenchCredit(found);
  } else {
    const query = await extractCompanyName(trimmed, "French");
    const resolved = await lookupByName(query);
    output = resolved.output;
    credit = resolved.credit;
    output.match_confidence = resolved.matchConfidence;
  }

  // Evidence Tier framework labels + Tier 1 canonical aliases (DEC-20260518-A).
  // Resolves alias keys at runtime; only sets a canonical if not already present.
  {
    const o = output as Record<string, unknown>;
    if (o.legal_name === undefined) o.legal_name = (o.company_name ?? o.name);
    if (o.primary_registration_id === undefined) o.primary_registration_id = (o.company_number ?? o.registration_number ?? o.uen ?? o.fn_number ?? o.ico ?? o.krs_number ?? o.org_number ?? o.cnpj ?? o.reg_number ?? o.siren);
    if (o.status === undefined) {
    if (typeof o.company_status === "string") o.status = o.company_status;
    else if (o.is_active === true || o.active === true) o.status = "active";
    else if (o.is_active === false || o.active === false) o.status = "inactive";
  }
    if (o.legal_form === undefined) o.legal_form = (o.business_type ?? o.company_type ?? o.entity_type ?? o.legal_form_code ?? o.legal_form_id);
    if (o.registered_address === undefined) o.registered_address = (o.address ?? o.office_address);
    if (o.date_incorporated === undefined) o.date_incorporated = (o.incorporation_date ?? o.registered_date ?? o.registration_date ?? o.founded ?? o.uen_issue_date ?? o.registered_at);
    if (o.legal_representatives === undefined) o.legal_representatives = o.directors;
    o.tier_2_available = true;
    o.tier_2_available_reason = "Legal representatives extracted from INPI Registre national des entreprises (RNE) via recherche-entreprises.api.gouv.fr.";
    o.ubo_availability = "restricted";
    o.ubo_availability_reason = "RBE (Registre des bénéficiaires effectifs) access restricted post-CJEU 2022";
  }

  return {
    output,
    provenance: {
      source: "recherche-entreprises.api.gouv.fr",
      fetched_at: new Date().toISOString(),
      ...credit,
    },
  };
});
