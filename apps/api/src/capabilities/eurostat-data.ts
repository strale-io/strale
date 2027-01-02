import { registerCapability, type CapabilityInput } from "./index.js";
import {
  checkEurostatMetadata, EUROSTAT_LICENCE_NOTE, EurostatError, flattenEurostat, record, refuse, sanitise, validateEurostatInput,
  type JsonStat, type Metadata,
} from "./lib/eurostat.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";

export * from "./lib/eurostat.js";

export async function executeEurostat(input: CapabilityInput) {
  const url = validateEurostatInput(input);
  const dataset = input.dataset as string;
  try {
    const response = await fetch(url.toString(), { headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT }, signal: AbortSignal.timeout(20000), redirect: "error" });
    if (response.status === 404) refuse("not_found", `Unknown Eurostat dataset '${dataset}'. Check the Eurostat data browser.`, { dataset });
    let body: Metadata;
    try { body = await response.json() as Metadata; } catch (error) {
      if (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)) throw error;
      if (response.status === 413) refuse("observation_limit_exceeded", "Eurostat extraction is too big. Narrow filters or period bounds.", { dataset, upstream_status: 413 });
      refuse("upstream_invalid_response", `Eurostat returned a non-JSON response for '${dataset}' (HTTP ${response.status}).`);
    }
    if (!record(body)) {
      if (response.status === 413) refuse("observation_limit_exceeded", "Eurostat extraction is too big. Narrow filters or period bounds.", { dataset, upstream_status: 413 });
      refuse("upstream_invalid_response", "Eurostat returned an invalid response.");
    }
    if (!response.ok || body.error) {
      const errors = Array.isArray(body.error) ? body.error.filter(record) : record(body.error) ? [body.error] : [body];
      const error = errors[0] ?? body;
      const message = sanitise(errors.map(e => e.label ?? e.message).filter(v => v !== undefined).join("; ") || body.message);
      if (response.status === 413 || /EXTRACTION_TOO_BIG|ASYNCHRONOUS_RESPONSE/i.test(message)) refuse("observation_limit_exceeded", `Eurostat: ${message}. Narrow filters or period bounds.`, { dataset, upstream_status: response.status });
      const unknown = Number(error.status) === 404 || /not found|unknown dataset|invalid dataset|does not exist|ERR_DATA_NOT_FOUND/i.test(message);
      refuse(unknown ? "not_found" : "upstream_error", `Eurostat dataset '${dataset}': ${message}`, { dataset, upstream_status: response.status });
    }
    const sourceFound = checkEurostatMetadata(body, dataset);
    const flat = flattenEurostat(body as unknown as JsonStat);
    if (!flat.observations.some(row => row.value !== null)) refuse("no_observations", "No observations for these filters. Choose different filters or period bounds.", { dataset, dropped_observation_count: flat.dropped_observation_count, dropped_observation_count_by_dimension: flat.dropped_observation_count_by_dimension });
    const asOf = new Date().toISOString();
    const updatedDate = typeof body.updated === "string" ? new Date(body.updated) : null;
    const units = flat.dimensions.find(d => d.id === "unit")?.categories;
    return {
      output: { dataset, label: typeof body.label === "string" ? body.label : dataset, updated: updatedDate && Number.isFinite(updatedDate.getTime()) ? updatedDate.toISOString() : null,
        ...(units?.length === 1 ? { unit: units[0].code } : {}), ...flat, observation_count: flat.observations.length,
        source: "Eurostat", licence_note: EUROSTAT_LICENCE_NOTE, source_url: url.toString(), dataset_doi: `10.2908/${dataset.toUpperCase()}`, accessed_at: asOf.slice(0, 10), as_of: asOf,
        metadata_limitations: sourceFound ? "Source declarations checked in the returned JSON-stat metadata; separately linked ESMS documents and catalogue rights notices are not inspected." : "No source declaration exposed in the returned JSON-stat metadata. Third-party restrictions may be unexposed; separately linked ESMS documents and catalogue rights notices are not inspected. Explicit dataset-prefix and trade-theme refusals still apply.",
      },
      provenance: { source: "Eurostat", fetched_at: asOf, upstream_vendor: "Eurostat", acquisition_method: "direct_api", source_url: url.toString() },
    };
  } catch (error) {
    // degraded-ok: nothing is returned here; refuse() always throws, unbilled.
    if (error instanceof EurostatError) throw error;
    if (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)) refuse("timeout_exceeded", `Eurostat request for '${dataset}' timed out. Retry with narrower filters.`);
    refuse("upstream_unavailable", `Eurostat request for '${dataset}' failed. Retry later.`);
  }
}
registerCapability("eurostat-data", executeEurostat);
