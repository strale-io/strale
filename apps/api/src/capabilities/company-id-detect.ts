import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";

// Company ID detection — lists the countries and identifier types whose format a
// company registration number fits. Pure algorithmic — no external API calls,
// and no check that the number exists.
//
// Checked on COMPANY_ID_PATTERNS_CHECKED_ON:
// - Belgium: ten digits starting with 0 or 1 (economie.fgov.be, enterprise
//   number). Older papers leave out the leading 0.
// - United Kingdom: eight characters, prefixes as listed in the Companies House
//   URI Customer Guide, page 7, plus RS (registered societies) and OE (overseas
//   entities), which came later.
// - LEI: the last two characters are ISO 7064 MOD 97-10 check digits (ISO 17442).
// The other rows were not checked again on that date. Ten digits starting with
// 0 read as a Polish KRS number, which counts up from 1 and is padded with
// zeros; ten starting with another digit read as a Swedish one.
export const COMPANY_ID_PATTERNS_CHECKED_ON = "2026-12-24";

interface IdPattern {
  country: string;
  countryCode: string;
  type: string;
  regex: RegExp;
  description: string;
  example: string;
  /** How telling the format is by itself: high only when no other listed one looks like it. */
  confidence: Confidence;
  check?: (id: string) => boolean;
}

type Confidence = "high" | "medium" | "low";

function leiCheckDigitsValid(lei: string): boolean {
  let rest = 0;
  for (const char of lei) for (const digit of parseInt(char, 36).toString()) rest = (rest * 10 + Number(digit)) % 97;
  return rest === 1;
}

const PATTERNS: IdPattern[] = [
  // Nordic
  { country: "Sweden", countryCode: "SE", type: "org_number", regex: /^\d{6}-\d{4}$/, description: "Swedish organization number", example: "556703-7485", confidence: "high" },
  { country: "Sweden", countryCode: "SE", type: "org_number", regex: /^[1-9]\d{9}$/, description: "Swedish organization number", example: "556703-7485", confidence: "medium" },
  { country: "Norway", countryCode: "NO", type: "org_number", regex: /^\d{9}$/, description: "Norwegian organization number", example: "923609016", confidence: "medium" },
  { country: "Denmark", countryCode: "DK", type: "cvr_number", regex: /^\d{8}$/, description: "Danish CVR number", example: "24256790", confidence: "medium" },
  { country: "Finland", countryCode: "FI", type: "business_id", regex: /^\d{7}-\d$/, description: "Finnish Business ID (Y-tunnus)", example: "0112038-9", confidence: "high" },

  // Western Europe
  { country: "United Kingdom", countryCode: "GB", type: "company_number", regex: /^\d{8}$/, description: "UK Companies House number", example: "00445790", confidence: "medium" },
  { country: "United Kingdom", countryCode: "GB", type: "company_number", regex: /^((AC|ZC|FC|GE|LP|OC|SE|SA|SZ|SF|GS|SL|SO|SC|ES|NA|NZ|NF|GN|NL|NC|NI|EN|IP|SP|IC|SI|NP|NV|RC|SR|NR|NO|RS|OE)\d{6}|R0\d{6})$/, description: "UK Companies House number", example: "SC002180", confidence: "high" },
  { country: "United Kingdom", countryCode: "GB", type: "company_number", regex: /^\d{6,7}$/, description: "UK Companies House number without its leading zeros", example: "00445790", confidence: "low" },
  { country: "Netherlands", countryCode: "NL", type: "kvk_number", regex: /^\d{8}$/, description: "Dutch KVK number", example: "33214540", confidence: "medium" },
  { country: "Germany", countryCode: "DE", type: "hrb_number", regex: /^(HRA|HRB|GnR|PR|VR)\s?\d+\s?[A-Z]?$/i, description: "German Handelsregister number", example: "HRB 86891", confidence: "high" },
  { country: "France", countryCode: "FR", type: "siren", regex: /^\d{9}$/, description: "French SIREN number", example: "443061841", confidence: "medium" },
  { country: "France", countryCode: "FR", type: "siret", regex: /^\d{14}$/, description: "French SIRET number", example: "44306184100047", confidence: "medium" },
  { country: "Belgium", countryCode: "BE", type: "enterprise_number", regex: /^[01]\d{3}\.\d{3}\.\d{3}$/, description: "Belgian enterprise number (KBO/BCE)", example: "0404.616.494", confidence: "high" },
  { country: "Belgium", countryCode: "BE", type: "enterprise_number", regex: /^[01]\d{9}$/, description: "Belgian enterprise number (KBO/BCE)", example: "0404.616.494", confidence: "medium" },
  { country: "Belgium", countryCode: "BE", type: "enterprise_number", regex: /^[2-9]\d{2}\.\d{3}\.\d{3}$/, description: "Belgian enterprise number (KBO/BCE) without its leading zero", example: "0404.616.494", confidence: "medium" },
  { country: "Belgium", countryCode: "BE", type: "enterprise_number", regex: /^[2-9]\d{8}$/, description: "Belgian enterprise number (KBO/BCE) without its leading zero", example: "0404.616.494", confidence: "low" },
  { country: "Switzerland", countryCode: "CH", type: "uid", regex: /^CHE-?\d{3}\.?\d{3}\.?\d{3}$/, description: "Swiss UID number", example: "CHE-100.155.212", confidence: "high" },
  { country: "Austria", countryCode: "AT", type: "fn_number", regex: /^(FN\s?)?\d{6}\s?[a-z]$/i, description: "Austrian Firmenbuchnummer", example: "150913f", confidence: "high" },

  // Southern Europe
  { country: "Spain", countryCode: "ES", type: "cif", regex: /^[A-Z]\d{7}[A-Z0-9]$/, description: "Spanish CIF/NIF", example: "A28015865", confidence: "high" },
  { country: "Italy", countryCode: "IT", type: "fiscal_code", regex: /^\d{11}$/, description: "Italian Codice Fiscale (company)", example: "00905811006", confidence: "medium" },
  { country: "Portugal", countryCode: "PT", type: "nipc", regex: /^\d{9}$/, description: "Portuguese NIPC", example: "500299698", confidence: "medium" },

  // Eastern Europe
  { country: "Poland", countryCode: "PL", type: "krs", regex: /^0\d{9}$/, description: "Polish KRS number", example: "0000019193", confidence: "medium" },
  { country: "Poland", countryCode: "PL", type: "nip", regex: /^\d{10}$/, description: "Polish NIP (tax ID)", example: "5260250995", confidence: "low" },
  { country: "Estonia", countryCode: "EE", type: "registry_code", regex: /^\d{8}$/, description: "Estonian registry code", example: "10421629", confidence: "medium" },
  { country: "Latvia", countryCode: "LV", type: "reg_number", regex: /^\d{11}$/, description: "Latvian registration number", example: "40003000642", confidence: "medium" },
  { country: "Lithuania", countryCode: "LT", type: "company_code", regex: /^\d{8,9}$/, description: "Lithuanian company code", example: "110755243", confidence: "medium" },
  { country: "Lithuania", countryCode: "LT", type: "company_code", regex: /^\d{7}$/, description: "Lithuanian company code", example: "110755243", confidence: "low" },
  { country: "Ireland", countryCode: "IE", type: "cro_number", regex: /^\d{5,6}$/, description: "Irish CRO number", example: "616862", confidence: "low" },

  // International
  { country: "International", countryCode: "XX", type: "lei", regex: /^[A-Z0-9]{20}$/, description: "Legal Entity Identifier (LEI)", example: "5493001KJTIIGC8Y1R12", confidence: "high", check: leiCheckDigitsValid },
  { country: "International", countryCode: "XX", type: "duns", regex: /^\d{2}-\d{3}-\d{4}$/, description: "D-U-N-S Number", example: "36-263-8769", confidence: "high" },
];

const ORDER: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };

function detectId(input: string): IdPattern[] {
  const fits = PATTERNS.filter((p) => p.regex.test(input) && (p.check?.(input) ?? true));
  // A format several countries share is not strong evidence for any one of them.
  const shared = new Set(fits.map((p) => p.countryCode)).size > 1;
  return fits
    .map((p) => ({ ...p, confidence: shared && p.confidence === "high" ? ("medium" as const) : p.confidence }))
    .sort((a, b) => ORDER[a.confidence] - ORDER[b.confidence]);
}

registerCapability("company-id-detect", async (input: CapabilityInput) => {
  const raw = (input.id as string) ?? (input.company_id as string) ?? (input.task as string) ?? "";
  if (typeof raw !== "string" || !raw.trim()) {
    throw inputRefusal("'id' is required. Provide a company registration number to identify.", "id", "Send 'id' as a company registration number string.");
  }

  const trimmed = raw.trim();
  const matches = detectId(trimmed.toUpperCase());
  if (matches.length === 0) {
    throw inputRefusal(
      "'id' must be in one of the company number formats this tool knows. No country or number type was found for this one.",
      "id",
      "Send 'id' as it is written in the company register, without a country prefix. Formats for 19 countries, LEI and D-U-N-S are covered.",
    );
  }

  const describe = (m: IdPattern) => ({
    country: m.country,
    country_code: m.countryCode,
    id_type: m.type,
    description: m.description,
    confidence: m.confidence,
  });
  // One match stands out only when no other country fits as well.
  const top = matches[0];
  const ambiguous = matches.some((m) => m.countryCode !== top.countryCode && m.confidence === top.confidence);

  return {
    output: {
      input: trimmed,
      detected: true,
      ambiguous,
      best_match: ambiguous ? null : { ...describe(top), example: top.example },
      all_matches: matches.map(describe),
    },
    provenance: {
      source: "algorithmic",
      fetched_at: new Date().toISOString(),
    },
  };
});
