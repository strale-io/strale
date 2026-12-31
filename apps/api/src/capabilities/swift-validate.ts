import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { ALL_ISO_IDENTIFIERS } from "./lib/iso-3166.js";

// SWIFT/BIC code validation — pure algorithmic
// Format: 4 letters (bank) + 2 letters (country) + 2 alphanumeric (location) + optional 3 alphanumeric (branch)
const SWIFT_RE = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

// ISO 9362 takes the country code from ISO 3166-1. XK (Kosovo) is not in that
// standard, but the banks there use it in their BICs.
const COUNTRY_CODES = new Set([...ALL_ISO_IDENTIFIERS.map((c) => c.alpha_2), "XK"]);

registerCapability("swift-validate", async (input: CapabilityInput) => {
  const raw = (input.swift as string) ?? (input.bic as string) ?? (input.swift_code as string) ?? "";
  if (typeof raw !== "string" || !raw.trim()) {
    throw inputRefusal("'swift' is required.", "swift", "Send 'swift' as a SWIFT/BIC code of 8 or 11 characters, for example 'DABASESX'.");
  }

  const code = raw.trim().toUpperCase().replace(/\s/g, "");
  const errors: string[] = [];

  // Length check
  if (code.length !== 8 && code.length !== 11) {
    errors.push(`Invalid length: ${code.length} (must be 8 or 11 characters).`);
  }

  // Format check
  if (!SWIFT_RE.test(code)) {
    errors.push("Invalid format. Expected: 4 letters + 2 letters (country) + 2 alphanumeric + optional 3 alphanumeric.");
  }

  // Country code check
  const countryCode = code.length >= 6 ? code.slice(4, 6) : "";
  if (countryCode && !COUNTRY_CODES.has(countryCode)) {
    errors.push(`Unknown country code: ${countryCode}.`);
  }

  const valid = errors.length === 0;
  const bankCode = code.slice(0, 4);
  const locationCode = code.length >= 8 ? code.slice(6, 8) : "";
  const branchCode = code.length === 11 ? code.slice(8, 11) : null;
  const isHeadOffice = branchCode === null || branchCode === "XXX";

  return {
    output: {
      valid,
      swift_code: code,
      bank_code: bankCode,
      country_code: countryCode,
      location_code: locationCode,
      branch_code: branchCode,
      is_head_office: isHeadOffice,
      ...(errors.length > 0 ? { errors } : {}),
    },
    provenance: {
      source: "algorithmic",
      fetched_at: new Date().toISOString(),
    },
  };
});
