import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { meteredVendorFetch } from "../lib/metered-vendor-fetch.js";
import { logError } from "../lib/log.js";
import { DILISENSE_PEP_LISTS_QUERIED } from "./lib/dilisense-sources.js";
import { MAX_LISTED_MATCHES, hasLegalForm, parseBirthDate } from "./lib/screening-input.js";

/**
 * PEP screening of a company's officers (audit item 3, part two, 2026-12-21).
 *
 * The KYB bundles used to run pep-check on the company's own name, which a
 * PEP list can never match (a PEP is a person). This capability takes the
 * officer list a registry capability already returns (legal_representatives
 * objects or "Name (Role)" strings) and screens the people on it, up to
 * MAX_SCREENED, against the same Dilisense PEP data pep-check uses.
 *
 * What it does with the list, in order:
 * - drops entries the registry marks as an organisation, and names that end
 *   in a legal form (a corporate director or auditor);
 * - strips a trailing " (Role)" and turns "SURNAME, Given" into "Given SURNAME";
 * - drops duplicates (same name, case and accents ignored);
 * - puts directors, board members and managers ahead of other roles;
 * - screens the first MAX_SCREENED and reports every one it left out, and why.
 *
 * Any vendor failure fails the whole call, unbilled: a partial screen must not
 * read as a clean one.
 */

const DILISENSE_API = "https://api.dilisense.com/v1/checkIndividual";
export const MAX_SCREENED = 5;
const MAX_INPUT_ENTRIES = 200;

export type OfficerEntry = {
  name: string;
  role: string | null;
  date_of_birth: { iso: string; dilisense: string } | null;
};

export type SkippedOfficer = { name: string; role: string | null; reason: "organisation" | "duplicate" | "over_limit" | "no_name" };

const ROLE_SUFFIX = /\s*\(([^()]*)\)\s*$/;
const PRIORITY_ROLE =
  /direct|dagl|daglig|leder|styre|board|chair|geschäftsf|geschaftsf|vorstand|vorsitz|administrador|consejer|presiden|président|directeur|gérant|gerant|manag|ceo|chief|διευθ|πρόεδρ|προεδρ|διαχειρ/i;

function normaliseKey(name: string): string {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** "SMITH, John Paul" -> "John Paul SMITH". Any other shape is kept as is. */
function naturalOrder(name: string): string {
  const parts = name.split(",");
  if (parts.length !== 2) return name;
  const [last, first] = parts.map((p) => p.trim());
  if (!last || !first) return name;
  return `${first} ${last}`;
}

function safeBirthDate(raw: unknown): OfficerEntry["date_of_birth"] {
  try {
    return parseBirthDate(raw, "date_of_birth") ?? null;
  } catch {
    // A registry date in another shape narrows nothing; screen without it.
    return null;
  }
}

/**
 * Turn the registry's officer list into the people to screen, and the
 * entries left out. Pure; exported for tests.
 */
export function selectOfficers(raw: unknown[]): { screen: OfficerEntry[]; skipped: SkippedOfficer[] } {
  const skipped: SkippedOfficer[] = [];
  const candidates: Array<OfficerEntry & { priority: number; index: number }> = [];
  const seen = new Set<string>();

  raw.slice(0, MAX_INPUT_ENTRIES).forEach((entry, index) => {
    let name = "";
    let role: string | null = null;
    let dob: unknown = null;
    let markedOrg = false;

    if (typeof entry === "string") {
      name = entry;
    } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const e = entry as Record<string, unknown>;
      name = typeof e.name === "string" ? e.name : "";
      role = typeof e.role === "string" && e.role.trim() ? e.role.trim() : null;
      dob = e.date_of_birth ?? null;
      markedOrg = e.type === "organisation" || e.type === "organization" || e.type === "company";
    }

    name = name.trim();
    const suffix = name.match(ROLE_SUFFIX);
    if (suffix) {
      if (!role && suffix[1].trim()) role = suffix[1].trim();
      name = name.slice(0, suffix.index).trim();
    }
    name = naturalOrder(name).replace(/\s+/g, " ").trim();

    if (name.length < 2) {
      skipped.push({ name, role, reason: "no_name" });
      return;
    }
    if (markedOrg || hasLegalForm(name)) {
      skipped.push({ name, role, reason: "organisation" });
      return;
    }
    const key = normaliseKey(name);
    if (seen.has(key)) {
      skipped.push({ name, role, reason: "duplicate" });
      return;
    }
    seen.add(key);
    candidates.push({
      name,
      role,
      date_of_birth: safeBirthDate(dob),
      priority: role && PRIORITY_ROLE.test(role) ? 0 : 1,
      index,
    });
  });

  candidates.sort((a, b) => a.priority - b.priority || a.index - b.index);
  const screen = candidates.slice(0, MAX_SCREENED).map(({ name, role, date_of_birth }) => ({ name, role, date_of_birth }));
  for (const c of candidates.slice(MAX_SCREENED)) skipped.push({ name: c.name, role: c.role, reason: "over_limit" });
  return { screen, skipped };
}

type DilisenseRecord = {
  name: string;
  source_type: string;
  source_id: string;
  pep_type?: string;
  positions?: string[];
  citizenship?: string[];
  last_updated?: string;
};

async function screenOne(officer: OfficerEntry, key: string) {
  const params = new URLSearchParams({ names: officer.name, fuzzy_search: "1" });
  if (officer.date_of_birth) params.set("dob", officer.date_of_birth.dilisense);
  const res = await meteredVendorFetch("dilisense", `${DILISENSE_API}?${params}`, {
    headers: { "x-api-key": key },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const status = res.status;
    if (status >= 400 && status < 500 && status !== 429) {
      throw new Error(`Dilisense validation error: HTTP ${status}`);
    }
    throw new Error(`Dilisense screening API unavailable: HTTP ${status}`);
  }
  const data = (await res.json()) as { found_records?: DilisenseRecord[] };
  if (!Array.isArray(data.found_records)) {
    throw new Error("Dilisense screening API unavailable: answer had no found_records list");
  }
  const pep = data.found_records.filter((r) => r.source_type === "PEP");
  return {
    name: officer.name,
    role: officer.role,
    birth_date_filter: officer.date_of_birth?.iso ?? null,
    is_pep: pep.length > 0,
    match_count: pep.length,
    matches_truncated: pep.length > MAX_LISTED_MATCHES,
    matches: pep.slice(0, MAX_LISTED_MATCHES).map((r) => ({
      name: r.name,
      entity_id: r.source_id,
      classification: r.pep_type ?? null,
      positions: r.positions ?? [],
      countries: r.citizenship ?? [],
      last_updated_at: r.last_updated ?? null,
    })),
  };
}

registerCapability("officer-pep-screen", async (input: CapabilityInput) => {
  const raw = input.officers ?? input.legal_representatives ?? input.directors;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw inputRefusal(
      "'officers' is required: a list of the company's officers.",
      "officers",
      "Send 'officers' as a list of names, or of objects with 'name' (and optionally 'role', 'type' and 'date_of_birth' as YYYY-MM-DD).",
    );
  }

  const { screen, skipped } = selectOfficers(raw);
  const country = typeof input.country === "string" && input.country.trim() ? input.country.trim().toUpperCase() : null;

  if (screen.length === 0) {
    throw inputRefusal(
      "The officer list holds no person to screen (only organisations, duplicates or empty names).",
      "officers",
      "Send at least one natural person's name in 'officers'.",
    );
  }

  const key = process.env.DILISENSE_API_KEY;
  if (!key) {
    throw new Error("PEP screening unavailable: DILISENSE_API_KEY not configured.");
  }

  try {
    // One at a time: the vendor counts calls against a monthly quota and the
    // list is at most MAX_SCREENED long.
    const results = [];
    for (const officer of screen) results.push(await screenOne(officer, key));
    const pepOfficers = results.filter((r) => r.is_pep).map((r) => r.name);
    return {
      output: {
        any_pep: pepOfficers.length > 0,
        pep_officers: pepOfficers,
        screened_count: results.length,
        officers_received: raw.length,
        screen_limit: MAX_SCREENED,
        skipped_count: skipped.length,
        skipped,
        results,
        country_filter: country,
        country_filter_applied: false,
        lists_queried: DILISENSE_PEP_LISTS_QUERIED,
        source: "dilisense",
        screened_at: new Date().toISOString(),
      },
      provenance: { source: "dilisense.com", fetched_at: new Date().toISOString() },
    };
  } catch (err) {
    logError("officer-pep-screen-failed", err);
    throw err instanceof Error ? err : new Error(String(err));
  }
});
