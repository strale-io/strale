import { registerCapability, type CapabilityInput } from "./index.js";
import { ORG_NR, REGISTER_CHECKS, registerNumberFrom } from "../lib/register-number.js";
import { deriveVatPL } from "../lib/vat-derivation.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";
import { polishLegalSituation, statusFromSituation, whenClosed } from "./lib/registry-legal-situation.js";
import { registerIdentifier } from "./lib/register-record.js";

// Polish company data via KRS API — FREE, no auth
const KRS_API = "https://api-krs.ms.gov.pl/api/krs";

// KRS number: 10 digits (zero-padded)

function findKrs(input: string): string | null {
  return registerNumberFrom(input, { lengths: [10], names: ["KRS"], labels: ["PL", ORG_NR], groups: ["4-3-3"], valid: REGISTER_CHECKS.polish }, "krs_number", "a Polish KRS number (10 digits, starting with 000)", false);
}

/*
 * KRS-by-number is the only compliant path. The northdata.com name-search
 * fallback was removed under DEC-20260427-I (commercial KYB-aggregator
 * scraping ban). The Polish Ministry of Justice's KRS search API
 * (/api/krs/szukaj) returns HTTP 404 since April 2026, and ekrs.ms.gov.pl
 * portal scraping is unreliable. Until a compliant name-search source exists,
 * callers must supply a 10-digit KRS number.
 */

async function fetchByKrs(krsNumber: string): Promise<Record<string, unknown>> {
  // Try P register (companies) first
  const url = `${KRS_API}/OdpisPelny/${krsNumber}?rejestr=P&format=json`;
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT },
    signal: AbortSignal.timeout(15000),
  });

  if (response.ok) {
    return parseKrsResponse(await response.json() as any, krsNumber, "P");
  }

  if (response.status === 404) {
    // Try S register (entrepreneurs/associations) as fallback
    const url2 = `${KRS_API}/OdpisPelny/${krsNumber}?rejestr=S&format=json`;
    const r2 = await fetch(url2, {
      headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT },
      signal: AbortSignal.timeout(15000),
    });
    if (r2.status === 404) {
      throw new Error(`Polish entity with KRS ${krsNumber} not found in either P or S register.`);
    }
    if (!r2.ok) {
      // Only a 404 from both registers means the entity does not exist. Any
      // other status is the registry failing, and saying "not found" would
      // file its outage as the caller's input (promise-audit follow-up (58)).
      throw new Error(`KRS API returned HTTP ${r2.status} for register S`);
    }
    return parseKrsResponse(await r2.json() as any, krsNumber, "S");
  }

  throw new Error(`KRS API returned HTTP ${response.status}`);
}

function parseKrsResponse(data: any, krsNumber: string, register: "P" | "S"): Record<string, unknown> {
  const odpis = data?.odpis;
  if (!odpis) throw new Error(`No data returned for KRS ${krsNumber}.`);

  const header = odpis.naglowekP ?? odpis.naglowekS;

  // Navigate the deeply nested KRS JSON structure
  const dane = odpis?.dane || {};
  const dzial1 = dane?.dzial1 || {};

  // Company name — KRS returns an array of historical names; pick current
  // Each entry has: { nazwa: "...", nrWpisuWprow: "N" } for introductions
  // and optionally { nrWpisuWykr: "M" } for deregistrations.
  // The current name is the one without nrWpisuWykr (not yet deregistered).
  const nazwy = dzial1?.danePodmiotu?.nazwa;
  let nazwa = "";
  if (typeof nazwy === "string") {
    nazwa = nazwy;
  } else if (Array.isArray(nazwy)) {
    const current = nazwy.find((n: any) => !n.nrWpisuWykr) || nazwy[nazwy.length - 1];
    nazwa = current?.nazwa || (typeof current === "string" ? current : "") || "";
  }

  // Address — KRS nests address inside siedzibaIAdres
  const siedzibaIAdres = dzial1?.siedzibaIAdres || {};
  const siedziba = siedzibaIAdres?.siedziba || {};
  const adres = siedzibaIAdres?.adres || {};
  // Address fields may also be arrays
  const getStr = (v: any): string => {
    if (typeof v === "string") return v;
    if (Array.isArray(v)) {
      const curr = v.find((x: any) => !x.nrWpisuWykr) || v[v.length - 1];
      return curr?.wartosc || curr?.ulica || curr?.miejscowosc || curr || "";
    }
    return "";
  };
  const address = [
    getStr(adres?.ulica),
    getStr(adres?.nrDomu),
    [getStr(adres?.kodPocztowy), getStr(adres?.miejscowosc) || getStr(siedziba?.miejscowosc)].filter(Boolean).join(" "),
    getStr(siedziba?.kraj),
  ].filter(Boolean).join(", ");

  // Legal form
  const formaRaw = dzial1?.danePodmiotu?.formaPrawna;
  let forma = "";
  if (typeof formaRaw === "string") {
    forma = formaRaw;
  } else if (Array.isArray(formaRaw)) {
    forma = formaRaw[formaRaw.length - 1]?.formaPrawna || "";
  }

  // Registration date
  const rejestracja = dzial1?.danePodmiotu?.dataRejestracji || null;

  // Status
  // OdpisPelny is a history, not a current-state boolean. The official
  // semantic JSON records registry deletion in naglowekP.wpis[].opis.
  // Use the latest registration/deletion event, not historical field removals
  // (nrWpisuWykr), which also occur on perfectly live companies.
  const statusEvents = (header?.wpis ?? []).filter((w: any) =>
    ["WYKREŚLENIE Z KRAJOWEGO REJESTRU SĄDOWEGO", "REJESTRACJA W KRAJOWYM REJESTRZE SĄDOWYM"]
      .includes(w.opis?.trim().toUpperCase()),
  );
  const latest = statusEvents.reduce((a: any, b: any) =>
    !a || Number(b.numerWpisu) > Number(a.numerWpisu) ? b : a, null);
  const registrationStatus = latest?.opis?.trim().toUpperCase() === "WYKREŚLENIE Z KRAJOWEGO REJESTRU SĄDOWEGO"
    ? "deregistered" : latest ? "active" : "unknown";
  // A company in liquidation or bankruptcy stays registered until it is removed;
  // section 6 of the same extract says which one is under way, and section 4
  // holds a bankruptcy petition refused for lack of assets. The name is a cross-check.
  const found = polishLegalSituation(dane?.dzial6, dane?.dzial4, nazwa);
  const situation = registrationStatus === "deregistered" ? whenClosed(found) : found;

  // Capital
  const kapitalRaw = dzial1?.kapital?.wysokoscKapitaluZakladowego;
  let kapital = null;
  let waluta = "PLN";
  if (typeof kapitalRaw?.wartosc === "number" || typeof kapitalRaw?.wartosc === "string") {
    kapital = kapitalRaw.wartosc;
    waluta = kapitalRaw.waluta || "PLN";
  } else if (Array.isArray(kapitalRaw)) {
    const last = kapitalRaw[kapitalRaw.length - 1];
    kapital = last?.wartosc || null;
    waluta = last?.waluta || "PLN";
  }

  // NIP (tax ID) — extract from identyfikatory array, pick current entry
  const idsRaw = dzial1?.danePodmiotu?.identyfikatory;
  let nip: string | null = null;
  if (Array.isArray(idsRaw)) {
    const current = idsRaw.find((i: any) => !i.nrWpisuWykr) || idsRaw[idsRaw.length - 1];
    nip = current?.identyfikatory?.nip || null;
  }
  const registerNumber = registerIdentifier(header?.numerKRS, "The Polish court register (KRS)", nazwa || nip);

  return {
    company_name: nazwa || null,
    krs_number: registerNumber,
    nip: nip,
    vat_number: nip ? deriveVatPL(nip) : null,
    register_type: register === "P" ? "commercial" : "associations",
    legal_form: forma,
    address: address || null,
    registration_date: rejestracja,
    status: statusFromSituation(registrationStatus, situation.category),
    registration_status: registrationStatus,
    legal_situation: situation.term ?? null,
    legal_situation_description: situation.description,
    legal_situation_category: situation.category,
    share_capital: kapital ? `${kapital} ${waluta}` : null,
    jurisdiction: "PL",
  };
}

registerCapability("polish-company-data", async (input: CapabilityInput) => {
  const raw = (input.krs_number as string) ?? (input.company_name as string) ?? (input.task as string) ?? "";
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error("'krs_number' is required. Provide a 10-digit Polish KRS number.");
  }

  const krs = findKrs(raw.trim());
  if (!krs) {
    throw new Error(
      "Polish company name search is unavailable: the only compliant data path is the KRS API by registration number. " +
        "Provide a 10-digit KRS number (e.g. '0000028860' for ORLEN S.A.). " +
        "Look up KRS numbers at https://wyszukiwarka-krs.ms.gov.pl/.",
    );
  }

  const output = await fetchByKrs(krs);
  // Evidence Tier framework labels + Tier 1 canonical aliases (DEC-20260518-A).
  // Resolves alias keys at runtime; only sets a canonical if not already present.
  {
    const o = output as Record<string, unknown>;
    if (o.legal_name === undefined) o.legal_name = (o.company_name ?? o.name);
    if (o.primary_registration_id === undefined) o.primary_registration_id = (o.company_number ?? o.registration_number ?? o.uen ?? o.fn_number ?? o.ico ?? o.krs_number ?? o.org_number ?? o.cnpj ?? o.reg_number);
    if (o.status === undefined) {
    if (typeof o.company_status === "string") o.status = o.company_status;
    else if (o.is_active === true || o.active === true) o.status = "active";
    else if (o.is_active === false || o.active === false) o.status = "inactive";
  }
    if (o.legal_form === undefined) o.legal_form = (o.business_type ?? o.company_type ?? o.entity_type ?? o.legal_form_code ?? o.legal_form_id);
    if (o.registered_address === undefined) o.registered_address = (o.address ?? o.office_address);
    if (o.date_incorporated === undefined) o.date_incorporated = (o.incorporation_date ?? o.registered_date ?? o.registration_date ?? o.founded ?? o.uen_issue_date ?? o.registered_at);
    o.tier_2_available = false;
    o.tier_2_available_reason = "handler does not currently extract legal representatives from upstream registry; follow-up extraction task tracked";
    o.ubo_availability = "restricted";
    o.ubo_availability_reason = "CRBR (Centralny Rejestr Beneficjentów Rzeczywistych) access restricted post-CJEU 2022";
  }

  return {
    output,
    provenance: {
      source: "api-krs.ms.gov.pl",
      source_url: `${KRS_API}/OdpisPelny/${krs}`,
      fetched_at: new Date().toISOString(),
      acquisition_method: "direct_api" as const,
      primary_source_reference: `${KRS_API}/OdpisPelny/${krs}?rejestr=P&format=json`,
      attribution:
        "Źródło: Krajowy Rejestr Sądowy (KRS), Ministerstwo Sprawiedliwości RP.",
      source_note:
        "KRS is the Polish National Court Register, operated by the Ministry of Justice. Basic company data is designated as an EU High-Value Dataset under Reg. (EU) 2023/138. Specific reuse-licence text is not declared on the API; reuse falls under the Polish 2021 open-data act (Ustawa o otwartych danych i ponownym wykorzystywaniu informacji sektora publicznego).",
    },
  };
});
