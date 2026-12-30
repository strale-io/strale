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
 *  - a company listed as active whose other fields say otherwise (a liquidator,
 *    a merger, a name ending in "i.L.") is "unknown";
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

/** The day of an ISO date or timestamp; null when there is none that can be read. */
const day = (value: unknown): string | null => text(value)?.match(/^\d{4}-\d{2}-\d{2}(?!\d)/)?.[0] ?? null;
/** A date that cannot be read is not called past. */
const isPast = (value: unknown): boolean => (day(value) ?? "9999") < new Date().toISOString().slice(0, 10);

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
  // Its list has no value for a proceeding, so ATTIVA does not say that there is none.
  "ATTIVA": reading("active", "active", "normal", "active; the source has no status value for insolvency or liquidation"),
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

/**
 * Italy: an ATTIVA company can still be winding up, which only its name or the
 * end date of its activity then shows. `taxCodeCeased` is not read: the
 * document calls it a boolean and its example shows a timestamp.
 */
export function italianCompanyStatus(company: {
  activityStatus?: unknown;
  endDate?: unknown;
  names?: readonly unknown[];
}): ProviderCompanyStatus {
  const status = openapiCompanyStatus(company.activityStatus);
  if (status.status !== "active") return status;
  const ended = text(company.endDate);
  const doubt = ended !== null && (day(ended) === null || isPast(ended))
    ? `listed as active, but with an end date of its activity${day(ended) ? ` (${day(ended)})` : ""}`
    : (company.names ?? []).some((name) => /\bin\s+liq(?:uidazione|\.)?[\s.,)"'»-]*$/i.test(text(name) ?? ""))
      ? "listed as active, but the company name ends in \"in liquidazione\""
      : null;
  return doubt === null ? status : answer(reading("unknown", status.registration_status, "other", doubt), text(company.activityStatus));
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

/** CompanyRepresentativeV1; `role` is a stable bucket, `role_detail.code` the exact office. */
export interface OpenRegisterRepresentative {
  role?: string | null;
  role_detail?: { code?: string | null } | null;
  /** Past office holders stay listed, with the date their role ended. */
  end_date?: string | null;
}

type Found = readonly [Category, string];

/** Where an entry reads "(when)", the closing date is filled in. */
const INSOLVENCY: Readonly<Record<string, Found>> = {
  preliminary: ["other", "an insolvency petition is being examined; no proceedings are open yet"],
  opened: ["bankruptcy", "insolvency proceedings opened"],
  // § 208: the proceedings stay open.
  mass_insufficient: ["bankruptcy", "insolvency proceedings open, with too few assets to pay the debts of the estate"],
  // § 260: after the plan is confirmed, its performance is supervised.
  plan_supervised: ["reorganisation", "under an insolvency plan whose performance is supervised"],
  // § 26: not a bankruptcy, but a refusal for lack of assets. GmbHG § 60(1) no. 5:
  // a GmbH is dissolved when the refusal is final, which the source does not say.
  rejected_no_assets: ["other", "an insolvency petition was refused because the assets do not cover the costs; once final, such a refusal normally dissolves a limited company"],
  // § 200 (assets distributed) or § 258 (plan confirmed): opposite outcomes, one word.
  lifted: ["other", "insolvency proceedings were lifted (when); the source does not say whether after a plan or after the assets were distributed"],
  // §§ 207, 211 (too few assets) or §§ 212, 213 (no longer insolvent, creditors agree).
  discontinued: ["other", "insolvency proceedings were discontinued (when); the source does not say why"],
};

/** Consumer proceedings and discharge of remaining debt (§ 286) concern a private person, so no detail is passed on. */
const PERSONAL: Found = ["other", "an insolvency entry that does not settle whether the business still trades"];

/**
 * `order` sorts entries of the same category: a pending petition, then an entry
 * that may still run, then an ended one without a date, then the latest ended one.
 */
interface Entry { found: Found; wording: string | null; order: 0 | 1 | 2 | 3; closed: string | null }

function readInsolvency(entry: unknown): Entry {
  const e = (entry !== null && typeof entry === "object" ? entry : {}) as OpenRegisterInsolvency;
  const wording = text(e.current_status);
  const key = wording?.toLowerCase() ?? "";
  const administration = text(e.administration_kind)?.toLowerCase();
  const closed = text(e.closed_at);
  const on = day(closed) ? ` on ${day(closed)}` : "";
  const order = closed ? 3 : key === "lifted" || key === "discontinued" ? 2 : key === "preliminary" ? 0 : 1;
  const as = (found: Found, word = wording): Entry => ({ found, wording: word, order, closed });

  if (text(e.proceeding_kind)?.toLowerCase() === "consumer_insolvency" || key.startsWith("discharge_")) {
    return { ...as(PERSONAL, null), order: closed ? 3 : 1 };
  }
  const found = Object.hasOwn(INSOLVENCY, key) ? INSOLVENCY[key] : undefined;
  if (!found) {
    return as(["other", closed
      ? `insolvency proceedings recorded as closed${on}, whose outcome the source does not give`
      : "insolvency proceedings whose state the source does not give"]);
  }
  if (key === "preliminary" && closed) {
    return as(["other", `an insolvency petition whose examination is recorded as closed${on}; the source does not say how it ended`]);
  }
  if (found[0] === "bankruptcy" && closed) {
    return as(["other", `insolvency proceedings recorded as closed${on}; the source does not say how they ended`]);
  }
  // § 270d: the court gives the company time to prepare a restructuring plan.
  if (key === "opened" && administration === "protective_shield") {
    return as(["reorganisation", "in protective-shield proceedings, preparing a restructuring plan"]);
  }
  if (key === "opened" && administration === "self_administration") {
    return as(["bankruptcy", "insolvency proceedings opened, under the company's own management"]);
  }
  return as([found[0], found[1].replace("(when)", on ? `(closed${on})` : "(closing date not given)")]);
}

/**
 * What a German company in liquidation adds to the end of its name: "i.L.", "i. Liq.", "in Liquidation",
 * "in Abwicklung". Without its dots, "iL" counts only in that spelling, so that a name
 * ending in the letters "IL" is not one.
 */
const NAME_IN_LIQUIDATION: readonly RegExp[] = [
  /(?:^|[\s,(–-])(in\s+(?:liqu?(?:idation|\.)?|abwicklung|abw\.)|i\s?\.\s?l\.?|i\s?\.?\s?(?:liqu?|abw)\.?)[\s.,)"'“”»–-]*$/i,
  /[\s,(–-](i\s?L)[\s.,)"'“”»–-]*$/,
];
/** The most serious office decides. */
const WINDING_UP_OFFICES: ReadonlyArray<readonly [string, string]> = [
  ["INSOLVENCY_DIRECTOR", "a current insolvency administrator, with no open proceeding on record"],
  ["PRELIMINARY_INSOLVENCY_DIRECTOR", "a current preliminary insolvency administrator, with no open proceeding on record"],
  ["LIQUIDATOR", "a current liquidator, with no liquidation on record"],
];

/** What contradicts a company that the source lists as active, without any proceeding. */
function contradiction(company: OpenRegisterCompany): { description: string; wording: string | null } | null {
  const people = (Array.isArray(company.representation) ? company.representation : []) as Array<OpenRegisterRepresentative | null>;
  // The code first: an insolvency administrator is in the LIQUIDATOR bucket too.
  const offices = people.filter((p) => !isPast(p?.end_date)).flatMap((p) => [text(p?.role_detail?.code), text(p?.role)]);
  for (const [office, description] of WINDING_UP_OFFICES) {
    const wording = offices.find((o) => o?.toUpperCase() === office);
    if (wording) return { description, wording };
  }
  if (company.merged_into) {
    const on = day((company.merged_into as { registration_date?: unknown }).registration_date);
    return { description: `recorded as merged into another company${on ? ` on ${on}` : ""}`, wording: null };
  }
  const mark = NAME_IN_LIQUIDATION.map((marker) => text(company.name)?.match(marker)?.[1]).find(Boolean);
  return mark ? { description: "the company name ends in a mark of liquidation, with no liquidation on record", wording: mark } : null;
}

/** The first of these that is present decides. */
const SEVERITY: readonly Category[] = ["bankruptcy", "liquidation", "reorganisation", "other"];
const OPEN_STATUS: Readonly<Partial<Record<Category, Reading["status"]>>> = {
  bankruptcy: "bankrupt", liquidation: "liquidation", reorganisation: "restructuring",
};

interface OpenRegisterCompany {
  status?: string | null;
  terminated_at?: string | null;
  insolvencies?: unknown;
  representation?: unknown;
  /** The company this one was merged into; companies it absorbed itself are in `acquisitions`. */
  merged_into?: unknown;
  /** The current name. */
  name?: string | null;
}

export function openRegisterCompanyStatus(company: OpenRegisterCompany): ProviderCompanyStatus {
  const registration = text(company.status);
  const word = registration?.toLowerCase() ?? null;

  const entries: Entry[] = [];
  if (Array.isArray(company.insolvencies)) entries.push(...company.insolvencies.map(readInsolvency));
  else if (company.insolvencies !== null && company.insolvencies !== undefined) entries.push(readInsolvency(null));
  if (word === "liquidation") entries.push({ found: ["liquidation", "in liquidation"], wording: registration, order: 1, closed: null });
  else if (word !== null && word !== "active" && word !== "inactive") {
    entries.push({ found: ["other", "a status that is not on the source's published list"], wording: registration, order: 1, closed: null });
  }
  entries.sort((a, b) => a.order - b.order || (b.closed ?? "").localeCompare(a.closed ?? ""));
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
  const doubt = contradiction(company);
  if (doubt) return answer(reading("unknown", registration, "other", doubt.description), doubt.wording);
  return answer(reading("active", registration, "normal", "no liquidation or insolvency proceedings in the register data"), null);
}
