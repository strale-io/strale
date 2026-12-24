import { and, eq, isNull } from "drizzle-orm";
import { registerCapability, type CapabilityInput } from "./index.js";
import { companyNameInText, plainCompanyName } from "./lib/company-name-input.js";
import { firstString } from "./lib/input-aliases.js";
import { getDb } from "../db/index.js";
import { eeDirectors, eeDirectorsSync } from "../db/schema.js";
import {
  MAX_FETCHED_API_RESPONSE_BYTES,
  readJsonWithLimit,
} from "../lib/resource-limits.js";
import { discardBody } from "../lib/safe-fetch.js";
import { STRALE_USER_AGENT, asSourceBlocked, isBlockStatus, siteAccessRefusal } from "../lib/site-access.js";

// Estonian company data via ariregister.rik.ee — FREE, no auth
import { ORG_NR, REGISTER_CHECKS, registerNumberFrom } from "../lib/register-number.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { refuseOtherCountry } from "../lib/country-sent.js";
import {
  holdsWords,
  isMeantAsNumber,
  nameRules,
  nameWithoutForm,
  readCompanyName,
  theCompanyNamed,
  type FoundCompany,
  type LegalForm,
} from "../lib/exact-company-name.js";
import { isSent, shownValue } from "../lib/name-in-number-field.js";
import { isRecord, unreadable } from "../lib/register-read.js";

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

// RIK role-code → semantic group. Forward-compat: any code not listed
// maps to "other". Kept conservative — only the well-known governance
// codes are explicitly tagged.
const ROLE_GROUPS: Record<string, string> = {
  JUHL: "management_board",
  NOOK: "supervisory_council",
  PROK: "procuration",
  LIK: "liquidation",
  PR: "management_board",
};

function deriveRoleGroup(roleCode: string): string {
  return ROLE_GROUPS[roleCode] ?? "other";
}

function shapeName(personType: string, firstName: string | null, lastName: string | null): string {
  // For legal-entity directors (personType === "J") the business name
  // lands in last_name (upstream field `nimi_arinimi` is polymorphic).
  if (personType === "J") return (lastName ?? "").trim();
  return [firstName ?? "", lastName ?? ""].filter(Boolean).join(" ").trim();
}

async function fetchLegalRepresentatives(regCode: string): Promise<{
  representatives: LegalRepresentative[];
  lastSyncedAt: Date | null;
}> {
  if (!regCode) return { representatives: [], lastSyncedAt: null };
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
  let maxSynced: Date | null = null;
  for (const r of rows) {
    const name = shapeName(r.personType, r.firstName, r.lastName);
    if (!name) continue;
    reps.push({
      type: r.personType === "J" ? "organisation" : "person",
      name,
      role: r.roleText,
      role_code: r.roleCode,
      role_group: deriveRoleGroup(r.roleCode),
      // Always null in practice — RIK redacts DOB upstream since Nov 2024.
      // Field kept for canonical-shape parity with NO/CZ.
      date_of_birth: null,
      start_date: r.startDate ? String(r.startDate) : null,
    });
    if (r.lastSyncedAt && (!maxSynced || r.lastSyncedAt > maxSynced)) {
      maxSynced = r.lastSyncedAt;
    }
  }
  return { representatives: reps, lastSyncedAt: maxSynced };
}

async function readSyncTimestamp(): Promise<Date | null> {
  const db = getDb();
  const rows = await db
    .select({ lastSuccessAt: eeDirectorsSync.lastSuccessAt })
    .from(eeDirectorsSync)
    .where(eq(eeDirectorsSync.id, 1))
    .limit(1);
  return rows[0]?.lastSuccessAt ?? null;
}

/**
 * Why `legal_representatives` holds what it holds. An empty list has two very
 * different meanings: the company has none on file, or we hold no copy of the
 * dataset at all. Only a completed ingest (`lastSyncedAt`) can tell them apart,
 * and a caller must never read our missing copy as a fact about the company.
 */
export function legalRepresentativesReason(
  count: number,
  lastSyncedAt: Date | null,
  cacheError: string | null,
): string {
  if (cacheError) {
    return `ee_directors cache query failed (${cacheError}); tier_1 data unaffected.`;
  }
  if (count > 0) {
    const syncedNote = lastSyncedAt ? ` Last cache refresh: ${lastSyncedAt.toISOString()}.` : "";
    return (
      "Legal representatives sourced from RIK Ariregister Open Data " +
      "(ettevotja_rekvisiidid__kaardile_kantud_isikud, CC BY 4.0). " +
      "Personal ID codes (isikukood) and date of birth are redacted by RIK " +
      "upstream since 2024-11-01 — fields kept null for canonical-shape parity." +
      syncedNote
    );
  }
  if (!lastSyncedAt) {
    return (
      "Legal representatives are unavailable from this service: the RIK Ariregister " +
      "open-data file has not been loaded. An empty list here says nothing about " +
      "whether this company has representatives; check the register directly."
    );
  }
  return (
    "ee_directors cache returned no active representatives for this registry code " +
    `(newly registered entity or all directors resigned). Last cache refresh: ${lastSyncedAt.toISOString()}.`
  );
}

function findRegCode(input: string): string | null {
  // An Estonian VAT number is EE and nine other digits. It is refused, never cut to eight.
  return registerNumberFrom(input, { lengths: [8], names: ["registrikood"], labels: ["EE", ORG_NR], groups: ["4-4"], valid: REGISTER_CHECKS.estonian }, "registry_code", "an Estonian registry code (8 digits)");
}

/**
 * Legal forms at the start or the end of an Estonian company name: Commercial
 * Code § 9, https://www.riigiteataja.ee/public-api/api/v1/en/akt/527022024004/blob-html, and SE:
 * Regulation (EC) 2157/2001, article 11. Also as people write them without dots on the letters.
 */
const FORMS: readonly LegalForm[] = [
  { form: "OÜ", written: ["oü", "osaühing", "ou", "osauhing"] },
  { form: "AS", written: ["as", "aktsiaselts"] },
  { form: "TÜ", written: ["tü", "täisühing", "taisuhing"] },
  { form: "UÜ", written: ["uü", "usaldusühing", "usaldusuhing"] },
  { form: "ühistu", written: ["ühistu", "tulundusühistu", "uhistu", "tulundusuhistu"] },
  { form: "SE", written: ["se"] },
];
const ESTONIAN_NAMES = nameRules(FORMS, /^(?:o[üu]|osa[üu]hing|as|aktsiaselts|t[üu]|t[äa]is[üu]hing|u[üu]|usaldus[üu]hing|(?:tulundus)?[üu]histu|se)\s/i);
const CODE_LABELS = { names: ["registrikood", ORG_NR], words: ["registrikood", "reg", "kood", "ee"] };
const ESTONIA = { adjective: "Estonian", own: ["EE", "EST", "ESTONIA", "EESTI"], idField: "registry_code" };

/** The company a call asks for: by its registry code, or by its exact name. */
async function companyAsked(input: CapabilityInput): Promise<{ code: string } | { name: string }> {
  refuseOtherCountry(input, ESTONIA);
  const sent = input.registry_code;
  if (isSent(sent)) {
    const text = typeof sent === "string" || typeof sent === "number" ? String(sent).trim() : "";
    const code = findRegCode(text);
    if (code !== null && isMeantAsNumber(text, code, CODE_LABELS, ESTONIAN_NAMES)) return { code };
    // Also when a name was sent beside it.
    throw inputRefusal(
      `'registry_code' must be an Estonian registry code (8 digits), and it was sent as ${shownValue(sent)}. ` +
        "Send the code, or leave 'registry_code' out and send 'company_name'.",
      "registry_code",
      "Send 'registry_code' as the 8-digit registry code, or leave it out and send 'company_name' as the registered company name.",
    );
  }
  const name = firstString(input, "company_name", "name");
  if (name) {
    const code = holdsWords(name, ESTONIAN_NAMES) ? null : findRegCode(name);
    return code ? { code } : { name: plainCompanyName(name) };
  }
  const text = firstString(input, "query", "task").trim();
  if (!text) {
    throw new Error(
      "'registry_code' or 'company_name' is required. Provide an Estonian registry code (8 digits) " +
        "or company name. Aliases accepted: name, query, task.",
    );
  }
  const code = findRegCode(text);
  if (code !== null && isMeantAsNumber(text, code, CODE_LABELS, ESTONIAN_NAMES, true)) return { code };
  // The model that picks the name reads ANTHROPIC_API_KEY; named here so check-cost-class-coherence still sees it.
  // cost-class-coherence-exempt: ANTHROPIC_API_KEY (free text only; a registry code or a name field skips it)
  return { name: await companyNameInText(text, "Estonian", ESTONIAN_NAMES) };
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

const UPSTREAM = "Estonian Business Register search";
type Entry = Record<string, unknown>;

/** The register's search gives ten entries at most, and does not say how many there are. */
const MAX_ENTRIES = 10;

/** The entries of one search: companies whose name holds the text as it is written, or whose code it is. */
async function searchRegister(text: string): Promise<Entry[]> {
  const answer = await fetchApi(`/autocomplete?q=${encodeURIComponent(text)}`);
  const entries = isRecord(answer) ? answer.data : null;
  if (!Array.isArray(entries) || !entries.every((e) => isRecord(e) && e.name && e.reg_code)) {
    throw unreadable(UPSTREAM, "the answer has no list of companies with a name and a code.");
  }
  return entries as Entry[];
}

const codeOf = (entry: Entry) => String(entry.reg_code);

async function companyWithCode(code: string): Promise<Entry> {
  const entry = (await searchRegister(code)).find((e) => codeOf(e) === code);
  if (entry) return entry;
  throw inputRefusal(
    `No Estonian company found for registry code "${code}". The code is well-formed but is ` +
      "not in the Business Register — it may belong to a deregistered entity, or be a typo. " +
      "Search by company_name instead if you are unsure of the code.",
    "registry_code", "Send 'registry_code' as the 8-digit code of a company in the Estonian Business Register.",
  );
}

/** 4 is a sole trader (FIE, füüsilisest isikust ettevõtja): its name holds a person's name. */
const isSoleTrader = (entry: Entry) =>
  String(entry.legal_form) === "4" || /(?<!\p{L})(?:FIE|füüsilisest isikust ettevõtja)(?!\p{L})/iu.test(String(entry.name));

/**
 * The one company in the register with this name. Refuses, uncharged, when none
 * or more than one has it. A search with ten entries can have more. It is then
 * asked again with the legal form, when one was sent, in each way it is written.
 */
async function companyNamed(name: string): Promise<Entry> {
  const query = nameWithoutForm(name, ESTONIAN_NAMES);
  let entries = await searchRegister(query);
  let all = entries.length < MAX_ENTRIES;
  const { form } = readCompanyName(name, ESTONIAN_NAMES);
  const written = FORMS.find((f) => f.form === form)?.written.slice(0, 2);
  if (!all && written) {
    const lists = await Promise.all(written.flatMap((w) => [`${query} ${w}`, `${w} ${query}`]).map(searchRegister));
    all = lists.every((list) => list.length < MAX_ENTRIES);
    entries = [...lists.flat(), ...entries];
  }
  const companies: FoundCompany[] = entries.map((e) => ({ id: codeOf(e), name: String(e.name), organisation: !isSoleTrader(e) }));
  const company = theCompanyNamed(
    name,
    { companies, incomplete: all ? null : "the register's search shows ten names at most and does not say how many there are" },
    ESTONIAN_NAMES,
    { country: "Estonian", register: "the Business Register", idField: "registry_code", sendId: "Send 'registry_code' with the 8-digit code of the intended company." },
  );
  return entries.find((e) => codeOf(e) === company.id)!;
}

function shapeEntry(c: Entry): Record<string, unknown> {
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
    company_name: c.name || "",
    registry_code: String(c.reg_code || ""),
    business_type: legalForms[String(c.legal_form)] || c.legal_form || null,
    address: c.legal_address || null,
    zip_code: c.zip_code || null,
    status: statusMap[String(c.status)] || c.status || "unknown",
    historical_names: c.historical_names || [],
    registry_url: c.url || null,
    jurisdiction: "EE",
  };
}

registerCapability("estonian-company-data", async (input: CapabilityInput) => {
  const asked = await companyAsked(input);
  const entry = "code" in asked ? await companyWithCode(asked.code) : await companyNamed(asked.name);
  const output: Record<string, unknown> = {
    ...shapeEntry(entry),
    // Only a company with exactly the name asked for is answered for.
    ...("name" in asked ? { match_confidence: "exact", matched_registry_name: entry.name } : {}),
  };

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
  let lastSyncedAt: Date | null = null;
  let cacheError: string | null = null;
  try {
    const result = await fetchLegalRepresentatives(regCodeForRef);
    legalReps = result.representatives;
    lastSyncedAt = result.lastSyncedAt ?? (await readSyncTimestamp());
  } catch (err) {
    // Cache miss / DB error is non-fatal — tier-1 data still surfaces.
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
    o.tier_2_available_reason = legalRepresentativesReason(legalReps.length, lastSyncedAt, cacheError);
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
