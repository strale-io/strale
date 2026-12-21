import { assertPaidCallAllowed } from "../lib/paid-call-guard.js";
import { COBALT_MONTHLY_CAP, reserveMonthlyVendorCall } from "../lib/vendor-monthly-cap.js";
import { registerCapability, type CapabilityInput } from "./index.js";

/**
 * US company registry lookup via Cobalt Intelligence (50-state Secretary
 * of State coverage).
 *
 * Vendor: Cobalt Intelligence (cobaltintelligence.com) — Tier-2 vendor-
 * mediated public records. Live SoS lookups, screenshot-grade primary-
 * source provenance. Founder confirmed clean redistribution rights
 * (DEC-20260430-A) and Swedish AB onboarding has no friction.
 *
 * Pricing: Cobalt charges USD 2.00 a lookup, pay as you go, month to month
 * (Cobalt's email of 2026-04-21). Strale sells the lookup at EUR 2.50 and
 * caps its own Cobalt spend at USD 50 a month, 25 lookups, counted across
 * every instance before the request is sent (lib/vendor-monthly-cap.ts).
 * Both approved by Petter on 2026-12-21 (DEC-20261221-C).
 *
 * Activation: requires COBALT_API_KEY in env, which Petter sets in Railway.
 * Until it is set the provider's credentialsRequired flag
 * (lib/dependency-manifest.ts) refuses every rail before payment, and
 * startup-migration block 0170 keeps the capability unlisted.
 *
 * Distinct from the existing `us-company-data` capability which is SEC
 * EDGAR only (~13k US public filers). Cobalt covers all 50 states' SoS
 * registries (~33M+ private LLCs/corporations).
 *
 * Two input modes:
 *   1. company_id + state: SoS-issued business ID (registration number)
 *   2. company_name + state: name search; returns ranked candidates
 */

const COBALT_API = "https://apigateway.cobaltintelligence.com/v1";

registerCapability("us-company-data-cobalt", async (input: CapabilityInput) => {
  // Trimmed: a pasted value with a trailing newline would otherwise make fetch
  // throw on the header after a slot of the monthly cap was taken.
  const apiKey = process.env.COBALT_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "COBALT_API_KEY is required for US company-data lookups. Sign up at https://cobaltintelligence.com and configure the API key.",
    );
  }

  const companyId = ((input.company_id as string) ?? (input.business_id as string) ?? "").trim();
  const companyName = ((input.company_name as string) ?? (input.business_name as string) ?? "").trim();
  const state = ((input.state as string) ?? "").trim().toUpperCase();

  if (!companyId && !companyName) {
    throw new Error("'company_id' or 'company_name' is required.");
  }
  // Principle B: never spend a paid lookup (or a slot of the monthly cap) on
  // a one-character query.
  if ((companyId || companyName).length < 2) {
    throw new Error("'company_id' or 'company_name' must be at least 2 characters.");
  }
  if (!state || state.length !== 2) {
    throw new Error("'state' is required (2-letter US state code, e.g. \"CA\").");
  }

  const headers = {
    "x-api-key": apiKey,
    Accept: "application/json",
  };

  const endpoint = companyId
    ? `${COBALT_API}/search?searchQuery=${encodeURIComponent(companyId)}&state=${state}&liveData=true`
    : `${COBALT_API}/search?searchQuery=${encodeURIComponent(companyName)}&state=${state}&liveData=true`;

  assertPaidCallAllowed("cobalt"); // billed per call; never from Strale's own tests
  // Monthly hard cap (DEC-20261221-C): one slot per call sent to Cobalt,
  // taken atomically in the database before the request; throws, unbilled,
  // when this month's calls are used up.
  const slot = await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP);
  const res = await fetch(endpoint, {
    headers,
    signal: AbortSignal.timeout(20000),
  });

  if (res.status === 401 || res.status === 403) {
    // Cobalt refused the key, so it did not bill the lookup: give the slot back.
    await slot.release();
    throw new Error(`Cobalt rejected the API key (HTTP ${res.status}). Verify COBALT_API_KEY.`);
  }
  if (res.status === 429) {
    // Cobalt's API gateway throttled the request before it reached a lookup,
    // so it was not billed: give the slot back, or a retry would use two.
    await slot.release();
    throw new Error("Cobalt is rate-limiting requests (HTTP 429); retry shortly.");
  }
  if (res.status === 404) {
    // found: false envelope carries no officers/filings — empty arrays would
    // claim "the entity has no officers" when the truth is "we didn't find an
    // entity to query" (DEC-20260428-B).
    return {
      output: {
        found: false,
        company_name: companyName || null,
        company_id: companyId || null,
        state,
        status: null,
        entity_type: null,
        formed_date: null,
        address: null,
        registered_agent: null,
        data_source: "Cobalt Intelligence (50-state SoS live)",
      },
      provenance: { source: "cobaltintelligence.com", fetched_at: new Date().toISOString() },
    };
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Cobalt returned HTTP ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = (await res.json()) as any;
  // Cobalt typically returns a results array; first match is canonical
  // An empty results array (or empty top-level array) means no match, never
  // "the envelope itself is the entity". When several come back, prefer an
  // exact (case-insensitive) name match over the vendor's first row.
  const candidates: any[] | null = Array.isArray(data)
    ? data
    : Array.isArray(data?.results)
      ? data.results
      : null;
  let result: any;
  if (candidates) {
    const wanted = companyName.trim().toLowerCase();
    result =
      (wanted
        ? candidates.find((c) => String(c?.title ?? c?.businessName ?? c?.name ?? "").trim().toLowerCase() === wanted)
        : undefined) ?? candidates[0];
  } else {
    result = data;
  }

  if (!result) {
    return {
      output: {
        found: false,
        company_name: companyName || null,
        company_id: companyId || null,
        state,
        status: null,
        entity_type: null,
        formed_date: null,
        address: null,
        registered_agent: null,
        data_source: "Cobalt Intelligence (50-state SoS live)",
      },
      provenance: { source: "cobaltintelligence.com", fetched_at: new Date().toISOString() },
    };
  }

  return {
    output: {
      found: true,
      company_name: result.title ?? result.businessName ?? result.name ?? null,
      company_id: result.sosId ?? result.entityId ?? result.businessId ?? companyId ?? null,
      state,
      status: result.status ?? result.businessStatus ?? null,
      entity_type: result.businessType ?? result.entityType ?? null,
      formed_date: result.formedDate ?? result.registrationDate ?? null,
      address:
        result.address ??
        (result.principalAddress ? Object.values(result.principalAddress).filter(Boolean).join(", ") : null),
      registered_agent: result.registeredAgent ?? result.agent ?? null,
      // Cobalt's response shape varies by US state — some SoS feeds carry
      // officers/filings, some don't. Null is the honest answer to "this
      // state's feed didn't surface this data" (DEC-20260428-B).
      officers: result.officers ?? null,
      filings: result.filings?.slice(0, 25) ?? null,
      sos_url: result.sosUrl ?? null,
      data_source: "Cobalt Intelligence (50-state SoS live)",
      // Evidence Tier 1 canonical aliases (DEC-20260518-A)
      legal_name: result.title ?? result.businessName ?? result.name ?? null,
      legal_form: result.businessType ?? result.entityType ?? null,
      registered_address: result.address ??
        (result.principalAddress ? Object.values(result.principalAddress).filter(Boolean).join(", ") : null),
      // Evidence Tier framework labels (DEC-20260518-A)
      tier_2_available: true,
      tier_2_available_reason: "Cobalt Intelligence exposes officers and filings per state; signing_authority not currently extracted",
      ubo_availability: "unavailable_no_registry",
      ubo_availability_reason: "US has no federal UBO register operational at v1; CTA implementation deferred; verification pending per-state register evaluation",
    },
    provenance: {
      source: "cobaltintelligence.com",
      fetched_at: new Date().toISOString(),
      acquisition_method: "vendor_aggregation" as const,
      upstream_vendor: "cobaltintelligence.com",
      attribution: "Data sourced live from US Secretary of State portals via Cobalt Intelligence",
    },
  };
});
