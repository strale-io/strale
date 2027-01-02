import { discardBody, safeFetch } from "../safe-fetch.js";
import { MAX_WHOIS_RESPONSE_BYTES, readJsonWithLimit } from "../resource-limits.js";
import { STOPPED_ENDINGS, endingNotCovered, isStoppedEnding } from "./stopped-endings.js";

const BOOTSTRAP_URL = "https://data.iana.org/rdap/dns.json";
const BOOTSTRAP_TTL_MS = 24 * 60 * 60 * 1000;
const BOOTSTRAP_FAILURE_TTL_MS = 60 * 1000;

interface BootstrapDocument {
  services?: Array<[string[], string[]]>;
}

interface RdapEvent {
  eventAction?: string;
  eventDate?: string;
}

interface RdapEntity {
  roles?: string[];
  handle?: string;
  publicIds?: Array<{ type?: string; identifier?: string }>;
  vcardArray?: [string, Array<[string, Record<string, unknown>, string, unknown]>];
}

interface RdapDomainDocument {
  ldhName?: string;
  status?: string[];
  nameservers?: Array<{ ldhName?: string }>;
  events?: RdapEvent[];
  entities?: RdapEntity[];
}

export interface RdapDomainResult {
  status: "found" | "not_found" | "no_registration_event";
  host: string;
  created: Date | null;
  expires: Date | null;
  registrar: string | null;
}

/**
 * The registration itself, for whois-lookup. Only the registrar is read from
 * the record's entities: registrant, administrative and technical contacts are
 * people's details and never leave this file.
 */
export interface RdapRegistration {
  host: string;
  registrar: string | null;
  registrarIanaId: string | null;
  created: Date | null;
  expires: Date | null;
  updated: Date | null;
  nameServers: string[];
  /** As RDAP words them: "client transfer prohibited", "active". */
  statuses: string[];
}

let bootstrapCache: { expiresAt: number; bases: Map<string, string> } | null = null;
let bootstrapPromise: Promise<Map<string, string>> | null = null;
// A failed bootstrap is remembered, error and all, so calls inside the window
// fail the RDAP path at once (the caller then falls back to WHOIS, or names the
// failure when the TLD has no WHOIS server) instead of waiting on IANA.
let bootstrapFailure: { until: number; error: unknown } | null = null;

function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function bootstrapBases(document: BootstrapDocument): Map<string, string> {
  const bases = new Map<string, string>();
  for (const [tlds, urls] of document.services ?? []) {
    const base = urls.find((url) => url.startsWith("https://"));
    if (!base) continue;
    for (const tld of tlds) bases.set(tld.toLowerCase(), base.endsWith("/") ? base : `${base}/`);
  }
  return bases;
}

/**
 * The RDAP service IANA lists for an ending, or null when it lists none.
 * Throws the "not covered" refusal for a stopped ending, before IANA is asked,
 * and for any other ending the same service answers for: IANA sends some 75
 * others (.wales, .bot, .jobs) to Nominet's.
 */
export async function getRdapBase(tld: string): Promise<string | null> {
  if (isStoppedEnding(tld)) throw endingNotCovered(tld);
  const bases = await rdapBases();
  const base = bases.get(tld);
  if (!base) return null;
  const host = new URL(base).hostname;
  if (STOPPED_ENDINGS.some((ending) => bases.has(ending) && new URL(bases.get(ending)!).hostname === host)) {
    throw endingNotCovered(tld);
  }
  return base;
}

async function rdapBases(): Promise<Map<string, string>> {
  const now = Date.now();
  if (bootstrapCache && bootstrapCache.expiresAt > now) return bootstrapCache.bases;
  if (bootstrapFailure && bootstrapFailure.until > now) throw bootstrapFailure.error;

  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      const response = await safeFetch(BOOTSTRAP_URL, {
        headers: { Accept: "application/json" },
        timeoutMs: 5_000,
      });
      if (!response.ok) {
        await discardBody(response, "IANA RDAP bootstrap error");
        throw new Error(`IANA RDAP bootstrap returned HTTP ${response.status}`);
      }
      const document = await readJsonWithLimit<BootstrapDocument>(response, MAX_WHOIS_RESPONSE_BYTES, "rdap_bootstrap", "the IANA RDAP bootstrap file is");
      const bases = bootstrapBases(document);
      bootstrapCache = { expiresAt: Date.now() + BOOTSTRAP_TTL_MS, bases };
      bootstrapFailure = null;
      return bases;
    })()
      .catch((error: unknown) => {
        bootstrapFailure = { until: Date.now() + BOOTSTRAP_FAILURE_TTL_MS, error };
        throw error;
      })
      .finally(() => {
        bootstrapPromise = null;
      });
  }

  return bootstrapPromise;
}

function registrarName(entities: RdapEntity[] | undefined): string | null {
  const registrar = entities?.find((entity) => entity.roles?.includes("registrar"));
  if (!registrar) return null;
  const fn = registrar.vcardArray?.[1]?.find((property) => property[0] === "fn")?.[3];
  return typeof fn === "string" && fn.trim() ? fn.trim() : registrar.handle?.trim() || null;
}

/** The wait a registry asked for (Retry-After: seconds or an HTTP date), or null when it named none we can use. */
function retryAfterSeconds(header: string | null): number | null {
  const value = header?.trim() ?? "";
  if (/^\d+$/.test(value)) return Number(value) > 0 ? Number(value) : null;
  if (!/[a-z]/i.test(value)) return null;
  const seconds = Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return seconds > 0 ? seconds : null;
}

/**
 * One domain query. A 404 is the registry's "not registered" (RFC 7480,
 * section 5.3) only when it comes from the RDAP service: a 404 carrying a web
 * page or other non-JSON body is a wrong address or a proxy, and throws. An
 * empty 404 with no content type is accepted, as before.
 */
async function fetchRdapDomain(
  base: string,
  domain: string,
): Promise<{ host: string; document: RdapDomainDocument | null }> {
  const url = new URL(`domain/${encodeURIComponent(domain)}`, base);
  const response = await safeFetch(url, {
    headers: { Accept: "application/rdap+json" },
    timeoutMs: 8_000,
  });
  const host = url.hostname;
  const contentType = response.headers.get("content-type");
  if (response.status === 404 && (!contentType || /json/i.test(contentType))) {
    await discardBody(response, "RDAP domain not found");
    return { host, document: null };
  }
  if (!response.ok) {
    await discardBody(response, "RDAP registry error");
    throw Object.assign(new Error(`RDAP registry ${host} returned HTTP ${response.status}`), {
      httpStatus: response.status,
      retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
    });
  }
  const document = await readJsonWithLimit<RdapDomainDocument>(response, MAX_WHOIS_RESPONSE_BYTES, "rdap_response", "the registry RDAP response is");
  return { host, document };
}

function eventDate(document: RdapDomainDocument, action: string): Date | null {
  return parseDate(document.events?.find((event) => event.eventAction === action)?.eventDate);
}

export async function lookupRdapDomain(base: string, domain: string): Promise<RdapDomainResult> {
  const { host, document } = await fetchRdapDomain(base, domain);
  if (!document) return { status: "not_found", host, created: null, expires: null, registrar: null };
  const created = eventDate(document, "registration");
  return {
    status: created ? "found" : "no_registration_event",
    host,
    created,
    expires: eventDate(document, "expiration"),
    registrar: registrarName(document.entities),
  };
}

/** The registration of `domain`, or null when the registry says it is not registered. */
export async function lookupRdapRegistration(base: string, domain: string): Promise<RdapRegistration | null> {
  const { host, document } = await fetchRdapDomain(base, domain);
  if (!document) return null;
  if (document.ldhName?.toLowerCase().replace(/\.$/, "") !== domain) {
    throw new Error(`RDAP registry ${host} answered with a record that is not for the queried domain`);
  }
  const registrar = document.entities?.find((entity) => entity.roles?.includes("registrar"));
  return {
    host,
    registrar: registrarName(document.entities),
    registrarIanaId: registrar?.publicIds?.find((id) => id.type === "IANA Registrar ID")?.identifier ?? null,
    created: eventDate(document, "registration"),
    expires: eventDate(document, "expiration"),
    updated: eventDate(document, "last changed"),
    nameServers: (document.nameservers ?? []).flatMap((ns) => (ns.ldhName ? [ns.ldhName.toLowerCase().replace(/\.$/, "")] : [])),
    statuses: (document.status ?? []).filter((s) => typeof s === "string"),
  };
}

/** Test-only reset: module state must not make offline cases order-dependent. */
export function resetRdapBootstrapCacheForTests(): void {
  bootstrapCache = null;
  bootstrapPromise = null;
  bootstrapFailure = null;
}
