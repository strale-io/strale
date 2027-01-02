import { findProhibitedTarget } from "./tos-blocklist.js";
import records from "./vendor-terms.data.json" with { type: "json" };

/**
 * Upstream hosts whose terms forbid how Strale would use them.
 *
 * Strale resells lookups. "Free and keyless" answers whether Strale can call
 * an upstream, not whether it may sell what comes back, and a commercial
 * vendor's free tier is usually the tier that excludes exactly this. Two
 * vendor-terms audits found fifteen capabilities on the wrong side of that
 * line, some live and paid for months:
 *   docs/security/2026-09-06-vendor-terms-audit.md
 *   docs/security/2026-09-10-vendor-terms-audit-batch-2.md
 *
 * vendor-terms.test.ts holds the source tree to this list: a live code path
 * may not reach any of these hosts. An executor that does must be in
 * auto-register's DEACTIVATED map, and a shared client must refuse the call
 * behind a licence gate. Removing a host from this list is a licence
 * decision — record the plan or permission that changed the answer.
 *
 * When the M3 vendor-state model lands `config/vendors.yaml` with its terms /
 * redistribution verification record (docs/strategy/2026-09-10-m3-vendor-state-model.md,
 * gap G4, batch 3), derive this list from that file's verdicts instead of
 * keeping both — two lists for one fact is how the drift in these audits began.
 */
export const PROHIBITED_UPSTREAM_HOSTS: ReadonlyMap<string, string> = new Map([
  // 2026-09-06
  ["suggestqueries.google.com", "Google — direct Google access is never lane item 4 under DEC-20261023-A (formerly an absolute prohibited target under DEC-20260813-A)"],
  ["api.coingecko.com", "CoinGecko free Demo plan excludes commercial use"],
  ["ip-api.com", "ip-api.com free endpoint is non-commercial only"],
  ["internetdb.shodan.io", "Shodan InternetDB is licensed for non-commercial use only"],
  ["api.etherscan.io", "Etherscan API content is for personal, non-commercial use; resale for commercial purposes prohibited"],
  // 2026-09-10
  ["api.gopluslabs.io", "GoPlus bars commercial use of its data without explicit written permission"],
  ["api.aviationstack.com", "AviationStack free plan is personal, non-commercial use"],
  ["api.adzuna.com", "Adzuna permits publishing listings with branding; other commercial use is a 14-day trial"],
  ["hub.docker.com", "Docker bars replicating content for an unauthorized commercial service"],
  ["ethereum-rpc.publicnode.com", "PublicNode bars selling or re-using Service Content commercially"],
  ["rpc.ankr.com", "Ankr bars commercial exploitation of the Service without written consent"],
  ["eth.llamarpc.com", "terms unreadable and the endpoint answered HTTP 525 when checked"],
  ["cloudflare-eth.com", "Cloudflare's anonymous Ethereum gateway is discontinued"],
  // 2026-10-24 (DEC-20261023-A; see VENDOR_TERMS_RECORDS below). Listed for the
  // rule's never lane item 2 (getting around blocks) as much as for its terms,
  // which are unrecorded: this list also holds hosts barred for HOW they fetch.
  ["r.jina.ai", "Jina Reader retries a blocked fetch through its own proxy pool by default and was used on an anonymous tier whose commercial terms were never recorded"],
  // 2026-11-11 (Petter: withhold gdpr-fine-lookup). Both spellings: the
  // matcher anchors on "://", so the apex entry does not cover www.
  ["www.enforcementtracker.com", "CC BY-NC-SA 4.0; TDM reserved under §§44b/87c UrhG"],
  ["enforcementtracker.com", "CC BY-NC-SA 4.0; TDM reserved under §§44b/87c UrhG"],
  // 2026-12-21 (Petter: "2-4 are ok"; switch off us-sec-filings-extended,
  // stock-quote and ticker-lookup). Recorded in VENDOR_TERMS_RECORDS below.
  ["api.sec-api.io", "sec-api.io permits redistribution and reselling only on its Enterprise & Institutions plan, which Strale does not hold"],
  ["query1.finance.yahoo.com", "undocumented Yahoo Finance endpoint; Yahoo's terms bar automated collection and reuse for any commercial purpose"],
  // 2026-12-23 (Petter: "Pause all four tools"; brazilian-company-data,
  // public-holiday-lookup, holiday-calendar and business-day-check). Recorded
  // in VENDOR_TERMS_RECORDS below.
  ["receitaws.com.br", "ReceitaWS allows the returned data only for the user's own benefit and permits no commercialisation"],
  ["date.nager.at", "Nager.Date's Web API is for private or non-profit projects; commercial use requires active sponsorship, and none is on record"],
  // 2026-12-23 (Petter: "Pause the three crypto-data tools? - yes, see if we can
  // find replacements"; protocol-tvl-lookup, protocol-fees-lookup and
  // stablecoin-flow-check). Recorded in VENDOR_TERMS_RECORDS below.
  ["api.llama.fi", "DefiLlama licenses its service, public API included, for personal, non-commercial purposes"],
  ["stablecoins.llama.fi", "DefiLlama licenses its service, public API included, for personal, non-commercial purposes"],
  ["bridges.llama.fi", "DefiLlama licenses its service, public API included, for personal, non-commercial purposes"],
  // 2026-12-22: the address tools moved to Geoapify (DQ-49) and the
  // Nominatim path was removed. Recorded in VENDOR_TERMS_RECORDS below.
  ["nominatim.openstreetmap.org", "OSMF Nominatim usage policy forbids reselling geocoding results and API resellers"],
  // 2026-12-23: compared as sources for Brazilian company data and public
  // holidays, and not used. Listed so none is picked up later without a
  // recorded licence answer. Recorded in VENDOR_TERMS_RECORDS below.
  ["publica.cnpj.ws", "CNPJ.ws terms allow use only for the user's own benefit, with no commercialisation"],
  ["brasilapi.com.br", "BrasilAPI's terms of use are still being written, and its volume rule describes a person's use"],
  ["minhareceita.org", "nothing on Minha Receita's pages says whether its hosted API may be used in a paid service"],
  ["openholidaysapi.org", "OpenHolidays data is under the ODbL, whose share-alike duty on per-call answers is not settled"],
  // 2026-12-23: weather-lookup moved to MET Norway and Geoapify. The paid
  // customer-*.open-meteo.com hosts are not barred. Recorded below.
  ["api.open-meteo.com", "Open-Meteo's free API is for non-commercial purposes only"],
  ["geocoding-api.open-meteo.com", "Open-Meteo's free API is for non-commercial purposes only"],
  // 2026-12-23: DNS blocklist zones email-deliverability-check used to query.
  // They are never URLs, so what keeps them out is the VENDOR_TERMS_RECORDS
  // caller check: any executor naming one fails against `capabilities: []`.
  ["zen.spamhaus.org", "Spamhaus' free public DNSBL mirrors are for non-commercial use"],
  ["b.barracudacentral.org", "Barracuda's terms could not be read (HTTP 403), and unread terms count as not permitted"],
  // 2027-01-02 (Petter: "Stop it and ask", DEC-20270102-G; hacker-news-search).
  // Recorded in VENDOR_TERMS_RECORDS below.
  ["hn.algolia.com", "Hacker News: Y Combinator's terms bar commercial use unless expressly authorized, and no authorization is on record"],
  // 2027-01-02 (Petter: "Stop them and ask", DEC-20270102-H; whois-lookup and
  // domain-age-check). Queried over port 43, or through the RDAP base IANA
  // lists, so none appears as a URL in our code: lib/rdap/stopped-endings.ts
  // refuses the endings. Recorded in VENDOR_TERMS_RECORDS below.
  ["whois.nic.uk", "Nominet (.uk): its terms bar copying or transmission for commercial purposes without permission"],
  ["rdap.nominet.uk", "Nominet (.uk): its terms bar copying or transmission for commercial purposes without permission"],
  ["whois.norid.no", "Norid (.no): its terms forbid all commercial use of lookup data"],
  ["rdap.norid.no", "Norid (.no): its terms forbid all commercial use of lookup data"],
  ["whois.nic.fr", "Afnic (.fr): its terms forbid reproduction or use of the database without express permission"],
  ["rdap.nic.fr", "Afnic (.fr): its terms forbid reproduction or use of the database without express permission"],
  ["whois.registro.br", "Nic.br (.br): its terms forbid distribution, commercialization and reproduction"],
  ["rdap.registro.br", "Nic.br (.br): its terms forbid distribution, commercialization and reproduction"],
  ["whois.nic.biz", "GoDaddy Registry (.biz): its terms forbid copying, dissemination or other use without permission"],
  ["rdap.nic.biz", "GoDaddy Registry (.biz): its terms forbid copying, dissemination or other use without permission"],
  ["whois.nic.us", "GoDaddy Registry (.us): its policy forbids copying, repackaging or dissemination of its WHOIS data"],
  ["whois.verisign-grs.com", "Verisign (.com, .net): its WHOIS notice forbids repackaging or dissemination without written consent; its RDAP service has no such line"],
]);

/** Every prohibited host named in `text` as a URL (scheme://host). */
export function prohibitedHostsIn(text: string): string[] {
  const found: string[] = [];
  for (const host of PROHIBITED_UPSTREAM_HOSTS.keys()) {
    const re = new RegExp(`\\bhttps?://${host.replace(/\./g, "\\.")}(?=[/:?"'\`\\s]|$)`, "i");
    if (re.test(text)) found.push(host);
  }
  return found;
}

/**
 * What a vendor's terms say about Strale reselling its data, as read, with the
 * evidence (DEC-20261023-A: vendor data is allowed only when "the vendor's
 * terms permit resale, verified and recorded").
 *
 * `resale` is what the terms SAY, not what Strale would like: "unverified"
 * means nobody has read a current copy that settles it, and "silent" that a
 * current copy was read and says nothing about it. Being unverified does
 * not by itself put a vendor on `PROHIBITED_UPSTREAM_HOSTS` (Jina is there
 * for how it fetches, see above); a vendor still in use with unverified terms
 * is an open decision, and the entry names where that decision is queued.
 *
 * `vendor-terms.test.ts` holds `capabilities` to the source tree: every
 * executor that calls one of `hosts` must be listed, so the record cannot
 * silently understate who depends on a vendor.
 */
interface VendorTermsFields {
  vendor: string;
  hosts: readonly string[];
  /** Restrict a host-wide record to these service URL prefixes, if set. */
  url_prefixes?: readonly string[];
  /** Vendor id passed to meteredVendorFetch, when calls go through it. */
  metered_id?: string;
  /** Executors that call one of `hosts`. */
  capabilities: readonly string[];
  terms_url: string;
  /** ISO date the terms were read (or the read was attempted). */
  accessed: string;
  /** How the text was obtained, and its limits. */
  how_read: string;
  findings: readonly string[];
  /** The sentence in the terms that settles resale, in the vendor's own words.
   *  Required before a new tool may use the vendor (`npm run new-tools:check`). */
  deciding_quote?: string;
  /** "limited" when the terms let Strale sell the answer but limit, or set conditions on, another
   *  product passing it on. Its tools are then on the list at strale.io/platforms. */
  passing_on?: "limited";
  /** Where the open question or the decision lives. */
  decision_ref: string;
}

/** A founder-accepted permission; evidence is archived once and never edited. */
export interface VendorPermission {
  received_on: string;
  from: string;
  evidence_path: string;
  condition: string;
  accepted_by: "petter";
  accepted_on: string;
  decision_ref: string;
  reopen_only_if: readonly string[];
}

export interface SupersededPermission {
  decision_ref: string;
  reason: string;
  evidence_path: string;
}

export type VendorTermsRecord = VendorTermsFields & {
  superseded?: SupersededPermission;
} & (
  | { resale: "permitted"; basis: "published_terms"; permission?: never }
  | { resale: "permitted"; basis: "written_permission"; permission: VendorPermission }
  | { resale: "prohibited"; basis?: "published_terms"; permission?: never }
  | {
    resale: "unverified"; basis?: "published_terms"; permission?: never;
    /** The active decision in docs/decisions/ACTIVE.md in which Petter accepted selling it although the
     *  terms leave resale open, as "DEC-20270102-D". vendor-terms:check holds the row to that decision. */
    accepted_in?: string;
  }
  | {
    /** The terms say nothing. Usable at once, but only for public data that is not about people, or that
     *  comes from an official register that names people (DEC-20270101-A, number 2; DEC-20270102-D and
     *  -N). vendor-terms:check holds the row to these fields. */
    resale: "silent"; basis?: never; permission?: never;
    /** The day Petter was told that this source is used, as "YYYY-MM-DD" in UTC: the day it is taken into
     *  use. Required as soon as a tool is on the record. */
    told_petter_on?: string;
    public_source?: boolean;
    about_people?: boolean;
    /** True when about_people is true and the data comes from an official register. */
    official_register?: boolean;
  }
  | { resale: "prohibited" | "unverified"; basis: "written_permission"; permission: VendorPermission }
);

// JSON strings widen on import. The register tests and vendor-terms:check
// validate the data contract, including repository evidence and Git history.
export const VENDOR_TERMS_RECORDS: readonly VendorTermsRecord[] = records as readonly VendorTermsRecord[];

/**
 * May a tool be sold on what its source's terms say, as recorded?
 *   - "no_source": the manifest says it fetches nothing (lane not_applicable);
 *   - "permitted": at least one record names it, and every record that does
 *     permits resale (recordPermitsResale);
 *   - "not_permitted": a record that names it does not;
 *   - "caller_page": it reads the page the caller names, so no vendor has terms
 *     to record, and the founder approved its launch by name. A record that
 *     names the tool is asked first;
 *   - "unrecorded": no record names it. An unknown lane counts as a source.
 * It knows only what is recorded: a tool with two sources and a record for one
 * reads as permitted.
 */
export type SourceTerms = "no_source" | "permitted" | "caller_page" | "not_permitted" | "unrecorded";

/**
 * Tools that fetch a page the caller names, with the date their launch was
 * approved. Since DEC-20270101-A (number 2) a reviewed tool that reads the page
 * through the safe page reader (capabilities/lib/web-provider.ts, lib/safe-fetch.ts)
 * is added here without asking the founder. One that connects to a host the caller
 * names in another way still needs a yes to that tool. A tool that is not here
 * stays "unrecorded" and is not listed.
 *
 * `search-and-read` is the one tool here whose pages the caller does not name:
 * they are the results of the caller's search. DEC-20261230-A allows that for
 * this tool alone. Its search still rests on the record of its search vendor.
 */
export const APPROVED_CALLER_PAGE_TOOLS: Readonly<Record<string, string>> = {
  "broken-link-check": "2026-12-30",
  "search-and-read": "2026-12-30",
};

/** What a record must hold for the question whether its tools may be sold. */
type SaleTerms = Pick<VendorTermsRecord, "resale"> & { hosts?: readonly string[]; told_petter_on?: string; accepted_in?: string };

const isBarred = (host: string): boolean =>
  findProhibitedTarget(host) !== null || [...PROHIBITED_UPSTREAM_HOSTS.keys()].some((barred) => host === barred || host.endsWith(`.${barred}`));

/**
 * The one rule for the listing job and for `npm run new-tools:check`, which loads this function.
 *   - silent terms count once the record says which day Petter was told;
 *   - unverified terms count once the record names the decision in which Petter accepted them, and
 *     none of its hosts is barred;
 *   - prohibited never counts.
 * Production has no docs/, so this reads only the fields. vendor-terms:check keeps a silent source
 * that may not be used, and a decision that is missing, superseded or about another tool, off main.
 */
export function recordPermitsResale(record: SaleTerms): boolean {
  switch (record.resale) {
    case "permitted": return true;
    case "silent": return /^\d{4}-\d{2}-\d{2}$/.test(record.told_petter_on ?? "");
    case "unverified": return /^DEC-\d{8}-[A-Z]+$/.test(record.accepted_in ?? "") && !!record.hosts?.length && !record.hosts.some(isBarred);
    default: return false;
  }
}

export function sourceTermsFor(
  slug: string,
  lane: string | undefined,
  register: readonly (Pick<VendorTermsRecord, "capabilities"> & SaleTerms)[] = VENDOR_TERMS_RECORDS,
): SourceTerms {
  const naming = register.filter((r) => r.capabilities.includes(slug));
  if (naming.some((r) => !recordPermitsResale(r))) return "not_permitted";
  if (naming.length > 0) return "permitted";
  if (Object.hasOwn(APPROVED_CALLER_PAGE_TOOLS, slug)) return "caller_page";
  return lane === "not_applicable" ? "no_source" : "unrecorded";
}
