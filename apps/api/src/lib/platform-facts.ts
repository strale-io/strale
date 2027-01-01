/**
 * Single source of truth for "platform facts" — values that appear in
 * multiple surfaces (marketing copy, llms.txt, agent card, frontend
 * stats, audit pages, Privacy/Terms) and that historically drift
 * because they were authored independently in each location.
 *
 * Drift problem (cert audit 2026-04-30):
 *   - capability_count: 270 in StatsStrip, 250 in constants.ts, 250 in
 *     llms.txt + a2a card, 97 in production /v1/capabilities visible page
 *   - "27 countries" in agent card and llms.txt vs 6 active country
 *     registries in production
 *   - retention_days: hardcoded "30" in AuditRecord and Privacy vs the
 *     code's actual 1095 (Colorado AI Act 3y)
 *   - free-tier list: 5 in marketing, 11 in manifests, 5 different in
 *     production
 *   - vendors: "OpenSanctions" still in Methodology + Learn 3 days
 *     after the switch to Dilisense (DEC-20260429-A)
 *
 * Architecture:
 *   - Live values (capability counts, country counts, free-tier slugs)
 *     are computed from the DB on demand and cached at the route layer.
 *   - Static values (retention, vendor names, processing region) are
 *     plain constants here so a wrong value fails CI rather than
 *     silently shipping.
 *   - Every surface that wants any of these reads from this module or
 *     from `GET /v1/platform/facts` (cached). New surfaces that hardcode
 *     these values are caught by `check-platform-facts-drift.mjs`.
 *
 * This module never throws on a DB miss; it returns defensive
 * defaults so a momentary DB outage doesn't take down llms.txt or the
 * agent card. Operators see the staleness via a `as_of` timestamp
 * on the API response.
 */

import { sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { TRANSACTION_RETENTION_DAYS, PII_RETENTION_DAYS } from "./data-retention.js";
import { getStraleJurisdiction, getProcessingLocation } from "./processing-location.js";
import { getFreeTierSlugs } from "./free-tier.js";
import { logWarn } from "./log.js";
import { resolveSinkConfig } from "./log-sink.js";

// ─── Static facts (compile-time constants) ──────────────────────────────────

export const STATIC_FACTS = {
  /**
   * Free calls per calendar month in UTC: per IP without a key (DEC-20261027-B),
   * then refused; per account with a key (DEC-20261224-A), then the tool's price.
   */
  free_tier_monthly_limit: 300,
  /**
   * The canonical vendor for each compliance capability category
   * (DEC-20260429-A; vendor data allowed under DEC-20261023-A, which
   * superseded DEC-20260428-A). When a vendor is switched, update
   * THIS map and re-run `node strale-frontend/scripts/check-platform-facts-drift.mjs`
   * to find every marketing surface that still references the old vendor.
   */
  vendors: {
    sanctions: "Dilisense",
    pep: "Dilisense",
    adverse_media_primary: "Dilisense",
    adverse_media_fallback: "Serper.dev (Google)",
    // Legacy wire key: search now ranks the full catalogue without embeddings.
    embeddings: "Anthropic Claude (search ranking; no embeddings)",
    risk_narrative: "Anthropic Claude",
    headless_browser: "Browserless.io",
    payments_card: "Stripe",
    payments_x402: "Coinbase x402 facilitator (USDC on Base)",
    log_sink: "Better Stack",
    // Added 2026-05-07 as part of Phase B (drift-check refactor). Each entry
    // is gated by the platform-facts.test.ts assertion that the vendor name
    // corresponds to a shipped capability slug under apps/api/src/capabilities/.
    us_company_registry: "Cobalt Intelligence",
    us_ein: "Liberty Data",
    ubo_supplement_global: "GLEIF L2",
    fr_litigation: "BODACC",
    // weather-lookup, since 2026-12-23. place_lookup also covers address-geocode
    // and address-validate.
    weather_forecast: "MET Norway",
    place_lookup: "Geoapify",
  } as const,

  /**
   * Sub-processor disclosure for the log sink (DEC-20261029-A). `shipping` on
   * the computed facts says whether this deploy actually sends logs.
   */
  log_sink: {
    vendor: "Better Stack",
    data_region: "EU",
    content: "Application logs. API keys, auth headers, customer inputs, payment payloads and email addresses are redacted before a line leaves the server.",
    retention_days: 3,
    retention_basis: "Better Stack free tier",
  } as const,

  /**
   * Default per-customer transaction retention period, in days.
   * Aligned with Colorado AI Act SB 24-205 (3y minimum for automated
   * decision systems). Must match `TRANSACTION_RETENTION_DAYS` in
   * data-retention.ts; the platform-facts test asserts they're equal.
   */
  retention_days_default: TRANSACTION_RETENTION_DAYS,

  /**
   * How long the PERSONAL-DATA columns of a transaction are kept, in days,
   * for capabilities flagged `processes_personal_data`.
   *
   * Published separately because `retention_days_default` alone would
   * overstate what we hold: the Art. 30 record-of-processing skeleton lives
   * for the full 1095 days, but input/output/error/audit_trail/provenance are
   * zeroed at 90. Claiming only the 1095 figure would tell a data subject we
   * keep their data three times longer than we do.
   *
   * Must match `PII_RETENTION_DAYS` in data-retention.ts; the platform-facts
   * test asserts they're equal.
   */
  pii_retention_days: PII_RETENTION_DAYS,

  /**
   * Maximum the retention period can be configured to under enterprise
   * agreements. Privacy.tsx claims "configurable up to seven years".
   */
  retention_days_max_configurable: 7 * 365,

  /**
   * The legal entity, jurisdiction of incorporation, and contact email
   * customers see on Privacy/Terms/DPA. Wrapping these in the facts
   * module catches the "we changed the email but only updated 2 of 4
   * pages" failure mode.
   */
  controller: {
    legal_name: "Strale",
    contact_email: "petter@strale.io",
    incorporation_jurisdiction: "Sweden",
  },

  /**
   * Date the Terms last had a material change, as YYYY-MM-DD. The auth
   * handler stamps it onto every new signup (users.tos_version) so the
   * audit trail shows which version the user accepted. It must equal the
   * LAST_UPDATED date on apps/web/src/pages/terms.astro; terms-version.test.ts
   * enforces that. 2026-12-20: top-up bonus, auto top-up and card disputes.
   * 2026-12-21: a refunded or disputed top-up's credit is taken back.
   * 2026-12-28: price changes are posted on the pricing page, not emailed.
   * 2027-01-01: platforms may offer the tools to their own customers, except a published list.
   */
  tos_version_current: "2027-01-01",
} as const;

/**
 * Vendors that should NEVER appear in customer-facing copy as if active.
 *
 * The name "STALE_VENDORS" understates the scope — this list covers vendors
 * Strale has explicitly Rejected, Deferred, marked Pending eval / sign-up,
 * or kept Evaluation-only. None are integrated. The drift check fires on any
 * mention of these names in scanned consumer surfaces. When a vendor in this
 * list ships a capability slug, move its entry from here into
 * `STATIC_FACTS.vendors` in the same PR that ships the capability.
 *
 * Established as the canonical home for this list 2026-05-07 per chat-session
 * decision. Course-correction Journal entry naming the underlying pattern
 * (drift-check scripts carrying their own copies of canonical lists):
 * https://www.notion.so/35967c87082c81dc905fceff85603fe5
 */
export const STALE_VENDORS = [
  // Catalogue embeddings removed by DEC-20261026-A.
  "Voyage AI",
  // Sanctions/PEP — self-host deferred 2026-04-29 per DEC-20260429-A
  "OpenSanctions self-host",
  // IBAN/name match — all rejected per DEC-20260430-A
  "SurePay",
  "MonitorPay",
  "Movitz",
  "Banfico",
  "iPiD",
  "Bottomline",
  "Yapily",
  // US registry / EIN / KYB workflow — all rejected per DEC-20260430-A
  "Middesk",
  "Persona",
  "Socure",
  "GovLink",
  // Sanctions/PEP/adverse-media competitors — rejected
  "ComplyAdvantage",
  // UBO — OpenOwnership BODS evaluated 2026-04-02 in apps/api/docs/ubo-resolve-uk-bods-evaluation.md
  // and deferred (no Strale integration). Marketing-copy claims removed 2026-05-07
  // (PR #62). DEF-20260507-B-DKUBO triggers reframed.
  "OpenOwnership",
] as const;

/**
 * Flat set of every active vendor name across all categories in
 * `STATIC_FACTS.vendors`. The drift-check scripts use this to detect
 * stale-vendor mentions in customer-facing surfaces (i.e., a vendor name
 * appearing where a current-vendor mention should appear instead).
 */
export function getActiveVendorNames(): Set<string> {
  return new Set<string>(Object.values(STATIC_FACTS.vendors));
}

/**
 * Flat set of stale-vendor names. See `STALE_VENDORS` for semantics.
 */
export function getStaleVendorNames(): Set<string> {
  return new Set<string>(STALE_VENDORS);
}

// ─── Live facts (computed from DB) ──────────────────────────────────────────

export interface CapabilityCounts {
  /** Active and visible — what /v1/capabilities returns to customers. */
  active_visible: number;
  /** Active regardless of visible flag — internal callable count. */
  active_total: number;
  /** Total non-deactivated rows including draft + validating + probation. */
  catalogued: number;
  /** Free-tier slugs that are currently servable (getFreeTierSlugs: active, visible, not withheld), not every row flagged is_free_tier. */
  free_tier_slugs: string[];
}

/**
 * Country codes that have at least one active+visible {country}-company-data
 * capability today. Computed from the catalogue; reflects the deactivated
 * bloc (AT/DE/IT/NL/PT/ES) being absent.
 */
export interface CountryCoverage {
  /** Slug prefixes ("swedish", "uk", "au"), as before. Two prefixes can name one country. */
  company_data_active: string[];
  /** Includes deactivated caps — useful for "countries we've ever supported". */
  company_data_ever: string[];
  /**
   * ISO 3166-1 alpha-2 codes of the countries in company_data_active, one per
   * country (au- and australian-company-data are both "AU"). Use this for a
   * country COUNT; the prefix list double-counts aliases. Added 2026-10-24.
   */
  company_data_active_iso: string[];
}

export interface PlatformFacts {
  capability_counts: CapabilityCounts;
  solution_count_active: number;
  /** Lowest positive price among active, visible, marketplace-listed paid tools; null if none exist. */
  price_floor_cents: number | null;
  countries: CountryCoverage;
  /** Computed from Railway region; honest about US-East deploy. */
  processing_region: string;
  processing_jurisdiction: string;
  /** Whether this deploy ships logs to the sink in `static.log_sink` (both env vars set). */
  log_sink_shipping: boolean;
  static: typeof STATIC_FACTS;
  /** Wall-clock at compute time; lets clients reason about staleness. */
  as_of: string;
}

/**
 * `<prefix>-company-data`, optionally with a vendor suffix
 * (`us-company-data-cobalt`). The prefix is a country code ("uk", "cz") or an
 * adjective ("swedish", "luxembourgish"); the earlier `{2,12}` bound dropped
 * "luxembourgish" (13 letters), and the `$` anchor dropped suffixed slugs. A
 * country of two words has a hyphen in its prefix ("hong-kong").
 */
const COMPANY_DATA_SLUG_PATTERN = /^([a-z]{2,}(?:-[a-z]+)*)-company-data(?:-[a-z0-9-]+)?$/;

/**
 * Prefix → ISO code for every company-data prefix in use. Two-letter prefixes
 * not listed here are taken as ISO codes as written ("cz" → "CZ"), except
 * "uk", which is "GB". A new adjective prefix must be added here; the test
 * "every company-data manifest prefix maps to a country" fails until it is.
 */
export const COMPANY_DATA_PREFIX_ISO: Record<string, string> = {
  australian: "AU", austrian: "AT", belgian: "BE", brazilian: "BR", bulgarian: "BG",
  canadian: "CA", croatian: "HR", cypriot: "CY", danish: "DK", dutch: "NL",
  estonian: "EE", finnish: "FI", french: "FR", german: "DE", greek: "GR",
  "hong-kong": "HK", hungarian: "HU", indian: "IN", irish: "IE", italian: "IT", japanese: "JP", latvian: "LV",
  lithuanian: "LT", luxembourgish: "LU", maltese: "MT", mexican: "MX", norwegian: "NO", polish: "PL",
  portuguese: "PT", romanian: "RO", singapore: "SG", slovak: "SK", slovenian: "SI",
  spanish: "ES", swedish: "SE", swiss: "CH", uk: "GB",
};

/** Two-letter prefixes that are not countries. */
const NOT_A_COUNTRY = new Set(["eu"]);

/** ISO code for a company-data slug prefix, or null when the prefix is not a known country. */
export function prefixToIso(prefix: string): string | null {
  if (prefix in COMPANY_DATA_PREFIX_ISO) return COMPANY_DATA_PREFIX_ISO[prefix];
  return /^[a-z]{2}$/.test(prefix) && !NOT_A_COUNTRY.has(prefix) ? prefix.toUpperCase() : null;
}

export async function computePlatformFacts(): Promise<PlatformFacts> {
  const db = getDb();

  // Single round-trip: counts + slugs + lifecycle in one batch.
  // If the DB is slow this is the only DB hit per cache window, so the
  // cost is bounded by the cache TTL chosen at the route layer.
  const result = await db.execute(sql`
    SELECT
      COUNT(*) FILTER (WHERE lifecycle_state = 'active' AND visible = true)::int AS active_visible,
      COUNT(*) FILTER (WHERE lifecycle_state = 'active')::int AS active_total,
      COUNT(*) FILTER (WHERE lifecycle_state != 'deactivated')::int AS catalogued,
      MIN(price_cents) FILTER (WHERE lifecycle_state = 'active' AND visible = true AND is_free_tier = false AND marketplace_eligible = true AND price_cents > 0)::int AS price_floor_cents,
      ARRAY_AGG(slug) FILTER (WHERE lifecycle_state = 'active' AND visible = true AND slug LIKE '%-company-data%') AS active_country_slugs,
      ARRAY_AGG(slug) FILTER (WHERE slug LIKE '%-company-data%') AS all_country_slugs
    FROM capabilities
  `);

  const rows = (Array.isArray(result) ? result : (result as { rows?: unknown[] })?.rows ?? []) as Array<{
    price_floor_cents: number | null;
    active_visible: number;
    active_total: number;
    catalogued: number;
    active_country_slugs: string[] | null;
    all_country_slugs: string[] | null;
  }>;
  const row = rows[0];

  const solCountResult = await db.execute(sql`
    SELECT COUNT(*)::int AS n FROM solutions WHERE is_active = true
  `);
  const solRows = (Array.isArray(solCountResult) ? solCountResult : (solCountResult as { rows?: unknown[] })?.rows ?? []) as Array<{ n: number }>;
  const solCount = solRows[0]?.n ?? 0;

  const activeCountries = extractCountryCodes(row?.active_country_slugs ?? []);
  const allCountries = extractCountryCodes(row?.all_country_slugs ?? []);

  return {
    capability_counts: {
      active_visible: row?.active_visible ?? 0,
      active_total: row?.active_total ?? 0,
      catalogued: row?.catalogued ?? 0,
      free_tier_slugs: await getFreeTierSlugs(db),
    },
    solution_count_active: solCount,
    price_floor_cents: row?.price_floor_cents ?? null,
    countries: {
      company_data_active: activeCountries,
      company_data_ever: allCountries,
      company_data_active_iso: countriesToIso(activeCountries),
    },
    processing_region: getProcessingLocation(),
    processing_jurisdiction: getStraleJurisdiction(),
    log_sink_shipping: resolveSinkConfig().state === "enabled",
    static: STATIC_FACTS,
    as_of: new Date().toISOString(),
  };
}

// Exported for tests. Pulls the prefix out of "{prefix}-company-data[-vendor]".
// Prose prefixes survive as written ("swedish-company-data" returns
// "swedish"); countriesToIso maps them to one ISO code per country.
export function extractCountryCodes(slugs: string[]): string[] {
  const out = new Set<string>();
  for (const s of slugs) {
    const m = s.match(COMPANY_DATA_SLUG_PATTERN);
    if (m) out.add(m[1]);
  }
  return [...out].sort();
}

/** One ISO code per country for a list of prefixes; unknown prefixes are left out. */
export function countriesToIso(prefixes: string[]): string[] {
  const out = new Set<string>();
  for (const p of prefixes) {
    const iso = prefixToIso(p);
    if (iso) out.add(iso);
    // A live registry with no mapping would silently drop out of every public
    // country count; say so where operators look.
    else logWarn("platform-facts-unmapped-country-prefix", `company-data prefix "${p}" has no ISO mapping in COMPANY_DATA_PREFIX_ISO`, { prefix: p });
  }
  return [...out].sort();
}
