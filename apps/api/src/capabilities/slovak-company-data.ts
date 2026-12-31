import { registerCapability, type CapabilityInput } from "./index.js";
// Czech and Slovak IČO share the 8-digit zero-padded format inherited from
// pre-1993 Czechoslovakia. The checksum rules differ (cz-validation also
// exports isValidIcoChecksum, which is Czech-specific and not used here).
import { normalizeIco } from "../lib/cz-validation.js";
import { CapabilityRefusalError, MAX_REFUSAL_CANDIDATES } from "../lib/capability-refusal.js";
import { registerIdentifier } from "./lib/register-record.js";
import { slovakLegalSituation, type RpoLegalFact, type RpoLegalStatus } from "./lib/slovak-legal-situation.js";

// Slovak Register of Legal Persons (Register právnických osôb / RPO)
// Operated by the Statistical Office of the Slovak Republic (ŠÚ SR).
// Data licensed under CC-BY 4.0 per Act 272/2015 § 7 and § 7a.
// Free, no auth. Documented at https://susrrpo.docs.apiary.io/.
// Unauthenticated access limited to 60 req/min/IP.
const RPO_API = "https://api.statistics.sk/rpo/v1";
/** The register's code for the commercial register. */
const COMMERCIAL_REGISTER = "1";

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
  sourceRegister?: {
    value?: { value?: string; code?: string };
    registrationNumbers?: Array<ValidityWindow & { value?: string }>;
  };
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
  /** End of the registration; absent while the company is registered. */
  termination?: string;
  /** Official legal-status codes (bankruptcy, liquidation and so on). */
  legalStatuses?: RpoLegalStatus[];
  /** Register entries published only as Slovak text. */
  otherLegalFacts?: RpoLegalFact[];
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
  return withoutFutureEnds((await resp.json()) as T);
}

/** An end date that has not come yet is left out, so that what is still in force reads as open. */
function withoutFutureEnds<T>(answer: T): T {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Bratislava" }).format(new Date());
  return JSON.parse(JSON.stringify(answer), (key, value) =>
    typeof value === "string" && ((key === "validTo" && value >= today) || (key === "termination" && value > today)) ? undefined : value,
  ) as T;
}

const entryName = (entry: RpoSearchResultEntry) => pickCurrent(entry.fullNames)?.value ?? "";
const entryNumber = (entry: RpoSearchResultEntry) => pickCurrent(entry.sourceRegister?.registrationNumbers)?.value ?? "";
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const LEGAL_FORM_RE = /(?: (?:a s|akciova spolocnost|(?:spol )?s r o|k s|v o s|s p|statny podnik))+$/;

/** Entered and ended within a day: a technical entry the register keeps, not an organisation's registration. */
function isPlaceholder({ establishment, termination }: RpoSearchResultEntry): boolean {
  return !!establishment && !!termination && Date.parse(termination) - Date.parse(establishment) <= 86_400_000;
}

/**
 * The entries whose number this is. An entry that held the number for a time
 * and has another one now is somebody else. When nobody holds the number any
 * more, it is that of the ended entry that had it to the end.
 */
function holdersOf(ico: string, results: RpoSearchResultEntry[]): RpoSearchResultEntry[] {
  const isIco = (identifier: RpoIdentifier | undefined) => normalizeIco(String(identifier?.value)) === ico;
  const entries = results.filter((e) => typeof e?.id === "number");
  const current = entries.filter((e) => !e.identifiers?.length || e.identifiers.some((i) => isIco(i) && !i.validTo));
  const holders = current.length > 0 ? current : entries.filter((e) => e.termination && isIco(pickCurrent(e.identifiers)));
  const registrations = holders.filter((e) => !isPlaceholder(e));
  return registrations.length > 0 ? registrations : holders;
}

const registerCode = (entry: RpoSearchResultEntry) => entry.sourceRegister?.value?.code ?? "";
const isCommercial = (entry: RpoSearchResultEntry) => registerCode(entry) === COMMERCIAL_REGISTER;
/** Section "Po" of the commercial register holds branches and public bodies alike. */
const isPo = (entry: RpoSearchResultEntry) => isCommercial(entry) && /^Po\//i.test(entryNumber(entry));

/**
 * A branch is entered under its company's IČO, in the commercial register. In
 * other registers the same words are part of an association's name. The search
 * answer has no legal form, so a branch is known by its name. Two signs count
 * only beside another entry: "OZ" without stops and "filiálka", when the name
 * begins with the other one's; and section "Po", when an open company is in
 * another section.
 */
function isBranch(entry: RpoSearchResultEntry, holders: RpoSearchResultEntry[]): boolean {
  if (!isCommercial(entry)) return false;
  const name = plain(entryName(entry));
  if (/pobock|odsti?epn|organizacn\w* zlozk/.test(name) || /[ ,]o\. ?z(?:\.|$)/i.test(entryName(entry))) return true;
  const others = holders.filter((other) => other !== entry);
  if (/\bo ?z\b|filialk/.test(name)) {
    const names = others.map((other) => plain(entryName(other)).replace(LEGAL_FORM_RE, ""));
    if (names.some((other) => other && name.startsWith(`${other} `))) return true;
  }
  return isPo(entry) && others.some((e) => isCommercial(e) && !isPo(e) && !e.termination);
}

/**
 * Registers whose entries are organisations only, by the code and name the
 * register itself gives with each entry (its code list CL010112): foundations 4,
 * non-profit organisations 6, civic associations 7, trade unions and employers 8,
 * organisations with an international element 9, flat owners' associations 13,
 * associations of legal persons 14, universities 15, bodies set up by law 18.
 */
const ORGANISATION_REGISTERS = new Set(["4", "6", "7", "8", "9", "13", "14", "15", "18"]);
/** Sections of the commercial register for companies, cooperatives and state enterprises. "Firm" holds sole traders. */
const COMPANY_SECTION_RE = /^(?:Sro|Sa|Sr|Dr|Pšn?)\//i;

/**
 * A refusal lists register entries, but names no private person. Section "Po"
 * also holds branches of foreign sole traders, named after them.
 */
function listedName(entry: RpoSearchResultEntry): string {
  if (isPo(entry)) return "a branch or public body";
  const isOrganisation = isCommercial(entry) ? COMPANY_SECTION_RE.test(entryNumber(entry)) : ORGANISATION_REGISTERS.has(registerCode(entry));
  return isOrganisation ? entryName(entry) || "no name" : "a private person";
}

function describeEntry(entry: RpoSearchResultEntry): string {
  const dates = [entry.establishment && `from ${entry.establishment}`, entry.termination ? `ended ${entry.termination}` : "still open"];
  return `${listedName(entry)} (${[entryNumber(entry), ...dates].filter(Boolean).join(", ")})`;
}

function entryRefusal(message: string, entries: RpoSearchResultEntry[]): CapabilityRefusalError {
  const more = entries.length - MAX_REFUSAL_CANDIDATES;
  const openFirst = [...entries].sort((a, b) => Number(!!a.termination) - Number(!!b.termination));
  const listed = openFirst.slice(0, MAX_REFUSAL_CANDIDATES);
  const candidates = listed
    .filter(entryNumber)
    .map((e) => ({ name: listedName(e), id: entryNumber(e), id_field: "registration_number", match: "exact" as const }));
  return new CapabilityRefusalError(`${message}: ${listed.map(describeEntry).join("; ")}${more > 0 ? `; and ${more} more` : ""}.`, {
    ...(candidates.length > 0
      ? { field: "registration_number", fix: "Send 'registration_number' with the register number of the entry you mean, together with 'ico'." }
      : { field: "ico", fix: "Send 'ico' of another company. These entries have no register number to choose them by." }),
    candidates,
  });
}

/**
 * The register can hold several entries under one IČO: the company, its
 * branches and closed predecessors, in no useful order. The company itself is
 * the one open entry that is not a branch, or the only such entry if all have
 * ended. Anything less clear is refused, because the first entry can be
 * another body than the one asked for. The caller can then name the entry by
 * its register number.
 */
function pickEntry(ico: string, registrationNumber: string, results: RpoSearchResultEntry[]): { entry: RpoSearchResultEntry; branch: boolean } {
  const holders = holdersOf(ico, results);
  if (holders.length === 0) {
    const former = results.some((e) => e?.identifiers?.some((i) => normalizeIco(String(i?.value)) === ico));
    throw new Error(
      former
        ? `IČO ${ico} was not found under any entry that still holds it: the Slovak register has it only as an earlier number.`
        : `IČO ${ico} was not found in the Slovak register of legal persons.`,
    );
  }
  const answer = (entry: RpoSearchResultEntry) => ({ entry, branch: isBranch(entry, holders) });

  if (registrationNumber) {
    const named = holders.filter((e) => entryNumber(e) && plain(entryNumber(e)) === plain(registrationNumber));
    if (named.length === 1) return answer(named[0]);
    if (named.length === 0) {
      throw entryRefusal(`'registration_number' must be the register number of an entry under IČO ${ico}. The register has`, holders);
    }
  }

  const companies = holders.filter((e) => !isBranch(e, holders));
  const open = holders.filter((e) => !e.termination);
  const openCompanies = open.filter((e) => companies.includes(e));
  // An entry in section Po beside an ended company can be its branch or its successor.
  const unclear = openCompanies.some(isPo) && companies.some((e) => isCommercial(e) && !isPo(e));
  const candidates = openCompanies.length > 0 && !unclear ? openCompanies : open.length > 0 || companies.length === 0 ? holders : companies;
  if (candidates.length === 1) return answer(candidates[0]);
  // Every entry is a branch and one is open, such as the branch of a foreign company.
  if (companies.length === 0 && open.length === 1) return answer(open[0]);

  throw entryRefusal(
    `Ambiguous Slovak IČO ${ico}: the register has ${candidates.length} entries under this number and none is clearly the company itself`,
    candidates,
  );
}

async function findEntry(ico: string, registrationNumber: string) {
  const data = await fetchJson<RpoSearchResponse>(
    `${RPO_API}/search?identifier=${encodeURIComponent(ico)}`,
  );
  return pickEntry(ico, registrationNumber, data.results ?? []);
}

async function fetchEntity(id: number): Promise<RpoEntity> {
  return fetchJson<RpoEntity>(`${RPO_API}/entity/${id}`);
}

/**
 * RPO has no registered/removed flag at the entity root. The registration is
 * open when there is no termination date and the current address, legal form
 * and identifier have no end date. Open does not mean active: bankruptcy and
 * liquidation come from `legalStatuses` (see lib/slovak-legal-situation.ts).
 */
function isRegistrationOpen(
  entity: RpoEntity,
  addr: RpoAddress | undefined,
  form: RpoLegalForm | undefined,
  ident: RpoIdentifier | undefined,
): boolean {
  return !entity.termination && [addr, form, ident].every((x) => x && !x.validTo);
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

  const { entry, branch } = await findEntry(ico, String(input.registration_number ?? "").trim());
  const id = entry.id;
  const entity = await fetchEntity(id);
  registerIdentifier(entity?.id, "The Slovak register of legal persons (RPO)", pickCurrent(entity?.fullNames)?.value);

  // The entity answer leaves out the last name and address of an ended entry;
  // the search answer has them, with their end dates.
  const currentName = pickCurrent(entity.fullNames) ?? pickCurrent(entry.fullNames);
  const currentAddress = pickCurrent(entity.addresses) ?? pickCurrent(entry.addresses);
  const currentLegalForm = pickCurrent(entity.legalForms);
  const currentIdentifier = pickCurrent(entity.identifiers);
  const currentRegOffice = pickCurrent(entity.sourceRegister?.registrationOffices);
  const currentRegNumber = pickCurrent(entity.sourceRegister?.registrationNumbers);
  const situation = slovakLegalSituation({
    registrationOpen: isRegistrationOpen(entity, currentAddress, currentLegalForm, currentIdentifier),
    companyName: currentName?.value ?? null,
    legalStatuses: entity.legalStatuses,
    otherLegalFacts: entity.otherLegalFacts,
  });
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
      status: situation.status,
      status_reason: situation.reason,
      legal_situation: situation.term,
      legal_situation_code: situation.code,
      legal_situation_since: situation.since,
      source_register: entity.sourceRegister?.value?.value ?? null,
      registration_office: currentRegOffice?.value ?? null,
      registration_number: currentRegNumber?.value ?? null,
      nace_code: entity.statisticalCodes?.mainActivity?.code ?? null,
      nace_description: entity.statisticalCodes?.mainActivity?.value ?? null,
      directors,
      last_updated: entity.dbModificationDate ?? null,
      jurisdiction: "SK",
      is_branch: branch,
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
