import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { meteredVendorFetch } from "../lib/metered-vendor-fetch.js";
import { lookUpAllWithRetry } from "../lib/retry.js";
import { logError } from "../lib/log.js";
import { DILISENSE_SANCTIONS_LISTS_QUERIED } from "./lib/dilisense-sources.js";
import { MAX_LISTED_MATCHES, parseBirthDate, screenAs, type ScreenAs } from "./lib/screening-input.js";

/**
 * Sanctions screening via Dilisense consolidated database.
 *
 * Covers OFAC SDN, EU FSF, UN Security Council, the UK Sanctions List, Swiss
 * SECO, BIS and other national lists: 120 in all, per the publisher's
 * catalogue. See lib/dilisense-sources.ts for the attributed list and its date.
 */

const DILISENSE_API = "https://api.dilisense.com/v1";

type DilisenseRecord = {
  id?: string;
  name: string;
  source_id: string;
  source_type: string;
  sanction_details?: string[];
  citizenship?: string[];
  last_updated?: string;
};

registerCapability("sanctions-check", async (input: CapabilityInput) => {
  const name = ((input.name as string) ?? (input.entity as string) ?? (input.entity_name as string) ?? "").trim();
  if (!name) {
    throw inputRefusal("'name' is required. Provide a person or company name to check.", "name", "Send 'name' as a person or company name with at least 2 characters.");
  }
  if (name.length < 2) {
    throw inputRefusal("Name must be at least 2 characters for sanctions screening.", "name", "Send 'name' as a person or company name with at least 2 characters.");
  }

  const country = ((input.country as string) ?? "").trim().toUpperCase() || undefined;
  const sides = screenAs(name, input.entity_type);
  const dobField = input.birth_date != null && input.birth_date !== "" ? "birth_date" : "date_of_birth";
  const birthDate = parseBirthDate(dobField === "birth_date" ? input.birth_date : input.date_of_birth, dobField);

  const dilisenseKey = process.env.DILISENSE_API_KEY;
  if (!dilisenseKey) {
    throw new Error("Sanctions screening unavailable: DILISENSE_API_KEY not configured.");
  }

  async function query(side: ScreenAs): Promise<DilisenseRecord[]> {
    const endpoint = side === "company" ? "checkEntity" : "checkIndividual";
    const params = new URLSearchParams({ names: name, fuzzy_search: "1" });
    if (birthDate && side === "person") params.set("dob", birthDate.dilisense);
    const res = await meteredVendorFetch("dilisense", `${DILISENSE_API}/${endpoint}?${params}`, {
      headers: { "x-api-key": dilisenseKey! },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const status = res.status;
      if (status >= 400 && status < 500 && status !== 429) {
        throw new Error(`Dilisense validation error: HTTP ${status}`);
      }
      throw new Error(`Dilisense screening API unavailable: HTTP ${status}`);
    }
    const data = (await res.json()) as { found_records?: unknown };
    // A 200 without a record list is not a clean screen: fail, unbilled.
    if (!Array.isArray(data.found_records)) {
      throw new Error("Dilisense screening API unavailable: answer had no found_records list");
    }
    return (data.found_records as DilisenseRecord[]).filter((r) => r.source_type === "SANCTION");
  }

  try {
    // Both sides must answer: a screen that silently covered half the name
    // space would read as a clean result. A transient failure repeats that one
    // side; a side that still fails fails the call (no charge).
    const answers = await lookUpAllWithRetry(sides, async (side) => ({ side, records: await query(side) }), "sanctions-check");

    // Merge the two sides. Records within one side are never collapsed (two
    // listed people can share a name on one list); across sides, the same
    // Dilisense record id is kept once. The sides are interleaved so that a
    // long run of fuzzy person hits cannot push every company hit out of the
    // listed matches.
    const tagged = answers.map(({ side, records }) => records.map((r) => ({ ...r, matched_as: side })));
    const sideOfId = new Map<string, ScreenAs>();
    const sanctionRecords: Array<DilisenseRecord & { matched_as: ScreenAs }> = [];
    for (let i = 0; i < Math.max(0, ...tagged.map((t) => t.length)); i++) {
      for (const list of tagged) {
        const r = list[i];
        if (!r) continue;
        if (r.id) {
          const firstSide = sideOfId.get(r.id);
          if (firstSide && firstSide !== r.matched_as) continue;
          if (!firstSide) sideOfId.set(r.id, r.matched_as);
        }
        sanctionRecords.push(r);
      }
    }

    const schema = sides.length === 2 ? "Both" : sides[0] === "company" ? "Company" : "Person";
    return {
      output: {
        query: name,
        schema,
        screened_as: sides,
        country_filter: country ?? null,
        // Dilisense's screening endpoints take no country parameter; the
        // country is echoed, never applied. Say so in the answer itself.
        country_filter_applied: false,
        // Applied only to the person side; null when no person screen ran.
        birth_date_filter: sides.includes("person") ? birthDate?.iso ?? null : null,
        is_sanctioned: sanctionRecords.length > 0,
        match_count: sanctionRecords.length,
        total_results: sanctionRecords.length,
        matches_truncated: sanctionRecords.length > MAX_LISTED_MATCHES,
        // Dilisense exposes no per-record classification or topic taxonomy on the
        // consolidated sanctions endpoint; do not fabricate (DEC-20260428-B).
        matches: sanctionRecords.slice(0, MAX_LISTED_MATCHES).map((r) => ({
          name: r.name,
          entity_id: r.source_id,
          matched_as: r.matched_as,
          datasets: [r.source_id],
          countries: r.citizenship ?? [],
          sanction_details: r.sanction_details ?? [],
          last_updated_at: r.last_updated ?? null,
        })),
        lists_queried: DILISENSE_SANCTIONS_LISTS_QUERIED,
        source: "dilisense",
        queried_at: new Date().toISOString(),
      },
      provenance: { source: "dilisense.com", fetched_at: new Date().toISOString() },
    };
  } catch (err) {
    logError("sanctions-check-failed", err);
    throw err instanceof Error ? err : new Error(String(err));
  }
});
