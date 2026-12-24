/**
 * Shared Brønnøysundregistrene Enhetsregisteret fetch helper.
 *
 * Used by both `norwegian-company-data` (registry verification leg) and
 * `no-bankruptcy-check` (litigation/bankruptcy leg). Dedupes the
 * upstream HTTP call shape and the search-by-name fallback.
 *
 * Source: data.brreg.no, NLOD 2.0 license, free, no auth.
 */

import { inputRefusal } from "./capability-refusal.js";
import { holdsWords, isMeantAsNumber, nameRules, nameWithoutForm, theCompanyNamed, type FoundCompany, type NameRules } from "./exact-company-name.js";
import { shownValue } from "./name-in-number-field.js";
import { ORG_NR, readRegisterNumber, registerNumberFrom, type RegisterNumberSpec } from "./register-number.js";
import { openRegisterReads, unreadable, type RegisterRead } from "./register-read.js";
import { httpUnavailable } from "./upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "./user-agent.js";

export const BRREG_API = "https://data.brreg.no/enhetsregisteret/api";

export type BrregEntity = Record<string, unknown> & {
  organisasjonsnummer?: string | number;
  navn?: string;
  respons_klasse?: string;
  slettedato?: string;
  konkurs?: boolean;
  konkursdato?: string;
  underAvvikling?: boolean;
  underTvangsavviklingEllerTvangsopplosning?: boolean;
  paategninger?: unknown[];
  forretningsadresse?: Record<string, unknown>;
  postadresse?: Record<string, unknown>;
  organisasjonsform?: { kode?: string; beskrivelse?: string };
  naeringskode1?: { kode?: string; beskrivelse?: string };
  registreringsdatoEnhetsregisteret?: string;
  antallAnsatte?: number;
};

const REGISTER = "Brønnøysundregistrene";
const HEADERS = { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT };

/** A Norwegian VAT number is the organisation number with NO before it or MVA after it. */
const ORG_NUMBER: RegisterNumberSpec = { lengths: [9], names: ["organisasjonsnummer", ORG_NR], labels: ["NO", "VAT"], groups: ["3-3-3"] };
const withoutMva = (value: string) => value.replace(/(?<=\d)[ .]*MVA(?!\p{L})\.?/giu, "");

const LABELS = { names: ORG_NUMBER.names!, words: ["organisasjonsnummer", "orgnummer", "foretaksregisteret", "mva"], isVatNumber: true };
export const NORWAY = { adjective: "Norwegian", own: ["NO", "NOR", "NORWAY", "NORGE"], idField: "org_number" };

/** The organisation number in free text, or null when it holds none or the digits belong to a name. Refuses digits that are another number; never cuts one out of a longer one. */
export function orgNumberIn(text: string): string | null {
  const plain = withoutMva(text);
  const number = registerNumberFrom(plain, ORG_NUMBER, "org_number", "a Norwegian organisation number (9 digits)");
  return number !== null && isMeantAsNumber(plain, number, LABELS, NORWEGIAN_NAMES, true) ? number : null;
}

/** The number that a name field holds instead of a name. */
export function orgNumberAsName(name: string): string | null {
  const text = withoutMva(name);
  if (holdsWords(text, NORWEGIAN_NAMES)) return null;
  const reading = readRegisterNumber(text, ORG_NUMBER);
  return reading.kind === "number" ? reading.value : null;
}

/** The value of a number field. Anything else in it is refused before any read, also when a name was sent beside it. */
export function orgNumberSent(value: unknown, field: string): string {
  const text = typeof value === "string" || typeof value === "number" ? withoutMva(String(value).trim()) : "";
  const reading = readRegisterNumber(text, ORG_NUMBER);
  if (reading.kind === "number" && isMeantAsNumber(text, reading.value, LABELS, NORWEGIAN_NAMES)) return reading.value;
  throw inputRefusal(
    `'${field}' must be a Norwegian organisation number (9 digits), and it was sent as ${shownValue(value)}. ` +
      `Send the number, or leave '${field}' out and send 'company_name'.`,
    field,
    `Send '${field}' as the 9-digit organisation number, or leave it out and send 'company_name' as the registered company name.`,
  );
}

/**
 * Legal forms as they end a Norwegian company name: foretaksnavneloven § 2-2,
 * https://lovdata.no/dokument/NL/lov/1985-06-21-79. An old name can open with "A/S".
 */
export const NORWEGIAN_NAMES: NameRules = nameRules([
  { form: "AS", written: ["as", "aksjeselskap", "aksjeselskapet"] },
  { form: "ASA", written: ["asa", "allmennaksjeselskap"] },
  { form: "ANS", written: ["ans", "ansvarlig selskap"] },
  { form: "DA", written: ["da", "selskap med delt ansvar", "ansvarlig selskap med delt ansvar"] },
  { form: "KS", written: ["ks", "kommandittselskap"] },
  { form: "SE", written: ["se", "europeisk selskap"] },
  { form: "BA", written: ["ba", "selskap med begrenset ansvar"] },
  { form: "SA", written: ["sa", "samvirkeforetak"] },
  { form: "SCE", written: ["sce", "europeisk samvirkeforetak"] },
  { form: "STI", written: ["sti", "stiftelse"] },
  { form: "SF", written: ["sf", "statsforetak"] },
  { form: "IKS", written: ["iks", "interkommunalt selskap"] },
  { form: "KF", written: ["kf", "kommunalt foretak"] },
  { form: "FKF", written: ["fkf", "fylkeskommunalt foretak"] },
  { form: "RHF", written: ["rhf", "regionalt helseforetak"] },
  { form: "HF", written: ["hf", "helseforetak"] },
  { form: "NUF", written: ["nuf"] },
], /^A\/S\s/i);

/** 100 names a page, three pages at most. Brreg would give up to 10,000. */
const PAGE_SIZE = 100;
const MAX_PAGES = 3;

async function searchNames(read: RegisterRead, name: string, method: string): Promise<{ companies: FoundCompany[]; total: number }> {
  const upstream = `${REGISTER} name search`;
  const companies: FoundCompany[] = [];
  for (let page = 0; ; page += 1) {
    const { ok, status, body } = await read(
      `${BRREG_API}/enheter?navn=${encodeURIComponent(name)}${method}&size=${PAGE_SIZE}${page > 0 ? `&page=${page}` : ""}`, { headers: HEADERS },
    );
    if (!ok) throw httpUnavailable(upstream, status);
    const answer = body as { page?: { totalElements?: unknown }; _embedded?: { enheter?: unknown } } | null;
    const total = answer?.page?.totalElements;
    const hits = answer?._embedded?.enheter ?? [];
    if (typeof total !== "number" || !Array.isArray(hits)) throw unreadable(upstream, "the answer has no list or no total.");
    for (const hit of hits as Array<BrregEntity | null>) {
      if (!hit?.navn || !hit.organisasjonsnummer) throw unreadable(upstream, "an entry has no name or no number.");
      // ENK is a sole trader (enkeltpersonforetak): its name is a person's.
      const form = hit.organisasjonsform?.kode;
      companies.push({ id: String(hit.organisasjonsnummer), name: hit.navn, organisation: Boolean(form) && form !== "ENK" });
    }
    if (companies.length >= total || total > PAGE_SIZE * MAX_PAGES) return { companies, total };
    if (hits.length === 0) throw unreadable(upstream, `the list ends after ${companies.length} of ${total} entries.`);
  }
}

/**
 * The one company in the register with this name. Refuses, uncharged, when none
 * or more than one has it. Brreg says how many names a search has. When they are
 * too many to read, it is asked again for the words in this order only.
 * https://data.brreg.no/enhetsregisteret/api/dokumentasjon/no/index.html
 */
export async function findBrregByName(name: string): Promise<{ orgNumber: string; registryName: string }> {
  const read = openRegisterReads(`${REGISTER} name search`);
  const query = nameWithoutForm(name, NORWEGIAN_NAMES);
  let found = await searchNames(read, query, "");
  if (found.companies.length < found.total) {
    const inOrder = await searchNames(read, query, "&navnMetodeForSoek=FORTLOEPENDE");
    found = { companies: [...inOrder.companies, ...found.companies], total: inOrder.companies.length < inOrder.total ? inOrder.total : 0 };
  }
  const company = theCompanyNamed(
    name,
    {
      companies: found.companies,
      incomplete: found.companies.length < found.total ? `the register has ${found.total} names for this search, too many to read` : null,
    },
    NORWEGIAN_NAMES,
    { country: "Norwegian", register: REGISTER, idField: "org_number", sendId: "Send 'org_number' with the 9-digit organisation number of the intended company." },
  );
  return { orgNumber: company.id, registryName: company.name };
}

/** How a company was found by name. Only a company with exactly the name asked for is answered for. */
export const foundByName = (registryName: string | null) =>
  registryName === null ? {} : { match_confidence: "exact" as const, matched_registry_name: registryName };

/**
 * Fetch a Brreg entity record by org number.
 * Refuses a number that the register does not have; throws on other non-OK responses.
 */
export async function fetchBrregEntity(orgNumber: string): Promise<BrregEntity> {
  const res = await fetch(`${BRREG_API}/enheter/${orgNumber}`, {
    headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT },
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 404) {
    throw inputRefusal(
      `Norwegian company with org number ${orgNumber} not found.`,
      "org_number", "Send 'org_number' as the 9-digit number of a unit in the Norwegian register.",
    );
  }
  if (!res.ok) {
    throw new Error(`Brønnøysundregistrene returned HTTP ${res.status}`);
  }
  const entity = (await res.json()) as BrregEntity;
  if (String(entity?.organisasjonsnummer) !== orgNumber) {
    throw unreadable(REGISTER, "the answer is not the record of the number that was asked for.");
  }
  return entity;
}

/**
 * Brreg /roller response — `rollegrupper` is an array of role groups (DAGL,
 * STYR, KOMP, KONT, SIGN, PROK, etc.); each group has `roller[]` with the
 * actual people. Person identity is name + birth date on the anonymous
 * endpoint; fnr is only returned via the Maskinporten-authenticated variant.
 */
export interface BrregRollePerson {
  fodselsdato?: string;
  navn?: { fornavn?: string; etternavn?: string; mellomnavn?: string };
  erDoed?: boolean;
}
export interface BrregRolle {
  type?: { kode?: string; beskrivelse?: string };
  person?: BrregRollePerson;
  enhet?: { navn?: string; organisasjonsnummer?: string | number };
  fratraadt?: boolean;
  avregistrert?: boolean;
  rekkefolge?: number;
}
export interface BrregRollegruppe {
  type?: { kode?: string; beskrivelse?: string };
  sistEndret?: string;
  roller?: BrregRolle[];
}
export interface BrregRollerResponse {
  rollegrupper?: BrregRollegruppe[];
}

/**
 * Fetch the role groups (board, managing director, signatories, procurists,
 * etc.) for a Brreg entity. Anonymous endpoint — no auth, name + birth date
 * only. 404 maps to an empty response (entities exist with no registered
 * roles, e.g. shell holdings).
 */
export async function fetchBrregRoles(orgNumber: string): Promise<BrregRollerResponse> {
  const res = await fetch(`${BRREG_API}/enheter/${orgNumber}/roller`, {
    headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT },
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 404) return { rollegrupper: [] };
  if (!res.ok) {
    throw new Error(`Brønnøysundregistrene /roller returned HTTP ${res.status}`);
  }
  return (await res.json()) as BrregRollerResponse;
}

/**
 * Provenance bundle for any Brreg-derived capability response.
 * Centralized so license / attribution stay consistent across capabilities.
 */
export function brregProvenance(orgNumber: string) {
  return {
    source: "data.brreg.no",
    source_url: `${BRREG_API}/enheter/${orgNumber}`,
    fetched_at: new Date().toISOString(),
    acquisition_method: "direct_api" as const,
    primary_source_reference: `${BRREG_API}/enheter/${orgNumber}`,
    license: "NLOD 2.0",
    license_url: "https://data.norge.no/nlod/no/2.0",
    attribution: "Kilde: Brønnøysundregistrene",
  };
}
