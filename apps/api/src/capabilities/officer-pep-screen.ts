import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { meteredVendorFetch } from "../lib/metered-vendor-fetch.js";
import { lookUpAllWithRetry } from "../lib/retry.js";
import { logError } from "../lib/log.js";
import { DILISENSE_PEP_LISTS_QUERIED } from "./lib/dilisense-sources.js";
import { MAX_LISTED_MATCHES, isClearlyCompany, mayBeCompany, parseBirthDate } from "./lib/screening-input.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";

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
 * - drops entries the registry marks as an organisation, and names that can
 *   only be a company's (a corporate director or auditor ending in Ltd, GmbH
 *   ...), and lists them in skipped. A form that can also be a surname or
 *   initials (SA, JSC, N.V. ...) or a name all in capitals does not drop an
 *   entry: a wasted screen costs less than an unscreened person;
 * - strips a trailing " (Role)" and turns "SURNAME, Given" into "Given SURNAME";
 * - drops duplicates (same name, case and accents ignored);
 * - puts directors, board members and managers ahead of other roles, and,
 *   within the same rank, names that may be a company's after the others, so
 *   corporate directors do not take the places of people;
 * - screens the first MAX_SCREENED and reports every one it left out, and why,
 *   and says in all_people_screened whether anyone was left unscreened.
 *
 * Any vendor failure fails the whole call, unbilled: a partial screen must not
 * read as a clean one.
 */

const DILISENSE_API = "https://api.dilisense.com/v1/checkIndividual";
export const MAX_SCREENED = 5;
/** Entries past this are not read; they are counted in not_read_count. */
export const MAX_INPUT_ENTRIES = 500;
const CALL_TIMEOUT_MS = 10_000;

export type OfficerEntry = {
  name: string;
  role: string | null;
  date_of_birth: { iso: string; dilisense: string } | null;
};

export type SkippedOfficer = { name: string; role: string | null; reason: "organisation" | "duplicate" | "over_limit" | "no_name" | "unreadable" };

const ROLE_SUFFIX = /\s*\(([^()]*)\)\s*$/;
const PRIORITY_ROLE =
  /(?<!in)direct|direkt|dagl|leder|styre|styrels|board|chair|geschäftsf|geschaftsf|vorstand|vorsitz|administrador|administrat|consejer|gerente|ordförande|ordforande|presiden|président|directeur|gérant|gerant|manag|ceo|chief|zarząd|zarzad|prezes|jednatel|juhat|johtaja|hallitu|amministrat|bestuur|διευθ|πρόεδρ|προεδρ|διαχειρ|μέλος|μελος/i;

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
    // degraded-ok: a local date parse, not a vendor call. A registry date in another shape is dropped, the person is still screened by name, and birth_date_filter reads null in the result.
    return null;
  }
}

/**
 * Turn the registry's officer list into the people to screen, and the
 * entries left out. Pure; exported for tests.
 */
export function selectOfficers(raw: unknown[]): { screen: OfficerEntry[]; skipped: SkippedOfficer[]; notReadCount: number } {
  const skipped: SkippedOfficer[] = [];
  const candidates: Array<OfficerEntry & { priority: number; mayBeCompany: boolean; index: number }> = [];
  // Name key -> birth dates seen ("" for none), and the candidate kept for
  // each. A later entry is the same person when it has a date already seen,
  // or when an undated entry of that name is already screened (a name-only
  // search covers every date). A later undated entry after a dated one is
  // screened too: the dated search was narrower.
  const seen = new Map<string, Map<string, OfficerEntry & { priority: number; mayBeCompany: boolean; index: number }>>();

  raw.slice(0, MAX_INPUT_ENTRIES).forEach((entry, index) => {
    let name = "";
    let role: string | null = null;
    let dob: unknown = null;
    let markedOrg = false;

    if (typeof entry === "string") {
      name = entry;
    } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const e = entry as Record<string, unknown>;
      markedOrg = e.type === "organisation" || e.type === "organization" || e.type === "company";
      if (typeof e.name !== "string" && !markedOrg && Object.keys(e).length > 0) {
        // An entry with content but no name field we can read may be a person:
        // it counts as unscreened, so the result never claims full coverage.
        skipped.push({ name: "", role: typeof e.role === "string" ? e.role : null, reason: "unreadable" });
        return;
      }
      name = typeof e.name === "string" ? e.name : "";
      role = typeof e.role === "string" && e.role.trim() ? e.role.trim() : null;
      dob = e.date_of_birth ?? null;
    } else if (entry !== null && entry !== undefined) {
      skipped.push({ name: "", role: null, reason: "unreadable" });
      return;
    }

    name = name.trim();
    const suffix = name.match(ROLE_SUFFIX);
    if (suffix) {
      if (!role && suffix[1].trim()) role = suffix[1].trim();
      name = name.slice(0, suffix.index).trim();
    }
    // Read as a company's name before reordering: "Acme, Inc." is one, "SE, Kim" is a person.
    const asGiven = name.replace(/\s+/g, " ").trim();
    name = naturalOrder(asGiven).replace(/\s+/g, " ").trim();

    if (name.length < 2) {
      skipped.push({ name, role, reason: "no_name" });
      return;
    }
    if (markedOrg || isClearlyCompany(asGiven)) {
      skipped.push({ name, role, reason: "organisation" });
      return;
    }
    const birth = safeBirthDate(dob);
    const key = normaliseKey(name);
    const date = birth?.iso ?? "";
    const priority = role && PRIORITY_ROLE.test(role) ? 0 : 1;
    const byDate = seen.get(key);
    const kept = byDate?.get(date) ?? byDate?.get("");
    const couldBeCompany = mayBeCompany(asGiven);
    if (kept) {
      // "KIM SE" listed again as "Kim Se" is a person's name.
      if (!couldBeCompany) kept.mayBeCompany = false;
      // Same person listed twice (e.g. director and secretary): keep the
      // higher-priority role so "directors first" still holds.
      if (priority < kept.priority) {
        kept.priority = priority;
        kept.role = role;
      }
      skipped.push({ name, role, reason: "duplicate" });
      return;
    }
    const candidate = { name, role, date_of_birth: birth, priority, mayBeCompany: couldBeCompany, index };
    if (byDate) byDate.set(date, candidate);
    else seen.set(key, new Map([[date, candidate]]));
    candidates.push(candidate);
  });

  candidates.sort((a, b) => a.priority - b.priority || Number(a.mayBeCompany) - Number(b.mayBeCompany) || a.index - b.index);
  const screen = candidates.slice(0, MAX_SCREENED).map(({ name, role, date_of_birth }) => ({ name, role, date_of_birth }));
  for (const c of candidates.slice(MAX_SCREENED)) skipped.push({ name: c.name, role: c.role, reason: "over_limit" });
  return { screen, skipped, notReadCount: Math.max(0, raw.length - MAX_INPUT_ENTRIES) };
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
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  if (!res.ok) {
    const status = res.status;
    if (status >= 400 && status < 500 && status !== 429) {
      throw new Error(`Dilisense validation error: HTTP ${status}`);
    }
    throw new Error(`Dilisense screening API unavailable: HTTP ${status}`);
  }
  const data = await readJsonWithLimit<{ found_records?: DilisenseRecord[] }>(res);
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
  const raw = [input.officers, input.legal_representatives, input.directors].find(
    (v): v is unknown[] => Array.isArray(v) && v.length > 0,
  );
  if (!raw) {
    throw inputRefusal(
      "'officers' is required: a list of the company's officers.",
      "officers",
      "Send 'officers' as a list of names, or of objects with a name (and optionally a role, a type and a date of birth as YYYY-MM-DD).",
    );
  }

  const { screen, skipped, notReadCount } = selectOfficers(raw);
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
    // In parallel, as sanctions-check does: at most MAX_SCREENED lookups, so the
    // whole screen stays inside the sync execution window. Quota use is the
    // same either way. A transient failure repeats that one person's lookup;
    // a lookup that still fails fails the call.
    const results = await lookUpAllWithRetry(screen, (officer) => screenOne(officer, key), "officer-pep-screen");
    const pepOfficers = [...new Set(results.filter((r) => r.is_pep).map((r) => r.name))];
    // Possible people left unscreened: over the limit, entries we could not
    // read, and entries past the read limit. Organisations, duplicates and
    // role-only entries are not people left out.
    const unscreenedPeople =
      skipped.filter((s) => s.reason === "over_limit" || s.reason === "unreadable").length + notReadCount;
    return {
      output: {
        any_pep: pepOfficers.length > 0,
        all_people_screened: unscreenedPeople === 0,
        unscreened_count: unscreenedPeople,
        pep_officers: pepOfficers,
        screened_count: results.length,
        officers_received: raw.length,
        not_read_count: notReadCount,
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
