import { registerCapability, type CapabilityInput } from "./index.js";
import { findLeiByName, gleifFetch, sentLei } from "./lib/gleif.js";

/**
 * GLEIF Level 2 (Who Owns Whom) — children lookup.
 *
 * Returns direct or ultimate child LEI records for a given entity. Useful
 * for due-diligence questions like "is this a holding company?" or "what
 * subsidiaries does this entity own?". Pairs with `gleif-l2-ubo-lookup`
 * which goes the other direction (parents).
 *
 * Free, no auth, CC0-equivalent license. Coverage limited to entities
 * that have an LEI (~2.6M globally, mostly large/regulated). Children
 * are entities that themselves have LEIs and report this entity as
 * direct or ultimate parent.
 */

type ChildInfo = {
  lei: string;
  legal_name: string;
  jurisdiction: string | null;
  country: string | null;
};

async function lookupByLei(lei: string): Promise<{ lei: string; legal_name: string; jurisdiction: string | null }> {
  const res = await gleifFetch(`/lei-records/${lei}`);
  if (res.status === 404) throw new Error(`LEI ${lei} not found in GLEIF database.`);
  if (!res.ok) throw new Error(`GLEIF API returned HTTP ${res.status}`);
  const data = (await res.json()) as any;
  const entity = data?.data?.attributes?.entity ?? {};
  return {
    lei: data?.data?.attributes?.lei || lei,
    legal_name: entity.legalName?.name || "",
    jurisdiction: entity.jurisdiction || null,
  };
}

function mapChild(record: any): ChildInfo {
  const entity = record?.attributes?.entity ?? {};
  return {
    lei: record?.attributes?.lei || record?.id || "",
    legal_name: entity.legalName?.name || "",
    jurisdiction: entity.jurisdiction || null,
    country: entity.legalAddress?.country || null,
  };
}

registerCapability("gleif-l2-children-lookup", async (input: CapabilityInput) => {
  const leiInput = sentLei(input.lei);
  const companyName = (input.company_name as string)?.trim() ?? "";
  const jurisdiction = (input.jurisdiction as string)?.trim().toUpperCase() ?? undefined;
  const level = ((input.level as string) ?? "direct").trim().toLowerCase();
  const limit = Math.min(Math.max(Number(input.limit) || 20, 1), 200);

  if (!leiInput && !companyName) {
    throw new Error("'lei' or 'company_name' is required. Provide a 20-character LEI or a company name to search.");
  }

  if (level !== "direct" && level !== "ultimate") {
    throw new Error(`Invalid level: "${level}". Must be "direct" or "ultimate".`);
  }

  const lei = leiInput || await findLeiByName(companyName, jurisdiction);

  // Fetch entity record + first page of children
  const [entity, childrenRes] = await Promise.all([
    lookupByLei(lei),
    gleifFetch(`/lei-records/${lei}/${level}-children?page[size]=${limit}`),
  ]);

  let totalChildren = 0;
  let children: ChildInfo[] = [];

  if (childrenRes.ok) {
    const data = (await childrenRes.json()) as any;
    totalChildren = data?.meta?.pagination?.total ?? (data?.data?.length ?? 0);
    children = (data?.data ?? []).map(mapChild);
  } else if (childrenRes.status !== 404) {
    throw new Error(`GLEIF L2 children endpoint returned HTTP ${childrenRes.status}`);
  }
  // 404 → no children, return totals=0

  return {
    output: {
      input_lei: entity.lei,
      legal_name: entity.legal_name,
      jurisdiction: entity.jurisdiction,
      level,
      total_children: totalChildren,
      has_children: totalChildren > 0,
      is_holding_entity: totalChildren > 0,
      children,
      paginated: totalChildren > children.length,
      data_source: "GLEIF Level 2 (Who Owns Whom)",
    },
    provenance: {
      source: "gleif.org",
      fetched_at: new Date().toISOString(),
    },
  };
});
