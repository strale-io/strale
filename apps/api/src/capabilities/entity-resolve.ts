import { registerCapability, type CapabilityInput } from "./index.js";
import { gleifFetch } from "./lib/gleif.js";
import { EntityResolveError, parseIdentifier } from "./lib/entity-identifier.js";

type GleifRecord = {
  id: string;
  attributes: {
    lei: string;
    entity: {
      legalName: { name: string }; jurisdiction?: string; legalForm?: { id?: string };
      registeredAt?: { id?: string }; registeredAs?: string; status?: string;
      legalAddress?: Record<string, unknown>; headquartersAddress?: { country?: string };
    };
    registration?: { status?: string }; bic?: string[] | null;
  };
};
type Document = {
  data: unknown;
  meta?: { pagination?: { total?: number }; goldenCopy?: { publishDate?: string } };
};
async function request(path: string, allow404 = false): Promise<Document | null> {
  const response = await gleifFetch(path);
  if (allow404 && response.status === 404) return null;
  if (response.status === 429) throw new EntityResolveError("execution_failed", "GLEIF rate-limited the request. Retry later.", { upstream_status: 429 });
  if (!response.ok) throw new EntityResolveError("execution_failed", "GLEIF is unavailable. Retry later.", { upstream_status: response.status });
  const body = await response.json();
  if (!body || body.errors || !("data" in body)) throw new EntityResolveError("execution_failed", "GLEIF returned an invalid response. Retry later.");
  return body;
}
function search(filters: Record<string, string>): Promise<Document | null> {
  const query = new URLSearchParams({ "page[size]": "2" });
  for (const [key, value] of Object.entries(filters)) query.set(`filter[${key}]`, value);
  return request(`/lei-records?${query}`);
}
function records(doc: Document | null): GleifRecord[] {
  if (!doc) return [];
  if (!Array.isArray(doc.data)) throw new EntityResolveError("execution_failed", "GLEIF returned an invalid result set. Retry later.");
  return doc.data;
}
function unique(doc: Document | null): GleifRecord | undefined {
  const rows = records(doc);
  if (rows.length > 1 || (doc?.meta?.pagination?.total ?? 0) > 1) return undefined;
  return rows[0];
}

/** Why no single company could be named. Thrown, so the caller is not charged. */
const UNRESOLVED = {
  no_gleif_match: "must be an identifier GLEIF lists for a company; it lists none for this one",
  multiple_entities_matched: "must be an identifier of one company; GLEIF lists several for this one, so send the LEI",
  registry_country_mismatch: "must be a registry number in the country sent; GLEIF lists it under another country's registry",
  registration_authority_unavailable: "must be a registry number whose registry GLEIF names; it names none for this one, so send the LEI",
};
function unresolved(reason: keyof typeof UNRESOLVED): EntityResolveError {
  return new EntityResolveError("invalid_request", `'identifier' ${UNRESOLVED[reason]} (${reason}).`, { reason });
}

export async function resolveEntity(input: CapabilityInput) {
  const { identifier, type, country } = parseIdentifier(input);
  const match_method = { lei: "lei_direct", isin: "isin_mapping", bic: "bic_mapping", registry: "registry_id" }[type];
  const fetchedAt = new Date().toISOString();
  let bicMatched: string | undefined;
  const result = (output: Record<string, unknown>) => ({ output, provenance: {
    source: "GLEIF",
    fetched_at: fetchedAt, acquisition_method: "direct_api", data_access_lane: "preferred", upstream_vendor: "gleif",
  } });
  try {
    let doc: Document | null;
    let record: GleifRecord | undefined;
    if (type === "lei") {
      doc = await request(`/lei-records/${identifier}`, true);
      if (doc) record = doc.data as GleifRecord;
    } else if (type === "registry") {
      // Discover only this number's candidates; never download the authority list.
      doc = await search({ "entity.registeredAs": identifier, "entity.legalAddress.country": country! });
      record = unique(doc);
      if (record) {
        const entity = record.attributes.entity;
        const authority = entity.registeredAt?.id;
        if (!authority || authority === "RA999999") throw unresolved("registration_authority_unavailable");
        const authorityDoc = await request(`/registration-authorities/${encodeURIComponent(authority)}`);
        const jurisdictions = (authorityDoc?.data as { attributes?: { jurisdictions?: { countryCode: string }[] } })?.attributes?.jurisdictions;
        if (!jurisdictions?.some(j => j.countryCode === country)) throw unresolved("registry_country_mismatch");
        doc = await search({ "entity.registeredAs": identifier, "entity.registeredAt": authority });
        record = unique(doc);
        if (record && (record.attributes.entity.registeredAs?.toUpperCase() !== identifier || record.attributes.entity.registeredAt?.id !== authority)) {
          throw new EntityResolveError("execution_failed", "GLEIF returned inconsistent registry identifiers. Retry later.");
        }
      }
    } else {
      bicMatched = type === "bic" ? (identifier.length === 8 ? `${identifier}XXX` : identifier) : undefined;
      doc = await search({ [type]: bicMatched ?? identifier });
      if (type === "bic" && identifier.length === 11 && !identifier.endsWith("XXX")
        && records(doc).length === 0 && (doc?.meta?.pagination?.total ?? 0) === 0) {
        bicMatched = `${identifier.slice(0, 8)}XXX`;
        doc = await search({ bic: bicMatched });
      }
      record = unique(doc);
    }
    if (!record) throw unresolved((doc?.meta?.pagination?.total ?? records(doc).length) > 1 ? "multiple_entities_matched" : "no_gleif_match");
    const a = record.attributes;
    const e = a?.entity;
    if (!a?.lei || !e?.legalName?.name || (type === "lei" && a.lei !== identifier)) {
      throw new EntityResolveError("execution_failed", "GLEIF returned incomplete entity data. Retry later.");
    }
    const isins = await request(`/lei-records/${encodeURIComponent(a.lei)}/isins?page[size]=1`);
    const isin_count = isins?.meta?.pagination?.total;
    if (!Number.isInteger(isin_count) || isin_count! < 0) throw new EntityResolveError("execution_failed", "GLEIF returned an invalid ISIN count. Retry later.");
    return result({ resolved: true, match_method, confidence: "exact",
      ...(bicMatched ? { bic_matched: bicMatched } : {}),
      entity: {
        legal_name: e.legalName.name, lei: a.lei, lei_status: a.registration?.status ?? null,
        jurisdiction: e.jurisdiction ?? null, legal_form: e.legalForm?.id ?? null,
        registration_authority_id: e.registeredAt?.id ?? null, registry_number: e.registeredAs ?? null,
        entity_status: e.status ?? null, headquarters_country: e.headquartersAddress?.country ?? null,
        legal_address: e.legalAddress ?? null,
      },
      identifiers: { lei: a.lei, bic: (a.bic ?? []).slice(0, 25), bic_count: (a.bic ?? []).length, isin_count, registry_number: e.registeredAs ?? null },
      as_of: doc?.meta?.goldenCopy?.publishDate ?? fetchedAt,
    });
  } catch (error) {
    if (error instanceof EntityResolveError) throw error;
    throw new EntityResolveError("execution_failed", "Entity resolution upstream failed. Retry later.");
  }
}
registerCapability("entity-resolve", resolveEntity);
