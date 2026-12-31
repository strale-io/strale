import { extractCompanyName as extractSharedCompanyName } from "./lib/browserless-extract.js";
import { and, eq, isNull } from "drizzle-orm";
import { registerCapability, type CapabilityInput } from "./index.js";
import { ORG_NR, REGISTER_CHECKS, registerNumberFrom } from "../lib/register-number.js";
import { firstString } from "./lib/input-aliases.js";
import { getDb } from "../db/index.js";
import { eeDirectors, eeDirectorsSync } from "../db/schema.js";
import {
  MAX_FETCHED_API_RESPONSE_BYTES,
  readJsonWithLimit,
} from "../lib/resource-limits.js";
import { discardBody } from "../lib/safe-fetch.js";
import { noteUnknownEeRole, representingRoleGroup } from "../lib/ee-register-roles.js";
import { STRALE_USER_AGENT, asSourceBlocked, isBlockStatus, siteAccessRefusal } from "../lib/site-access.js";

// Estonian company data via ariregister.rik.ee — FREE, no auth
import { classifyNameMatch } from "../lib/company-name-match.js";
import { registerIdentifier } from "./lib/register-record.js";

const API = "https://ariregister.rik.ee/est/api";

interface LegalRepresentative {
  type: "person" | "organisation";
  name: string;
  role: string;
  role_code: string;
  role_group: string;
  date_of_birth: string | null;
  start_date: string | null;
}

function shapeName(personType: string, firstName: string | null, lastName: string | null): string {
  // For legal-entity directors (personType === "J") the business name
  // lands in last_name (upstream field `nimi_arinimi` is polymorphic).
  if (personType === "J") return (lastName ?? "").trim();
  return [firstName ?? "", lastName ?? ""].filter(Boolean).join(" ").trim();
}

async function fetchLegalRepresentatives(regCode: string): Promise<{
  representatives: LegalRepresentative[];
  otherRoles: number;
  oldestReadAt: Date | null;
}> {
  if (!regCode) return { representatives: [], otherRoles: 0, oldestReadAt: null };
  const db = getDb();
  const rows = await db
    .select({
      personType: eeDirectors.personType,
      roleCode: eeDirectors.roleCode,
      roleText: eeDirectors.roleText,
      firstName: eeDirectors.firstName,
      lastName: eeDirectors.lastName,
      startDate: eeDirectors.startDate,
      lastSyncedAt: eeDirectors.lastSyncedAt,
    })
    .from(eeDirectors)
    .where(and(eq(eeDirectors.entityRegCode, regCode), isNull(eeDirectors.endDate)));
  const reps: LegalRepresentative[] = [];
  let otherRoles = 0;
  let oldestReadAt: Date | null = null;
  for (const r of rows) {
    const name = shapeName(r.personType, r.firstName, r.lastName);
    if (!name) continue;
    if (!oldestReadAt || r.lastSyncedAt < oldestReadAt) oldestReadAt = r.lastSyncedAt;
    const roleGroup = representingRoleGroup(r.roleCode);
    if (!roleGroup) {
      noteUnknownEeRole(r.roleCode, r.roleText);
      otherRoles++;
      continue;
    }
    reps.push({
      type: r.personType === "J" ? "organisation" : "person",
      name,
      role: r.roleText,
      role_code: r.roleCode,
      role_group: roleGroup,
      // Always null in practice — RIK redacts DOB upstream since Nov 2024.
      // Field kept for canonical-shape parity with NO/CZ.
      date_of_birth: null,
      start_date: r.startDate ? String(r.startDate) : null,
    });
  }
  return { representatives: reps, otherRoles, oldestReadAt };
}

async function readLastCompletedImport(): Promise<Date | null> {
  const db = getDb();
  const rows = await db
    .select({ lastSuccessAt: eeDirectorsSync.lastSuccessAt })
    .from(eeDirectorsSync)
    .where(eq(eeDirectorsSync.id, 1))
    .limit(1);
  return rows[0]?.lastSuccessAt ?? null;
}

/**
 * Why `legal_representatives` holds what it holds. An empty list has different
 * meanings: the company has no entry, its entries are all in roles that do not
 * represent it, or our copy of the file is not complete. Only a completed import
 * can tell the first from the last, and a caller must never read our missing
 * copy as a fact about the company.
 *
 * A row that a later, interrupted import did not reach stays in the answer until
 * an import completes and removes what the file no longer has. So the date given
 * is that of the last completed import, or, before the first one, the oldest
 * date on which the returned company's rows were read.
 */
export function legalRepresentativesReason(
  count: number,
  lastCompletedAt: Date | null,
  cacheError: string | null,
  otherRoles = 0,
  oldestReadAt: Date | null = null,
): string {
  if (cacheError) {
    return `ee_directors cache query failed (${cacheError}); tier_1 data unaffected.`;
  }
  const importNote = lastCompletedAt
    ? `Last cache refresh: ${lastCompletedAt.toISOString()}.`
    : `No import of the file has completed yet${oldestReadAt ? `; these entries were read on or after ${oldestReadAt.toISOString()}` : ""}, ` +
      "so entries may be missing or out of date.";
  if (count > 0) {
    return (
      "Legal representatives sourced from RIK Ariregister Open Data " +
      "(ettevotja_rekvisiidid__kaardile_kantud_isikud, CC BY 4.0). " +
      "Only roles that represent the company are returned. This service does " +
      "not return the register's rules on acting alone or jointly. " +
      "Personal ID codes (isikukood) and date of birth are redacted by RIK " +
      "upstream since 2024-11-01 — fields kept null for canonical-shape parity. " +
      importNote
    );
  }
  if (otherRoles > 0) {
    return (
      `The register's open-data file lists ${otherRoles} active ${otherRoles === 1 ? "entry" : "entries"} for this ` +
      "registry code, none in a role that this service returns as representing the company. " +
      "This does not mean that the company has no representatives; check the register directly. " +
      importNote
    );
  }
  if (!lastCompletedAt) {
    return (
      "Legal representatives are unavailable from this service: no import of the RIK Ariregister " +
      "open-data file has completed. An empty list here says nothing about " +
      "whether this company has representatives; check the register directly."
    );
  }
  return (
    "The register's open-data file lists no active representative for this registry code and does not say why. " +
    importNote
  );
}

// Estonian registry code: 8 digits

function findRegCode(input: string): string | null {
  // An Estonian VAT number is EE and nine other digits. It is refused, never cut to eight.
  return registerNumberFrom(input, { lengths: [8], names: ["registrikood"], labels: ["EE", ORG_NR], groups: ["4-4"], valid: REGISTER_CHECKS.estonian }, "registry_code", "an Estonian registry code (8 digits)");
}

async function extractCompanyName(text: string): Promise<string> {
  // Shared helper: asks for NONE when no single company is named and refuses
  // (unbilled, not counted by the breaker) when the model answers in prose.
  // It reads ANTHROPIC_API_KEY; named here so check-cost-class-coherence still sees it.
  // cost-class-coherence-exempt: ANTHROPIC_API_KEY (free-text name only; a registration number skips it)
  return extractSharedCompanyName(text, "Estonian");
}

/**
 * Fetch the Äriregister API directly.
 *
 * Until 2026-10-24 any failure here — including the registry's own 403 to a
 * non-EU IP — was retried through Browserless "to bypass geo-restriction".
 * DEC-20261023-A puts retrying a blocked request through another route in the
 * never lane, so a block (401/403/407/429) now stops the call as the source
 * being unavailable to Strale, and every other failure surfaces as itself. If the registry refuses Strale's
 * egress region, the compliant routes are an EU-hosted deployment or RIK's
 * open-data files, not a proxy.
 */
async function fetchApi(path: string): Promise<unknown> {
  const url = `${API}${path}`;
  // unguarded-fetch-ok: fixed ariregister.rik.ee API host, not a caller URL
  const resp = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": STRALE_USER_AGENT },
    signal: AbortSignal.timeout(10000),
  });
  if (resp.ok) {
    // Was `return resp.json()` — awaitless, and therefore invisible to
    // #428's regex guard (#432).
    return await readJsonWithLimit(resp, MAX_FETCHED_API_RESPONSE_BYTES, "query");
  }
  await discardBody(resp, `ariregister HTTP ${resp.status}`);
  // The registry is the source Strale chose, so its block is Strale's source
  // being unavailable, not the caller's site refusing them (promise-audit T1
  // follow-up 46).
  if (isBlockStatus(resp.status)) throw asSourceBlocked(siteAccessRefusal(url, { kind: "http", status: resp.status }), url);
  throw new Error(`Äriregister API returned HTTP ${resp.status}.`);
}

/**
 * @param query      registry code or company name
 * @param isRegCode  true when `query` is an 8-digit registry code. A code is an
 *                   exact identifier, so the single result is authoritative. A
 *                   NAME is not: the autocomplete endpoint is fuzzy and ordered
 *                   by its own relevance, which is not ours — searching
 *                   "Tallink" returns "Tallink - City Spordiklubi" (a sports
 *                   club, reg 80405811) ahead of "Aktsiaselts Tallink Grupp"
 *                   (10238429). Taking results[0] on a name therefore hands the
 *                   caller a different legal entity with no signal that it did.
 */
async function searchCompany(query: string, isRegCode: boolean): Promise<Record<string, unknown>> {
  const data = (await fetchApi(`/autocomplete?q=${encodeURIComponent(query)}`)) as any;
  const results = data?.data;
  if (!results || results.length === 0) {
    throw new Error(
      isRegCode
        ? `No Estonian company found for registry code "${query}". The code is well-formed but is ` +
          `not in the Business Register — it may belong to a deregistered entity, or be a typo. ` +
          `Search by company_name instead if you are unsure of the code.`
        : `No Estonian company found matching "${query}".`,
    );
  }

  let c = results[0];
  if (!isRegCode) {
    // Score every candidate and accept only a real match, mirroring the
    // discipline in finnish/norwegian-company-data and us-company-data.
    let best: any = null;
    for (const cand of results) {
      const nm = cand?.name;
      if (typeof nm !== "string" || !nm) continue;
      const { match_confidence } = classifyNameMatch(query, nm);
      if (match_confidence === "exact") { best = cand; break; }
      if (match_confidence === "high" && !best) best = cand;
    }
    if (!best) {
      const closest = results
        .slice(0, 3)
        .map((r: any) => r?.name)
        .filter(Boolean)
        .join(", ");
      throw new Error(
        `No confident Estonian registry match for "${query}". The Business Register's search is ` +
          `fuzzy and returned only unrelated entities${closest ? ` (closest: ${closest})` : ""}. ` +
          `Provide the 8-digit registry code for an exact lookup.`,
      );
    }
    c = best;
  }
  // EE registry returns two code systems for legal_form depending on entity vintage:
  // legacy `liik` (1, 2, 3) and modern codes (4-10). Map both to canonical
  // human-readable labels so the wire shape is consistent across entities.
  // The "1 = AS" mapping is empirically validated against Bolt App Services AS
  // (17449106) and Aktsiaselts Tallink Grupp (10238429) in the 2026-05-15 audit
  // Batch 3 — both returned "1" pre-fix while modern AS entities use code "6".
  const legalForms: Record<string, string> = {
    "1": "AS (Public limited company)",
    "4": "FIE (Sole proprietor)",
    "5": "OÜ (Private limited company)",
    "6": "AS (Public limited company)",
    "7": "TÜ (General partnership)",
    "8": "UÜ (Limited partnership)",
    "9": "MTÜ (Non-profit association)",
    "10": "SA (Foundation)",
  };

  const statusMap: Record<string, string> = {
    R: "active",
    L: "in_liquidation",
    K: "deleted",
    N: "in_bankruptcy",
  };

  return {
    company_name: c.name || null,
    registry_code: registerIdentifier(c.reg_code, "The Estonian Business Register", c.name),
    business_type: legalForms[c.legal_form] || c.legal_form || null,
    address: c.legal_address || null,
    zip_code: c.zip_code || null,
    status: statusMap[c.status] || c.status || "unknown",
    historical_names: c.historical_names || [],
    registry_url: c.url || null,
    jurisdiction: "EE",
  };
}

registerCapability("estonian-company-data", async (input: CapabilityInput) => {
  // firstString skips blank strings, so an empty identifier field alongside a
  // real company_name resolves via the name instead of erroring on input the
  // route's anyOf already accepted. Alias surface matches the Nordic siblings.
  const raw = firstString(
    input,
    "registry_code", "company_name", "name", "query", "task",
  );
  if (!raw) {
    throw new Error(
      "'registry_code' or 'company_name' is required. Provide an Estonian registry code (8 digits) " +
        "or company name. Aliases accepted: name, query, task.",
    );
  }

  const trimmed = raw.trim();
  const regCode = findRegCode(trimmed);
  const query = regCode || (await extractCompanyName(trimmed));
  const output = await searchCompany(query, !!regCode);

  const regCodeForRef = (output.registry_code as string) || "";
  const primarySourceUrl = regCodeForRef
    ? `https://ariregister.rik.ee/eng/company/${regCodeForRef}`
    : "https://ariregister.rik.ee/eng";

  // Fetch legal_representatives from the ee_directors cache populated by
  // the nightly RIK Open Data ingest (`jobs/ingest-ee-directors.ts`). If
  // the cache hasn't been populated yet (fresh deploy before first
  // ingest tick), the query returns empty and we surface that explicitly
  // via tier_2_available_reason rather than silently dropping the field.
  let legalReps: LegalRepresentative[] = [];
  let otherRoles = 0;
  let oldestReadAt: Date | null = null;
  let lastCompletedAt: Date | null = null;
  let cacheError: string | null = null;
  try {
    lastCompletedAt = await readLastCompletedImport();
    const result = await fetchLegalRepresentatives(regCodeForRef);
    legalReps = result.representatives;
    otherRoles = result.otherRoles;
    oldestReadAt = result.oldestReadAt;
  } catch (err) {
    // degraded-ok: the live register data still answers the call; the reason text names the failed officer lookup and tier_2_available is false, so the empty list is never read as "no representatives".
    cacheError = err instanceof Error ? err.message : String(err);
  }

  // Evidence Tier framework labels + Tier 1 canonical aliases (DEC-20260518-A).
  // Resolves alias keys at runtime; only sets a canonical if not already present.
  {
    const o = output as Record<string, unknown>;
    if (o.legal_name === undefined) o.legal_name = (o.company_name ?? o.name);
    if (o.primary_registration_id === undefined) o.primary_registration_id = (o.company_number ?? o.registration_number ?? o.uen ?? o.fn_number ?? o.ico ?? o.krs_number ?? o.org_number ?? o.cnpj ?? o.reg_number ?? o.registry_code);
    if (o.status === undefined) {
    if (typeof o.company_status === "string") o.status = o.company_status;
    else if (o.is_active === true || o.active === true) o.status = "active";
    else if (o.is_active === false || o.active === false) o.status = "inactive";
  }
    if (o.legal_form === undefined) o.legal_form = (o.business_type ?? o.company_type ?? o.entity_type ?? o.legal_form_code ?? o.legal_form_id);
    if (o.registered_address === undefined) o.registered_address = (o.address ?? o.office_address);
    if (o.date_incorporated === undefined) o.date_incorporated = (o.incorporation_date ?? o.registered_date ?? o.registration_date ?? o.founded ?? o.uen_issue_date ?? o.registered_at);
    o.legal_representatives = legalReps;
    o.total_legal_representatives = legalReps.length;
    o.tier_2_available = legalReps.length > 0;
    o.tier_2_available_reason = legalRepresentativesReason(legalReps.length, lastCompletedAt, cacheError, otherRoles, oldestReadAt);
    o.ubo_availability = "unavailable_no_registry";
    o.ubo_availability_reason = "Programmatic UBO access not currently exposed by Ariregister at v1; verification pending public-source confirmation";
  }

  return {
    output,
    provenance: {
      source: "ariregister.rik.ee",
      source_url: "https://ariregister.rik.ee/eng",
      fetched_at: new Date().toISOString(),
      acquisition_method: "direct_api" as const,
      primary_source_reference: primarySourceUrl,
      license: "CC BY 4.0",
      license_url: "https://creativecommons.org/licenses/by/4.0/legalcode",
      attribution:
        "Source: e-Business Register (Centre of Registers and Information Systems / RIK), Estonia.",
      source_note:
        "Estonian e-Business Register open data is published by RIK under CC BY 4.0 via avaandmed.ariregister.rik.ee. Designated as an EU High-Value Dataset under Reg. (EU) 2023/138. legal_representatives[] populated from the daily-refreshed kaardile_kantud_isikud bulk dump per DEC-20260518-E.",
    },
  };
});
