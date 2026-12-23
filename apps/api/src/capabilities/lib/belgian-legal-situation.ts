/**
 * The legal situation (rechtstoestand / situation juridique) a Belgian
 * enterprise has in the KBO/BCE register, and what it means for `status`.
 *
 * Why this exists: in KBO data a company in dissolution, liquidation,
 * bankruptcy or judicial reorganisation stays "active" until it is formally
 * closed. Our provider says so itself: "active ... includes enterprises in
 * dissolution, liquidation or bankruptcy, which stay active until formally
 * closed, see juridical_situation" (https://cbeapi.be/docs/api.json).
 *
 * Codes: two published copies of the KBO list. Every code that is in both has
 * the same meaning in both; five codes are in one copy only:
 *  - TeleBIB2 list A152 (Assuralia), "coding comes directly from the KBO":
 *    https://www.telebib2.org/nl/docs/code-lists/A152 (the only source for 002, 090, 999)
 *  - Belgian social-security data warehouse, source BCE (the only source for 111, 112):
 *    https://dwh.ksz-bcss.fgov.be/nl/variabledetail/kruispuntbank-van-ondernemingen/Variables/rechtstoestand-van-de-entiteit
 * FPS Economy's own PDF answered with a bot check and was not read.
 *
 * Matching is by code only. Labels come in French, Dutch or German and are
 * returned as received, never interpreted. English wording below is ours.
 */
export const BELGIAN_LEGAL_SITUATIONS_AS_OF = "2026-12-23";

export type LegalSituationCategory =
  | "normal" | "bankruptcy" | "bankruptcy_closed" | "liquidation" | "dissolution" | "reorganisation" | "ceased"
  /** On the list, but it does not say on its own whether the company still
   * trades. The same holds for "bankruptcy_closed". */
  | "other"
  /** No code, or a code that is not on the list. */
  | "unknown";

const CODES: Readonly<Record<string, readonly [LegalSituationCategory, string]>> = {
  "000": ["normal", "normal situation"],
  "001": ["normal", "legal creation"],
  "002": ["normal", "extension of term"],
  "003": ["other", "replacement of the enterprise number"],
  "006": ["ceased", "ended, number replaced"],
  "010": ["liquidation", "dissolution by operation of law at the end of the term"],
  "011": ["ceased", "end of activities in Belgium (foreign company)"],
  "012": ["liquidation", "early dissolution, in liquidation"],
  "013": ["liquidation", "judicial dissolution or nullity"],
  "014": ["dissolution", "closure of liquidation"],
  "015": ["ceased", "end of an entity without legal personality"],
  "016": ["ceased", "natural person ceased activity"],
  "017": ["other", "transfer of a natural person's enterprise"],
  "018": ["ceased", "identification ceased"],
  "019": ["ceased", "foreign entity ceased"],
  "020": ["other", "all shares held by one person"],
  "021": ["other", "merger by absorption"],
  "022": ["other", "merger by forming a new company"],
  "023": ["other", "split"],
  "024": ["other", "split by absorption"],
  "025": ["other", "split by forming new companies"],
  "026": ["other", "mixed split"],
  "030": ["reorganisation", "composition with creditors before bankruptcy"],
  "031": ["reorganisation", "composition with creditors after bankruptcy"],
  "040": ["reorganisation", "provisional suspension of payments"],
  "041": ["reorganisation", "definitive suspension of payments"],
  "042": ["other", "revocation of the suspension of payments"],
  "043": ["other", "end of the suspension of payments"],
  "048": ["bankruptcy", "opening of bankruptcy, declared excusable"],
  "049": ["bankruptcy", "opening of bankruptcy, declared not excusable"],
  "050": ["bankruptcy", "opening of bankruptcy"],
  "051": ["bankruptcy_closed", "closure of bankruptcy, declared excusable"],
  "052": ["bankruptcy_closed", "closure of bankruptcy, declared not excusable"],
  "053": ["bankruptcy_closed", "closure of bankruptcy"],
  "090": ["normal", "new articles of association"],
  "091": ["reorganisation", "suspension under a judicial reorganisation"],
  "100": ["normal", "identification of the enterprise"],
  "111": ["ceased", "removed because it ceased in another EEA register"],
  "112": ["liquidation", "liquidation reopened"],
  "999": ["other", "cancelled file"],
};

/** Same words the Finnish and Greek tools use for the same situations. */
const STATUS: Readonly<Partial<Record<LegalSituationCategory, string>>> = {
  bankruptcy: "bankrupt",
  liquidation: "liquidation",
  dissolution: "dissolved",
  reorganisation: "restructuring",
  ceased: "inactive",
};

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/** The provider sends "050" in one place and 50 in another. */
function normaliseCode(value: unknown): string | null {
  const raw = typeof value === "number" && Number.isInteger(value) ? String(value) : text(value);
  if (raw === null) return null;
  return /^\d{1,3}$/.test(raw) ? raw.padStart(3, "0") : raw;
}

/** Output fields for one provider record. `status` is "active" only when the register also gives an ordinary legal situation. */
export function belgianLegalSituation(record: Record<string, unknown>) {
  const code = normaliseCode(record.juridical_situation_code);
  const known = code !== null && Object.hasOwn(CODES, code) ? CODES[code] : undefined;
  const category: LegalSituationCategory = known?.[0] ?? "unknown";
  const registrationStatus = text(record.status);
  const isActive = registrationStatus?.toLowerCase() === "active";

  let status = registrationStatus;
  if (isActive || registrationStatus === null) {
    status = STATUS[category] ?? (isActive && category !== "normal" ? "unknown" : registrationStatus);
  }
  return {
    status,
    registration_status: registrationStatus,
    legal_situation: text(record.juridical_situation),
    legal_situation_code: code,
    legal_situation_description: known?.[1] ?? null,
    legal_situation_category: category,
  };
}

/** On the list as "other", but weaker than a merger or a revoked suspension:
 * one shareholder, or a payment suspension that has ended. */
const MILD_CODES: readonly string[] = ["020", "043"];

export interface BelgianRegisterFinding { severity: "high" | "medium"; finding: string; recommendation: string }

/** A neutral finding for a risk narrative, or null when there is nothing to
 * report. Results without the legal-situation fields (older or hand-written
 * input) give null, so they keep the ordinary status rules. */
export function belgianLegalSituationFinding(checkName: string, result: any): BelgianRegisterFinding | null {
  if (checkName !== "belgian-company-data" || typeof result?.legal_situation_category !== "string") return null;
  const category = result.legal_situation_category as string;
  if (category === "normal") return null;
  const label = text(result.legal_situation_description) ?? text(result.legal_situation);
  const code = text(result.legal_situation_code);
  const shown = label ? `"${label}"${code ? ` (code ${code})` : ""}` : code ? `code ${code}` : null;
  const registration = text(result.registration_status);
  const lists = registration
    ? `The Belgian register lists the registration as ${registration}`
    : "The Belgian register record gives no registration status";
  const review = "Review the official registry record before proceeding";

  if (registration && registration.toLowerCase() !== "active") {
    // Closed with nothing to add: the ordinary status rules report it.
    return shown ? { severity: "high", finding: `${lists}, with the legal situation ${shown}.`, recommendation: `${review}.` } : null;
  }
  if (Object.hasOwn(STATUS, category)) {
    return {
      severity: "high",
      finding: `The Belgian register shows the legal situation ${shown ?? `"${category}"`} for this company.`,
      recommendation: `${review}.`,
    };
  }
  const recommendation = `${review}, to confirm that the company still trades.`;
  // A gap in the provider's answer is not a finding about the company: medium.
  return shown
    ? {
        severity: code !== null && MILD_CODES.includes(code) ? "medium" : "high",
        finding: `${lists}, with the legal situation ${shown}, which does not settle whether the company still trades.`,
        recommendation,
      }
    : {
        severity: "medium",
        finding: `${lists}, but the record gave no legal situation, so it does not settle whether the company still trades.`,
        recommendation,
      };
}
