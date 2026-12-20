import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { meteredVendorFetch } from "../lib/metered-vendor-fetch.js";
import { logError } from "../lib/log.js";
import { DILISENSE_PEP_LISTS_QUERIED } from "./lib/dilisense-sources.js";
import { MAX_LISTED_MATCHES, parseBirthDate } from "./lib/screening-input.js";

/**
 * PEP (Politically Exposed Person) screening via Dilisense.
 *
 * Covers 230+ geopolitical territories aligned with EU C/2023/724 PEP
 * function definitions. Includes RCAs (Relatives and Close Associates).
 * See lib/dilisense-sources.ts for the full attributed list.
 */

const DILISENSE_API = "https://api.dilisense.com/v1/checkIndividual";

registerCapability("pep-check", async (input: CapabilityInput) => {
  const name = ((input.name as string) ?? (input.full_name as string) ?? "").trim();
  if (!name) {
    throw inputRefusal("'name' is required. Provide a person's full name to screen.", "name", "Send 'name' as a person's full name with at least 2 characters.");
  }
  if (name.length < 2) {
    throw inputRefusal("Name must be at least 2 characters for PEP screening.", "name", "Send 'name' as a person's full name with at least 2 characters.");
  }

  const country = ((input.country as string) ?? "").trim().toUpperCase() || undefined;
  const dobField = input.date_of_birth != null && input.date_of_birth !== "" ? "date_of_birth" : "birth_date";
  const birthDate = parseBirthDate(dobField === "date_of_birth" ? input.date_of_birth : input.birth_date, dobField);

  const dilisenseKey = process.env.DILISENSE_API_KEY;
  if (!dilisenseKey) {
    throw new Error("PEP screening unavailable: DILISENSE_API_KEY not configured.");
  }

  try {
    const params = new URLSearchParams({ names: name, fuzzy_search: "1" });
    if (birthDate) params.set("dob", birthDate.dilisense);

    const res = await meteredVendorFetch("dilisense", `${DILISENSE_API}?${params}`, {
      headers: { "x-api-key": dilisenseKey },
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      const status = res.status;
      if (status >= 400 && status < 500 && status !== 429) {
        throw new Error(`Dilisense validation error: HTTP ${status}`);
      }
      throw new Error(`Dilisense screening API unavailable: HTTP ${status}`);
    }

    const data = (await res.json()) as {
      found_records?: Array<{
        name: string;
        source_type: string;
        source_id: string;
        pep_type?: string;
        positions?: string[];
        citizenship?: string[];
        last_updated?: string;
      }>;
    };

    // A 200 without a record list is not a clean screen: fail, unbilled.
    if (!Array.isArray(data.found_records)) {
      throw new Error("Dilisense screening API unavailable: answer had no found_records list");
    }
    const pepRecords = data.found_records.filter((r) => r.source_type === "PEP");
    return {
      output: {
        query: name,
        country_filter: country ?? null,
        // Dilisense's screening endpoint takes no country parameter; the
        // country is echoed, never applied. Say so in the answer itself.
        country_filter_applied: false,
        birth_date_filter: birthDate?.iso ?? null,
        is_pep: pepRecords.length > 0,
        match_count: pepRecords.length,
        total_results: pepRecords.length,
        matches_truncated: pepRecords.length > MAX_LISTED_MATCHES,
        // classification = Dilisense pep_type passthrough (EU C/2023/724 function type
        // when present); topic taxonomy is not exposed by Dilisense, do not fabricate
        // (DEC-20260428-B).
        matches: pepRecords.slice(0, MAX_LISTED_MATCHES).map((r) => ({
          name: r.name,
          entity_id: r.source_id,
          classification: r.pep_type ?? null,
          positions: r.positions ?? [],
          countries: r.citizenship ?? [],
          datasets: [r.source_id],
          last_updated_at: r.last_updated ?? null,
        })),
        lists_queried: DILISENSE_PEP_LISTS_QUERIED,
        source: "dilisense",
        screened_at: new Date().toISOString(),
      },
      provenance: { source: "dilisense.com", fetched_at: new Date().toISOString() },
    };
  } catch (err) {
    logError("pep-check-failed", err);
    throw err instanceof Error ? err : new Error(String(err));
  }
});
