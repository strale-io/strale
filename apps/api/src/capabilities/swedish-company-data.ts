import { registerCapability, type CapabilityInput } from "./index.js";
import { readsRegisterNumber } from "../lib/typed-register-number.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { deriveVatSE } from "../lib/vat-derivation.js";
import { isActiveStatus, statusFromSituation, swedishLegalSituation, swedishProcedures, whenClosed } from "./lib/registry-legal-situation.js";
import { fetchUnavailable, UpstreamUnavailableError } from "../lib/upstream-result.js";

// Swedish company data via Bolagsverket Värdefulla datamängder API (HVD).
// OAuth2 client_credentials, scope `vardefulla-datamangder:read`.
// Base: https://gw.api.bolagsverket.se/vardefulla-datamangder/v1
// Spec archived at docs/research/bolagsverket-hvd-swagger.json.
// DEC-20260405-A Phase 2: replaced Allabolag scraping with direct Bolagsverket API.

const TOKEN_URL = "https://portal.api.bolagsverket.se/oauth2/token";
const API = "https://gw.api.bolagsverket.se/vardefulla-datamangder/v1";
const SCOPE = "vardefulla-datamangder:read";

/** Ten, twelve or fourteen digits standing on their own: the number, with a century in front, the 01 of a VAT number behind, or both. */
const DIGITS = /(?<!\d)\d{6}(?:\d\d)?-?\d{4}(?:\d\d)?(?!\d)/g;

/**
 * Whether ten digits can be a Swedish number at all, so that another country's
 * ten-digit number is refused instead of looked up. The last digit is a Luhn
 * check digit. The middle pair is 20 or more in an organisation number, and the
 * month in a personal or coordination number, which a sole trader is
 * registered under. Bolagsverket also numbers some records itself (GD numbers,
 * 302 first); whether those carry a check digit is not documented, so they pass.
 */
function isSwedishNumber(digits: string): boolean {
  if (digits.startsWith("302")) return true;
  const middle = Number(digits.slice(2, 4));
  if (middle < 20 && (middle < 1 || middle > 12)) return false;
  const sum = [...digits].reduce((total, char, i) => {
    const value = Number(char) * (i % 2 === 0 ? 2 : 1);
    return total + (value > 9 ? value - 9 : value);
  }, 0);
  return sum % 10 === 0;
}

/**
 * The number in a run of digits. Twelve digits are a century and the number, or
 * the number and 01: 202100548901 is an authority's VAT number and not something
 * from the year 2021. The hyphen before the last four or SE in front says which.
 * Without them a run that can be both is refused: it would be a guess at a company.
 */
function tenDigits(run: string, afterSE: boolean): string | null {
  const digits = run.replace("-", "");
  const hyphen = run.indexOf("-");
  const century = /^(?:16|18|19|20)/.test(digits);
  const vat = digits.endsWith("01");
  const readings = digits.length === 10
    ? [digits]
    : digits.length === 14
      ? [century && vat ? digits.slice(2, 12) : ""]
      : [vat && hyphen !== 8 ? digits.slice(0, 10) : "", century && hyphen !== 6 ? digits.slice(2) : ""];
  const valid = readings.filter((reading) => reading && isSwedishNumber(reading));
  return valid.length === 1 || afterSE ? valid[0] ?? null : null;
}

function readOrgNumber(raw: string): { orgnr10: string; formatted: string } | null {
  // Spaces and hyphens may stand anywhere when the number is all there is.
  const joined = raw.replace(/[\s-]/g, "");
  for (const text of /^(?:SE)?\d+$/i.test(joined) ? [raw, joined] : [raw]) {
    for (const run of text.matchAll(DIGITS)) {
      const orgnr10 = tenDigits(run[0], /\bSE[\s:-]*$/i.test(text.slice(0, run.index)));
      if (orgnr10) return { orgnr10, formatted: `${orgnr10.slice(0, 6)}-${orgnr10.slice(6)}` };
    }
  }
  return null;
}

interface CachedToken {
  token: string;
  expiresAt: number;
}
let tokenCache: CachedToken | null = null;

/**
 * Bolagsverket's firewall refuses a request with HTTP 200 and an HTML "Request
 * Rejected" page (seen 2026-12-22 to 2026-12-24 at the token step), so neither
 * `r.ok` nor a 400 means the body is JSON. Say the source is unavailable instead
 * of showing the buyer a parser message or blaming their number. Nothing from
 * the body goes into the error, not even as its cause: a parser error quotes it.
 */
async function readAnswer<T>(r: Response, source: string): Promise<T> {
  let text: string;
  try {
    text = await r.text();
  } catch (err) {
    throw fetchUnavailable(source, err);
  }
  const refuse = (detail: string) =>
    new UpstreamUnavailableError(source, detail, { code: "unparseable", retryable: false });
  if (text.trimStart().startsWith("<")) throw refuse("answered with a web page instead of data.");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw refuse("the response did not parse.");
  }
}

async function getAccessToken(): Promise<string> {
  const id = process.env.BOLAGSVERKET_CLIENT_ID;
  const secret = process.env.BOLAGSVERKET_CLIENT_SECRET;
  if (!id || !secret) {
    throw new Error(
      "BOLAGSVERKET_CLIENT_ID and BOLAGSVERKET_CLIENT_SECRET are required.",
    );
  }
  const now = Date.now();
  if (tokenCache && tokenCache.expiresAt - 60_000 > now) {
    return tokenCache.token;
  }
  const basic = Buffer.from(`${id}:${secret}`).toString("base64");
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    scope: SCOPE,
  });
  const r = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) {
    throw new Error(`Bolagsverket token endpoint returned HTTP ${r.status}`);
  }
  const d = await readAnswer<{ access_token?: string; expires_in?: number }>(r, "Bolagsverket sign-in service");
  if (!d.access_token) {
    throw new Error("Bolagsverket token endpoint returned no access_token.");
  }
  tokenCache = {
    token: d.access_token,
    expiresAt: now + (d.expires_in ?? 3600) * 1000,
  };
  return d.access_token;
}

// ─── Response types (subset of OrganisationerSvar, see swagger) ────────────────
interface Fel {
  typ?: string;
  felBeskrivning?: string | null;
}
interface KodKlartext {
  kod?: string | null;
  klartext?: string | null;
}
interface WithSource {
  dataproducent?: string | null;
  fel?: Fel | null;
}
interface OrganisationsnamnObjekt {
  namn?: string;
  organisationsnamntyp?: KodKlartext;
  registreringsdatum?: string | null;
  verksamhetsbeskrivningSarskiltForetagsnamn?: string | null;
}
interface Postadress {
  utdelningsadress?: string | null;
  postnummer?: string | null;
  postort?: string | null;
  land?: string | null;
  coAdress?: string | null;
}
interface PagaendeObj {
  kod?: string;
  klartext?: string | null;
  fromDatum?: string | null;
}
interface Organisation {
  organisationsidentitet?: { identitetsbeteckning?: string; typ?: KodKlartext };
  organisationsnamn?: WithSource & { organisationsnamnLista?: OrganisationsnamnObjekt[] };
  organisationsform?: WithSource & KodKlartext;
  juridiskForm?: WithSource & KodKlartext;
  registreringsland?: KodKlartext;
  verksamOrganisation?: WithSource & { kod?: "JA" | "NEJ" | null };
  organisationsdatum?: WithSource & { registreringsdatum?: string | null; infortHosScb?: string | null };
  avregistreradOrganisation?: WithSource & { avregistreringsdatum?: string | null };
  avregistreringsorsak?: WithSource & KodKlartext;
  postadressOrganisation?: WithSource & { postadress?: Postadress | null };
  verksamhetsbeskrivning?: WithSource & { beskrivning?: string | null };
  naringsgrenOrganisation?: WithSource & { sni?: KodKlartext[] | null };
  pagaendeAvvecklingsEllerOmstruktureringsforfarande?: Procedures | null;
  /** Misspelt in one of Bolagsverket's own examples; read in case the live API does the same. */
  pagandeAvvecklingsEllerOmstruktureringsforfarande?: Procedures | null;
}
type Procedures = WithSource & {
  pagaendeAvvecklingsEllerOmstruktureringsforfarandeLista?: PagaendeObj[] | null;
  pagandeAvvecklingsEllerOmstruktureringsforfarandeLista?: PagaendeObj[] | null;
};
interface OrganisationerSvar {
  organisationer?: Organisation[];
}

function pickPrimaryName(lista?: OrganisationsnamnObjekt[]): string | null {
  if (!lista || lista.length === 0) return null;
  const primary = lista.find((n) => n.organisationsnamntyp?.kod === "FORETAGSNAMN");
  return (primary?.namn ?? lista[0]?.namn ?? null)?.trim() || null;
}

function alternativeNames(lista?: OrganisationsnamnObjekt[]): Array<{ name: string; type: string | null; registered_date: string | null }> {
  if (!lista) return [];
  return lista
    .filter((n) => n.organisationsnamntyp?.kod !== "FORETAGSNAMN" && n.namn)
    .map((n) => ({
      name: n.namn!.trim(),
      type: n.organisationsnamntyp?.klartext ?? n.organisationsnamntyp?.kod ?? null,
      registered_date: n.registreringsdatum ?? null,
    }));
}

function cleanDescription(text?: string | null): string | null {
  if (!text) return null;
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed || null;
}

function mapAddress(p?: Postadress | null): Record<string, string | null> | null {
  if (!p) return null;
  const street = p.utdelningsadress?.trim() || null;
  const postal_code = p.postnummer?.trim() || null;
  const city = p.postort?.trim() || null;
  const country = (p.land?.trim() || "Sverige") || null;
  const co_address = p.coAdress?.trim() || null;
  if (!street && !postal_code && !city) return null;
  return { street, postal_code, city, country, co_address };
}

function mapSniCodes(sni?: KodKlartext[] | null): Array<{ code: string; description: string }> {
  if (!sni) return [];
  return sni
    .map((s) => ({ code: (s.kod ?? "").trim(), description: (s.klartext ?? "").trim() }))
    .filter((s) => s.code && s.description);
}

function mapProcedures(list: unknown[] | null): Array<{ code: string; description: string | null; from_date: string | null }> {
  return (list ?? []).map((entry) => (entry ?? {}) as Partial<Record<keyof PagaendeObj, unknown>>).map((p) => ({
    code: typeof p.kod === "string" ? p.kod : "",
    description: typeof p.klartext === "string" ? p.klartext : null,
    from_date: typeof p.fromDatum === "string" && p.fromDatum ? p.fromDatum.split("T")[0] : null,
  })).filter((p) => p.code);
}

function toIsoDate(raw?: string | null): string | null {
  if (!raw) return null;
  return raw.includes("T") ? raw.split("T")[0] : raw;
}

/** Registration only: a company in konkurs or likvidation is still registered and "verksam". */
function deriveRegistrationStatus(org: Organisation): "active" | "deregistered" | "unknown" {
  const dereg = org.avregistreradOrganisation?.avregistreringsdatum;
  if (dereg) return "deregistered";
  const kod = org.verksamOrganisation?.kod;
  if (kod === "JA") return "active";
  if (kod === "NEJ") return "deregistered";
  return "unknown";
}

async function fetchOrganisation(orgnr10: string): Promise<Organisation> {
  const token = await getAccessToken();
  const requestId = crypto.randomUUID();
  const r = await fetch(`${API}/organisationer`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-Request-Id": requestId,
      Accept: "application/json",
    },
    body: JSON.stringify({ identitetsbeteckning: orgnr10 }),
    signal: AbortSignal.timeout(15_000),
  });
  if (r.status === 400) {
    const body = await readAnswer<{ detail?: string } | null>(r, "Bolagsverket company register");
    throw new Error(
      body?.detail ?? `Bolagsverket rejected org number ${orgnr10} as invalid.`,
    );
  }
  if (r.status === 404) {
    throw new Error(`No Swedish organisation found for ${orgnr10}.`);
  }
  if (!r.ok) {
    throw new Error(`Bolagsverket HVD API returned HTTP ${r.status}`);
  }
  const data = await readAnswer<OrganisationerSvar>(r, "Bolagsverket company register");
  const org = data.organisationer?.[0];
  if (!org || !org.organisationsidentitet?.identitetsbeteckning) {
    throw new Error(`No Swedish organisation found for ${orgnr10}.`);
  }
  return org;
}

readsRegisterNumber("swedish-company-data", readOrgNumber);

registerCapability(
  "swedish-company-data",
  async (input: CapabilityInput) => {
    const rawInput =
      (input.org_number as string) ??
      (input.identitetsbeteckning as string) ??
      (input.company_number as string) ??
      "";
    if (typeof rawInput !== "string" || !rawInput.trim()) {
      throw new Error(
        "'org_number' is required. Provide a 10-digit Swedish organisationsnummer (e.g. 556703-7485). Name lookup is not supported by Bolagsverket's HVD API; look one up by company name at the official Swedish Companies Registration Office: https://www.bolagsverket.se/.",
      );
    }

    const trimmed = rawInput.trim();
    const normalised = readOrgNumber(trimmed);

    if (!normalised) {
      throw inputRefusal(
        `'${trimmed}' is not a valid Swedish organisationsnummer. Provide its 10 digits, optionally with a hyphen (e.g. 556703-7485); the last one is a check digit, so another country's number or a mistyped one is refused. Name lookup is not supported by Bolagsverket's HVD API; look one up by company name at https://www.bolagsverket.se/.`,
        "org_number",
        "Send 'org_number' as a 10-digit Swedish organisationsnummer, e.g. 556703-7485.",
      );
    }

    const org = await fetchOrganisation(normalised.orgnr10);
    const registrationStatus = deriveRegistrationStatus(org);
    const procedures = org.pagaendeAvvecklingsEllerOmstruktureringsforfarande ?? org.pagandeAvvecklingsEllerOmstruktureringsforfarande;
    const found = swedishLegalSituation(procedures);
    const situation = registrationStatus === "deregistered" ? whenClosed(found) : found;
    const status = statusFromSituation(registrationStatus, situation.category);
    const nameList = org.organisationsnamn?.organisationsnamnLista;

    return {
      output: {
        company_name: pickPrimaryName(nameList),
        org_number: normalised.formatted,
        vat_number: deriveVatSE(normalised.formatted),
        country_code: "SE",
        company_type: org.organisationsform?.klartext ?? null,
        company_type_code: org.organisationsform?.kod ?? null,
        legal_form: org.juridiskForm?.klartext ?? null,
        legal_form_code: org.juridiskForm?.kod ?? null,
        status,
        is_active: isActiveStatus(status),
        registration_status: registrationStatus,
        legal_situation: situation.term ?? null,
        legal_situation_code: situation.code ?? null,
        legal_situation_description: situation.description,
        legal_situation_category: situation.category,
        registered_date: toIsoDate(org.organisationsdatum?.registreringsdatum),
        deregistered_date: toIsoDate(org.avregistreradOrganisation?.avregistreringsdatum),
        deregistration_reason: org.avregistreringsorsak?.klartext ?? null,
        registered_address: mapAddress(org.postadressOrganisation?.postadress),
        sni_codes: mapSniCodes(org.naringsgrenOrganisation?.sni),
        business_description: cleanDescription(org.verksamhetsbeskrivning?.beskrivning),
        ongoing_procedures: mapProcedures(swedishProcedures(procedures)),
        alternative_names: alternativeNames(nameList),
        // Evidence Tier 1 canonical aliases (DEC-20260518-A)
        legal_name: pickPrimaryName(nameList),
        primary_registration_id: normalised.formatted,
        date_incorporated: toIsoDate(org.organisationsdatum?.registreringsdatum),
        // Evidence Tier framework labels (DEC-20260518-A)
        tier_2_available: false,
        tier_2_available_reason: "handler does not currently extract legal representatives from upstream registry; follow-up extraction task tracked",
        ubo_availability: "unavailable_no_registry",
        ubo_availability_reason: "Bolagsverket BO data not exposed programmatically at v1; verification pending public-source confirmation",
      },
      provenance: {
        source: "Bolagsverket Värdefulla datamängder API",
        source_url: `${API}/organisationer`,
        fetched_at: new Date().toISOString(),
        attribution: "Källa: Bolagsverket",
        license: "CC BY 4.0",
        license_url: "https://creativecommons.org/licenses/by/4.0/",
        source_note: "EU Commission Implementing Regulation (EU) 2023/138",
      },
    };
  },
);
