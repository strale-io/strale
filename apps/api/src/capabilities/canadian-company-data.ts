import { registerCapability, type CapabilityInput } from "./index.js";
import { readsRegisterNumber } from "../lib/typed-register-number.js";
import { readRegisterNumber, registerNumberFrom, type RegisterNumberSpec } from "../lib/register-number.js";
import {
  MAX_FETCHED_API_RESPONSE_BYTES,
  readJsonWithLimit,
  readPageHtml,
} from "../lib/resource-limits.js";
import { extractCompanyName } from "./lib/browserless-extract.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { pickByName as pickByNameShared } from "../lib/company-name-match.js";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";
import { registerIdentifier } from "./lib/register-record.js";

// Canada — Corporations Canada (ISED)
//
// Numeric lookups use the OFFICIAL JSON API (no key, no rendering):
//   GET https://ised-isde.canada.ca/cc/lgcy/api/corporations/{id}.json?lang=eng
// It accepts a 7-digit corporation number OR a 9-digit business number and
// returns [englishData, null] — or, for unknown IDs, a plain array of two
// error STRINGS (not [data, null]), which is why the parser type-checks
// element 0. Verified live 2026-08-12 (corp 1007, 3000061).
//
// Named directors are NOT in the API response — only directorLimits
// (min/max). The web UI shows names, but scraping it is exactly the
// DEC-20260428-A/DEC-20260518-F question pending Petter's ruling (both superseded
// 2026-10-24 by DEC-20261023-A, which allows per-call reads of public sources
// whose terms permit it, once those terms are recorded), so
// tier_2_available stays false with an honest reason.
//
// Name-search path (rebuilt 2026-08-14, see #224 follow-up): the site's
// GET `V_SEARCH.*` query-string params (used pre-migration) do nothing —
// they render the empty search form for every query, silently producing
// all-null LLM-extracted output. The form is actually a POST:
//   <form id="verticalForm" action="/cc/lgcy/fdrlCrpSrch.html?lang=eng" method="post">
// Verified live 2026-08-14 with `corpName=Shopify`: returns 6 real rows
// including SHOPIFY INC. (corpId 4261607) and Shopify Commerce Inc.
// (corpId 4368525). A cookie jar from a prior GET is NOT required — a bare
// POST with no prior request returns byte-identical results (also verified
// live). This is a plain HTTP POST via safeFetch, not Browserless — no
// JavaScript execution needed, so no rendering step and no per-result LLM
// extraction: candidates are parsed structurally (name + corpId + status)
// and the winner's full record comes from the same official JSON API used
// by the numeric path (fetchCorporationJson), not from page text.
const CORP_API = "https://ised-isde.canada.ca/cc/lgcy/api/corporations";
const NAME_SEARCH_URL = "https://ised-isde.canada.ca/cc/lgcy/fdrlCrpSrch.html?lang=eng";

// Corporation IDs are NOT fixed-width: modern CBCA corps have 7 digits but
// older federal corps have shorter IDs (corp 1007 = Abbotsford Chamber of
// Commerce, verified live). 9 digits = business number. Any all-digit input
// up to 9 digits goes to the API; embedded numbers only count at 7-9 digits
// (shorter embedded digit runs inside free text are too ambiguous).
// Corporations Canada prints the last digit after a hyphen: "1348064-0".
const REGISTRY_NUMBER: RegisterNumberSpec = { names: ["corp(?:oration|\\.)? ?(?:number|no|nr|n°)"], labels: ["BN", "business number"], lengths: [7, 8, 9], wholeLengths: [1, 2, 3, 4, 5, 6, 7, 8, 9], groups: ["6-1", "7-1"] };

// "1234567 Ontario Inc." is a provincial company. Its number is part of its name
// and not a federal corporation number. Inside a text the legal form must follow
// ("Example o/a 1234567 Ontario Inc."): "Example Inc. 9999999 Ontario" is an address.
const PROVINCE =
  "(?:Ontario|Alberta|Manitoba|Saskatchewan|Qu[eé]bec|B\\.?C\\.?|British Columbia|Nova Scotia|New Brunswick|Newfoundland|Nunavut|Yukon|N\\.?W\\.?T\\.?|P\\.?E\\.?I\\.?|Prince Edward Island)(?!\\p{L})";
const PROVINCIAL_NUMBERED_NAME_RE = new RegExp(
  `^\\d[\\d-]*\\s+${PROVINCE}|(?<![\\p{L}\\d-])\\d[\\d-]*\\s+${PROVINCE}[ ,]+(?:Inc|Ltd|Limited|Lt[ée]e|Corp|ULC)(?:orporated|oration)?(?!\\p{L})`, "giu",
);
const withoutProvincialNames = (text: string) => text.replace(PROVINCIAL_NUMBERED_NAME_RE, " ");

export function findRegistryNumber(input: string): string | null {
  const reading = readRegisterNumber(withoutProvincialNames(input.trim()), REGISTRY_NUMBER);
  return reading.kind === "number" ? reading.value : null;
}

interface CorpApiRecord {
  corporationId?: string;
  act?: string;
  status?: string;
  corporationNames?: Array<{
    CorporationName?: { name?: string; nameType?: string; current?: boolean; effectiveDate?: string };
  }>;
  // The API really does spell it "adresses" (verified live) — accept both.
  adresses?: Array<{ address?: ApiAddress }>;
  addresses?: Array<{ address?: ApiAddress }>;
  directorLimits?: { minimum?: number; maximum?: number };
  businessNumbers?: { businessNumber?: string };
  annualReturns?: Array<{ annualReturn?: { yearOfFiling?: string } }>;
  activities?: Array<{ activity?: { activity?: string; date?: string } }>;
}

interface ApiAddress {
  addressLine?: string[];
  city?: string;
  postalCode?: string;
  provinceCode?: string;
  countryCode?: string;
  current?: boolean;
}

async function fetchCorporationJson(registryNumber: string): Promise<Record<string, unknown>> {
  const url = `${CORP_API}/${encodeURIComponent(registryNumber)}.json?lang=eng`;
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    // Nothing below reads the body (#434). Cancel it rather than leaving
    // it to pin the keep-alive connection until GC.
    await discardBody(response, "canadian-company-data: non-2xx");
    throw new Error(`Corporations Canada API returned HTTP ${response.status}`);
  }
  const data = await readJsonWithLimit<unknown[]>(
    response,
    MAX_FETCHED_API_RESPONSE_BYTES,
    "corporation_number",
  );
  const first = Array.isArray(data) ? data[0] : null;
  if (typeof first === "string") {
    // Not-found shape: ["could not find corporation …", "… est inconnu."]
    throw new Error(
      `No Canadian federal corporation found for "${registryNumber}". ` +
        `Provide a federal corporation number (older corporations have fewer than 7 digits) ` +
        `or a 9-digit business number; provincially registered businesses are not in this registry.`,
    );
  }
  if (!first || typeof first !== "object") {
    throw new Error("Corporations Canada API returned an unexpected response shape.");
  }
  const c = first as CorpApiRecord;

  const currentName = (c.corporationNames ?? [])
    .map((n) => n.CorporationName)
    .find((n) => n?.current);
  const corporationId = registerIdentifier(c.corporationId, "Corporations Canada", currentName?.name);
  const nameHistory = (c.corporationNames ?? [])
    .map((n) => n.CorporationName)
    .filter((n): n is NonNullable<typeof n> => Boolean(n?.name) && !n?.current)
    .map((n) => n.name);

  // ?.length fallthrough (not ??): an empty "adresses" array must not shadow
  // a populated "addresses" if upstream ever fixes their key spelling.
  const addrArray = (c.adresses?.length ? c.adresses : c.addresses) ?? [];
  const addrEntry = addrArray.map((a) => a.address).find((a) => a?.current) ?? addrArray[0]?.address;
  const address = addrEntry
    ? [
        ...(addrEntry.addressLine ?? []),
        [addrEntry.city, addrEntry.provinceCode].filter(Boolean).join(" "),
        addrEntry.postalCode,
        addrEntry.countryCode,
      ]
        .filter(Boolean)
        .join(", ") || null
    : null;

  const incorporation = (c.activities ?? [])
    .map((a) => a.activity)
    .find((a) => a?.activity === "Incorporation");

  return {
    company_name: currentName?.name ?? null,
    // corporation_number kept alongside registration_number: it was the
    // pre-migration output contract's guaranteed field.
    corporation_number: corporationId,
    registration_number: corporationId,
    business_number: c.businessNumbers?.businessNumber ?? null,
    status: c.status ?? null,
    business_type: c.act ?? null,
    address,
    registration_date: incorporation?.date ?? currentName?.effectiveDate ?? null,
    name_history: nameHistory,
    director_limits: c.directorLimits ?? null,
    latest_annual_return_year:
      (c.annualReturns ?? [])
        .map((r) => r.annualReturn?.yearOfFiling)
        .filter(Boolean)
        .sort()
        .at(-1) ?? null,
    industry: null,
    jurisdiction: "CA",
  };
}

export interface CaNameCandidate {
  corpId: string;
  name: string;
  status: string;
}

export interface CaNameResolution {
  corpId: string;
  matchedName: string;
  matchConfidence: "exact" | "high";
}

/**
 * Each search hit renders as one `<li class="pad-md row ...">` block
 * containing the corporation-detail link (name + corpId in the query
 * string) and a "Status: ..." span. Structural parse, no LLM — verified
 * live 2026-08-14 against the `corpName=Shopify` response (6 rows).
 */
export function parseNameSearchResults(html: string): CaNameCandidate[] {
  const blocks = html.split(/<li class="pad-md row/).slice(1);
  const out: CaNameCandidate[] = [];
  for (const block of blocks) {
    const nameMatch = block.match(/<a href="fdrlCrpDtls\.html\?[^"]*corpId=(\d+)[^"]*"[^>]*>([^<]+)<\/a>/);
    if (!nameMatch) continue;
    const statusMatch = block.match(/Status:([\s\S]*?)<\/span>/);
    out.push({
      corpId: nameMatch[1],
      name: nameMatch[2].trim(),
      status: statusMatch ? statusMatch[1].replace(/\s+/g, " ").trim() : "",
    });
  }
  return out;
}

/**
 * Field set matches `<form id="verticalForm" ... method="post">` on the
 * federal corporation search page exactly (verified live 2026-08-14):
 * corpName/corpNumber/busNumber/corpAct/corpProvince/corpStatus are the
 * visible filter fields, `_page`/`_pageFlowMap` are hidden state fields
 * (empty on a fresh, cookie-less request — see NAME_SEARCH_URL comment),
 * and `buttonNext=Search` is the submit button's name/value pair the
 * server's controller dispatches on.
 */
export function buildNameSearchBody(query: string): URLSearchParams {
  return new URLSearchParams({
    corpName: query,
    corpNumber: "",
    busNumber: "",
    corpAct: "",
    corpProvince: "",
    corpStatus: "",
    _page: "",
    _pageFlowMap: "",
    buttonNext: "Search",
  });
}

async function searchByName(query: string, opts: { allowEmpty?: boolean } = {}): Promise<CaNameCandidate[]> {
  const response = await safeFetch(NAME_SEARCH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: buildNameSearchBody(query).toString(),
    timeoutMs: 15000,
  });
  if (!response.ok) {
    await discardBody(response, "canadian-company-data: name search non-2xx");
    throw new Error(`Corporations Canada name search returned HTTP ${response.status}.`);
  }
  const html = await readPageHtml(response, "company_name");
  const candidates = parseNameSearchResults(html);
  if (candidates.length === 0) {
    if (opts.allowEmpty) return candidates;
    throw new Error(`No Canadian company found matching "${query}".`);
  }
  return candidates;
}

/**
 * The site search returns a page of candidates, not a single best guess —
 * same discipline as the shared pickByName (the #161 wrong-company class):
 * score every candidate by name, refuse when several distinct corporations
 * tie at the same confidence, and refuse when nothing genuinely matches
 * rather than silently returning the first row.
 *
 * Thin field-mapping wrapper: the bucket/score/refuse logic itself now lives
 * once in company-name-match.ts (consolidated 2026-08-14, was duplicated
 * four ways — see that module's pickByName doc comment). Kept as an exported
 * `pickByName(query, candidates)` two-argument function, same shape as
 * before, so canadian-company-data.test.ts and the executor below don't need
 * to change, and so the Canadian-specific wording (which differs from the
 * other three registries' wording — see the shared function's doc comment)
 * is declared exactly once, here.
 */
export function pickByName(query: string, candidates: CaNameCandidate[]): CaNameResolution {
  const resolved = pickByNameShared(query, candidates, (c) => c.name, (c) => c.corpId, {
    subjectLabel: "Canadian company",
    idField: "corporation_number",
    disambiguationHint:
      "Provide the corporation number (older corporations have fewer than 7 digits) or the 9-digit business number to disambiguate.",
    noMatchLabel: "Canadian federal registry",
    searchDescription: "The Corporations Canada site search",
    noMatchHint:
      "Provide the corporation number (older corporations have fewer than 7 digits) or the 9-digit business number for an exact lookup.",
  });
  return { corpId: resolved.id, matchedName: resolved.matchedName, matchConfidence: resolved.matchConfidence };
}

/**
 * Resolve a company name to a corpId.
 *
 * A caller-supplied `company_name` is already a name, so it goes straight to
 * the free Corporations Canada search first. Only an EXACT match is accepted
 * there: a `high` (fuzzy) match on raw caller text could land on a different
 * corporation when the caller added a city or descriptor ("Shopify Ottawa"
 * vs a registered "OTTAWA SHOPIFY SERVICES INC."), which the Claude
 * extraction step would have stripped. Anything short of exact (a fuzzy
 * match, a refusal, no candidates) takes the previous path: Claude extracts
 * the name, then search and pick as before. Free text in `task` always takes
 * that path.
 *
 * Why (2026-11-02): this used to call Claude first for every name. That made
 * the only live name-path test ("Shopify", required by Gate 5,
 * DEC-20260411-B) a paid call on every scheduled run, which Strale's own
 * tests may not make (lib/paid-call-guard.ts). Searching first keeps that
 * test live and free, and saves customers the extraction call when they send
 * a plain registered name.
 */
async function resolveByName(text: string, isStructuredName: boolean): Promise<CaNameResolution> {
  let direct: CaNameCandidate[] | null = null;
  if (isStructuredName) {
    direct = await searchByName(text, { allowEmpty: true });
    const exact = exactMatchOrNull(text, direct);
    if (exact) return exact;
  }
  const name = await extractCompanyName(text, "Canadian");
  // Claude often returns the text unchanged ("Bank"); don't repeat the search.
  const candidates = direct !== null && direct.length > 0 && name === text ? direct : await searchByName(name);
  return pickByName(name, candidates);
}

/** pickByName's answer when it is an exact match; null when fuzzy or refused. */
function exactMatchOrNull(text: string, candidates: CaNameCandidate[]): CaNameResolution | null {
  if (candidates.length === 0) return null;
  try {
    const r = pickByName(text, candidates);
    return r.matchConfidence === "exact" ? r : null;
  } catch (err) {
    if (err instanceof CapabilityRefusalError) return null;
    throw err;
  }
}

readsRegisterNumber("canadian-company-data", findRegistryNumber);

registerCapability("canadian-company-data", async (input: CapabilityInput) => {
  const raw = (input.corporation_number as string) ?? (input.company_name as string) ?? (input.task as string) ?? "";
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error("'corporation_number' or 'company_name' is required.");
  }

  const trimmed = raw.trim();
  if (trimmed.length < 2) {
    // Principle B: never reach the paid LLM/Browserless path on junk input.
    throw new Error("Input must be at least 2 characters.");
  }
  let registryNumber = findRegistryNumber(trimmed);
  let nameResolution: CaNameResolution | null = null;
  if (!registryNumber) {
    // Refuses digits that are another number, before the paid name step.
    registerNumberFrom(withoutProvincialNames(trimmed), REGISTRY_NUMBER, "corporation_number", "a federal corporation number (up to 9 digits)");
    const isStructuredName = input.corporation_number == null && typeof input.company_name === "string";
    nameResolution = await resolveByName(trimmed, isStructuredName);
    registryNumber = nameResolution.corpId;
  }

  const output = await fetchCorporationJson(registryNumber);

  if (nameResolution) {
    // Surface how the name resolved so callers can gate on fuzzy resolution
    // (same pattern as uk-company-data / finnish-company-data). The winning
    // candidate's full record still comes from the official JSON API, same
    // as the numeric path — only the corpId was resolved via the search
    // page, so this is now a fully structured lookup with no per-result LLM
    // extraction step.
    output.match_confidence = nameResolution.matchConfidence;
    output.matched_registry_name = nameResolution.matchedName;
  }

  // Evidence Tier canonical aliases + honest Tier-2/UBO posture.
  {
    const o = output;
    if (o.legal_name === undefined) o.legal_name = o.company_name;
    if (o.primary_registration_id === undefined) o.primary_registration_id = o.registration_number;
    if (o.legal_form === undefined) o.legal_form = o.business_type;
    if (o.registered_address === undefined) o.registered_address = o.address;
    if (o.date_incorporated === undefined) o.date_incorporated = o.registration_date;
    o.tier_2_available = false;
    o.tier_2_available_reason =
      "Corporations Canada's JSON API exposes director count limits but not named directors; " +
      "the web UI shows names but automated extraction from it is pending a sourcing-doctrine ruling";
    o.ubo_availability = "restricted";
    o.ubo_availability_reason =
      "CBCA individuals-with-significant-control information is filed with Corporations Canada but " +
      "not exposed via the public JSON API";
  }

  // Both paths now end in the same official JSON API call for the actual
  // record (fetchCorporationJson) — the name path only used the site search
  // POST to resolve which corpId to ask the API for. source_note documents
  // that resolution step honestly without diluting acquisition_method, which
  // describes how the returned DATA was obtained.
  const recordUrl = `${CORP_API}/${encodeURIComponent(registryNumber)}.json?lang=eng`;
  return {
    output,
    provenance: {
      source: "ised-isde.canada.ca (Corporations Canada JSON API)",
      source_url: recordUrl,
      fetched_at: new Date().toISOString(),
      acquisition_method: "direct_api" as const,
      primary_source_reference: recordUrl,
      ...(nameResolution
        ? {
            source_note:
              "Corporation identified via a structured POST to the Corporations Canada federal " +
              "corporation search (name + status parsed from the results page, no LLM extraction); " +
              "the returned record itself was fetched from the official JSON API.",
          }
        : {}),
    },
  };
});
