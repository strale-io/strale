/**
 * What two data providers' company status values mean for `status`:
 * OpenRegister (Germany) and Openapi.com (nine other European countries).
 *
 * Why this exists: "inactive" contains "active", so a substring match sold
 * inactive German companies as active; the insolvency list that comes with a
 * German company was never read; and Openapi.com's bankruptcy and liquidation
 * values were answered as a bare "unknown", without the provider's wording.
 *
 * Rules:
 *  - values are matched whole, against the list each provider documents;
 *  - a value that is not on the list is "unknown", never "active";
 *  - a proceeding that is only applied for, refused or already ended is not
 *    called a bankruptcy, and does not count as active either;
 *  - `legal_situation` keeps the provider's own wording.
 */

/** Date both providers' value lists were last read. */
export const PROVIDER_COMPANY_STATUS_AS_OF = "2026-12-23";

type Category =
  | "normal" | "bankruptcy" | "liquidation" | "dissolution" | "reorganisation" | "ceased"
  /** The provider reports something that does not settle whether the company still trades. */
  | "other"
  /** The provider gave nothing to read. */
  | "unknown";

export interface ProviderCompanyStatus {
  status: "active" | "inactive" | "terminated" | "dissolved" | "bankrupt" | "liquidation" | "restructuring" | "unknown";
  /** null when the status is unknown. */
  is_active: boolean | null;
  /** The registration alone, without any proceeding; null when the provider does not say. */
  registration_status: string | null;
  /** The provider's own wording; null for an ordinary active company. */
  legal_situation: string | null;
  legal_situation_code: string | null;
  legal_situation_description: string;
  legal_situation_category: Category;
}

type Reading = Omit<ProviderCompanyStatus, "is_active" | "legal_situation" | "legal_situation_code">;

const answer = (reading: Reading, wording: string | null): ProviderCompanyStatus => ({
  ...reading,
  is_active: reading.status === "active" ? true : reading.status === "unknown" ? null : false,
  legal_situation: wording,
  legal_situation_code: null, // neither provider sends a code
});

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const reading = (
  status: Reading["status"],
  registration_status: string | null,
  legal_situation_category: Category,
  legal_situation_description: string,
): Reading => ({ status, registration_status, legal_situation_category, legal_situation_description });

const NO_STATUS = reading("unknown", null, "unknown", "the source gave no status");

// ─── Openapi.com ─────────────────────────────────────────────────────────────

/**
 * Every `activityStatus` value in https://console.openapi.com/oas/en/company.openapi.json
 * (read 2026-12-23): schemas WwTop, PtAdvanced and EsAdvanced share one list,
 * Advanced (Italy) has its own. The document lists the values without defining
 * them, so a qualifier that leaves the outcome open is "unknown".
 * INACTIVE, CEASED and TERMINATED on their own are not on either list; they were
 * read as inactive before and still are.
 */
const OPENAPI: Readonly<Record<string, Reading>> = {
  "ACTIVE": reading("active", "active", "normal", "active, with no proceeding reported"),
  "ACTIVE (DORMANT)": reading("unknown", "active", "other", "registered, but reported as dormant"),
  "ACTIVE (ADMINISTRATIVELY NON-COMPLIANT)": reading("unknown", "active", "other", "registered, but reported as not meeting administrative requirements"),
  "ACTIVE (DEFAULT OF PAYMENT)": reading("unknown", "active", "other", "registered, but reported in default of payment"),
  // The provider has a separate BANKRUPTCY value, so this one is not called a bankruptcy.
  "ACTIVE (INSOLVENCY PROCEEDINGS)": reading("unknown", "active", "other", "registered, with insolvency proceedings of an unstated kind"),
  "ACTIVE (REORGANIZATION)": reading("restructuring", "active", "reorganisation", "in reorganisation"),
  "ACTIVE (RESCUE PLAN)": reading("restructuring", "active", "reorganisation", "under a rescue plan"),
  "BANKRUPTCY": reading("bankrupt", null, "bankruptcy", "bankruptcy"),
  "IN LIQUIDATION": reading("liquidation", null, "liquidation", "in liquidation"),
  "ADMINISTRATIVELY SUSPENDED": reading("unknown", null, "other", "administratively suspended"),
  "DISSOLVED": reading("dissolved", "dissolved", "dissolution", "dissolved"),
  "DISSOLVED (BANKRUPTCY)": reading("dissolved", "dissolved", "bankruptcy", "dissolved after bankruptcy"),
  "DISSOLVED (LIQUIDATION)": reading("dissolved", "dissolved", "liquidation", "dissolved after liquidation"),
  "DISSOLVED (MERGER OR TAKE-OVER)": reading("dissolved", "dissolved", "dissolution", "dissolved by merger or take-over"),
  "DISSOLVED (DEMERGER)": reading("dissolved", "dissolved", "dissolution", "dissolved by demerger"),
  "INACTIVE (NO PRECISION)": reading("inactive", "inactive", "ceased", "inactive, no reason given"),
  "STATUS UNKNOWN": reading("unknown", null, "unknown", "the source does not know the status"),
  "INACTIVE": reading("inactive", "inactive", "ceased", "inactive, no reason given"),
  "CEASED": reading("inactive", "inactive", "ceased", "ceased"),
  "TERMINATED": reading("inactive", "inactive", "ceased", "terminated"),
  // Italy, the Chamber of Commerce's words.
  "ATTIVA": reading("active", "active", "normal", "active, with no proceeding reported"),
  "INATTIVA": reading("inactive", "inactive", "ceased", "registered as inactive"),
  "CESSATA": reading("inactive", "inactive", "ceased", "ceased"),
  "SOSPESA": reading("unknown", null, "other", "activity suspended"),
  "REGISTRATA": reading("unknown", null, "other", "registered, without saying that the company is active"),
  "IN ISCRIZIONE": reading("unknown", null, "other", "registration in progress"),
};

export function openapiCompanyStatus(activityStatus: unknown): ProviderCompanyStatus {
  const wording = text(activityStatus);
  if (wording === null) return answer(NO_STATUS, null);
  const key = wording.toUpperCase().replace(/[\s_]+/g, " ");
  const known = Object.hasOwn(OPENAPI, key)
    ? OPENAPI[key]
    : reading("unknown", null, "other", "a status that is not on the source's published list");
  return answer(known, known.legal_situation_category === "normal" ? null : wording);
}

// ─── OpenRegister (Germany) ──────────────────────────────────────────────────

/**
 * CompanyV1.status is active ("Operating normally"), inactive ("No longer
 * operating") or liquidation ("In the process of being dissolved").
 * CompanyV1.insolvencies is present when the company has proceedings; each one
 * carries a `current_status` from the InsolvencyStatus list below.
 * https://docs.openregister.de/endpoint/company.md, read 2026-12-23. The list
 * is documented without definitions, so the meanings follow the German
 * Insolvency Code (InsO) sections named here.
 */
export interface OpenRegisterInsolvency {
  current_status?: string | null;
  proceeding_kind?: string | null;
  administration_kind?: string | null;
  opened_at?: string | null;
  closed_at?: string | null;
}

type Found = readonly [Category, string];

const INSOLVENCY: Readonly<Record<string, Found>> = {
  preliminary: ["other", "an insolvency petition is being examined; no proceedings are open yet"],
  opened: ["bankruptcy", "insolvency proceedings opened"],
  // § 208: the proceedings stay open.
  mass_insufficient: ["bankruptcy", "insolvency proceedings open, with too few assets to pay the debts of the estate"],
  // § 260: after the plan is confirmed, its performance is supervised.
  plan_supervised: ["reorganisation", "under an insolvency plan whose performance is supervised"],
  // § 26: not a bankruptcy, but a refusal for lack of assets.
  rejected_no_assets: ["other", "an insolvency petition was refused because the assets do not cover the costs"],
  // § 200 (assets distributed) or § 258 (plan confirmed): opposite outcomes, one word.
  lifted: ["other", "insolvency proceedings were lifted; the source does not say whether after a plan or after the assets were distributed"],
  // §§ 207, 211 (too few assets) or §§ 212, 213 (no longer insolvent, creditors agree).
  discontinued: ["other", "insolvency proceedings were discontinued; the source does not say why"],
};

/** Consumer proceedings and discharge of remaining debt (§ 286) concern a private person, so no detail is passed on. */
const PERSONAL: Found = ["other", "an insolvency entry that does not settle whether the business still trades"];

function readInsolvency(entry: unknown): { found: Found; wording: string | null } {
  const e = (entry !== null && typeof entry === "object" ? entry : {}) as OpenRegisterInsolvency;
  const wording = text(e.current_status);
  const key = wording?.toLowerCase() ?? "";
  if (e.proceeding_kind === "consumer_insolvency" || key.startsWith("discharge_")) return { found: PERSONAL, wording: null };
  const found = Object.hasOwn(INSOLVENCY, key) ? INSOLVENCY[key] : undefined;
  if (!found) return { found: ["other", "insolvency proceedings whose state the source does not give"], wording };
  if (found[0] === "bankruptcy" && text(e.closed_at)) {
    return { found: ["other", "insolvency proceedings recorded as closed; the source does not say how they ended"], wording };
  }
  // § 270d: the court gives the company time to prepare a restructuring plan.
  if (key === "opened" && e.administration_kind === "protective_shield") {
    return { found: ["reorganisation", "in protective-shield proceedings, preparing a restructuring plan"], wording };
  }
  if (key === "opened" && e.administration_kind === "self_administration") {
    return { found: ["bankruptcy", "insolvency proceedings opened, under the company's own management"], wording };
  }
  return { found, wording };
}

/** The first of these that is present decides. */
const SEVERITY: readonly Category[] = ["bankruptcy", "liquidation", "reorganisation", "other"];
const OPEN_STATUS: Readonly<Partial<Record<Category, Reading["status"]>>> = {
  bankruptcy: "bankrupt", liquidation: "liquidation", reorganisation: "restructuring",
};

export function openRegisterCompanyStatus(company: {
  status?: string | null;
  terminated_at?: string | null;
  insolvencies?: unknown;
}): ProviderCompanyStatus {
  const registration = text(company.status);
  const word = registration?.toLowerCase() ?? null;

  const entries: Array<{ found: Found; wording: string | null }> = [];
  if (Array.isArray(company.insolvencies)) entries.push(...company.insolvencies.map(readInsolvency));
  else if (company.insolvencies !== null && company.insolvencies !== undefined) entries.push(readInsolvency(null));
  if (word === "liquidation") entries.push({ found: ["liquidation", "in liquidation"], wording: registration });
  else if (word !== null && word !== "active" && word !== "inactive") {
    entries.push({ found: ["other", "a status that is not on the source's published list"], wording: registration });
  }
  const decided = SEVERITY.flatMap((c) => entries.filter((e) => e.found[0] === c))[0];

  // A company that is gone stays gone; a definite proceeding then shows in the category only.
  const closed = text(company.terminated_at) ? "terminated" : word === "inactive" ? "inactive" : null;
  if (closed) {
    const [category, description]: Found = decided && decided.found[0] !== "other"
      ? decided.found
      : ["ceased", closed === "terminated" ? "registration ended" : "no longer operating"];
    return answer(reading(closed, registration, category, description), category === "ceased" ? null : decided.wording);
  }
  if (decided) {
    const [category, description] = decided.found;
    return answer(reading(OPEN_STATUS[category] ?? "unknown", registration, category, description), decided.wording);
  }
  if (word === null) return answer(NO_STATUS, null);
  return answer(reading("active", registration, "normal", "no liquidation or insolvency proceedings in the register data"), null);
}
