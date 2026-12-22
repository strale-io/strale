import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import {
  GEOAPIFY_ATTRIBUTION,
  GEOAPIFY_SOURCE,
  geoapifySearch,
  requireGeoapifyKey,
  type GeoapifyResult,
} from "./lib/geoapify.js";

registerCapability("address-validate", async (input: CapabilityInput) => {
  const address = ((input.address as string) ?? (input.task as string) ?? "").trim();
  if (!address) {
    throw inputRefusal("'address' is required. Provide a full postal address.", "address", "Send 'address' as a full postal address string.");
  }

  const countryCode = ((input.country_code as string) ?? "").trim().toLowerCase() || undefined;
  return validateWithGeoapify(address, countryCode);
});

/** match_type (exact / interpolated / approximate), read from Geoapify's result_type. */
function geoapifyMatchType(r: GeoapifyResult): string {
  if (r.result_type === "building") return "exact";
  if (r.result_type === "street") return "interpolated";
  return "approximate";
}

/**
 * The tool's output shape from Geoapify, with `attribution`. `confidence` is
 * Geoapify's own match confidence (rank.confidence, 0 to 1), with a 0.3
 * validity line. Input is checked first; the key is required before any
 * request is sent.
 */
async function validateWithGeoapify(address: string, countryCode: string | undefined) {
  if (address.length < 2) {
    throw inputRefusal("'address' must be at least 2 characters.", "address", "Send 'address' as a full postal address, such as 10 Downing Street, London, UK.");
  }
  if (address.length > 500) {
    throw inputRefusal("'address' must be 500 characters or fewer.", "address", "Send 'address' as one line of at most 500 characters, not a document.");
  }
  // One code or a comma-separated list ("gb,ie").
  const countryCodes = countryCode === undefined
    ? undefined
    : countryCode.split(",").map((c) => c.trim()).filter((c) => c !== "");
  if (countryCodes !== undefined && (countryCodes.length === 0 || !countryCodes.every((c) => /^[a-z]{2}$/.test(c)))) {
    throw inputRefusal(
      "'country_code' must be a two-letter ISO country code, or a comma-separated list of them.",
      "country_code",
      "Send 'country_code' as two letters, such as 'GB', or a list such as 'GB,IE', or leave it out.",
    );
  }

  const apiKey = requireGeoapifyKey();
  const r = await geoapifySearch(address, apiKey, { countryCodes });
  if (!r) {
    return {
      output: {
        valid: false,
        confidence: 0,
        formatted_address: null,
        components: null,
        latitude: null,
        longitude: null,
        match_type: null,
        input_address: address,
        attribution: GEOAPIFY_ATTRIBUTION,
      },
      provenance: { source: GEOAPIFY_SOURCE, fetched_at: new Date().toISOString() },
    };
  }

  const rank = r.rank ?? {};
  const confidence = typeof rank.confidence === "number"
    ? Math.min(Math.max(rank.confidence, 0), 1)
    : Math.min((rank.importance ?? 0) * 1.2, 1.0);

  return {
    output: {
      valid: confidence > 0.3,
      confidence: Math.round(confidence * 100) / 100,
      formatted_address: r.formatted ?? null,
      components: {
        street: r.street ?? null,
        house_number: r.housenumber ?? null,
        city: r.city ?? r.town ?? r.village ?? r.municipality ?? null,
        state: r.state ?? null,
        postal_code: r.postcode ?? null,
        country: r.country ?? null,
        country_code: r.country_code?.toUpperCase() ?? null,
      },
      latitude: r.lat ?? null,
      longitude: r.lon ?? null,
      match_type: geoapifyMatchType(r),
      input_address: address,
      attribution: GEOAPIFY_ATTRIBUTION,
    },
    provenance: { source: GEOAPIFY_SOURCE, fetched_at: new Date().toISOString() },
  };
}
