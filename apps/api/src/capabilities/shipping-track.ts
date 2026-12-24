import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { ALL_ISO_IDENTIFIERS } from "./lib/iso-3166.js";

// Works out which carriers a tracking number can belong to, from its format,
// and builds their tracking links. No carrier is asked: the parcel itself is
// not looked up.
//
// ─── Sources, checked on CARRIER_FORMATS_CHECKED_ON ─────────────────────────
// - Postal numbers: UPU standard S10-12, clauses 5.2-5.6 and 6 (www.upu.int,
//   S10-12.pdf). Two letters, eight digits, a check digit and the ISO country
//   code of the postal service that issued the number.
// - Which operator issues for US, GB, SE and DK: UPU list of designated
//   operators, position at 5 February 2026.
// - USPS: Publication 199 (channel identifiers 92, 93 and 94; 22 or 26 digits;
//   MOD 10 check digit) and PS Form 3800 (20 digits starting with 7).
// - UPS: ups.com tracking support (1Z and 16 characters, 12 digits, T and 10
//   digits, 9 digits).
// - FedEx: fedex.com tracking support (12 digits); developer.fedex.com
//   announcement of April 2022 (15-digit Ground number, 22-digit barcode); Ship
//   Manager Server guide (20-digit field).
// - DHL Express: dhl.com tracking pages (10 digits; piece numbers starting with
//   JJD or JVGL). DHL Paket: dhl.de help (10 to 39 digits).
// - PostNord: portal.postnord.com glossary (usually 13 characters, digits or
//   digits and letters) and its DataMatrix specification (18-digit GS1 SSCC,
//   written with 00 in front).
// - GLS: gls-group.com parcel tracking (11 or 12 digits). DPD: dpd.com FAQ (14
//   digits). TNT: ExpressConnect Tracking guide (9 digits, or GE, 9 digits and a
//   country code).
// - Amazon: no page of Amazon's own was found for TBA and 12 digits, so it is
//   never given high confidence.
export const CARRIER_FORMATS_CHECKED_ON = "2026-12-24";

type Confidence = "high" | "medium" | "low";

interface CarrierFormat {
  code: string;
  pattern: RegExp;
  basis: string;
  /** Only this carrier uses the prefix. */
  uniquePrefix?: boolean;
  /** The published format is too wide, or too thinly sourced, to point at this carrier. */
  weak?: boolean;
}

const CARRIERS: Record<string, { name: string; trackUrl: (n: string) => string }> = {
  ups: { name: "UPS", trackUrl: (n) => `https://www.ups.com/track?tracknum=${n}` },
  fedex: { name: "FedEx", trackUrl: (n) => `https://www.fedex.com/fedextrack/?trknbr=${n}` },
  usps: { name: "USPS", trackUrl: (n) => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}` },
  dhl: { name: "DHL Express", trackUrl: (n) => `https://www.dhl.com/en/express/tracking.html?AWB=${n}` },
  "dhl-paket": { name: "DHL Paket (Germany)", trackUrl: (n) => `https://www.dhl.de/de/privatkunden/pakete-empfangen/verfolgen.html?piececode=${n}` },
  royalmail: { name: "Royal Mail", trackUrl: (n) => `https://www.royalmail.com/track-your-item#/tracking-results/${n}` },
  postnord: { name: "PostNord", trackUrl: (n) => `https://tracking.postnord.com/tracking.html?id=${n}` },
  gls: { name: "GLS", trackUrl: (n) => `https://gls-group.com/EU/en/parcel-tracking?match=${n}` },
  dpd: { name: "DPD", trackUrl: (n) => `https://tracking.dpd.de/parcelstatus?query=${n}` },
  tnt: { name: "TNT/FedEx", trackUrl: (n) => `https://www.tnt.com/express/en_gc/site/tracking.html?searchType=con&cons=${n}` },
  amazon: { name: "Amazon Logistics", trackUrl: (n) => `https://track.amazon.com/tracking/${n}` },
};

const CARRIER_FORMATS: CarrierFormat[] = [
  { code: "ups", pattern: /^1Z[A-Z0-9]{16}$/, basis: "1Z followed by 16 characters", uniquePrefix: true },
  { code: "ups", pattern: /^T\d{10}$/, basis: "T followed by 10 digits" },
  { code: "ups", pattern: /^(\d{9}|\d{12})$/, basis: "9 or 12 digits" },
  { code: "fedex", pattern: /^(\d{12}|\d{15})$/, basis: "12 digits, or 15 digits for older Ground numbers" },
  { code: "fedex", pattern: /^(\d{20}|\d{22})$/, basis: "20 or 22 digits", weak: true },
  { code: "usps", pattern: /^7\d{19}$/, basis: "20 digits starting with 7 (Certified Mail form)" },
  { code: "dhl", pattern: /^\d{10}$/, basis: "10 digits" },
  { code: "dhl", pattern: /^(JJD[A-Z0-9]{7,36}|JVGL[A-Z0-9]{6,35})$/, basis: "Starts with JJD or JVGL", uniquePrefix: true },
  { code: "dhl-paket", pattern: /^\d{10,39}$/, basis: "10 to 39 digits", weak: true },
  { code: "postnord", pattern: /^\d{13}$/, basis: "13 digits" },
  { code: "gls", pattern: /^\d{11,12}$/, basis: "11 or 12 digits" },
  { code: "dpd", pattern: /^\d{14}$/, basis: "14 digits" },
  { code: "tnt", pattern: /^\d{9}$/, basis: "9 digits" },
  { code: "tnt", pattern: /^GE\d{9}[A-Z]{2}$/, basis: "GE, 9 digits and a country code" },
  { code: "amazon", pattern: /^TBA\d{12}$/, basis: "TBA followed by 12 digits" },
];

// Countries whose S10 numbers are issued by a carrier with its own link here.
const S10_ISSUERS: Record<string, string> = { US: "usps", GB: "royalmail", SE: "postnord", DK: "postnord" };

const COUNTRY_NAMES = new Map(ALL_ISO_IDENTIFIERS.map((c) => [c.alpha_2, c.name]));

/** UPU S10-12, clause 5.4: weighted modulus 11 over the eight-digit serial number. */
function s10CheckDigit(serial: string): number {
  const weights = [8, 6, 4, 2, 3, 5, 9, 7];
  const sum = weights.reduce((total, weight, i) => total + weight * Number(serial[i]), 0);
  const result = 11 - (sum % 11);
  return result === 10 ? 0 : result === 11 ? 5 : result;
}

/** USPS Publication 199 and GS1: modulus 10, weight 3 on every second digit from the right. */
function mod10Valid(digits: string): boolean {
  let sum = 0;
  for (let i = digits.length - 2, weight = 3; i >= 0; i--, weight = 4 - weight) sum += Number(digits[i]) * weight;
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1));
}

interface Candidate {
  name: string;
  code: string;
  tracking_url: string | null;
  confidence: Confidence;
  basis: string;
  check_digit_valid: boolean | null;
  country_code?: string;
}

function carrierCandidate(code: string, tracking: string, rest: Pick<Candidate, "confidence" | "basis" | "check_digit_valid">): Candidate {
  const { name, trackUrl } = CARRIERS[code];
  return { name, code, tracking_url: trackUrl(tracking), ...rest };
}

function detectCarriers(tracking: string): Candidate[] {
  const candidates: Candidate[] = [];

  const s10 = /^([A-Z]{2})(\d{8})(\d)([A-Z]{2})$/.exec(tracking);
  if (s10 && COUNTRY_NAMES.has(s10[4])) {
    const [, service, serial, digit, country] = s10;
    const valid = s10CheckDigit(serial) === Number(digit);
    const countryName = COUNTRY_NAMES.get(country)!;
    const rest = {
      // GE is not a postal service code in S10, and TNT writes its numbers that way.
      confidence: (!valid ? "low" : service === "GE" ? "medium" : "high") as Confidence,
      basis: `International postal number (UPU S10) issued in ${countryName}; its check digit ${valid ? "is correct" : "does not match, so a character may be wrong"}`,
      check_digit_valid: valid,
    };
    const issuer = S10_ISSUERS[country];
    candidates.push(
      issuer
        ? { ...carrierCandidate(issuer, tracking, rest), country_code: country }
        : { name: `National postal service (${countryName})`, code: "postal-service", tracking_url: null, ...rest, country_code: country },
    );
  }

  if (/^9[234](\d{20}|\d{24})$/.test(tracking)) {
    const valid = mod10Valid(tracking);
    candidates.push(carrierCandidate("usps", tracking, {
      confidence: valid ? "high" : "low",
      basis: `USPS package number starting with ${tracking.slice(0, 2)}; its check digit ${valid ? "is correct" : "does not match, so a digit may be wrong"}`,
      check_digit_valid: valid,
    }));
  }

  // An SSCC identifies a parcel, not a carrier, so it never confirms one.
  const sscc = /^(?:00)?(\d{18})$/.exec(tracking);
  if (sscc && mod10Valid(sscc[1])) {
    candidates.push(carrierCandidate("postnord", tracking, {
      confidence: "low",
      basis: "18-digit GS1 shipping number (SSCC), which PostNord and other carriers use",
      check_digit_valid: true,
    }));
  }

  const confirmed = candidates.some((c) => c.confidence === "high");
  const byLength = CARRIER_FORMATS.filter((f) => f.pattern.test(tracking));
  // A published format points at one carrier only when no other carrier's fits.
  const pointers = new Set(byLength.filter((f) => !f.weak).map((f) => f.code));
  for (const format of byLength) {
    if (candidates.some((c) => c.code === format.code)) continue;
    const confidence: Confidence = format.uniquePrefix
      ? "high"
      : !format.weak && !confirmed && pointers.size === 1 ? "medium" : "low";
    candidates.push(carrierCandidate(format.code, tracking, { confidence, basis: format.basis, check_digit_valid: null }));
  }

  const order: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };
  return candidates.sort((a, b) => order[a.confidence] - order[b.confidence]);
}

registerCapability("shipping-track", async (input: CapabilityInput) => {
  const raw = input.tracking_number ?? input.number ?? input.task ?? "";
  const tracking = typeof raw === "string" || typeof raw === "number" ? String(raw).trim() : "";
  if (!tracking) throw inputRefusal("'tracking_number' is required.", "tracking_number", "Send 'tracking_number' exactly as it is printed on the label or in the shipping confirmation.");

  const cleaned = tracking.replace(/[\s-]/g, "").toUpperCase();
  const detected = detectCarriers(cleaned);
  if (detected.length === 0) {
    throw inputRefusal(
      "'tracking_number' must be in a format one of the covered carriers uses. This one fits none of them, so no carrier can be named.",
      "tracking_number",
      "Send 'tracking_number' exactly as it is printed on the label or in the shipping confirmation.",
    );
  }

  // One candidate stands out only when it is the single strongest and more than a length match shared by others.
  const [first, second] = detected;
  const best = first.confidence !== "low" && second?.confidence !== first.confidence ? first : null;

  const isAlpha = /^[A-Z]+$/.test(cleaned);
  const isNumeric = /^\d+$/.test(cleaned);

  return {
    output: {
      tracking_number: cleaned,
      original_input: tracking,
      detected_carriers: detected,
      carrier_count: detected.length,
      best_match: best,
      ambiguous: best === null,
      note: "The carrier is recognised from the number's format. The parcel itself was not looked up: open a tracking link for its status.",
      format: {
        length: cleaned.length,
        is_numeric: isNumeric,
        is_alpha: isAlpha,
        is_alphanumeric: !isAlpha && !isNumeric,
      },
      universal_tracking_urls: [
        `https://parcelsapp.com/en/tracking/${cleaned}`,
        `https://www.17track.net/en/track#nums=${cleaned}`,
      ],
    },
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
});
