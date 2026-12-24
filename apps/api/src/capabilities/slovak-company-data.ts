import { registerCapability, type CapabilityInput } from "./index.js";
// Czech and Slovak IČO share the 8-digit zero-padded format inherited from
// pre-1993 Czechoslovakia. The checksum rules differ (cz-validation also
// exports isValidIcoChecksum, which is Czech-specific and not used here).
import { normalizeIco } from "../lib/cz-validation.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { registerIdentifier } from "./lib/register-record.js";

// Slovak Register of Legal Persons (Register právnických osôb / RPO)
// Operated by the Statistical Office of the Slovak Republic (ŠÚ SR).
// Data licensed under CC-BY 4.0 per Act 272/2015 § 7 and § 7a.
// Free, no auth. Documented at https://susrrpo.docs.apiary.io/.
// Unauthenticated access limited to 60 req/min/IP.
const RPO_API = "https://api.statistics.sk/rpo/v1";
const MAX_LISTED_ENTRIES = 5;

interface ValidityWindow {
  validFrom?: string;
  validTo?: string;
}

interface RpoIdentifier extends ValidityWindow {
  value: string;
}

interface RpoFullName extends ValidityWindow {
  value: string;
}

interface RpoAddress extends ValidityWindow {
  street?: string;
  buildingNumber?: string;
  postalCodes?: string[];
  municipality?: { value?: string; code?: string };
  country?: { value?: string; code?: string };
}

interface RpoLegalForm extends ValidityWindow {
  value: { value?: string; code?: string };
}

interface RpoStatutoryBody extends ValidityWindow {
  personName?: { formatedName?: string };
  // Verified live 2026-08-12 (ico 36674141): RPO also returns the role
  // ("Konateľ" + code) and the membership start date per statutory-body
  // member — previously collapsed away into a name-only string.
  stakeholderType?: { value?: string; code?: string };
  // Corporate statutory bodies: the exact shape is UNVERIFIED live (the
  // probed entity had a natural-person konateľ only). RPO's entity root uses
  // windowed fullNames[] arrays, so both a scalar and the windowed-array
  // shape are accepted defensively.
  fullName?: string;
  fullNames?: Array<ValidityWindow & { value?: string }>;
}

interface RpoSearchResultEntry {
  id: number;
  identifiers?: RpoIdentifier[];
  fullNames?: RpoFullName[];
  addresses?: RpoAddress[];
  establishment?: string;
  /** End of the registration; absent while the entry is open. */
  termination?: string;
  sourceRegister?: { registrationNumbers?: Array<ValidityWindow & { value?: string }> };
}

interface RpoSearchResponse {
  results?: RpoSearchResultEntry[];
}

interface RpoEntity {
  id: number;
  dbModificationDate?: string;
  identifiers?: RpoIdentifier[];
  fullNames?: RpoFullName[];
  addresses?: RpoAddress[];
  legalForms?: RpoLegalForm[];
  establishment?: string;
  statutoryBodies?: RpoStatutoryBody[];
  sourceRegister?: {
    value?: { value?: string; code?: string };
    registrationOffices?: Array<ValidityWindow & { value?: string }>;
    registrationNumbers?: Array<ValidityWindow & { value?: string }>;
  };
  statisticalCodes?: {
    mainActivity?: { value?: string; code?: string };
  };
}

/**
 * Pick the current entry from a time-versioned RPO array. RPO returns each
 * field as an array of historical values, where the active value has no
 * validTo. Picking the entry whose validFrom is the most recent and whose
 * validTo is unset gives the current value; if every entry is closed (rare:
 * dissolved companies), we still return the most recent one for context.
 */
function pickCurrent<T extends ValidityWindow>(items: T[] | undefined): T | undefined {
  if (!items || items.length === 0) return undefined;
  const open = items.filter((x) => !x.validTo);
  const pool = open.length > 0 ? open : items;
  return pool.reduce<T | undefined>((best, x) => {
    if (!best) return x;
    return (x.validFrom ?? "") > (best.validFrom ?? "") ? x : best;
  }, undefined);
}

function formatAddress(addr: RpoAddress | undefined): string {
  if (!addr) return "";
  const street = [addr.street, addr.buildingNumber].filter(Boolean).join(" ").trim();
  const postal = (addr.postalCodes ?? [])[0] ?? "";
  const city = addr.municipality?.value ?? "";
  const country = addr.country?.value ?? "";
  return [street, [postal, city].filter(Boolean).join(" "), country].filter(Boolean).join(", ");
}

async function fetchJson<T>(url: string): Promise<T> {
  const resp = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (resp.status === 404) {
    throw new Error("Not found in Slovak RPO registry.");
  }
  if (resp.status === 429) {
    throw new Error(
      "Slovak RPO platform rate limit reached (60 req/min, shared across Strale's egress). " +
        "Retry in 10–60 seconds.",
    );
  }
  if (!resp.ok) {
    throw new Error(`Slovak RPO returned HTTP ${resp.status}`);
  }
  return (await resp.json()) as T;
}

const entryName = (entry: RpoSearchResultEntry) => pickCurrent(entry.fullNames)?.value ?? "";
const entryNumber = (entry: RpoSearchResultEntry) => pickCurrent(entry.sourceRegister?.registrationNumbers)?.value ?? "";

/**
 * A branch is entered under its company's IČO. The search answer has no legal
 * form, so a branch is known by its name ("pobočka", "odštepný závod",
 * "organizačná zložka", "o.z.") or by its register section ("Po/19/R").
 */
function isBranch(entry: RpoSearchResultEntry): boolean {
  const name = entryName(entry).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return /pobock|odsti?epn|organizacn\w* zlozk|\bo\. ?z\./.test(name) || /^Po\//i.test(entryNumber(entry));
}

function describeEntry(entry: RpoSearchResultEntry): string {
  const dates = [entry.establishment && `from ${entry.establishment}`, entry.termination ? `ended ${entry.termination}` : "still open"];
  return `${entryName(entry) || "no name"} (${[entryNumber(entry), ...dates].filter(Boolean).join(", ")})`;
}

/**
 * The register can hold several entries under one IČO: the company, its
 * branches and closed predecessors, in no useful order. The company itself is
 * the one open entry that is not a branch, or the only such entry if all have
 * ended. Anything less clear is refused, because the first entry can be
 * another body than the one asked for.
 */
function pickEntry(ico: string, results: RpoSearchResultEntry[]): RpoSearchResultEntry {
  const entries = results.filter(
    (e) => typeof e?.id === "number" && (!e.identifiers?.length || e.identifiers.some((i) => normalizeIco(String(i.value)) === ico)),
  );
  if (entries.length === 0) throw new Error(`No Slovak entity found with IČO ${ico}.`);

  const companies = entries.filter((e) => !isBranch(e));
  const open = entries.filter((e) => !e.termination);
  const openCompanies = open.filter((e) => !isBranch(e));
  const candidates = openCompanies.length > 0 ? openCompanies : open.length > 0 || companies.length === 0 ? entries : companies;
  if (candidates.length === 1) return candidates[0];
  // Every entry is a branch and one is open, such as the branch of a foreign company.
  if (companies.length === 0 && open.length === 1) return open[0];

  const listed = candidates.slice(0, MAX_LISTED_ENTRIES).map(describeEntry).join("; ");
  const more = candidates.length - MAX_LISTED_ENTRIES;
  throw inputRefusal(
    `Ambiguous Slovak IČO ${ico}: the register has ${candidates.length} entries under this number and none is clearly the company itself: ` +
      `${listed}${more > 0 ? `; and ${more} more` : ""}.`,
    "ico",
    "Send 'ico' for another company, or read the entries under this number at https://rpo.statistics.sk/.",
  );
}

async function findEntry(ico: string): Promise<RpoSearchResultEntry> {
  const data = await fetchJson<RpoSearchResponse>(
    `${RPO_API}/search?identifier=${encodeURIComponent(ico)}`,
  );
  return pickEntry(ico, data.results ?? []);
}

async function fetchEntity(id: number): Promise<RpoEntity> {
  return fetchJson<RpoEntity>(`${RPO_API}/entity/${id}`);
}

/**
 * RPO does not publish an explicit active/dissolved flag at the entity
 * root. A deleted entity has its final address, legal form, and identifier
 * closed out with a validTo. If all three current entries are still open,
 * the company is treated as active.
 */
function deriveStatus(
  addr: RpoAddress | undefined,
  form: RpoLegalForm | undefined,
  ident: RpoIdentifier | undefined,
): string {
  return [addr, form, ident].every((x) => x && !x.validTo) ? "active" : "inactive";
}

registerCapability("slovak-company-data", async (input: CapabilityInput) => {
  const raw = ((input.ico as string) ?? (input.company_number as string) ?? "").toString().trim();
  if (!raw) {
    throw new Error(
      "'ico' is required. Provide a Slovak IČO (8 digits). Look one up by company name at the official Register of Legal Persons (RPO) search: https://rpo.statistics.sk/.",
    );
  }
  // normalizeIco zero-pads 1-7 digit numeric input to 8. Real Slovak IČOs go
  // as low as 5 significant digits (e.g. 00151653), so we tolerate short
  // input but reject obvious junk (<4 digits) before firing the API call.
  const stripped = raw.replace(/[\s.-]/g, "");
  const ico = normalizeIco(raw);
  if (!ico || stripped.length < 4) {
    throw new Error(
      `'${raw}' is not a valid IČO. Slovak IČO is 8 digits (zero-padded). Look one up by company name at https://rpo.statistics.sk/.`,
    );
  }

  const entry = await findEntry(ico);
  const id = entry.id;
  const entity = await fetchEntity(id);
  registerIdentifier(entity?.id, "The Slovak register of legal persons (RPO)");

  // The entity answer leaves out the last name and address of an ended entry;
  // the search answer has them, with their end dates.
  const currentName = pickCurrent(entity.fullNames) ?? pickCurrent(entry.fullNames);
  const currentAddress = pickCurrent(entity.addresses) ?? pickCurrent(entry.addresses);
  const currentLegalForm = pickCurrent(entity.legalForms);
  const currentIdentifier = pickCurrent(entity.identifiers);
  const currentRegOffice = pickCurrent(entity.sourceRegister?.registrationOffices);
  const currentRegNumber = pickCurrent(entity.sourceRegister?.registrationNumbers);
  // Structured representatives (NO/CZ/EE canonical shape with a type
  // discriminator); `directors` stays as the legacy name-only array and
  // keeps its ORIGINAL semantics — natural persons only — so consumers
  // screening directors as individuals (PEP/adverse-media) never receive a
  // company name in it.
  const representatives = (entity.statutoryBodies ?? []).flatMap((b) => {
    if (b.validTo) return [];
    const personName = b.personName?.formatedName;
    const corpName = personName
      ? null
      : b.fullName ?? pickCurrent(b.fullNames)?.value ?? null;
    const name = personName ?? corpName;
    if (!name) return [];
    return [
      {
        type: personName ? ("person" as const) : ("organisation" as const),
        name,
        role: b.stakeholderType?.value ?? "Statutory body member",
        role_code: b.stakeholderType?.code ?? null,
        role_group: "statutory_body",
        start_date: b.validFrom ?? null,
        date_of_birth: null,
      },
    ];
  });
  const directors = representatives.filter((r) => r.type === "person").map((r) => r.name);

  return {
    output: {
      ico,
      company_name: currentName?.value ?? null,
      address: formatAddress(currentAddress),
      legal_form: currentLegalForm?.value?.value ?? null,
      legal_form_code: currentLegalForm?.value?.code ?? null,
      registration_date: entity.establishment ?? null,
      status: deriveStatus(currentAddress, currentLegalForm, currentIdentifier),
      source_register: entity.sourceRegister?.value?.value ?? null,
      registration_office: currentRegOffice?.value ?? null,
      registration_number: currentRegNumber?.value ?? null,
      nace_code: entity.statisticalCodes?.mainActivity?.code ?? null,
      nace_description: entity.statisticalCodes?.mainActivity?.value ?? null,
      directors,
      last_updated: entity.dbModificationDate ?? null,
      jurisdiction: "SK",
      // Evidence Tier 1 canonical aliases (DEC-20260518-A)
      legal_name: currentName?.value ?? null,
      primary_registration_id: currentRegNumber?.value ?? null,
      registered_address: formatAddress(currentAddress),
      date_incorporated: entity.establishment ?? null,
      legal_representatives: representatives,
      total_legal_representatives: representatives.length,
      // Evidence Tier framework labels (DEC-20260518-A). Length-gated, not
      // hardcoded true: an entity with zero current statutory-body members
      // must not claim representative data is available.
      tier_2_available: representatives.length > 0,
      tier_2_available_reason:
        representatives.length > 0
          ? "Legal representatives (role, start date) extracted from the Slovak Register of Legal Persons (RPO)."
          : "No current statutory-body members listed for this entity in RPO.",
      ubo_availability: "unavailable_no_registry",
      ubo_availability_reason: "RPVS (Register partnerov verejného sektora) not accessible for foreign users at v1; verification pending public-source confirmation",
    },
    provenance: {
      source: "api.statistics.sk/rpo",
      source_url: `${RPO_API}/entity/${id}`,
      fetched_at: new Date().toISOString(),
      acquisition_method: "direct_api" as const,
      primary_source_reference: `${RPO_API}/entity/${id}`,
      license: "CC BY 4.0",
      license_url: "https://creativecommons.org/licenses/by/4.0/legalcode",
      attribution:
        "Source: Register of Legal Persons (Štatistický úrad SR / Statistical Office of the Slovak Republic), under CC-BY 4.0 (Act 272/2015 §§ 7, 7a).",
      source_note:
        "Slovak RPO is the single authoritative register of legal persons in Slovakia (since 1 Nov 2015), operated by ŠÚ SR. Designated as an EU High-Value Dataset under Reg. (EU) 2023/138.",
    },
  };
});
