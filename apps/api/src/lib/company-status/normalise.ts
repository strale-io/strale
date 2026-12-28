/**
 * Status normaliser for company-status-check (portfolio plan 1C.1).
 *
 * Every registry executor already returns a `status` string, in its own
 * vocabulary. Some pass the registry's raw value through (IE, SG, AU), some
 * translate it first (SE, NO, FR, FI, ...). This module maps THAT string, per
 * registry slug, to one enum. It never guesses: a value with no row below is
 * `unknown`, and the caller still gets the raw string back.
 *
 * Enum meaning (kept deliberately narrow):
 *   active          registered and carrying on as a going concern in the registry
 *   inactive        the registry marks it inactive/closed without saying dissolved
 *   dissolved       the registry says dissolved / ceased to exist as a legal entity
 *   in_liquidation  winding-up under way, entity still on the register
 *   in_insolvency   bankruptcy, administration, receivership, examinership
 *   struck_off      removed (deregistered / deleted / struck) from the register
 *   unknown         no mapping row; see `registry_status_raw`
 *
 * "active" is a statement about the REGISTER, not about trading: a registered
 * company can be dormant. The manifest says so.
 *
 * Source of every row: `source` names where the raw value comes from. "executor"
 * rows cite the line of the executor that produces the string; "CRO open data"
 * rows come from a live distinct-value query on 2026-10-26 (see the IE block).
 */

export const COMPANY_STATUSES = [
  "active",
  "inactive",
  "dissolved",
  "in_liquidation",
  "in_insolvency",
  "struck_off",
  "unknown",
] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

export interface StatusMapRow {
  /** Registry executor slug whose `status` output this row maps. */
  slug: string;
  /** Raw value as the executor returns it (matching is trim + case-insensitive). */
  raw: string;
  status: CompanyStatus;
  /** Where the raw value and its meaning come from. */
  source: string;
}

const AT = "austrian-company-data";
const AU = "au-company-data";
const CZ = "cz-company-data";
const EE = "estonian-company-data";
const FI = "finnish-company-data";
const FR = "french-company-data";
const GB = "uk-company-data";
const GR = "greek-company-data";
const HR = "croatian-company-data";
const IE = "irish-company-data";
const LV = "latvian-company-data";
const NO = "norwegian-company-data";
const PL = "polish-company-data";
const SE = "swedish-company-data";
const SG = "singapore-company-data";

const IE_SRC = "CRO open data, company_status distinct values queried live 2026-10-26 (opendata.cro.ie datastore_search_sql, resource 3fef41bc-b8f4-4b10-8434-ce51c29b1bba); executor passes the value through (irish-company-data.ts `status: clean(record.company_status)`)";

export const STATUS_MAP_ROWS: readonly StatusMapRow[] = [
  // NTA resource definition fields 9 and 26. Country activation awaits live verification.
  { slug: "japanese-company-data", raw: "active", status: "active", source: "NTA process 01/11/12/13/22/71/72 without closure fields" },
  { slug: "japanese-company-data", raw: "dissolved", status: "dissolved", source: "NTA closeCause 01/11/31: liquidation completed or dissolution by merger" },
  { slug: "japanese-company-data", raw: "closed", status: "inactive", source: "NTA process 21 or closure fields; registrar closure does not establish dissolution" },
  { slug: "japanese-company-data", raw: "inactive", status: "inactive", source: "NTA process 81/99: trade-name registration cancelled or number/publication withdrawn" },

  // Austria. The Firmenbuch has no status field; the executor derives one from
  // legal facts: dissolution fact present -> "dissolved", otherwise the open
  // insolvency or liquidation entry, else "active" (lib/registry-legal-situation.ts).
  // The executor's own comment says such a company "can be dissolved yet still
  // registered while winding up": an Auflösung opens the liquidation, it does not
  // end the entity, so "dissolved" here maps to in_liquidation, not dissolved.
  // A gelöscht (deleted) entity does not reach this table: the executor refuses it
  // ("may be struck off"), and that wording is a guess, so it is not mapped.
  { slug: AT, raw: "active", status: "active", source: "executor: austrian-company-data.ts status derivation" },
  { slug: AT, raw: "dissolved", status: "in_liquidation", source: "executor: austrian-company-data.ts status derivation (Auflösung fact; entity still registered while winding up)" },
  { slug: AT, raw: "bankrupt", status: "in_insolvency", source: "executor: lib/registry-legal-situation.ts (open Konkurs entry)" },
  { slug: AT, raw: "restructuring", status: "in_insolvency", source: "executor: lib/registry-legal-situation.ts (open Sanierungs-/Restrukturierungsverfahren entry)" },
  { slug: AT, raw: "liquidation", status: "in_liquidation", source: "executor: lib/registry-legal-situation.ts (Liquidation/Abwicklung entry)" },
  { slug: AT, raw: "unknown", status: "unknown", source: "executor: lib/registry-legal-situation.ts (an entry that does not settle the question)" },

  // Australia. ABR entityStatusCode, passed through (au-company-data.ts `status: statusCode`).
  // ABN Lookup web services define two codes: Active and Cancelled. Fixture: status "Active".
  { slug: AU, raw: "Active", status: "active", source: "ABR entityStatusCode; manifest au-company-data.yaml fixture" },
  { slug: AU, raw: "Cancelled", status: "inactive", source: "ABR entityStatusCode (ABN cancelled); not re-fetched in-session" },

  // Czechia: lifecycle precedence in cz-company-data.ts:207-223 (deriveStatus).
  { slug: CZ, raw: "active", status: "active", source: "executor: cz-company-data.ts:223 (ROS AKTIVNI, VR available when required)" },
  { slug: CZ, raw: "dissolved", status: "dissolved", source: "executor: cz-company-data.ts:210-211 (cessation date or ZANIKLY)" },
  { slug: CZ, raw: "insolvency", status: "in_insolvency", source: "executor: cz-company-data.ts:218 (IR AKTIVNI)" },
  { slug: CZ, raw: "liquidation", status: "in_liquidation", source: "executor: cz-company-data.ts:214-219 (current liquidator appointment)" },
  { slug: CZ, raw: "unknown", status: "unknown", source: "executor: cz-company-data.ts:222-223 (missing VR or ROS status)" },

  // Estonia. statusMap in estonian-company-data.ts over the Business Register
  // (RIK) status codes: R registered, L in liquidation, K deleted, N bankrupt.
  { slug: EE, raw: "active", status: "active", source: "executor: estonian-company-data.ts statusMap R" },
  { slug: EE, raw: "in_liquidation", status: "in_liquidation", source: "executor: estonian-company-data.ts statusMap L" },
  { slug: EE, raw: "deleted", status: "struck_off", source: "executor: estonian-company-data.ts statusMap K (kustutatud, deleted from register)" },
  { slug: EE, raw: "in_bankruptcy", status: "in_insolvency", source: "executor: estonian-company-data.ts statusMap N (pankrotis)" },

  // Finland. finnish-company-data.ts returns "liquidation" when ANY companySituation has no
  // endDate (it does not say which situation: liquidation, bankruptcy, restructuring ...),
  // "active" when PRH tradeRegisterStatus is "1", and "inactive" for every other value, which
  // includes live entities that are not in the trade register at all (association FC Honka ry,
  // 0101279-1, fixture dead-entities.json). Only "active" is therefore mapped; "liquidation" and
  // "inactive" stay unmapped and come back as unknown with the raw value.
  { slug: FI, raw: "active", status: "active", source: "executor: finnish-company-data.ts (tradeRegisterStatus 1, no open companySituation)" },

  // France. french-company-data.ts maps INSEE etat_administratif: A -> "active", C -> "closed"
  // (cessee); any other code is returned as is and stays unmapped.
  { slug: FR, raw: "active", status: "active", source: "executor: french-company-data.ts (etat_administratif A)" },
  { slug: FR, raw: "closed", status: "inactive", source: "executor: french-company-data.ts (etat_administratif C, cessee)" },

  // United Kingdom. statusMap in uk-company-data.ts over Companies House company_status;
  // raw values not in the map are returned unchanged by the executor and stay unmapped here.
  { slug: GB, raw: "active", status: "active", source: "executor: uk-company-data.ts statusMap (active, open)" },
  { slug: GB, raw: "dissolved", status: "dissolved", source: "executor: uk-company-data.ts statusMap" },
  { slug: GB, raw: "in_liquidation", status: "in_liquidation", source: "executor: uk-company-data.ts statusMap (liquidation)" },
  { slug: GB, raw: "receivership", status: "in_insolvency", source: "executor: uk-company-data.ts statusMap" },
  { slug: GB, raw: "administration", status: "in_insolvency", source: "executor: uk-company-data.ts statusMap" },
  { slug: GB, raw: "insolvency", status: "in_insolvency", source: "executor: uk-company-data.ts statusMap (insolvency-proceedings)" },
  { slug: GB, raw: "voluntary_arrangement", status: "in_insolvency", source: "executor: uk-company-data.ts statusMap (voluntary-arrangement)" },
  { slug: GB, raw: "closed", status: "inactive", source: "executor: uk-company-data.ts statusMap (closed, converted-closed)" },

  // Greece. deriveStatus() in greek-company-data.ts over GEMI status.descr:
  // contains "ενεργ" -> "active"; "διαγραφ"/"λυσ" -> "dissolved"; "εκκαθ" -> "liquidation";
  // otherwise the Greek description itself is returned and stays unmapped.
  // Known executor defect, left for its own PR: "ενεργ" is tested first and is a substring of
  // "ανενεργ" (inactive), so an inactive entity is reported "active".
  { slug: GR, raw: "active", status: "active", source: "executor: greek-company-data.ts deriveStatus" },
  { slug: GR, raw: "dissolved", status: "dissolved", source: "executor: greek-company-data.ts deriveStatus" },
  { slug: GR, raw: "liquidation", status: "in_liquidation", source: "executor: greek-company-data.ts deriveStatus" },
  { slug: GR, raw: "bankrupt", status: "in_insolvency", source: "executor: greek-company-data.ts deriveStatus (πτωχ, Πτώχευση)" },

  // Croatia. croatian-company-data.ts: Sudski registar status code 1 -> "active",
  // null -> "unknown", any other code -> "inactive".
  { slug: HR, raw: "active", status: "active", source: "executor: croatian-company-data.ts (status code 1)" },
  { slug: HR, raw: "inactive", status: "inactive", source: "executor: croatian-company-data.ts (status code other than 1)" },
  { slug: HR, raw: "unknown", status: "unknown", source: "executor: croatian-company-data.ts (no status code)" },

  // Ireland. Raw CRO values, 23 distinct on 2026-10-26. Mapped only where the value's
  // meaning is unambiguous; the rest (Strike Off Listed, Deleted ..., De-Registered ...,
  // Conv. to IndProvSoc) stay unmapped on purpose: "listed for strike-off" is not
  // yet struck off, and merger/conversion deletions are not a dissolution of a going concern.
  { slug: IE, raw: "Normal", status: "active", source: IE_SRC },
  { slug: IE, raw: "Dissolved", status: "dissolved", source: IE_SRC },
  { slug: IE, raw: "Dissolved-20 years", status: "dissolved", source: IE_SRC },
  { slug: IE, raw: "Dissolved PostMerger", status: "dissolved", source: IE_SRC },
  { slug: IE, raw: "Dissolved by Divis", status: "dissolved", source: IE_SRC },
  { slug: IE, raw: "Struck Off", status: "struck_off", source: IE_SRC },
  { slug: IE, raw: "Liquidation", status: "in_liquidation", source: IE_SRC },
  { slug: IE, raw: "Liquidation (UK)", status: "in_liquidation", source: IE_SRC },
  { slug: IE, raw: "Liquidation stayed", status: "in_liquidation", source: IE_SRC },
  { slug: IE, raw: "Examinership", status: "in_insolvency", source: IE_SRC },
  { slug: IE, raw: "Administration", status: "in_insolvency", source: IE_SRC },
  { slug: IE, raw: "Administration (UK)", status: "in_insolvency", source: IE_SRC },
  { slug: IE, raw: "Ceased", status: "inactive", source: IE_SRC },
  { slug: IE, raw: "Ceased IRL", status: "inactive", source: IE_SRC },

  // Latvia. registrationStatus() in latvian-company-data.ts: terminated flag -> "Likvidēts"
  // (liquidated), a closed date -> "Slēgts" (closed), otherwise "Reģistrēts" (registered).
  { slug: LV, raw: "Reģistrēts", status: "active", source: "executor: latvian-company-data.ts (registered, no entry in the insolvency, liquidation or suspension register, no administrator or liquidator); manifest fixture" },
  { slug: LV, raw: "Slēgts", status: "inactive", source: "executor: latvian-company-data.ts registrationStatus (closed date set)" },
  { slug: LV, raw: "Likvidēts", status: "dissolved", source: "executor: latvian-company-data.ts registrationStatus (terminated: liquidation completed)" },
  { slug: LV, raw: "bankrupt", status: "in_insolvency", source: "executor: lib/latvian-legal-situation.ts (open INSOLVENCY proceeding)" },
  { slug: LV, raw: "restructuring", status: "in_insolvency", source: "executor: lib/latvian-legal-situation.ts (open legal-protection proceeding)" },
  { slug: LV, raw: "liquidation", status: "in_liquidation", source: "executor: lib/latvian-legal-situation.ts (current entry in the liquidation dataset)" },
  // Still registered, but barred from operating, mostly by the tax authority.
  { slug: LV, raw: "suspended", status: "inactive", source: "executor: lib/latvian-legal-situation.ts (current entry in the suspension dataset)" },
  { slug: LV, raw: "unknown", status: "unknown", source: "executor: lib/latvian-legal-situation.ts (register not reached, or an entry or officer that does not settle the question)" },

  // Norway: deleted tombstones take precedence over live-unit flags.
  { slug: NO, raw: "deleted", status: "struck_off", source: "executor: norwegian-company-data.ts:120-121 (SlettetEnhet or slettedato)" },
  { slug: NO, raw: "bankrupt", status: "in_insolvency", source: "executor: norwegian-company-data.ts:122 (konkurs)" },
  { slug: NO, raw: "compulsory_dissolution", status: "in_liquidation", source: "executor: norwegian-company-data.ts:123 (underTvangsavviklingEllerTvangsopplosning)" },
  { slug: NO, raw: "dissolving", status: "in_liquidation", source: "executor: norwegian-company-data.ts:124 (underAvvikling)" },
  { slug: NO, raw: "active", status: "active", source: "executor: norwegian-company-data.ts:124 (no deletion or distress flag)" },

  // Poland: latest registration/deletion event in the full KRS history, then the
  // open proceedings in section 6 of the same extract.
  { slug: PL, raw: "active", status: "active", source: "executor: polish-company-data.ts:118-119 (latest event is registration)" },
  { slug: PL, raw: "deregistered", status: "struck_off", source: "executor: polish-company-data.ts:118-119 (latest event is registry deletion)" },
  { slug: PL, raw: "bankrupt", status: "in_insolvency", source: "executor: lib/registry-legal-situation.ts (postępowanie upadłościowe without a recorded end)" },
  { slug: PL, raw: "restructuring", status: "in_insolvency", source: "executor: lib/registry-legal-situation.ts (postępowanie restrukturyzacyjne without a recorded end)" },
  { slug: PL, raw: "liquidation", status: "in_liquidation", source: "executor: lib/registry-legal-situation.ts (likwidacja, or uporządkowana likwidacja)" },
  { slug: PL, raw: "dissolved", status: "in_liquidation", source: "executor: lib/registry-legal-situation.ts (rozwiązanie entry; entity still registered)" },
  { slug: PL, raw: "unknown", status: "unknown", source: "executor: no registration event, no section 6, or an entry that does not settle the question" },

  // Sweden. swedish-company-data.ts: Bolagsverket avregistrering date or verksam = NEJ ->
  // "deregistered"; verksam = JA -> the open procedure if there is one, else "active";
  // neither, or a procedure that cannot be classified -> "unknown".
  { slug: SE, raw: "active", status: "active", source: "executor: swedish-company-data.ts (verksam JA, no open procedure)" },
  { slug: SE, raw: "deregistered", status: "struck_off", source: "executor: swedish-company-data.ts deriveRegistrationStatus (avregistrerad)" },
  { slug: SE, raw: "bankrupt", status: "in_insolvency", source: "executor: lib/registry-legal-situation.ts (KK, konkurs)" },
  { slug: SE, raw: "restructuring", status: "in_insolvency", source: "executor: lib/registry-legal-situation.ts (rekonstruktion)" },
  { slug: SE, raw: "liquidation", status: "in_liquidation", source: "executor: lib/registry-legal-situation.ts (LI, likvidation)" },
  { slug: SE, raw: "unknown", status: "unknown", source: "executor: swedish-company-data.ts" },

  // Singapore. ACRA uen_status_desc, passed through (singapore-company-data.ts `status: clean(record.uen_status_desc)`).
  // The executor itself treats exactly "Registered" as live (`is_active`); "Deregistered" was
  // observed on the first record of data.gov.sg resource d_3f960c10fed6145404ca7b821f263b87 on 2026-10-26.
  // Other ACRA values stay unmapped (the distinct-value query is not available on that API).
  { slug: SG, raw: "Registered", status: "active", source: "executor: singapore-company-data.ts is_active; manifest fixture" },
  { slug: SG, raw: "Deregistered", status: "inactive", source: "data.gov.sg ACRA dataset, observed value 2026-10-26" },
];

function key(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

const INDEX: ReadonlyMap<string, CompanyStatus> = new Map(
  STATUS_MAP_ROWS.map((r) => [`${r.slug}\u0000${key(r.raw)}`, r.status]),
);

export interface NormalisedStatus {
  status: CompanyStatus;
  /** The executor's value, trimmed; null when the executor returned none. */
  registry_status_raw: string | null;
  /** False when no mapping row matched (status is then "unknown"). */
  mapped: boolean;
}

/** Slugs this module has mapping rows for. */
export function mappedSlugs(): string[] {
  return [...new Set(STATUS_MAP_ROWS.map((r) => r.slug))];
}

export function normaliseStatus(slug: string, rawValue: unknown): NormalisedStatus {
  if (typeof rawValue !== "string" || rawValue.trim() === "") {
    return { status: "unknown", registry_status_raw: null, mapped: false };
  }
  const raw = rawValue.trim();
  const hit = INDEX.get(`${slug}\u0000${key(raw)}`);
  if (hit === undefined) return { status: "unknown", registry_status_raw: raw, mapped: false };
  return { status: hit, registry_status_raw: raw, mapped: true };
}

// ─── Registry-specific refinement ───────────────────────────────────────────────

interface Procedure {
  code: string;
  description: string;
}

function openProcedures(output: Record<string, unknown>): Procedure[] {
  const list = Array.isArray(output.ongoing_procedures) ? output.ongoing_procedures : [];
  return list.map((p) => {
    const r = p !== null && typeof p === "object" ? (p as Record<string, unknown>) : {};
    return {
      code: typeof r.code === "string" ? r.code.trim().toUpperCase() : "",
      description: typeof r.description === "string" ? r.description.trim().toLowerCase() : "",
    };
  });
}

/**
 * Bolagsverket procedure codes that appear in the example payloads of its API description
 * (docs/research/bolagsverket-hvd-swagger.json): KK = Konkurs (bankruptcy), LI = Likvidation. That file
 * does not list every code, so matching also uses the Swedish text (konkurs, rekonstruktion,
 * likvidation, avveckling); anything else is unclassified.
 */
function procedureStatus(p: Procedure): CompanyStatus | null {
  if (p.code === "KK" || /konkurs|rekonstruktion/.test(p.description)) return "in_insolvency";
  if (p.code === "LI" || /likvidation|avveckling/.test(p.description)) return "in_liquidation";
  return null;
}

/**
 * Status for a registry executor's whole output. Starts from the per-slug row
 * for `output.status`, then applies the rules that need more than that string:
 *
 * Sweden (swedish-company-data.ts): the executor already turns an open proceeding into its own
 * status; the check here keeps an "active" that arrives with one (an older or cached result)
 * from passing (a proceeding the table cannot classify makes the status unknown). "deregistered" is also what the
 * executor emits for `verksam = NEJ` with no avregistreringsdatum: that is inactive, not
 * struck_off, unless a konkurs or likvidation is open, which takes the same override as for
 * active. With a deregistration date it stays struck_off.
 */
export function normaliseRegistryOutput(slug: string, output: Record<string, unknown>): NormalisedStatus {
  const base = normaliseStatus(slug, output.status);
  if (slug !== SE || !base.mapped) return base;
  const date = output.deregistered_date;
  const hasDeregDate = typeof date === "string" && date.trim() !== "";
  // A deregistered organisation (with a date) is struck off whatever its old proceedings were.
  if (base.status === "struck_off" && hasDeregDate) return base;
  if (base.status === "active" || base.status === "struck_off") {
    // Here: active, or verksam = NEJ with no deregistration date. An open proceeding decides either.
    const procedures = openProcedures(output);
    const statuses = procedures.map(procedureStatus);
    if (statuses.includes("in_insolvency")) return { ...base, status: "in_insolvency" };
    if (statuses.includes("in_liquidation")) return { ...base, status: "in_liquidation" };
    if (base.status === "active" && procedures.length > 0) return { ...base, status: "unknown", mapped: false };
    if (base.status === "struck_off") return { ...base, status: "inactive" };
  }
  return base;
}
