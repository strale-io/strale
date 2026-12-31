import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ─── 2026-08-18: browserless-capability-list staleness fix ─────────────────
//
// credential-health.ts's browserless entry used to be a hand-maintained
// 52-slug array that had drifted stale (migrated-off slugs still listed,
// some slugs with no executor at all). It now derives `capabilities` from
// dependency-manifest.ts's curated `browserless.capabilities` list via the
// shared getCuratedProviderCapabilities() accessor — the same source
// upstream-health-gate.ts's getBrowserlessDependentSlugs() already reads.
// Full staleness history and the bidirectional drift enforcement (does the
// curated list match what executors actually import?) live in
// browserless-dependency-drift.test.ts. These tests pin only credential-
// health.ts's own wiring: (a) the derivation is real, not coincidental —
// changing the curated list changes what gets skipped; (b) the false-skip
// failure mode this fix closes (migrated-off / nonexistent slugs treated as
// credential-gated) stays closed.

const mockGetCuratedProviderCapabilities = vi.fn();
vi.mock("./dependency-manifest.js", () => ({
  getCuratedProviderCapabilities: (provider: string) => provider === "browserless"
    ? mockGetCuratedProviderCapabilities(provider) : [],
}));

import {
  getUnconfiguredCapabilities,
  getCredentialStatus,
  getMissingCredential,
  isCredentialConfigured,
} from "./credential-health.js";

/** Everything else on CREDENTIAL_REGISTRY besides the "browserless" entry itself. */
const OTHER_PROVIDER_ENV_KEYS = [
  "DILISENSE_API_KEY",
  "SERPER_API_KEY",
  "COMPANIES_HOUSE_API_KEY",
  "ANTHROPIC_API_KEY",
  "SDDA_API_CLIENT_ID",
];

beforeEach(() => {
  mockGetCuratedProviderCapabilities.mockReset().mockReturnValue([]);
  vi.stubEnv("BROWSERLESS_URL", "");
  for (const key of OTHER_PROVIDER_ENV_KEYS) vi.stubEnv(key, "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * Configure every non-browserless provider's credential so
 * getUnconfiguredCapabilities() only reflects the (mocked) browserless
 * entry — isolates these tests from the unrelated dilisense/serper/
 * companies_house/anthropic/sdda entries in CREDENTIAL_REGISTRY, which are
 * out of scope for this fix. Notably: latvian-company-data is ALSO gated by
 * the "sdda" entry (independent of browserless) — leaving SDDA_API_CLIENT_ID
 * unset would flag it unconfigured for a reason unrelated to what this file
 * is testing.
 */
function configureAllNonBrowserlessCredentials(): void {
  for (const key of OTHER_PROVIDER_ENV_KEYS) vi.stubEnv(key, "test");
}

describe("credential-health's browserless entry — unified with dependency-manifest.ts", () => {
  it("getUnconfiguredCapabilities() reflects exactly the (mocked) curated browserless list when BROWSERLESS_URL is missing", () => {
    mockGetCuratedProviderCapabilities.mockReturnValue(["web-extract", "screenshot-url", "company-enrich"]);

    const unconfigured = getUnconfiguredCapabilities();

    expect(unconfigured.has("web-extract")).toBe(true);
    expect(unconfigured.has("screenshot-url")).toBe(true);
    expect(unconfigured.has("company-enrich")).toBe(true);
  });

  it("getUnconfiguredCapabilities() skips nothing browserless-related when BROWSERLESS_URL is configured", () => {
    mockGetCuratedProviderCapabilities.mockReturnValue(["web-extract", "screenshot-url"]);
    vi.stubEnv("BROWSERLESS_URL", "https://browserless.example.com");

    const unconfigured = getUnconfiguredCapabilities();

    expect(unconfigured.has("web-extract")).toBe(false);
    expect(unconfigured.has("screenshot-url")).toBe(false);
  });

  it("an empty curated list (e.g. Browserless retired) skips nothing", () => {
    configureAllNonBrowserlessCredentials();
    mockGetCuratedProviderCapabilities.mockReturnValue([]);

    const unconfigured = getUnconfiguredCapabilities();

    expect(unconfigured.size).toBe(0);
  });

  it("getCredentialStatus() surfaces the derived list under the browserless provider entry", () => {
    mockGetCuratedProviderCapabilities.mockReturnValue(["web-extract"]);

    const statuses = getCredentialStatus();
    const browserless = statuses.find((s) => s.provider === "browserless");

    expect(browserless).toBeDefined();
    expect(browserless?.capabilities).toEqual(["web-extract"]);
    expect(browserless?.isConfigured).toBe(false); // BROWSERLESS_URL stubbed empty in beforeEach
  });

  it("getMissingCredential() reports 'browserless' only for curated slugs, not migrated-off ones", () => {
    mockGetCuratedProviderCapabilities.mockReturnValue(["web-extract"]);

    expect(getMissingCredential("web-extract")).toEqual({
      provider: "browserless",
      envVar: "BROWSERLESS_URL",
    });
    expect(getMissingCredential("irish-company-data")).toBeNull();
  });

  it("isCredentialConfigured('browserless') is unaffected by the capabilities-list derivation (still keys off BROWSERLESS_URL alone)", () => {
    mockGetCuratedProviderCapabilities.mockReturnValue(["web-extract"]);
    expect(isCredentialConfigured("browserless")).toBe(false);

    vi.stubEnv("BROWSERLESS_URL", "https://browserless.example.com");
    expect(isCredentialConfigured("browserless")).toBe(true);
  });
});

describe("credential-health — other providers untouched by the browserless unification", () => {
  it("dilisense-gated capabilities are still skipped by their own static list when DILISENSE_API_KEY is missing", () => {
    mockGetCuratedProviderCapabilities.mockReturnValue([]); // no curated browserless slugs in this test
    const unconfigured = getUnconfiguredCapabilities();
    expect(unconfigured.has("sanctions-check")).toBe(true);
    expect(unconfigured.has("pep-check")).toBe(true);
  });
});
