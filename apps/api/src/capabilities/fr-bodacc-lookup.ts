import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal, MAX_REFUSAL_CANDIDATES } from "../lib/capability-refusal.js";
import { nameCandidateRefusal } from "../lib/company-name-match.js";
import {
  companiesClose,
  companiesNamed,
  nameRules,
  nameWithoutForm,
  quoteName,
  readCompanyName,
} from "../lib/exact-company-name.js";

/**
 * BODACC (Bulletin Officiel des Annonces Civiles et Commerciales) lookup.
 *
 * BODACC is the French government's official journal of all commercial-
 * registry events: insolvency proceedings, sales, registry modifications,
 * incorporations, strikeoffs, annual-accounts deposits.
 *
 * For Counterparty Assurance the primary value is the insolvency signal —
 * Procédures collectives (familleavis = "collective"). The executor
 * returns all announcement types for full history but elevates insolvency
 * count + most-recent-insolvency to top-level fields.
 *
 * Source: data.gouv.fr / Direction de l'information légale et
 * administrative. Free, no auth, CC-BY-2.0.
 */

const BODACC_API =
  "https://bodacc-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/annonces-commerciales/records";

const SIREN_RE = /^\d{9}$/;

type Announcement = {
  id: string;
  date: string;
  family: string;
  family_label: string;
  court: string | null;
  entity_name: string | null;
  city: string | null;
  postal_code: string | null;
  judgment: Record<string, unknown> | null;
  url: string | null;
};

function normalizeSiren(input: string): string {
  return input.replace(/\s+/g, "").trim();
}

function safeParseJson(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "string") return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function bodaccQuery(params: Record<string, string>): Promise<{ total_count: number; results: any[] }> {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${BODACC_API}?${qs}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`BODACC API returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as { total_count?: number; results?: any[] };
  return { total_count: data.total_count ?? 0, results: data.results ?? [] };
}

/**
 * Legal forms at the start or the end of a French company name: the companies of
 * the Code de commerce, book II (SA, SAS, SASU, SARL, EURL, SNC, SCS, SCA), the
 * civil companies (SCI, SCP, SCM, SC), the SEL forms, GIE and SE. Also without
 * accents.
 */
const FRENCH_NAMES = nameRules(
  [
    { form: "SA", written: ["sa", "société anonyme", "societe anonyme"] },
    { form: "SAS", written: ["sas", "société par actions simplifiée", "societe par actions simplifiee"] },
    { form: "SASU", written: ["sasu", "société par actions simplifiée unipersonnelle", "societe par actions simplifiee unipersonnelle"] },
    { form: "SARL", written: ["sarl", "sàrl", "société à responsabilité limitée", "societe a responsabilite limitee"] },
    { form: "EURL", written: ["eurl", "entreprise unipersonnelle à responsabilité limitée", "entreprise unipersonnelle a responsabilite limitee"] },
    { form: "SNC", written: ["snc", "société en nom collectif", "societe en nom collectif"] },
    { form: "SCS", written: ["scs", "société en commandite simple", "societe en commandite simple"] },
    { form: "SCA", written: ["sca", "société en commandite par actions", "societe en commandite par actions"] },
    { form: "SCI", written: ["sci", "société civile immobilière", "societe civile immobiliere"] },
    { form: "SCP", written: ["scp", "société civile professionnelle", "societe civile professionnelle"] },
    { form: "SCM", written: ["scm", "société civile de moyens", "societe civile de moyens"] },
    { form: "SC", written: ["sc", "société civile", "societe civile"] },
    { form: "SELARL", written: ["selarl", "société d'exercice libéral à responsabilité limitée", "societe d'exercice liberal a responsabilite limitee"] },
    { form: "SELAS", written: ["selas", "société d'exercice libéral par actions simplifiée", "societe d'exercice liberal par actions simplifiee"] },
    { form: "GIE", written: ["gie", "groupement d'intérêt économique", "groupement d'interet economique"] },
    { form: "SE", written: ["se", "société européenne", "societe europeenne"] },
  ],
  /^(?:(?:s\.?a\.?(?:s\.?(?:u\.?)?|r\.?l\.?)?|sàrl|e\.?u\.?r\.?l\.?|s\.?n\.?c\.?|s\.?c\.?[saipm]?\.?|s\.?e\.?l\.?a\.?(?:r\.?l\.?|s\.?)|g\.?i\.?e\.?)\s|soci[ée]t[ée]\s|entreprise unipersonnelle\s|groupement\s)/i,
);

/** The most notices one request to the dataset returns. */
const NAME_SEARCH_LIMIT = 100;

/** The word "et", which French writes "&" as well. */
const ET = /(?<![\p{L}\p{M}\p{N}])et(?![\p{L}\p{M}\p{N}])/giu;

/** A name as it is compared: "et" and "&" are one word. */
const folded = (name: string): string => name.replace(ET, "&");

/** The name as it can stand in a notice, for the search: with "&" and with "et". */
function spellings(text: string): string[] {
  const written = (word: string) => folded(text).replace(/\s*&\s*/g, ` ${word} `).trim();
  return folded(text).includes("&") ? [written("&"), written("et")] : [text];
}

const sirensOf = (notice: any): string[] => {
  const registre: unknown[] = Array.isArray(notice?.registre) ? notice.registre : [];
  return [...new Set(registre.map((s) => normalizeSiren(String(s))).filter((s) => SIREN_RE.test(s)))];
};

/**
 * The one SIREN whose notices carry exactly this name. Refuses, uncharged, when
 * none or more than one does, or when not every notice was read. BODACC names
 * private persons as well, so a refusal gives SIRENs and never a name from the
 * register.
 */
async function searchSirenByName(companyName: string): Promise<string> {
  // BODACC search-by-name uses the `commercant` field
  const { total_count, results } = await bodaccQuery({
    limit: String(NAME_SEARCH_LIMIT),
    where: spellings(nameWithoutForm(companyName, FRENCH_NAMES))
      .map((text) => `commercant like "${text.replace(/"/g, '\\"')}"`)
      .join(" or "),
    order_by: "dateparution desc",
  });
  const asked = folded(companyName);
  const notices = results
    .filter((r) => typeof r?.commercant === "string")
    .map((r) => {
      const company = { id: "", name: folded(r.commercant as string), organisation: false };
      return {
        sirens: sirensOf(r),
        form: readCompanyName(company.name, FRENCH_NAMES).form,
        named: companiesNamed(asked, [company], FRENCH_NAMES).length > 0,
        close: companiesClose(asked, [company], FRENCH_NAMES).length > 0,
      };
    });

  /** SIRENs of the notices, with the legal form where a name gives one. */
  const found = (matching: typeof notices) => {
    const sirens = new Map<string, string | null>();
    const add = (siren: string, form: string | null) => sirens.set(siren, sirens.get(siren) ?? form);
    for (const n of matching) if (n.sirens.length === 1) add(n.sirens[0]!, n.form);
    // A notice with several SIRENs does not say which one its name is. It adds
    // nothing when one of them is known by the name already.
    const single = new Set(sirens.keys());
    for (const n of matching) {
      if (n.sirens.length > 1 && !n.sirens.some((s) => single.has(s))) for (const s of n.sirens) add(s, null);
    }
    return [...sirens];
  };

  const exact = found(notices.filter((n) => n.named));
  const unread = total_count > results.length
    ? `only the newest ${results.length} of ${total_count} notices were read`
    : null;
  if (exact.length === 1 && unread === null) return exact[0]![0];

  const match = exact.length > 0 ? ("exact" as const) : ("close" as const);
  const offered = exact.length > 0 ? exact : found(notices.filter((n) => n.close));
  const labelled = offered.map(([siren, form]) => ({ name: `SIREN ${siren}${form ? ` (${form})` : ""}`, id: siren, match }));
  const listed = labelled.slice(0, MAX_REFUSAL_CANDIDATES).map((c) => c.name).join("; ");
  const quoted = quoteName(companyName);
  const send = "Send 'siren' with the 9-digit SIREN of the intended company.";

  if (exact.length > 0) {
    const why = exact.length > 1 ? `${exact.length} SIRENs carry this name` : `one SIREN found carries this name, and ${unread}, so another can carry it too`;
    throw nameCandidateRefusal(
      `Ambiguous French company name ${quoted}: ${why}: ${listed}. ${send}`,
      "siren", labelled,
    );
  }
  const { base, form } = readCompanyName(asked, FRENCH_NAMES);
  const withoutForm = form !== null && results.some((r) => {
    if (typeof r?.commercant !== "string") return false;
    const has = readCompanyName(folded(r.commercant), FRENCH_NAMES);
    return has.form === null && has.base === base;
  });
  const message =
    `No confident French company match for ${quoted} in BODACC notices: no notice found with a SIREN carries exactly this name` +
    `${unread ? `, and ${unread}` : ""}.` +
    `${listed ? ` Close names belong to: ${listed}.` : ""}` +
    `${withoutForm ? " A notice has the name without a legal form, so you can send it without the legal form." : ""} ${send}`;
  if (labelled.length > 0) throw nameCandidateRefusal(message, "siren", labelled);
  throw inputRefusal(message, "siren", "Send 'siren' as the company's 9-digit SIREN.");
}

function mapResult(r: any): Announcement {
  const reg = Array.isArray(r?.registre) ? r.registre : [];
  return {
    id: r?.id ?? "",
    date: r?.dateparution ?? "",
    family: r?.familleavis ?? "",
    family_label: r?.familleavis_lib ?? "",
    court: r?.tribunal ?? null,
    entity_name: r?.commercant ?? null,
    city: r?.ville ?? null,
    postal_code: r?.cp ?? null,
    judgment: safeParseJson(r?.jugement),
    url: r?.url_complete ?? null,
  };
}

registerCapability("fr-bodacc-lookup", async (input: CapabilityInput) => {
  // A SIREN or a date can arrive as a number. A name cannot be one.
  const textOf = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
  const sirenInput = textOf(input.siren);
  const companyName = typeof input.company_name === "string" ? input.company_name.trim() : "";
  const sinceDate = textOf(input.since_date);
  const limit = Math.min(Math.max(Number(input.limit) || 50, 1), 200);

  if (!sirenInput && !companyName) {
    throw new Error("'siren' or 'company_name' is required. Provide a 9-digit SIREN (with or without spaces) or a company name.");
  }

  let siren: string;
  if (sirenInput) {
    siren = normalizeSiren(sirenInput);
    if (!SIREN_RE.test(siren)) {
      throw new Error(`Invalid SIREN: "${sirenInput}". SIREN must be exactly 9 digits.`);
    }
  } else {
    siren = await searchSirenByName(companyName);
  }

  // Build where clause
  const whereParts: string[] = [`registre like "${siren}"`];
  if (sinceDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sinceDate)) {
      throw new Error(`Invalid since_date: "${sinceDate}". Must be ISO date YYYY-MM-DD.`);
    }
    whereParts.push(`dateparution >= "${sinceDate}"`);
  }

  const { total_count, results } = await bodaccQuery({
    limit: String(limit),
    where: whereParts.join(" AND "),
    order_by: "dateparution desc",
  });

  const announcements = results.map(mapResult);

  // The insolvency signal comes from its own query, filtered on the family and
  // not capped by the display `limit`; otherwise an old collective procedure
  // older than the newest `limit` announcements would read as "none".
  const insolvencyQuery = await bodaccQuery({
    limit: "100",
    where: [...whereParts, `familleavis="collective"`].join(" AND "),
    order_by: "dateparution desc",
  });
  const insolvencyAnnouncements = insolvencyQuery.results.map(mapResult).filter((a) => a.family === "collective");
  const insolvencyTotal = insolvencyQuery.total_count;
  const mostRecentInsolvency = insolvencyAnnouncements[0] ?? null;
  const mostRecentAny = announcements[0] ?? null;

  return {
    output: {
      siren,
      total_announcements: total_count,
      insolvency_count: insolvencyTotal,
      has_insolvency_filing: insolvencyTotal > 0,
      most_recent_announcement_date: mostRecentAny?.date ?? null,
      most_recent_insolvency: mostRecentInsolvency
        ? {
            date: mostRecentInsolvency.date,
            court: mostRecentInsolvency.court,
            judgment_type: (mostRecentInsolvency.judgment?.type as string) ?? null,
            judgment_nature: (mostRecentInsolvency.judgment?.nature as string) ?? null,
            judgment_date: (mostRecentInsolvency.judgment?.date as string) ?? null,
            summary: (mostRecentInsolvency.judgment?.complementJugement as string) ?? null,
            url: mostRecentInsolvency.url,
          }
        : null,
      announcements,
      data_source: "BODACC (Bulletin Officiel des Annonces Civiles et Commerciales)",
    },
    provenance: {
      source: "bodacc-datadila.opendatasoft.com",
      fetched_at: new Date().toISOString(),
    },
  };
});
