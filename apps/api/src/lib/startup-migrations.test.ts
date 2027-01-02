/**
 * Regression tests for runStartupMigrations() — the replacement for the
 * dead apps/api/scripts/apply-migrations.ts. Per DEC-20260504-A
 * audit-followup test coverage protocol. Two coverage targets:
 *
 * 1. **Idempotency (behaviour).** Per the user's recovery directive:
 *    "running it twice produces no second-iteration changes." Each
 *    block uses IF NOT EXISTS for DDL or a WHERE filter for DML, so a
 *    second invocation against the post-migration state must:
 *      - skip the body of the conditional (block 0028, 0029)
 *      - or update zero rows (block 0062)
 *    Block 0060 (marketplace_eligible) issues two ADD COLUMN IF NOT
 *    EXISTS unconditionally; on re-run those execute but are no-ops at
 *    the database level. We assert that the SQL emits the IF NOT EXISTS
 *    marker (the shape contract).
 *
 * 2. **Failure-aborts-boot.** If any block throws, runStartupMigrations
 *    must propagate the error rather than catch-and-continue. Index.ts
 *    relies on that to fail-stop the process before the API starts
 *    listening. Caught-and-swallowed migration errors were the
 *    failure mode the previous setup actually had — apply-migrations.ts
 *    was structured fine; it just was never invoked at all. The new
 *    structure has to never fail SILENTLY.
 *
 * The tests use a stub MigrationExecutor that records every issued
 * query and returns canned results. No prod DB connection.
 */

import { describe, expect, it, vi } from "vitest";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { dbErrorMessage } from "./db-error.js";

// Mock the DB layer so the orchestrator-level test below can inject a
// stub executor via getDb(). Per-block tests pass their stub directly
// into the per-block function and don't touch getDb, so they're not
// affected by this mock.
const mockGetDb = vi.fn();
// vi.mock is hoisted above module init, so the handler the db mock returns
// has to be hoisted with it.
const { noticeHandler } = vi.hoisted(() => ({ noticeHandler: vi.fn() }));
vi.mock("../db/pg-notice.js", () => ({ handlePgNotice: noticeHandler }));
vi.mock("../db/index.js", () => ({
  getDb: () => ({ ...mockGetDb(), $client: { options: { connection: { statement_timeout: 30_000 } } } }),
  closeDbPool: () => Promise.resolve(),
}));

// Every options object the runner builds a client with, so a test can prove
// the notice handler is actually wired. On 2026-10-30 it was added to
// getDb()'s pool only, which emits almost no notices — the DDL burst comes
// from these two runner-owned clients, so the boot log did not get quieter.
const { clientOptions } = vi.hoisted(() => ({
  clientOptions: [] as Array<Record<string, unknown>>,
}));

// The runner uses a dedicated lock session; per-block tests stay DB-free.
vi.mock("postgres", () => ({ default: (_url: string, options: { connection: { statement_timeout: number } }) => (
  clientOptions.push(options as unknown as Record<string, unknown>), {
  options: { parsers: {}, serializers: {} },
  reserve: async () => ({
    unsafe: async (text: string) => {
      if (options.connection.statement_timeout === 5_000) return [{ acquired: true }];
      if (text.startsWith("SELECT set_config") || text === "RESET lock_timeout") return [];
      return mockGetDb.mock.results.at(-1)!.value.execute(sql.raw(text));
    },
    release() {},
  }),
  end: async () => {},
}) }));

import {
  BLOCKS,
  runMigration0029_actualCostCents,
  runMigration0030_complianceColumns,
  runMigration0031_testResultsCompositeIdx,
  runMigration0060_marketplaceEligible,
  runMigration0062_paidVendorCosts,
  runMigration0063_invoiceExtractCostReclassify,
  runMigration0064_alwaysLlmHaikuCosts,
  runMigration0065_pr86LeakyCapsCleanup,
  runMigration0067_costClassTaxonomy,
  runMigration0068_seedDeDkSkCostClass,
  runMigration0069_reconcileEligibilityFromCostClass,
  runMigration0070_capabilityBudgetCounters,
  runMigration0071_bulkClassifyFreeUnlimited,
  runMigration0072_classifyFreeQuotaHighConfidence,
  runMigration0073_classifyFreeUnlimitedMediumConfidence,
  runMigration0074_classifyAnthropicPaidPrepaid,
  runMigration0075_classifyFreeQuotaLowConfidence,
  runMigration0076_classifyNonAnthropicPaidPrepaid,
  runMigration0077_classifyFreeQuotaOverrides,
  runMigration0078_transactionsCapabilityIdCreatedAtIdx,
  runMigration0082_reclassifyThrottledFreeUnlimited,
  runMigration0087_unhideRedactedRows,
  runMigration0093_fixtureRecaptureFailures,
  runMigration0102_accountLifecycleTables,
  runMigration0066_ensureEligibilityColumnAndReconcile,
  runMigration0094_clearChurnInvalidatedBaselines,
  runMigration0100_relistUrlToMarkdown,
  runMigration0112_promoteFreeApiEight,
  runMigration0101_capabilityInvocations,
  runMigration0114_releaseCorrectedDependencyHealthFixtures,
  runMigration0115_resyncCanadianCompanyDataDependencyHealth,
  runMigration0116_resyncSpanishCompanyDataDependencyHealth,
  runMigration0117_clearStandingCatalogueAlerts,
  runMigration0118_clearDanishFalseBreakerSuccess,
  runMigration0119_resyncGermanCompanyDataDependencyHealth,
  runMigration0120_declareFearGreedAttribution,
  runMigration0121_phase0CatalogueRepairs,
  runMigration0122_correctSanctionsSourceCopy,
  runMigration0123_catalogueCopy,
  runMigration0124_publicDescriptions,
  DQ36_OLD_SANCTIONS_DESCRIPTION,
  DQ36_NEW_SANCTIONS_DESCRIPTION,
  DQ36_OLD_SANCTIONS_DATA_SOURCE,
  DQ36_NEW_SANCTIONS_DATA_SOURCE,
  DQ46_NEW_SANCTIONS_DATA_SOURCE,
  DQ46_OLD_SANCTIONS_DATA_SOURCE,
  PHASE0_DK_BUNDLE_SLUGS,
  PHASE0_X402_BUNDLE_SLUGS,
  PHASE0_NARROWED_DESCRIPTIONS,
  KYB_COMPLETE_SE_OLD_LONG_DESCRIPTION,
  KYB_COMPLETE_SE_NEW_LONG_DESCRIPTION,
  runStartupMigrations,
  type MigrationExecutor,
} from "./startup-migrations.js";
import { BLOCK_0064_SLUGS } from "../startup-migrations/data/llm-capability-costs.js";
import {
  CATALOGUE_COPY_0123_CAPABILITIES,
  CATALOGUE_COPY_0123_SOLUTIONS,
} from "../startup-migrations/data/catalogue-copy-0123.js";

import { PUBLIC_DESCRIPTIONS_0124, UNLISTED_DESCRIPTIONS_0124 } from "../startup-migrations/data/public-descriptions-0124.js";

const latestDescriptions = new Map([...PUBLIC_DESCRIPTIONS_0124, ...UNLISTED_DESCRIPTIONS_0124].map((r) => [r.slug, r.description]));
// Tools delisted after blocks 0123/0124 froze their copy. Their manifests gain
// the "Currently unavailable. " prefix that public-descriptions.test.ts
// requires of every DEACTIVATED slug; the frozen block data does not change.
const DELISTED_AFTER_0124 = new Set(["price-compare", "eu-trademark-search", "gdpr-fine-lookup", "us-sec-filings-extended", "stock-quote", "ticker-lookup", "protocol-tvl-lookup", "protocol-fees-lookup", "stablecoin-flow-check", "shipping-cost-estimate", "hacker-news-search"]);
// Descriptions narrowed in a manifest after blocks 0123/0124 froze their copy.
// The boot text sync publishes the manifest (not a compliance tool), and
// neither block's guard matches the new text, so nothing writes it back.
const NARROWED_AFTER_0124 = new Map([
  // PR #1276: business-day-check answers only for calendars checked against an official list; the two list tools say whether theirs was.
  ["business-day-check", "Check whether a date is a business day, for countries whose calendar was checked against an official list. Returns the next and previous business day."],
  ["holiday-calendar", "List public holidays for a supported country and year: dates, names, types, regions, and whether the list was checked against an official one."],
  ["public-holiday-lookup", "Look up public holidays for a supported country and year, with the next upcoming one, and whether the list was checked against an official one."],
  // PR #1017: backlink-check dropped its Common Crawl leg; "web archives" went with it.
  ["backlink-check", "Find possible backlinks to a domain from Google search results. Returns linking pages and available link details."],
  // 2026-12-24: meta-extract also returns hreflang alternates and says which JSON-LD blocks do not parse.
  ["meta-extract", "Read a page's metadata: title, Open Graph and Twitter tags, canonical, robots, feeds, hreflang alternates, and JSON-LD with parse errors."],
  // 2026-12-24: country-trade-data dropped its trading partners, whose figures had no source.
  ["country-trade-data", "Get a country's total exports and imports of goods and services from the World Bank, plus rough 2023 estimates of its main traded goods."],
  // 2026-12-24: three texts narrowed to what the tools do.
  ["marketplace-fee-calculate", "Work out US seller fees on Amazon, eBay, Etsy and Shopify. Returns total fees, net revenue and the breakdown."],
  ["website-carbon-estimate", "Estimate the CO2 of loading a page's HTML document (images and scripts not counted), with an A+ to F rating and a yearly figure."],
  ["email-reputation-score", "Score an email address from 0 to 100, where higher is safer, from mail server setup, disposable domains, the provider and the form of the address."],
  // 2026-12-24: credit-score-band gives a percentile for FICO only.
  ["credit-score-band", "Map a supplied credit score to a risk band using supported scoring systems. Returns the band, next band and interpretation, plus a percentile for FICO."],
  // 2026-12-24: shipping-track says that it recognises the carrier and does not track the parcel.
  ["shipping-track", "Recognise possible carriers from a tracking number's format and return their tracking links. Does not track the parcel. Covers UPS, FedEx, USPS, DHL and more."],
  // PR #1205: polish-company-data never searched by company name; the claim went.
  ["polish-company-data", "Look up a Polish company in KRS, the National Court Register, by its 10-digit KRS number. Returns name, legal form, address and registration date."],
  // 2026-12-21: sec-edgar-filings gained company_name and since_date (the SEC EDGAR rebuild of us-sec-filings-extended).
  ["sec-edgar-filings", "List a US listed company's SEC filings by ticker, CIK or company name, filtered by form type and date, with accession numbers, document links and SIC code."],
  // 2026-12-24: date-parse no longer takes the current year for a date without one, so the example 'March 4th' went.
  ["date-parse", "Turn ambiguous dates such as '3/4/25', '4. mars 2025' or '2025-W14' into ISO 8601, and flag the ambiguous ones."],
  // 2026-12-23: us-company-data-cobalt relisted; the description now says an unclear name match is charged.
  ["us-company-data-cobalt", "Look up a US company in one state's Secretary of State records by ID or name. A no-match or ambiguous answer is a completed search and is charged."],
  // 2027-01-01: weather-lookup also gives an hourly forecast.
  ["weather-lookup", "Get the weather now, an hourly forecast for up to 48 hours and a 7-day daily forecast for a city or coordinates, worldwide, from MET Norway."],
  // 2027-01-01: iban-to-bank never returns a branch; the claim went, and its coverage (major EU banks) is in the text.
  ["iban-to-bank", "Identify the bank behind an IBAN: bank name, BIC/SWIFT code and country, for major EU banks."],
  // 2026-12-23: page-speed-test runs Lighthouse itself instead of asking Google PageSpeed.
  ["page-speed-test", "Test a page's loading speed with Lighthouse on a simulated phone or desktop. Returns the performance score, lab metrics and what to fix first."],
  // 2026-12-23: email-deliverability-check dropped Spamhaus and Barracuda (source terms); only SpamCop is asked.
  ["email-deliverability-check", "Score a domain's email deliverability from 0 to 100 from its SPF, DKIM, DMARC, mail servers and one public blocklist (SpamCop)."],
  // 2026-12-24: whois-lookup asks RDAP first and returns no registrant details from it.
  // 2027-01-02: and both domain tools name the five endings they no longer cover (DEC-20270102-H).
  ["whois-lookup", "Look up a domain's WHOIS record: registrar, creation and expiry dates, name servers, status and the raw record. Not for .uk, .us, .no, .fr, .br or .biz domains."],
  ["domain-age-check", "Find when a domain was registered: creation date, age in days, registrar and expiry. Very new ones can signal fraud. Not for .uk, .us, .no, .fr, .br or .biz."],
  // 2027-01-01: url-to-text can give the main content, as text or Markdown.
  ["url-to-text", "Read a web page or PDF as text, or a page's main content as clean text or Markdown. Fast: no browser, so text added by JavaScript is not seen."],
  // 2027-01-01: google-search filters by site and time, and says how many results it gives.
  ["google-search", "Search the web with Google: up to 20 results with title, link, snippet and date, plus related questions. Filter by country, language, site or time."],
  // 2026-12-23: country-economic-indicators names the figures as people search for them; "US CPI" and "US unemployment rate" did not find it.
  ["country-economic-indicators", "Get a country's GDP, growth, CPI inflation, unemployment rate and population from the World Bank, for judging a counterparty's jurisdiction."],
]);

const pinnedManifestDescription = (slug: string, description: string) =>
  NARROWED_AFTER_0124.get(slug) ??
  (DELISTED_AFTER_0124.has(slug) ? `Currently unavailable. ${description}` : description);
const dialect = new PgDialect();

/** Capture SQL chunks issued through the stub. Returns canned values
 *  in order; falls back to the default for queries past the canned set. */
function makeStub(canned: { default?: unknown; queue?: unknown[] }) {
  const queue = [...(canned.queue ?? [])];
  const captured: SQL[] = [];
  const exec: MigrationExecutor & { captured: SQL[]; renderedSql: string[] } = {
    captured,
    renderedSql: [] as string[],
    async execute(query: SQL) {
      captured.push(query);
      try {
        exec.renderedSql.push(dialect.sqlToQuery(query).sql);
      } catch {
        exec.renderedSql.push("<unrendered>");
      }
      if (queue.length > 0) return queue.shift();
      return canned.default ?? { count: 0 };
    },
  };
  return exec;
}

// Block 0028 (sqs_daily_snapshot) tests retired with the SQS engine
// (DEC-20260503-B). The table was dropped by block 0132.

describe("startup-migrations — block 0029 (actual_cost_cents)", () => {
  it("first run: adds column when information_schema reports absence", async () => {
    const stub = makeStub({ queue: [[{ cnt: "0" }]] });
    const result = await runMigration0029_actualCostCents(stub);
    expect(result.outcome).toMatch(/added column/i);
    expect(stub.captured).toHaveLength(2); // check + ALTER TABLE
    expect(stub.renderedSql.some((s) => /alter table.*add column/i.test(s))).toBe(true);
  });

  it("second run: skips when column already exists", async () => {
    const stub = makeStub({ queue: [[{ cnt: "1" }]] });
    const result = await runMigration0029_actualCostCents(stub);
    expect(result.outcome).toMatch(/skipped/i);
    expect(stub.captured).toHaveLength(1); // only the check ran
    expect(stub.renderedSql.some((s) => /alter table/i.test(s))).toBe(false);
  });
});

describe("startup-migrations — block 0093 (fixture_recapture_failures)", () => {
  // Companion to the Browserless harness-burn mitigation's HIGH-2b fix
  // (recordFixtureRecaptureFailure in test-runner.ts). MEDIUM (Codex
  // closing-pass round 2, 2026-08-18): rewritten from check-then-ALTER
  // (a TOCTOU race between two overlapping boots — see the block's own
  // comment) to a single `ADD COLUMN IF NOT EXISTS` statement, the pattern
  // every other column-adding block since 0060 uses. A single atomic DDL
  // statement has no read-then-write gap for a second boot to race into,
  // so there's no "first run vs second run" branch to test — every
  // invocation issues the identical idempotent statement and Postgres
  // itself no-ops it when the column is already there.
  it("issues a single ADD COLUMN IF NOT EXISTS statement", async () => {
    const stub = makeStub({});
    const result = await runMigration0093_fixtureRecaptureFailures(stub);
    expect(result.outcome).toMatch(/column ensured/i);
    expect(stub.captured).toHaveLength(1); // one statement, no preceding check
    expect(stub.renderedSql[0].toLowerCase()).toMatch(
      /alter table[\s\S]*add column if not exists[\s\S]*fixture_recapture_failures/,
    );
  });

  it("a second invocation issues the identical statement — no app-level branching to race", async () => {
    const stub = makeStub({});
    await runMigration0093_fixtureRecaptureFailures(stub);
    const firstSql = stub.renderedSql[0];

    const stub2 = makeStub({});
    await runMigration0093_fixtureRecaptureFailures(stub2);
    const secondSql = stub2.renderedSql[0];

    expect(secondSql).toBe(firstSql);
    expect(stub2.captured).toHaveLength(1);
  });

  it("never reads information_schema before the ALTER — the exact shape that created the two-boot race", async () => {
    const stub = makeStub({});
    await runMigration0093_fixtureRecaptureFailures(stub);
    expect(stub.renderedSql.some((s) => /information_schema/i.test(s))).toBe(false);
  });
});

describe("startup-migrations — block 0060 (marketplace_eligible)", () => {
  it("emits two ADD COLUMN IF NOT EXISTS — independently idempotent", async () => {
    const stub = makeStub({});
    const result = await runMigration0060_marketplaceEligible(stub);
    expect(result.outcome).toMatch(/marketplace_eligible/i);
    expect(stub.captured).toHaveLength(2);
    // Both ADD COLUMN IF NOT EXISTS — re-run is a Postgres-level no-op.
    for (const rendered of stub.renderedSql) {
      expect(rendered.toLowerCase()).toMatch(/add column if not exists/);
    }
    // First column is the boolean default-true; second is the nullable text.
    expect(stub.renderedSql[0]).toMatch(/marketplace_eligible.*boolean.*default true.*not null/i);
    expect(stub.renderedSql[1]).toMatch(/marketplace_eligible_reason.*text/i);
  });
});

describe("startup-migrations — block 0062 (paid-vendor costs)", () => {
  it("first run: updates rows; post-condition check passes; reports counts", async () => {
    // Queue: dili UPDATE returns 16; rng UPDATE returns 6; post-check returns 0.
    const stub = makeStub({
      queue: [{ count: 16 }, { count: 6 }, [{ remaining_zero: 0 }]],
    });
    const result = await runMigration0062_paidVendorCosts(stub);
    expect(result.rows_affected).toBe(22);
    expect(result.outcome).toContain("Dilisense+eSortcode=16");
    expect(result.outcome).toContain("risk-narrative-generate=6");
    expect(stub.captured).toHaveLength(3);
    // Both UPDATEs filter on external_cost_cents = 0 (idempotency).
    const updateSqls = stub.renderedSql.slice(0, 2);
    for (const s of updateSqls) {
      expect(s.toLowerCase()).toContain("external_cost_cents = 0");
      expect(s.toLowerCase()).toMatch(/test_mode = 'live'/);
    }
  });

  it("second run: idempotent — both UPDATEs return 0 rows; outcome reports already-classified", async () => {
    const stub = makeStub({
      queue: [{ count: 0 }, { count: 0 }, [{ remaining_zero: 0 }]],
    });
    const result = await runMigration0062_paidVendorCosts(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to update.*already classified/i);
    // SQL still issued — but matched zero rows on re-run, the WHERE filter
    // doing the idempotency work.
    expect(stub.captured).toHaveLength(3);
  });

  it("post-condition violation throws (would fail boot)", async () => {
    // Imagine a new paid-vendor suite landed at cost=0 between deploys.
    // The UPDATEs do their work, but the post-check finds a leftover.
    // The block must throw rather than silently log.
    const stub = makeStub({
      queue: [{ count: 0 }, { count: 0 }, [{ remaining_zero: 1 }]],
    });
    await expect(runMigration0062_paidVendorCosts(stub)).rejects.toThrow(
      /post-condition failed.*1 paid-vendor suites/i,
    );
  });
});

describe("startup-migrations — block 0030 (compliance columns)", () => {
  it("first run: adds 3 columns + index when integrity_hash is absent", async () => {
    const stub = makeStub({ queue: [[{ cnt: "0" }]] });
    const result = await runMigration0030_complianceColumns(stub);
    expect(result.outcome).toMatch(/added/i);
    // 1 information_schema check + 3 ALTER TABLE + 1 CREATE INDEX = 5 queries.
    expect(stub.captured).toHaveLength(5);
    expect(stub.renderedSql.some((s) => /alter table.*integrity_hash/i.test(s))).toBe(true);
    expect(stub.renderedSql.some((s) => /alter table.*previous_hash/i.test(s))).toBe(true);
    expect(stub.renderedSql.some((s) => /alter table.*legal_hold.*not null/i.test(s))).toBe(true);
    expect(stub.renderedSql.some((s) => /create index if not exists.*integrity_hash/i.test(s))).toBe(true);
  });

  it("second run: skips when integrity_hash column already exists", async () => {
    const stub = makeStub({ queue: [[{ cnt: "1" }]] });
    const result = await runMigration0030_complianceColumns(stub);
    expect(result.outcome).toMatch(/skipped/i);
    expect(stub.captured).toHaveLength(1); // only the check ran
    expect(stub.renderedSql.some((s) => /alter table/i.test(s))).toBe(false);
  });
});

describe("startup-migrations — block 0031 (test_results composite index)", () => {
  it("emits CREATE INDEX IF NOT EXISTS unconditionally — Postgres-level idempotent", async () => {
    const stub = makeStub({});
    const result = await runMigration0031_testResultsCompositeIdx(stub);
    expect(result.outcome).toMatch(/composite index/i);
    expect(stub.captured).toHaveLength(1);
    expect(stub.renderedSql[0].toLowerCase()).toMatch(/create index if not exists/);
    expect(stub.renderedSql[0].toLowerCase()).toMatch(/test_results_suite_executed_idx/);
  });
});

describe("startup-migrations — block 0063 (invoice-extract cost reclassify)", () => {
  it("first run: updates 4 rows when invoice-extract suites are at 0; post-check passes", async () => {
    // Queue: UPDATE returns 4 (the 4 paid-burning suites flipped from 0 → 1);
    // post-check returns 0 (none remaining at 0).
    const stub = makeStub({
      queue: [{ count: 4 }, [{ remaining_zero: 0 }]],
    });
    const result = await runMigration0063_invoiceExtractCostReclassify(stub);
    expect(result.rows_affected).toBe(4);
    expect(result.outcome).toContain("invoice-extract suites reclassified: 4");
    expect(stub.captured).toHaveLength(2);

    // The UPDATE shape — single capability_slug, exactly the 4 paid test_types,
    // active+live filter, and the = 0 idempotency filter.
    const updateSql = stub.renderedSql[0].toLowerCase();
    expect(updateSql).toContain("update test_suites");
    expect(updateSql).toContain("set external_cost_cents = 1");
    expect(updateSql).toContain("capability_slug = 'invoice-extract'");
    expect(updateSql).toContain("active = true");
    expect(updateSql).toMatch(/test_mode = 'live'/);
    expect(updateSql).toContain("'known_answer'");
    expect(updateSql).toContain("'edge_case'");
    expect(updateSql).toContain("'negative'");
    expect(updateSql).toContain("'known_bad'");
    // Negative assertion: the two probe types must NOT be in the list —
    // they legitimately stay at 0 (auth-less probe pattern, no paid call).
    expect(updateSql).not.toContain("'dependency_health'");
    expect(updateSql).not.toContain("'schema_check'");
    // Idempotency filter:
    expect(updateSql).toContain("external_cost_cents = 0");
  });

  it("second run: idempotent — UPDATE returns 0 rows; outcome reports already-classified", async () => {
    const stub = makeStub({
      queue: [{ count: 0 }, [{ remaining_zero: 0 }]],
    });
    const result = await runMigration0063_invoiceExtractCostReclassify(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to update.*already classified/i);
    expect(stub.captured).toHaveLength(2);
  });

  it("post-condition violation throws (would fail boot)", async () => {
    // Imagine a new invoice-extract suite landed at cost=0 between deploys.
    // The UPDATE captures 4, but the post-check finds a leftover.
    const stub = makeStub({
      queue: [{ count: 4 }, [{ remaining_zero: 1 }]],
    });
    await expect(runMigration0063_invoiceExtractCostReclassify(stub)).rejects.toThrow(
      /post-condition failed.*1 invoice-extract suites/i,
    );
  });
});

describe("startup-migrations — block 0064 (always-LLM Haiku costs)", () => {
  it("first run: updates rows when always-LLM Haiku suites are at 0; post-check passes", async () => {
    // Queue: UPDATE returns N (the suites flipped from 0 → 1);
    // post-check returns 0 (none remaining at 0).
    const stub = makeStub({
      queue: [{ count: 219 }, [{ remaining_zero: 0 }]],
    });
    const result = await runMigration0064_alwaysLlmHaikuCosts(stub);
    expect(result.rows_affected).toBe(219);
    expect(result.outcome).toMatch(/always-LLM Haiku suites reclassified across \d+ capabilities: 219/);
    expect(stub.captured).toHaveLength(2);

    // The UPDATE shape — IN-list of BLOCK_0064_SLUGS, exactly the 4 paid
    // test_types, active+live filter, and the = 0 idempotency filter.
    const updateSql = stub.renderedSql[0].toLowerCase();
    expect(updateSql).toContain("update test_suites");
    expect(updateSql).toContain("set external_cost_cents = 1");
    expect(updateSql).toContain("active = true");
    expect(updateSql).toMatch(/test_mode = 'live'/);
    expect(updateSql).toContain("'known_answer'");
    expect(updateSql).toContain("'edge_case'");
    expect(updateSql).toContain("'negative'");
    expect(updateSql).toContain("'known_bad'");
    // Negative assertion: the two probe types must NOT be in the list —
    // they legitimately stay at 0 (auth-less probe pattern, no paid call).
    expect(updateSql).not.toContain("'dependency_health'");
    expect(updateSql).not.toContain("'schema_check'");
    // Idempotency filter:
    expect(updateSql).toContain("external_cost_cents = 0");
    // Earlier-block slugs are NOT in the IN-list (avoid stomping on
    // 0062's 3¢ risk-narrative-generate, or duplicating 0063's invoice-extract).
    expect(updateSql).not.toContain("'risk-narrative-generate'");
    expect(updateSql).not.toContain("'invoice-extract'");
  });

  it("second run: idempotent — UPDATE returns 0 rows; outcome reports already-classified", async () => {
    const stub = makeStub({
      queue: [{ count: 0 }, [{ remaining_zero: 0 }]],
    });
    const result = await runMigration0064_alwaysLlmHaikuCosts(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to update.*already classified/i);
    expect(stub.captured).toHaveLength(2);
  });

  it("post-condition violation throws (would fail boot)", async () => {
    // Imagine a new always-LLM Haiku suite landed at cost=0 between
    // deploys. The UPDATE captures some, but the post-check finds a
    // leftover.
    const stub = makeStub({
      queue: [{ count: 219 }, [{ remaining_zero: 1 }]],
    });
    await expect(runMigration0064_alwaysLlmHaikuCosts(stub)).rejects.toThrow(
      /post-condition failed.*1 always-LLM Haiku suites/i,
    );
  });

  it("UPDATE binds every slug in BLOCK_0064_SLUGS as a parameter (no string concat)", async () => {
    // Build-time parameterisation check: the rendered SQL should
    // contain N placeholders ($1 etc.) at least equal to the number
    // of slugs in BLOCK_0064_SLUGS, not the slug strings inline.
    // (sql.join + sql`${s}` pushes each as a bind parameter.)
    const stub = makeStub({
      queue: [{ count: 0 }, [{ remaining_zero: 0 }]],
    });
    await runMigration0064_alwaysLlmHaikuCosts(stub);
    const updateSql = stub.renderedSql[0];
    // Count placeholders in the UPDATE-line — at least one per slug
    // (the UPDATE has the IN-list; the post-check has its own).
    const placeholderCount = (updateSql.match(/\$\d+/g) ?? []).length;
    expect(placeholderCount).toBeGreaterThanOrEqual(BLOCK_0064_SLUGS.length);
  });
});

describe("startup-migrations — block 0065 (PR #86 leaky-cap cleanup)", () => {
  it("first run: bumps website-to-company cost AND fixes us-company-data fixture", async () => {
    // Queue: cost-bump UPDATE returns 4 (4 live non-probe suites);
    //        fixture-fix UPDATE returns 4 (4 AAPL rows replaced);
    //        cost post-check returns 0;
    //        fixture post-check returns 0.
    const stub = makeStub({
      queue: [
        { count: 4 },
        { count: 4 },
        [{ remaining_zero: 0 }],
        [{ remaining_aapl: 0 }],
      ],
    });
    const result = await runMigration0065_pr86LeakyCapsCleanup(stub);
    expect(result.rows_affected).toBe(8);
    expect(result.outcome).toContain("website-to-company cost-bumped=4");
    expect(result.outcome).toContain("us-company-data fixture-fixed=4");
    expect(stub.captured).toHaveLength(4);

    // Cost-bump UPDATE shape
    const costSql = stub.renderedSql[0].toLowerCase();
    expect(costSql).toContain("update test_suites");
    expect(costSql).toContain("set external_cost_cents = 1");
    expect(costSql).toMatch(/test_mode = 'live'/);
    expect(costSql).toContain("external_cost_cents = 0");
    expect(costSql).not.toContain("'dependency_health'");
    expect(costSql).not.toContain("'schema_check'");

    // Fixture-fix UPDATE shape
    const fixSql = stub.renderedSql[1].toLowerCase();
    expect(fixSql).toContain("update test_suites");
    expect(fixSql).toContain("jsonb_set");
    expect(fixSql).toContain("'{company}'");
    expect(fixSql).toContain("'\"320193\"'");
    expect(fixSql).toContain("'us-company-data'");
    expect(fixSql).toContain("'aapl'"); // idempotency filter (lowercased by toLowerCase)
  });

  it("second run: idempotent — both UPDATEs return 0 rows; outcome reports already-fixed", async () => {
    const stub = makeStub({
      queue: [
        { count: 0 },
        { count: 0 },
        [{ remaining_zero: 0 }],
        [{ remaining_aapl: 0 }],
      ],
    });
    const result = await runMigration0065_pr86LeakyCapsCleanup(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to update.*already classified.*fixed/i);
    expect(stub.captured).toHaveLength(4);
  });

  it("post-condition violation (cost) throws (would fail boot)", async () => {
    // Cost UPDATE captured some, fixture UPDATE captured 0, post-check
    // (cost) finds a leftover at external_cost_cents = 0.
    const stub = makeStub({
      queue: [
        { count: 4 },
        { count: 0 },
        [{ remaining_zero: 1 }],
        [{ remaining_aapl: 0 }],
      ],
    });
    await expect(runMigration0065_pr86LeakyCapsCleanup(stub)).rejects.toThrow(
      /post-condition failed.*1 website-to-company suites/i,
    );
  });

  it("post-condition violation (fixture) throws (would fail boot)", async () => {
    // Cost UPDATE clean, fixture UPDATE clean, but post-check (fixture)
    // finds a leftover AAPL row.
    const stub = makeStub({
      queue: [
        { count: 4 },
        { count: 4 },
        [{ remaining_zero: 0 }],
        [{ remaining_aapl: 1 }],
      ],
    });
    await expect(runMigration0065_pr86LeakyCapsCleanup(stub)).rejects.toThrow(
      /post-condition failed.*1 us-company-data suites.*'AAPL'/i,
    );
  });
});

describe("startup-migrations — block 0067 (cost_class taxonomy)", () => {
  it("first run: adds 4 columns + 3 CHECK constraints when none exist", async () => {
    // 4 ADD COLUMN, 3 constraint checks (each absent → cnt:"0"), 3 ALTER ADD CONSTRAINT.
    const stub = makeStub({
      queue: [
        undefined, undefined, undefined, undefined, // 4 ADD COLUMN
        [{ cnt: "0" }], undefined, // cost_class chk: absent + ADD
        [{ cnt: "0" }], undefined, // quota_window chk: absent + ADD
        [{ cnt: "0" }], undefined, // quota_reset_dom chk: absent + ADD
      ],
    });
    const result = await runMigration0067_costClassTaxonomy(stub);
    expect(result.outcome).toMatch(/columns.*constraints ensured/i);
    expect(stub.captured).toHaveLength(10); // 4 ADD + 3×(check+ADD)
    // ADD COLUMN statements all use IF NOT EXISTS.
    const addColumns = stub.renderedSql.slice(0, 4);
    for (const sqlStr of addColumns) {
      expect(sqlStr.toLowerCase()).toMatch(/add column if not exists/);
    }
    // CHECK constraint SQL appears.
    expect(stub.renderedSql.some((s) => /cost_class.*in.*free_unlimited.*paid_subscription/i.test(s))).toBe(true);
    expect(stub.renderedSql.some((s) => /quota_window.*in.*daily.*monthly.*none/i.test(s))).toBe(true);
    expect(stub.renderedSql.some((s) => /quota_reset_dom.*>= 1.*<= 31/i.test(s))).toBe(true);
  });

  it("second run: skips constraint ADDs when pg_constraint reports presence", async () => {
    const stub = makeStub({
      queue: [
        undefined, undefined, undefined, undefined, // 4 ADD COLUMN IF NOT EXISTS — PG no-op
        [{ cnt: "1" }], // cost_class chk: present
        [{ cnt: "1" }], // quota_window chk: present
        [{ cnt: "1" }], // quota_reset_dom chk: present
      ],
    });
    const result = await runMigration0067_costClassTaxonomy(stub);
    expect(result.outcome).toMatch(/columns.*constraints ensured/i);
    // 4 ADD COLUMN + 3 constraint checks (no ADDs) = 7 queries.
    expect(stub.captured).toHaveLength(7);
    // No ALTER TABLE ... ADD CONSTRAINT issued.
    expect(stub.renderedSql.some((s) => /add constraint/i.test(s))).toBe(false);
  });
});

describe("startup-migrations — block 0068 (seed DE/DK/SK cost_class)", () => {
  it("first run: updates 3 rows (DE=1, DK=1, SK=1); reports total affected", async () => {
    const stub = makeStub({
      queue: [{ count: 1 }, { count: 1 }, { count: 1 }],
    });
    const result = await runMigration0068_seedDeDkSkCostClass(stub);
    expect(result.rows_affected).toBe(3);
    expect(result.outcome).toMatch(/seeded.*3 row/i);
    expect(stub.captured).toHaveLength(3);
    // All 3 UPDATEs filter on cost_class IS NULL (idempotency).
    for (const sqlStr of stub.renderedSql) {
      expect(sqlStr.toLowerCase()).toContain("cost_class is null");
    }
    // German row sets quota_reset_dom = 1 (the 1st-of-month reset).
    expect(stub.renderedSql[0]).toMatch(/german-company-data/);
    expect(stub.renderedSql[0]).toMatch(/quota_reset_dom = 1|\$1/i);
    // Danish row sets daily window, no reset_dom needed.
    expect(stub.renderedSql[1]).toMatch(/danish-company-data/);
    expect(stub.renderedSql[1].toLowerCase()).toContain("daily");
    // Slovak row sets free_unlimited, window 'none'.
    expect(stub.renderedSql[2]).toMatch(/slovak-company-data/);
    expect(stub.renderedSql[2].toLowerCase()).toContain("free_unlimited");
  });

  it("second run: idempotent — all UPDATEs return 0 rows after first apply", async () => {
    const stub = makeStub({
      queue: [{ count: 0 }, { count: 0 }, { count: 0 }],
    });
    const result = await runMigration0068_seedDeDkSkCostClass(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to update.*already classified/i);
    // SQL still issued — WHERE filter does the idempotency work.
    expect(stub.captured).toHaveLength(3);
  });

  it("missing-rows path: zero rows hit when caps don't exist in DB", async () => {
    // Same observable shape as already-classified: zero affected, no-op outcome.
    const stub = makeStub({
      queue: [{ count: 0 }, { count: 0 }, { count: 0 }],
    });
    const result = await runMigration0068_seedDeDkSkCostClass(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to update/i);
  });
});

describe("startup-migrations — block 0069 (reconcile eligibility from cost_class)", () => {
  it("first run: reconciles, post-check passes, reports row count", async () => {
    // Queue: UPDATE returns 12; post-check returns 0 mismatched.
    const stub = makeStub({
      queue: [{ count: 12 }, [{ mismatched: 0 }]],
    });
    const result = await runMigration0069_reconcileEligibilityFromCostClass(stub);
    expect(result.rows_affected).toBe(12);
    expect(result.outcome).toMatch(/reconciled 12 row/i);
    expect(stub.captured).toHaveLength(2);
    // UPDATE references cost_class IN (...) derivation.
    expect(stub.renderedSql[0].toLowerCase()).toContain("free_unlimited");
    expect(stub.renderedSql[0].toLowerCase()).toContain("free_quota");
    expect(stub.renderedSql[0].toLowerCase()).toContain("paid_with_free_tier");
    expect(stub.renderedSql[0].toLowerCase()).toContain("is distinct from");
  });

  it("second run: idempotent — UPDATE returns 0; post-check still passes", async () => {
    const stub = makeStub({
      queue: [{ count: 0 }, [{ mismatched: 0 }]],
    });
    const result = await runMigration0069_reconcileEligibilityFromCostClass(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to reconcile.*already aligned/i);
  });

  it("post-condition violation throws (would fail boot)", async () => {
    // Imagine a manifest landed mid-deploy with a contradictory state.
    // Block must throw rather than silently leave the scheduler reading
    // stale eligibility — same shape as block 0062's post-condition.
    const stub = makeStub({
      queue: [{ count: 0 }, [{ mismatched: 1 }]],
    });
    await expect(
      runMigration0069_reconcileEligibilityFromCostClass(stub),
    ).rejects.toThrow(/0069.*post-condition failed.*1 rows still mismatched/i);
  });
});

describe("startup-migrations — block 0070 (capability_budget_counters)", () => {
  it("first run: creates table + index + CHECK constraint", async () => {
    const stub = makeStub({
      queue: [
        undefined, // CREATE TABLE
        undefined, // CREATE INDEX
        [{ cnt: "0" }], // CHECK absent
        undefined, // ALTER ADD CONSTRAINT
      ],
    });
    const result = await runMigration0070_capabilityBudgetCounters(stub);
    expect(result.outcome).toMatch(/table.*index.*check.*ensured/i);
    expect(stub.captured).toHaveLength(4);
    expect(stub.renderedSql.some((s) => /create table if not exists capability_budget_counters/i.test(s))).toBe(true);
    expect(stub.renderedSql.some((s) => /primary key.*capability_slug.*window_start.*window_kind/i.test(s))).toBe(true);
    expect(stub.renderedSql.some((s) => /create index if not exists capability_budget_counters_window_idx/i.test(s))).toBe(true);
    expect(stub.renderedSql.some((s) => /window_kind in.*daily.*monthly/i.test(s))).toBe(true);
  });

  it("second run: skips CHECK ADD when pg_constraint reports presence", async () => {
    const stub = makeStub({
      queue: [
        undefined,    // CREATE TABLE IF NOT EXISTS — PG no-op
        undefined,    // CREATE INDEX IF NOT EXISTS — PG no-op
        [{ cnt: "1" }], // CHECK present
      ],
    });
    const result = await runMigration0070_capabilityBudgetCounters(stub);
    expect(result.outcome).toMatch(/ensured/i);
    expect(stub.captured).toHaveLength(3); // no ADD CONSTRAINT issued
    expect(stub.renderedSql.some((s) => /add constraint/i.test(s))).toBe(false);
  });
});

describe("startup-migrations — block 0071 (bulk-classify free_unlimited)", () => {
  it("first run: UPDATEs the eligible slug subset; reports rows_affected", async () => {
    // Queue: single UPDATE returns count=180 (everything matched).
    const stub = makeStub({ queue: [{ count: 180 }] });
    const result = await runMigration0071_bulkClassifyFreeUnlimited(stub);
    expect(result.rows_affected).toBe(180);
    expect(result.outcome).toMatch(/bulk-classified 180 cap/i);
    expect(stub.captured).toHaveLength(1);

    const sqlText = stub.renderedSql[0].toLowerCase();
    expect(sqlText).toContain("update capabilities");
    expect(sqlText).toContain("cost_class = 'free_unlimited'");
    expect(sqlText).toContain("quota_window = 'none'");
    expect(sqlText).toContain("quota_cap = null");
    // Idempotency clause: only NULL rows update.
    expect(sqlText).toContain("cost_class is null");
    // Slug list is inline-bound — sample 3 known slugs to verify the
    // PHASE_B1_FREE_UNLIMITED_SLUGS list was actually serialized.
    expect(sqlText).toContain("'iban-validate'");
    expect(sqlText).toContain("'dns-lookup'");
    expect(sqlText).toContain("'json-repair'");
  });

  it("second run: idempotent — count=0; outcome reports already-classified", async () => {
    const stub = makeStub({ queue: [{ count: 0 }] });
    const result = await runMigration0071_bulkClassifyFreeUnlimited(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to classify.*already have cost_class/i);
  });

  it("does not touch already-classified rows (idempotency by AND cost_class IS NULL)", async () => {
    // Whatever the count returns, the SQL itself must filter on
    // cost_class IS NULL. Without that clause, re-running the block
    // would overwrite paid_prepaid / paid_subscription rows added by
    // Phase B.2+ batches. This test pins the safety filter shape.
    const stub = makeStub({ queue: [{ count: 0 }] });
    await runMigration0071_bulkClassifyFreeUnlimited(stub);
    const sqlText = stub.renderedSql[0].toLowerCase();
    expect(sqlText).toMatch(/where[\s\S]*and\s+cost_class\s+is\s+null/);
  });
});

describe("startup-migrations — phase-b1-free-unlimited-slugs list", () => {
  it("list size is within the 170-200 audit-bounded range", async () => {
    // Loose bounds: the audit-reported high-confidence free_unlimited
    // count was 180 on 2026-05-12. A future audit refresh might add or
    // remove a few caps; the test stays green within reason but flags
    // a wholesale loss (e.g., empty list or 300+ caps surprise).
    const { PHASE_B1_FREE_UNLIMITED_SLUGS } = await import("../startup-migrations/data/phase-b1-free-unlimited-slugs.js");
    expect(PHASE_B1_FREE_UNLIMITED_SLUGS.length).toBeGreaterThan(150);
    expect(PHASE_B1_FREE_UNLIMITED_SLUGS.length).toBeLessThan(220);
  });

  it("list is alphabetically sorted (audit-trail discipline)", async () => {
    const { PHASE_B1_FREE_UNLIMITED_SLUGS } = await import("../startup-migrations/data/phase-b1-free-unlimited-slugs.js");
    const sorted = [...PHASE_B1_FREE_UNLIMITED_SLUGS].sort();
    expect(PHASE_B1_FREE_UNLIMITED_SLUGS).toEqual(sorted);
  });

  it("list has no duplicates", async () => {
    const { PHASE_B1_FREE_UNLIMITED_SLUGS } = await import("../startup-migrations/data/phase-b1-free-unlimited-slugs.js");
    const unique = new Set(PHASE_B1_FREE_UNLIMITED_SLUGS);
    expect(unique.size).toBe(PHASE_B1_FREE_UNLIMITED_SLUGS.length);
  });
});

describe("startup-migrations — block 0072 (classify free_quota high-confidence)", () => {
  it("first run: UPDATEs the 8 free_quota slugs with per-cap quota params", async () => {
    const stub = makeStub({ queue: [{ count: 8 }] });
    const result = await runMigration0072_classifyFreeQuotaHighConfidence(stub);
    expect(result.rows_affected).toBe(8);
    expect(result.outcome).toMatch(/classified 8 cap/i);
    expect(stub.captured).toHaveLength(1);

    const sqlText = stub.renderedSql[0].toLowerCase();
    expect(sqlText).toContain("update capabilities");
    expect(sqlText).toContain("cost_class = 'free_quota'");
    // Per-cap params: VALUES clause must include each (slug, window, cap, reset_dom) tuple.
    expect(sqlText).toContain("'au-company-data'");
    expect(sqlText).toContain("'beneficial-ownership-lookup'");
    expect(sqlText).toContain("'flight-status'");
    expect(sqlText).toContain("'job-board-search'");
    // Daily caps with reset_dom=NULL.
    expect(sqlText).toMatch(/'au-company-data',\s*'daily',\s*1000,\s*null/);
    // Monthly caps with reset_dom=1.
    expect(sqlText).toMatch(/'flight-status',\s*'monthly',\s*100,\s*1/);
    expect(sqlText).toMatch(/'job-board-search',\s*'monthly',\s*1000,\s*1/);
    // Idempotency clause.
    expect(sqlText).toContain("c.cost_class is null");
  });

  it("second run: idempotent — count=0; outcome reports already-classified", async () => {
    const stub = makeStub({ queue: [{ count: 0 }] });
    const result = await runMigration0072_classifyFreeQuotaHighConfidence(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to classify.*already have cost_class/i);
  });

  it("does not touch already-classified rows (cost_class IS NULL safety filter)", async () => {
    // Pins the safety clause so a future refactor that drops it would
    // silently overwrite paid_prepaid / free_quota classifications from
    // Phase B.3+ batches. Block 0072 must only fill blanks.
    const stub = makeStub({ queue: [{ count: 0 }] });
    await runMigration0072_classifyFreeQuotaHighConfidence(stub);
    const sqlText = stub.renderedSql[0].toLowerCase();
    expect(sqlText).toMatch(/where[\s\S]*c\.cost_class\s+is\s+null/);
  });
});

describe("startup-migrations — block 0073 (classify free_unlimited medium-conf)", () => {
  it("first run: UPDATEs the 5 medium-conf scraping slugs", async () => {
    const stub = makeStub({ queue: [{ count: 5 }] });
    const result = await runMigration0073_classifyFreeUnlimitedMediumConfidence(stub);
    expect(result.rows_affected).toBe(5);
    expect(result.outcome).toMatch(/classified 5 cap/i);

    const sqlText = stub.renderedSql[0].toLowerCase();
    expect(sqlText).toContain("cost_class = 'free_unlimited'");
    expect(sqlText).toContain("quota_window = 'none'");
    expect(sqlText).toContain("quota_cap = null");
    // All 5 scraping caps in the IN-list.
    expect(sqlText).toContain("'canadian-company-data'");
    expect(sqlText).toContain("'japanese-company-data'");
    expect(sqlText).toContain("'polish-company-data'");
    expect(sqlText).toContain("'seo-audit'");
    expect(sqlText).toContain("'tech-stack-detect'");
    // Idempotency clause.
    expect(sqlText).toContain("cost_class is null");
  });

  it("second run: idempotent — count=0; outcome reports already-classified", async () => {
    const stub = makeStub({ queue: [{ count: 0 }] });
    const result = await runMigration0073_classifyFreeUnlimitedMediumConfidence(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to classify/i);
  });
});

describe("startup-migrations — phase-b2 slug lists (audit-trail invariants)", () => {
  it("PHASE_B2_FREE_QUOTA_HIGH_CONF has 8 entries", async () => {
    const { PHASE_B2_FREE_QUOTA_HIGH_CONF } = await import("./startup-migrations.js");
    expect(PHASE_B2_FREE_QUOTA_HIGH_CONF.length).toBe(8);
  });

  it("PHASE_B2_FREE_QUOTA_HIGH_CONF entries have valid quota shapes", async () => {
    const { PHASE_B2_FREE_QUOTA_HIGH_CONF } = await import("./startup-migrations.js");
    for (const cap of PHASE_B2_FREE_QUOTA_HIGH_CONF) {
      expect(cap.slug).toMatch(/^[a-z][a-z0-9-]+$/);
      expect(["daily", "monthly"]).toContain(cap.quotaWindow);
      expect(cap.quotaCap).toBeGreaterThan(0);
      // reset_dom NULL only valid for daily windows.
      if (cap.quotaWindow === "monthly") {
        expect(cap.quotaResetDom).toBeGreaterThanOrEqual(1);
        expect(cap.quotaResetDom).toBeLessThanOrEqual(31);
      } else {
        expect(cap.quotaResetDom).toBeNull();
      }
    }
  });

  it("PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF has 5 entries (audit-pinned count)", async () => {
    const { PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF } = await import("./startup-migrations.js");
    expect(PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF.length).toBe(5);
  });

  it("PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF has no duplicates", async () => {
    const { PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF } = await import("./startup-migrations.js");
    const unique = new Set(PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF);
    expect(unique.size).toBe(PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF.length);
  });

  it("B.2 slug lists do not overlap with B.1 free_unlimited", async () => {
    const { PHASE_B2_FREE_QUOTA_HIGH_CONF, PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF } = await import("./startup-migrations.js");
    const { PHASE_B1_FREE_UNLIMITED_SLUGS } = await import("../startup-migrations/data/phase-b1-free-unlimited-slugs.js");
    const b1Set = new Set(PHASE_B1_FREE_UNLIMITED_SLUGS);
    for (const cap of PHASE_B2_FREE_QUOTA_HIGH_CONF) {
      expect(b1Set.has(cap.slug), `${cap.slug} appears in BOTH B.1 and B.2 free_quota`).toBe(false);
    }
    for (const slug of PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF) {
      expect(b1Set.has(slug), `${slug} appears in BOTH B.1 and B.2 free_unlimited`).toBe(false);
    }
  });
});

describe("startup-migrations — block 0074 (classify ANTHROPIC paid_prepaid)", () => {
  it("first run: UPDATEs the 83 ANTHROPIC slugs to paid_prepaid", async () => {
    const stub = makeStub({ queue: [{ count: 83 }] });
    const result = await runMigration0074_classifyAnthropicPaidPrepaid(stub);
    expect(result.rows_affected).toBe(83);
    expect(result.outcome).toMatch(/classified 83 cap/i);

    const sqlText = stub.renderedSql[0].toLowerCase();
    expect(sqlText).toContain("update capabilities");
    expect(sqlText).toContain("cost_class = 'paid_prepaid'");
    expect(sqlText).toContain("quota_window = 'none'");
    expect(sqlText).toContain("quota_cap = null");
    // Sample slugs from the audit-derived list — assert presence to
    // confirm the slug-list module was actually serialized into the SQL.
    expect(sqlText).toContain("'agent-trace-analyze'");
    expect(sqlText).toContain("'classify-text'");
    expect(sqlText).toContain("'invoice-extract'");
    expect(sqlText).toContain("'pii-redact'");
    expect(sqlText).toContain("'translate'");
    // Idempotency clause.
    expect(sqlText).toContain("cost_class is null");
  });

  it("second run: idempotent — count=0; outcome reports already-classified", async () => {
    const stub = makeStub({ queue: [{ count: 0 }] });
    const result = await runMigration0074_classifyAnthropicPaidPrepaid(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to classify.*already have cost_class/i);
  });

  it("does not overwrite already-classified rows (safety filter pin)", async () => {
    // A future refactor that drops `AND cost_class IS NULL` would
    // silently overwrite free_* / paid_subscription classifications
    // from Phase B.1/B.2/B.4+ batches. Pin the safety filter shape.
    const stub = makeStub({ queue: [{ count: 0 }] });
    await runMigration0074_classifyAnthropicPaidPrepaid(stub);
    const sqlText = stub.renderedSql[0].toLowerCase();
    expect(sqlText).toMatch(/where[\s\S]*and\s+cost_class\s+is\s+null/);
  });
});

describe("startup-migrations — phase-b3 ANTHROPIC slug list (audit invariants)", () => {
  it("list size is within the audit-bounded range", async () => {
    // Loose bounds: the audit found 83 caps reading ANTHROPIC_API_KEY
    // at high confidence on 2026-05-12. Anthropic-dominance in the
    // LLM-backed fleet means this number is naturally ~80; a future
    // audit refresh might add or remove a few. Bounds match the chat-
    // approved 50-100 range from Phase B.3 prompt.
    const { PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS } = await import("../startup-migrations/data/phase-b3-anthropic-paid-prepaid-slugs.js");
    expect(PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS.length).toBeGreaterThan(50);
    expect(PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS.length).toBeLessThan(100);
  });

  it("list is alphabetically sorted (audit-trail discipline)", async () => {
    const { PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS } = await import("../startup-migrations/data/phase-b3-anthropic-paid-prepaid-slugs.js");
    const sorted = [...PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS].sort();
    expect(PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS).toEqual(sorted);
  });

  it("list has no duplicates", async () => {
    const { PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS } = await import("../startup-migrations/data/phase-b3-anthropic-paid-prepaid-slugs.js");
    const unique = new Set(PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS);
    expect(unique.size).toBe(PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS.length);
  });

  it("does not overlap with B.1 free_unlimited or B.2 free_quota/free_unlimited", async () => {
    const { PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS } = await import("../startup-migrations/data/phase-b3-anthropic-paid-prepaid-slugs.js");
    const { PHASE_B1_FREE_UNLIMITED_SLUGS } = await import("../startup-migrations/data/phase-b1-free-unlimited-slugs.js");
    const { PHASE_B2_FREE_QUOTA_HIGH_CONF, PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF } = await import("./startup-migrations.js");

    const b1 = new Set(PHASE_B1_FREE_UNLIMITED_SLUGS);
    const b2a = new Set(PHASE_B2_FREE_QUOTA_HIGH_CONF.map((c: { slug: string }) => c.slug));
    const b2b = new Set(PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF);

    for (const slug of PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS) {
      expect(b1.has(slug), `${slug} also in B.1 free_unlimited`).toBe(false);
      expect(b2a.has(slug), `${slug} also in B.2 free_quota`).toBe(false);
      expect(b2b.has(slug), `${slug} also in B.2 free_unlimited`).toBe(false);
    }
  });
});

describe("startup-migrations — block 0075 (classify free_quota low-confidence)", () => {
  it("first run: issues 8 per-cap UPDATEs with chat-supplied quota_cap values", async () => {
    // Block 0075 runs 8 atomic UPDATEs (one per cap), each returning count=1.
    const stub = makeStub({
      queue: Array(8).fill({ count: 1 }),
    });
    const result = await runMigration0075_classifyFreeQuotaLowConfidence(stub);
    expect(result.rows_affected).toBe(8);
    expect(result.outcome).toMatch(/classified 8 cap/i);
    expect(stub.captured).toHaveLength(8);

    // Each UPDATE has the same shape: cost_class='free_quota', daily, per-cap cap.
    const allSql = stub.renderedSql.join("\n").toLowerCase();
    expect(allSql).toContain("cost_class = 'free_quota'");
    expect(allSql).toContain("quota_window = 'daily'");
    expect(allSql).toContain("quota_reset_dom = null");
    // Idempotency clause on every UPDATE.
    expect(stub.renderedSql.every((s) => /cost_class\s+is\s+null/i.test(s))).toBe(true);
    // Per-cap quota_cap values surface in the rendered SQL (drizzle binds
    // them; the rendered string includes $1-style placeholders, but the
    // slug also surfaces as $2).
    expect(stub.renderedSql.every((s) => /quota_cap\s*=\s*\$\d+/i.test(s))).toBe(true);
  });

  it("second run: all 8 UPDATEs return 0 rows; outcome reports already-classified", async () => {
    const stub = makeStub({ queue: Array(8).fill({ count: 0 }) });
    const result = await runMigration0075_classifyFreeQuotaLowConfidence(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to classify.*already have cost_class/i);
    // SQL still issued (8 statements) — WHERE filter does the idempotency.
    expect(stub.captured).toHaveLength(8);
  });

  it("safety filter pin — every UPDATE includes AND cost_class IS NULL", async () => {
    const stub = makeStub({ queue: Array(8).fill({ count: 0 }) });
    await runMigration0075_classifyFreeQuotaLowConfidence(stub);
    for (const sqlText of stub.renderedSql) {
      expect(sqlText.toLowerCase()).toMatch(/and\s+cost_class\s+is\s+null/);
    }
  });
});

describe("startup-migrations — phase-b4 low-conf free_quota cap list (invariants)", () => {
  it("has exactly 8 entries (audit-pinned count)", async () => {
    const { PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS } = await import("./startup-migrations.js");
    expect(PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS.length).toBe(8);
  });

  it("every entry has valid shape (slug + quota_cap > 0)", async () => {
    const { PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS } = await import("./startup-migrations.js");
    for (const cap of PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS) {
      expect(cap.slug).toMatch(/^[a-z][a-z0-9-]+$/);
      expect(cap.quotaCap).toBeGreaterThan(0);
    }
  });

  it("contains the 8 chat-supplied slugs", async () => {
    const { PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS } = await import("./startup-migrations.js");
    const slugs = PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS.map((c: { slug: string }) => c.slug).sort();
    expect(slugs).toEqual([
      "belgian-company-data",
      "croatian-company-data",
      "github-repo-compare",
      "github-user-profile",
      "greek-company-data",
      "page-speed-test",
      "swedish-company-data",
      "us-court-search",
    ]);
  });

  it("pins per-cap quota_cap values (chat-supplied authoritative table)", async () => {
    const { PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS } = await import("./startup-migrations.js");
    const byslug = Object.fromEntries(
      PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS.map((c: { slug: string; quotaCap: number }) => [c.slug, c.quotaCap]),
    );
    // Pin the chat-researched quota caps so a future refactor that
    // re-loads "audit defaults" can't silently regress these values.
    expect(byslug["belgian-company-data"]).toBe(2500);
    expect(byslug["croatian-company-data"]).toBe(500);
    expect(byslug["github-repo-compare"]).toBe(1000);
    expect(byslug["github-user-profile"]).toBe(1000);
    expect(byslug["greek-company-data"]).toBe(500);
    expect(byslug["page-speed-test"]).toBe(25000);
    expect(byslug["swedish-company-data"]).toBe(1000);
    expect(byslug["us-court-search"]).toBe(5000);
  });

  it("does not overlap with B.1 / B.2 / B.3 slug lists", async () => {
    const { PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS, PHASE_B2_FREE_QUOTA_HIGH_CONF, PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF } = await import("./startup-migrations.js");
    const { PHASE_B1_FREE_UNLIMITED_SLUGS } = await import("../startup-migrations/data/phase-b1-free-unlimited-slugs.js");
    const { PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS } = await import("../startup-migrations/data/phase-b3-anthropic-paid-prepaid-slugs.js");

    const b1 = new Set(PHASE_B1_FREE_UNLIMITED_SLUGS);
    const b2a = new Set(PHASE_B2_FREE_QUOTA_HIGH_CONF.map((c: { slug: string }) => c.slug));
    const b2b = new Set(PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF);
    const b3 = new Set(PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS);

    for (const cap of PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS) {
      expect(b1.has(cap.slug), `${cap.slug} also in B.1`).toBe(false);
      expect(b2a.has(cap.slug), `${cap.slug} also in B.2 free_quota`).toBe(false);
      expect(b2b.has(cap.slug), `${cap.slug} also in B.2 free_unlimited`).toBe(false);
      expect(b3.has(cap.slug), `${cap.slug} also in B.3 paid_prepaid`).toBe(false);
    }
  });
});

describe("startup-migrations — block 0076 (classify non-Anthropic paid_prepaid)", () => {
  it("first run: UPDATEs DB-present slugs to paid_prepaid (orphans skipped by cost_class IS NULL+absent-row filter)", async () => {
    // 7 DB-present caps update; 3 orphans return 0 rows (slug doesn't exist).
    // The stub doesn't model the orphan-missing behavior, so we assert
    // the SQL shape covers all 10 + the safety filter is present.
    const stub = makeStub({ queue: [{ count: 7 }] });
    const result = await runMigration0076_classifyNonAnthropicPaidPrepaid(stub);
    expect(result.rows_affected).toBe(7);
    expect(result.outcome).toMatch(/classified 7 cap/i);

    const sqlText = stub.renderedSql[0].toLowerCase();
    expect(sqlText).toContain("cost_class = 'paid_prepaid'");
    expect(sqlText).toContain("quota_window = 'none'");
    expect(sqlText).toContain("quota_cap = null");
    // All 10 slugs (including orphans) in the IN-list.
    expect(sqlText).toContain("'adverse-media-check'");
    expect(sqlText).toContain("'sanctions-check'");
    expect(sqlText).toContain("'google-search'");
    expect(sqlText).toContain("'uk-cop-check'");
    expect(sqlText).toContain("'us-company-data-cobalt'");   // orphan
    expect(sqlText).toContain("'us-ein-match'");              // orphan
    expect(sqlText).toContain("'us-sec-filings-extended'");   // orphan
    // Idempotency clause.
    expect(sqlText).toContain("cost_class is null");
  });

  it("second run: idempotent — count=0; outcome reports already-classified", async () => {
    const stub = makeStub({ queue: [{ count: 0 }] });
    const result = await runMigration0076_classifyNonAnthropicPaidPrepaid(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to classify/i);
  });

  it("safety filter pin — UPDATE includes AND cost_class IS NULL", async () => {
    const stub = makeStub({ queue: [{ count: 0 }] });
    await runMigration0076_classifyNonAnthropicPaidPrepaid(stub);
    const sqlText = stub.renderedSql[0].toLowerCase();
    expect(sqlText).toMatch(/and\s+cost_class\s+is\s+null/);
  });
});

describe("startup-migrations — block 0077 (free_quota overrides — BAG + EP-Online)", () => {
  it("first run: per-cap UPDATEs with chat-supplied quota_cap values", async () => {
    const stub = makeStub({ queue: Array(2).fill({ count: 1 }) });
    const result = await runMigration0077_classifyFreeQuotaOverrides(stub);
    expect(result.rows_affected).toBe(2);
    expect(result.outcome).toMatch(/classified 2 cap/i);
    expect(stub.captured).toHaveLength(2);

    const allSql = stub.renderedSql.join("\n").toLowerCase();
    expect(allSql).toContain("cost_class = 'free_quota'");
    expect(allSql).toContain("quota_window = 'daily'");
    expect(allSql).toContain("quota_reset_dom = null");
    expect(stub.renderedSql.every((s) => /cost_class\s+is\s+null/i.test(s))).toBe(true);
  });

  it("second run: idempotent — both UPDATEs return 0", async () => {
    const stub = makeStub({ queue: Array(2).fill({ count: 0 }) });
    const result = await runMigration0077_classifyFreeQuotaOverrides(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to classify/i);
  });
});

// Per DEC-20260504-A: every cert-audit / new-code-path commit needs at
// least one regression test capturing the structural shape of the fix.
// Block 0079 is a new DDL path with a non-trivial constraint-guard
// branch — these two cases lock down both the create path and the
// "constraint already present" skip path.
describe("startup-migrations — block 0079 (ee_directors)", () => {
  it("first run: creates tables + indexes + singleton CHECK constraint", async () => {
    // The block issues 4 DDL statements (whose return values are
    // discarded), then a pg_constraint SELECT (call #5), then the
    // ALTER TABLE ADD CONSTRAINT (call #6). `makeStub.queue` shifts
    // per-call positionally, so we pad with 4 nulls before the SELECT
    // response — only call #5 reads the result.
    const stub = makeStub({ queue: [null, null, null, null, [{ cnt: "0" }]] });
    const { runMigration0079_eeDirectors } = await import("./startup-migrations.js");
    const result = await runMigration0079_eeDirectors(stub);
    expect(result.outcome).toMatch(/ee_directors.*ensured/i);
    expect(stub.captured).toHaveLength(6);
    const allSql = stub.renderedSql.join("\n").toLowerCase();
    expect(allSql).toContain("create table if not exists ee_directors");
    expect(allSql).toContain("create index if not exists ee_directors_entity_idx");
    expect(allSql).toContain("create index if not exists ee_directors_last_synced_idx");
    expect(allSql).toContain("create table if not exists ee_directors_sync");
    expect(allSql).toContain("add constraint ee_directors_sync_singleton_chk");
    expect(allSql).toContain("check (id = 1)");
    // Idempotency markers must be on every DDL — IF NOT EXISTS on creates,
    // pg_constraint lookup before the ALTER TABLE.
    expect(stub.renderedSql.filter((s) => /create table if not exists/i.test(s))).toHaveLength(2);
    expect(stub.renderedSql.filter((s) => /create index if not exists/i.test(s))).toHaveLength(2);
  });

  it("second run: skips the ALTER TABLE when CHECK constraint already exists", async () => {
    // pg_constraint SELECT returns cnt="1" → constraint present → ALTER is
    // not executed. CREATE TABLE / CREATE INDEX statements still run
    // because they're IF NOT EXISTS no-ops.
    const stub = makeStub({ queue: [null, null, null, null, [{ cnt: "1" }]] });
    const { runMigration0079_eeDirectors } = await import("./startup-migrations.js");
    await runMigration0079_eeDirectors(stub);
    // Five statements only — no ALTER TABLE ADD CONSTRAINT on this path.
    expect(stub.captured).toHaveLength(5);
    expect(stub.renderedSql.some((s) => /alter table.*add constraint/i.test(s))).toBe(false);
  });
});

// Block 0080 mirrors the Block 0079 shape: 4 DDL statements followed by a
// pg_constraint SELECT, then a conditional ALTER TABLE. Two cases lock down
// the create path and the constraint-already-present skip path.
describe("startup-migrations — block 0080 (cy_directors)", () => {
  it("first run: creates tables + indexes + singleton CHECK constraint", async () => {
    const stub = makeStub({ queue: [null, null, null, null, [{ cnt: "0" }]] });
    const { runMigration0080_cyDirectors } = await import("./startup-migrations.js");
    const result = await runMigration0080_cyDirectors(stub);
    expect(result.outcome).toMatch(/cy_directors.*ensured/i);
    expect(stub.captured).toHaveLength(6);
    const allSql = stub.renderedSql.join("\n").toLowerCase();
    expect(allSql).toContain("create table if not exists cy_directors");
    expect(allSql).toContain("create index if not exists cy_directors_entity_idx");
    expect(allSql).toContain("create index if not exists cy_directors_last_synced_idx");
    expect(allSql).toContain("create table if not exists cy_directors_sync");
    expect(allSql).toContain("add constraint cy_directors_sync_singleton_chk");
    expect(allSql).toContain("check (id = 1)");
    // Composite PK shape pinned — DRCOR has no stable per-row identifier
    // upstream, so the PK is the natural unique tuple.
    expect(allSql).toContain(
      "primary key (entity_reg_code, person_or_organisation_name, official_position)",
    );
    expect(stub.renderedSql.filter((s) => /create table if not exists/i.test(s))).toHaveLength(2);
    expect(stub.renderedSql.filter((s) => /create index if not exists/i.test(s))).toHaveLength(2);
  });

  it("second run: skips the ALTER TABLE when CHECK constraint already exists", async () => {
    const stub = makeStub({ queue: [null, null, null, null, [{ cnt: "1" }]] });
    const { runMigration0080_cyDirectors } = await import("./startup-migrations.js");
    await runMigration0080_cyDirectors(stub);
    expect(stub.captured).toHaveLength(5);
    expect(stub.renderedSql.some((s) => /alter table.*add constraint/i.test(s))).toBe(false);
  });
});

describe("startup-migrations — phase-b5 slug lists (invariants)", () => {
  it("PHASE_B5_NON_ANTHROPIC_PAID_PREPAID_SLUGS has the expected 10 entries", async () => {
    const { PHASE_B5_NON_ANTHROPIC_PAID_PREPAID_SLUGS } = await import("./startup-migrations.js");
    expect(PHASE_B5_NON_ANTHROPIC_PAID_PREPAID_SLUGS.length).toBeGreaterThanOrEqual(7);
    expect(PHASE_B5_NON_ANTHROPIC_PAID_PREPAID_SLUGS.length).toBeLessThanOrEqual(10);
    // Pin the chat-supplied slug set for regression resistance.
    const sorted = [...PHASE_B5_NON_ANTHROPIC_PAID_PREPAID_SLUGS].sort();
    expect(sorted).toEqual([
      "adverse-media-check",
      "backlink-check",
      "google-search",
      "pep-check",
      "sanctions-check",
      "serp-analyze",
      "uk-cop-check",
      "us-company-data-cobalt",
      "us-ein-match",
      "us-sec-filings-extended",
    ]);
  });

  it("PHASE_B5_FREE_QUOTA_OVERRIDE_CAPS has exactly 2 entries with pinned values", async () => {
    const { PHASE_B5_FREE_QUOTA_OVERRIDE_CAPS } = await import("./startup-migrations.js");
    expect(PHASE_B5_FREE_QUOTA_OVERRIDE_CAPS.length).toBe(2);
    const byslug = Object.fromEntries(
      PHASE_B5_FREE_QUOTA_OVERRIDE_CAPS.map((c: { slug: string; quotaCap: number }) => [c.slug, c.quotaCap]),
    );
    expect(byslug["nl-bag-address"]).toBe(50000);
    expect(byslug["nl-energy-label"]).toBe(1000);
  });

  it("B.5 slug lists do not overlap with B.1 / B.2 / B.3 / B.4", async () => {
    const { PHASE_B5_NON_ANTHROPIC_PAID_PREPAID_SLUGS, PHASE_B5_FREE_QUOTA_OVERRIDE_CAPS,
            PHASE_B2_FREE_QUOTA_HIGH_CONF, PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF,
            PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS } = await import("./startup-migrations.js");
    const { PHASE_B1_FREE_UNLIMITED_SLUGS } = await import("../startup-migrations/data/phase-b1-free-unlimited-slugs.js");
    const { PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS } = await import("../startup-migrations/data/phase-b3-anthropic-paid-prepaid-slugs.js");

    const b1 = new Set(PHASE_B1_FREE_UNLIMITED_SLUGS);
    const b2a = new Set(PHASE_B2_FREE_QUOTA_HIGH_CONF.map((c: { slug: string }) => c.slug));
    const b2b = new Set(PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF);
    const b3 = new Set(PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS);
    const b4 = new Set(PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS.map((c: { slug: string }) => c.slug));

    const allB5 = [
      ...PHASE_B5_NON_ANTHROPIC_PAID_PREPAID_SLUGS,
      ...PHASE_B5_FREE_QUOTA_OVERRIDE_CAPS.map((c: { slug: string }) => c.slug),
    ];
    for (const slug of allB5) {
      expect(b1.has(slug), `${slug} also in B.1`).toBe(false);
      expect(b2a.has(slug), `${slug} also in B.2 free_quota`).toBe(false);
      expect(b2b.has(slug), `${slug} also in B.2 free_unlimited`).toBe(false);
      expect(b3.has(slug), `${slug} also in B.3`).toBe(false);
      expect(b4.has(slug), `${slug} also in B.4`).toBe(false);
    }
  });
});

describe("startup-migrations — block 0087 (un-hide content-redacted rows)", () => {
  it("clears deleted_at only for this sweep's own signature", async () => {
    // Narrow by construction: a user-requested erasure and the 1095-day hard
    // purge both legitimately set deleted_at and must survive untouched.
    const stub = makeStub({ default: { count: 2004 } });
    const result = await runMigration0087_unhideRedactedRows(stub);
    const [unhide] = stub.renderedSql;
    expect(unhide).toMatch(/set "?deleted_at"? = null/i);
    expect(unhide).toMatch(/redacted_at is not null/i);
    expect(unhide).toMatch(/pii_retention_purge|content_retention_purge/);
    expect(unhide).not.toMatch(/user_request/);
    expect(result.rows_affected).toBeGreaterThan(0);
  });

  it("un-hides without un-redacting — no payload column is written", async () => {
    const stub = makeStub({ default: { count: 0 } });
    await runMigration0087_unhideRedactedRows(stub);
    for (const s of stub.renderedSql) {
      for (const col of ["input", "output", "audit_trail", "provenance"]) {
        expect(s, `payload column ${col} must not be written`).not.toMatch(
          new RegExp(`"?${col}"?\s*=`, "i"),
        );
      }
    }
  });

  it("is a no-op on re-run once the repair has landed", async () => {
    const stub = makeStub({ default: { count: 0 } });
    const result = await runMigration0087_unhideRedactedRows(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no change/);
  });
});

/**
 * A stub for block 0102 that answers the ledger probe by matching the SQL,
 * not by counting statements.
 *
 * The positional `makeStub` queue meant every test in this describe carried a
 * row of seven `undefined`s whose only job was to reach the eighth call. Adding
 * one statement to the block silently shifted the ledger result onto a CREATE
 * INDEX and the "already applied" test started failing for a reason that had
 * nothing to do with what it asserts. Matching on the query removes the
 * coupling between a test's fixture and the block's statement count.
 */
function makeBlock0102Stub(priorRun: Array<{ block: string }> = []) {
  const captured: SQL[] = [];
  const renderedSql: string[] = [];
  const exec: MigrationExecutor & { captured: SQL[]; renderedSql: string[] } = {
    captured,
    renderedSql,
    async execute(query: SQL) {
      captured.push(query);
      let rendered = "<unrendered>";
      try {
        rendered = dialect.sqlToQuery(query).sql;
      } catch {
        /* keep the placeholder */
      }
      renderedSql.push(rendered);
      if (/SELECT block FROM startup_migration_ledger/i.test(rendered)) {
        return priorRun;
      }
      return { count: 0 };
    },
  };
  return exec;
}

describe("startup-migrations — block 0102 (account lifecycle tables)", () => {
  it("creates both tables and their indexes idempotently", async () => {
    const stub = makeBlock0102Stub();
    const result = await runMigration0102_accountLifecycleTables(stub);

    const ddl = stub.renderedSql.join(" ").toLowerCase();
    expect(ddl).toMatch(/create table if not exists "trial_grants"/);
    expect(ddl).toMatch(/create unique index if not exists "trial_grants_email_hash_unique"/);
    expect(ddl).toMatch(/create table if not exists "api_key_recovery_tokens"/);
    expect(ddl).toMatch(
      /create unique index if not exists "api_key_recovery_tokens_token_hash_unique"/,
    );
    expect(result.outcome).toMatch(/tables and indexes ensured/i);
  });

  it("the backfill cannot duplicate an entitlement", async () => {
    // The UNIQUE index is the rule this block installs, so a backfill that
    // could violate it would abort boot rather than silently skipping.
    const stub = makeBlock0102Stub();
    await runMigration0102_accountLifecycleTables(stub);
    const insert = stub.renderedSql.find((s) => /insert into "trial_grants"/i.test(s));
    expect(insert).toBeDefined();
    expect(insert!.toLowerCase()).toMatch(/on conflict \(email_hash\) do nothing/);
  });

  it("pins the SQL hash expression that has to agree with hashEmail", async () => {
    // The two halves of one rule live in different languages. If they diverge,
    // every backfilled row is keyed on a hash the application will never
    // produce, and the entitlement silently stops applying to exactly the
    // accounts it was created to cover.
    //
    // This asserts the SQL TEXT and nothing more — it would pass unchanged if
    // hashEmail() were switched to SHA-512 tomorrow. The agreement itself is
    // proved where it can be: routes/account-lifecycle.integration.test.ts
    // ("the migration backfills entitlements…") runs this block against a real
    // Postgres and looks the row up BY hashEmail(), and
    // lib/trial-eligibility.test.ts pins hashEmail to plain SHA-256 of the
    // normalised address. Named for what it does, so the next reader does not
    // count it as coverage twice.
    const stub = makeBlock0102Stub();
    await runMigration0102_accountLifecycleTables(stub);
    const insert = stub.renderedSql.find((s) => /insert into "trial_grants"/i.test(s))!;
    expect(insert.toLowerCase()).toContain(
      "encode(sha256(convert_to(lower(btrim(u.email)), 'utf8')), 'hex')",
    );
  });

  it("skips accounts whose address has already been erased", async () => {
    // A redacted row has no recoverable address, so no hash can be computed
    // for it. Stated in the query rather than left implicit, because a future
    // reader could easily read the omission as an oversight.
    const stub = makeBlock0102Stub();
    await runMigration0102_accountLifecycleTables(stub);
    const insert = stub.renderedSql.find((s) => /insert into "trial_grants"/i.test(s))!;
    expect(insert.toLowerCase()).toMatch(/u\.deleted_at is null/);
    expect(insert.toLowerCase()).toMatch(/redacted-%@deleted\.local/);
  });

  it("creates the Stripe replay index, which no migration block owned before", async () => {
    // `wallet_transactions_stripe_session_id_unique` lives in schema.ts and in
    // production, and was created by NO block — it survives only from the
    // original `drizzle-kit push`, which never runs against production. A
    // database rebuilt from startup-migrations.ts alone would come up without
    // the one constraint standing between a duplicated Stripe delivery and a
    // double credit, and nothing would say so. WP11 owns the Stripe crediting
    // decision, so it adopts the guard that decision rests on.
    const stub = makeBlock0102Stub();
    await runMigration0102_accountLifecycleTables(stub);
    const ddl = stub.renderedSql.join(" ").toLowerCase();
    expect(ddl).toMatch(
      /create unique index if not exists "wallet_transactions_stripe_session_id_unique"/,
    );
    // Partial, matching the schema: a NULL session id is the ordinary case for
    // every non-Stripe ledger row, and a total index would reject the second one.
    expect(ddl).toMatch(/where "stripe_session_id" is not null/);
  });

  it("does not re-run the backfill once the ledger records it", async () => {
    // A second boot must not re-scan the users table. ON CONFLICT would make
    // a re-run harmless, but the ledger gate is what keeps a boot cheap.
    const stub = makeBlock0102Stub([{ block: "0102_account_lifecycle_tables" }]);
    const result = await runMigration0102_accountLifecycleTables(stub);
    expect(stub.renderedSql.some((s) => /insert into "trial_grants"/i.test(s))).toBe(false);
    expect(result.outcome).toMatch(/already applied/i);
  });
});

describe("startup-migrations — BLOCKS list (canonical block set)", () => {
  it("exports the expected ledgered blocks in historical order", () => {
    // Pin the canonical block list so an accidental scope-creep edit
    // (adding a block to BLOCKS without updating tests / admin endpoint
    // expectations) trips a test failure. Order matters because the
    // historical numbering is the audit trail.
    const blockNames = BLOCKS.map((fn) => fn.name);
    expect(blockNames).toEqual([
      "runMigration0029_actualCostCents",
      "runMigration0030_complianceColumns",
      "runMigration0031_testResultsCompositeIdx",
      "runMigration0060_marketplaceEligible",
      "runMigration0062_paidVendorCosts",
      "runMigration0063_invoiceExtractCostReclassify",
      "runMigration0064_alwaysLlmHaikuCosts",
      "runMigration0065_pr86LeakyCapsCleanup",
      "runMigration0066_ensureEligibilityColumnAndReconcile",
      "runMigration0067_costClassTaxonomy",
      "runMigration0068_seedDeDkSkCostClass",
      "runMigration0069_reconcileEligibilityFromCostClass",
      "runMigration0070_capabilityBudgetCounters",
      "runMigration0071_bulkClassifyFreeUnlimited",
      "runMigration0072_classifyFreeQuotaHighConfidence",
      "runMigration0073_classifyFreeUnlimitedMediumConfidence",
      "runMigration0074_classifyAnthropicPaidPrepaid",
      "runMigration0075_classifyFreeQuotaLowConfidence",
      "runMigration0076_classifyNonAnthropicPaidPrepaid",
      "runMigration0077_classifyFreeQuotaOverrides",
      "runMigration0078_transactionsCapabilityIdCreatedAtIdx",
      "runMigration0079_eeDirectors",
      "runMigration0080_cyDirectors",
      "runMigration0081_attribution",
      "runMigration0082_reclassifyThrottledFreeUnlimited",
      "runMigration0083_x402PayerHash",
      "runMigration0084_danishQuotaHeadroom",
      "runMigration0085_actorIdentity",
      "runMigration0086_srcBasis",
      "runMigration0087_unhideRedactedRows",
      "runMigration0088_solutionGateCondition",
      "runMigration0089_deactivateUsCourtSearch",
      "runMigration0090_capabilityOutputContracts",
      "runMigration0091_bolStaleValidationRules",
      "runMigration0092_x402GrowthBundles",
      "runMigration0093_fixtureRecaptureFailures",
      "runMigration0094_clearChurnInvalidatedBaselines",
      // WP3: wallet_reservations table + the non-negative balance constraint.
      "runMigration0095_walletReservations",
      "runMigration0096_x402SettlementIntents",
      "runMigration0097_chainSequence",
      "runMigration0098_perCustomerIdempotency",
      "runMigration0099_noHalfQuarantine",
      "runMigration0100_relistUrlToMarkdown",
      "runMigration0101_capabilityInvocations",
      "runMigration0102_accountLifecycleTables",
      "runMigration0103_redactedContentStaysRedacted",
      "runMigration0104_jobSchedule",
      "runMigration0105_onboardingHookFailures",
      "runMigration0106_executionManifestSnapshots",
      "runMigration0107_executionReceiptColumns",
      "runMigration0108_receiptStateInvariants",
      "runMigration0109_receiptEpoch",
      "runMigration0110_receiptExecutionContext",
      "runMigration0111_vendorControlTower",
      "runMigration0112_promoteFreeApiEight",
      "runMigration0113_releaseWronglyQuarantinedRefusalSuites",
      "runMigration0114_releaseCorrectedDependencyHealthFixtures",
      "runMigration0115_resyncCanadianCompanyDataDependencyHealth",
      "runMigration0116_resyncSpanishCompanyDataDependencyHealth",
      "runMigration0117_clearStandingCatalogueAlerts",
      "runMigration0118_clearDanishFalseBreakerSuccess",
      "runMigration0119_resyncGermanCompanyDataDependencyHealth",
      "runMigration0120_declareFearGreedAttribution",
      "runMigration0121_phase0CatalogueRepairs",
      "runMigration0122_correctSanctionsSourceCopy",
      "runMigration0123_catalogueCopy",
      "runMigration0124_publicDescriptions",
      "runMigration0125_apiKeys",
      "runMigration0126_signupSource",
      "runMigration0127_integrityHashIndex",
      "runMigration0128_manifestTextHash",
      "runMigration0129_transactionCost",
      "runMigration0130_syncWalletHolds",
      "runMigration0131_startupMigrationApplied",
      "runMigration0132_dropSqsResidualSchema",
      "runMigration0133_oauthConnector",
      "runMigration0134_renameCapabilityHealthToSourceHealth",
      "runMigration0135_batchOrders",
      "runMigration0136_asyncJobFiles",
      "runMigration0137_completeComplianceColumns",
      "runMigration0138_redactedRowDeletionReason",
      "runMigration0139_redeleteCustomerDeletedRedactedRows",
      "runMigration0140_deactivatePriceCompare",
      "runMigration0141_dropCapabilityHealthCompatView",
      "runMigration0142_canadianPaidCallSuites",
      "runMigration0143_publishDomainReputationText",
      "runMigration0144_correctAiLabelAndDependencyAuditText",
      "runMigration0145_vaspRoutingLatency",
      "runMigration0146_polishCompanyDataAlgorithmic",
      "runMigration0147_reconcileSerperRenewal",
      "runMigration0148_deactivateEuTrademarkSearch",
      "runMigration0149_publishDilisenseSourceText",
      "runMigration0150_publishPepCheckLimitations",
      "runMigration0151_correctSanctionsLimitations",
      "runMigration0152_businessSummaryDeliveries",
      "runMigration0153_withholdGdprFineLookup",
      "runMigration0154_narrowWhoisSolutionCopy",
      "runMigration0155_publishCzVatAndDomainReputationText",
      "runMigration0156_narrowSolutionComplianceCoverage",
      "runMigration0157_delistTestSolution",
      "runMigration0158_autoTopupSettings",
      "runMigration0159_correctPepCheckAccuracyLimitation",
      "runMigration0160_publishScreeningSchemas",
      "runMigration0161_dropCompanyNamePepSteps",
      "runMigration0162_kybOfficerPepScreen",
      "runMigration0163_descriptionsOneTruth",
      "runMigration0164_x402IntentChainCheck",
      "runMigration0166_aiSpendDaily",
      "runMigration0167_narrowDataSourceLabels",
      "runMigration0168_deactivateVendorTermsTools",
      "runMigration0169_publishComplianceTexts",
      "runMigration0170_listCobaltWhenKeyed",
      "runMigration0171_repairBrokenBundles",
      "runMigration0172_dpaTestSuitesRefresh",
      "runMigration0175_paidMonitors",
      "runMigration0176_x402EnableWebDevTools",
      "runMigration0177_websiteLaunchCheckAndKeywordBatch",
      "runMigration0178_relistCobalt",
      "runMigration0179_gazetteKnownAnswerWindow",
      "runMigration0180_undoStaleDateRewrites",
      "runMigration0181_pauseVendorTermsTools",
      "runMigration0182_relistHolidayTools",
      "runMigration0183_narrowEmailAuditCopy",
      "runMigration0188_frInsolvencyStepUsCopy",
      "runMigration0189_pauseCryptoDataTools",
      "runMigration0190_freeRegistryScheduledTests",
      "runMigration0191_listUsMedicalDeviceCheck",
      "runMigration0193_repricePepCheck",
      "runMigration0194_repriceOfficerPepScreen",
      "runMigration0195_recallSearchReadsACopy",
      "runMigration0197_pauseSwedishBundles",
      "runMigration0201_pauseShippingCostEstimate",
      "runMigration0205_hrScreenNameGate",
      "runMigration0206_hongKongRowForOnboarding",
      "runMigration0209_fdaSafetySearchPersonalData",
      "runMigration0210_personalDataLabels",
      "runMigration0212_listUsOpenFdaTools",
      "runMigration0213_listSearchAndRead",
      "runMigration0216_repriceNineTools",
      "runMigration0217_riskNarrativeInputLimit",
      "runMigration0218_mailCheck",
      "runMigration0219_startupToolCounts",
      "runMigration0222_checkLists",
      "runMigration0225_clearNotKeptAnswers",
      "runMigration0226_usBankCheckTextNumber",
      "runMigration0227_sourceCopies",
      "runMigration0228_retireWeekLongListings",
      "runMigration0230_pauseHackerNewsSearch",
      "runMigration0231_narrowWhoisEndingsCopy",
      "runMigration0232_relistBrazilianCompanyData",
      "runMigration0233_diligenceRegisterCountry",
      "runMigration0234_invoiceExtractTestInvoice",
    ]);
  });
});

describe("startup-migrations — block 0135 (batch orders)", () => {
  it("creates the table and the per-account key index idempotently", async () => {
    const { runMigration0135_batchOrders } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [{}, {}] });
    const result = await runMigration0135_batchOrders(stub);
    const [tableSql, indexSql] = stub.renderedSql.map((s) => s.toLowerCase());
    expect(tableSql).toContain("create table if not exists batch_orders");
    expect(tableSql).toContain("item_reservation_ids jsonb not null");
    expect(indexSql).toContain("create unique index if not exists batch_orders_user_idempotency_key_unique");
    expect(indexSql).toContain("where idempotency_key is not null");
    expect(result.block).toBe("0135_batchOrders");
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      expect(chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c))).toEqual([]);
    }
  });
});

describe("startup-migrations — block 0083 (x402 payer hash)", () => {
  it("adds the column and index idempotently (IF NOT EXISTS markers present)", async () => {
    const { runMigration0083_x402PayerHash } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [{}, {}] });
    const result = await runMigration0083_x402PayerHash(stub);
    expect(stub.captured).toHaveLength(2);
    const [alterSql, indexSql] = stub.renderedSql.map((s) => s.toLowerCase());
    expect(alterSql).toContain("add column if not exists x402_payer_hash");
    expect(indexSql).toContain("create index if not exists");
    expect(indexSql).toContain("x402_payer_hash");
    expect(result.block).toBe("0083_x402_payer_hash");
  });

  it("no captured statement binds a Date instance (DEC-20260504-A bind-encoder shape)", async () => {
    const { runMigration0083_x402PayerHash } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [{}, {}] });
    await runMigration0083_x402PayerHash(stub);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      const badChunks = chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c));
      expect(badChunks, "no Date/Buffer chunk reaches the SQL bind layer").toEqual([]);
    }
  });
});

describe("startup-migrations — block 0082 (reclassify throttled free_unlimited)", () => {
  it("first run: single VALUES-CTE UPDATE reclassifies all 19 target slugs", async () => {
    // Single VALUES-CTE UPDATE (same shape as Block 0072) — one round
    // trip for all 19 rows, each with its own quota_cap.
    const stub = makeStub({ queue: [{ count: 19 }] });
    const result = await runMigration0082_reclassifyThrottledFreeUnlimited(stub);
    expect(result.rows_affected).toBe(19);
    expect(result.outcome).toMatch(/reclassified 19 cap/i);
    expect(stub.captured).toHaveLength(1);

    const sqlText = stub.renderedSql[0].toLowerCase();
    expect(sqlText).toContain("update capabilities");
    expect(sqlText).toContain("cost_class = 'free_quota'");
    expect(sqlText).toContain("quota_window = 'daily'");
    // Reclassification, not first-time classification: the safety filter
    // targets the prior (wrong) value, not IS NULL.
    expect(sqlText).toContain("c.cost_class = 'free_unlimited'");
    expect(sqlText).not.toContain("cost_class is null");
    // Per-cap params: VALUES clause must include each (slug, quota_cap) tuple.
    const { PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY } = await import("./startup-migrations.js");
    expect(PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY.length).toBe(19);
    for (const cap of PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY) {
      expect(sqlText).toContain(`'${cap.slug}'`);
      expect(sqlText).toMatch(new RegExp(`'${cap.slug}',\\s*${cap.quotaCap}\\b`));
    }
  });

  it("second run: idempotent — count=0 once reclassified", async () => {
    const stub = makeStub({ queue: [{ count: 0 }] });
    const result = await runMigration0082_reclassifyThrottledFreeUnlimited(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no rows to reclassify/i);
  });

  it("does not touch a cap already moved off free_unlimited by an operator", async () => {
    // Pins the safety clause: Block 0082 must only correct rows still
    // sitting at the (wrong) free_unlimited value, never overwrite a
    // manual reclassification an operator made in between deploys.
    const stub = makeStub({ queue: [{ count: 0 }] });
    await runMigration0082_reclassifyThrottledFreeUnlimited(stub);
    expect(stub.renderedSql[0].toLowerCase()).toMatch(/where[\s\S]*c\.cost_class\s*=\s*'free_unlimited'/);
  });

  it("no captured UPDATE binds a Date instance (DEC-20260504-A bind-encoder shape)", async () => {
    // Per the Audit-Follow-up Test Coverage Protocol: walk every SQL
    // tag's queryChunks and confirm no raw Date/Buffer reaches the
    // bind layer — the PR #43 incident class (postgres-js's encoder
    // cannot serialize a raw Date interpolated via sql``). Block 0082
    // inlines its slug/quota_cap values via sql.raw (same as Block
    // 0071/0072/0074's IN-list/VALUES UPDATEs) rather than binding them
    // as $-placeholders, so there are no interpolated chunks at all to
    // go wrong — this pins that shape. Mirrors the walker in
    // db-retention.test.ts / do.spend-cap.test.ts.
    const stub = makeStub({ queue: [{ count: 19 }] });
    await runMigration0082_reclassifyThrottledFreeUnlimited(stub);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      const badChunks = chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c));
      expect(badChunks, "no Date/Buffer chunk reaches the SQL bind layer").toEqual([]);
    }
  });
});

describe("startup-migrations — PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY (invariants)", () => {
  it("has exactly 19 entries", async () => {
    const { PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY } = await import("./startup-migrations.js");
    expect(PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY.length).toBe(19);
  });

  it("every entry has a positive integer quota_cap", async () => {
    const { PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY } = await import("./startup-migrations.js");
    for (const cap of PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY) {
      expect(cap.slug.length, `${cap.slug} has a slug`).toBeGreaterThan(0);
      expect(Number.isInteger(cap.quotaCap), `${cap.slug} quota_cap is an integer`).toBe(true);
      expect(cap.quotaCap, `${cap.slug} quota_cap is positive`).toBeGreaterThan(0);
    }
  });

  it("has no duplicate slugs", async () => {
    const { PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY } = await import("./startup-migrations.js");
    const slugs = PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY.map((c: { slug: string }) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("does not overlap any prior B1-B5 classification batch", async () => {
    // These slugs were previously classified free_unlimited by Block 0071
    // (or, in principle, could collide with a later batch) — this test
    // pins that Block 0082's target list is disjoint from every
    // first-time-classification batch, since it's a correction, not a
    // parallel classification path.
    const {
      PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY,
      PHASE_B2_FREE_QUOTA_HIGH_CONF,
      PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF,
      PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS,
      PHASE_B5_NON_ANTHROPIC_PAID_PREPAID_SLUGS,
      PHASE_B5_FREE_QUOTA_OVERRIDE_CAPS,
    } = await import("./startup-migrations.js");
    const { PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS } = await import("../startup-migrations/data/phase-b3-anthropic-paid-prepaid-slugs.js");

    const others = new Set<string>([
      ...PHASE_B2_FREE_QUOTA_HIGH_CONF.map((c: { slug: string }) => c.slug),
      ...PHASE_B2_FREE_UNLIMITED_MEDIUM_CONF,
      ...PHASE_B4_FREE_QUOTA_LOW_CONF_CAPS.map((c: { slug: string }) => c.slug),
      ...PHASE_B5_NON_ANTHROPIC_PAID_PREPAID_SLUGS,
      ...PHASE_B5_FREE_QUOTA_OVERRIDE_CAPS.map((c: { slug: string }) => c.slug),
      ...PHASE_B3_ANTHROPIC_PAID_PREPAID_SLUGS,
    ]);
    for (const cap of PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY) {
      expect(others.has(cap.slug), `${cap.slug} unexpectedly also in an earlier batch`).toBe(false);
    }
  });

  it("pins the Etherscan family at the vendor's documented 100,000/day literal", async () => {
    const { PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY } = await import("./startup-migrations.js");
    const byslug = Object.fromEntries(
      PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY.map((c: { slug: string; quotaCap: number }) => [c.slug, c.quotaCap]),
    );
    for (const slug of [
      "contract-verify-check",
      "gas-price-check",
      "wallet-age-check",
      "wallet-balance-lookup",
      "wallet-transactions-lookup",
    ]) {
      expect(byslug[slug], slug).toBe(100000);
    }
  });

  // ── Follow-up (2026-08-14, same day): derive-from-shared-function ────────
  // refactor. quotaCap used to be 19 hand-computed integers; it's now
  // computed via deriveQuotaCapFromRateLimit from a {value, unit,
  // source_url} citation per cap (PHASE_C1_THROTTLED_UPSTREAM_SOURCE).
  // These tests pin that the refactor is value-preserving and that the
  // migration's embedded citations don't drift from the corresponding
  // manifest's own known_rate_limit field.

  it("every quotaCap equals deriveQuotaCapFromRateLimit(rateLimit) — no hand-computed drift", async () => {
    const { PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY, PHASE_C1_THROTTLED_UPSTREAM_SOURCE } = await import(
      "./startup-migrations.js"
    );
    const { deriveQuotaCapFromRateLimit } = await import("./capability-manifest-types.js");
    const bySlug = Object.fromEntries(
      PHASE_C1_THROTTLED_UPSTREAM_RECLASSIFY.map((c: { slug: string; quotaCap: number }) => [c.slug, c.quotaCap]),
    );
    for (const source of PHASE_C1_THROTTLED_UPSTREAM_SOURCE as ReadonlyArray<{
      slug: string;
      rateLimit: { value: number; unit: "per_second" | "per_minute" | "per_day"; source_url: string };
    }>) {
      expect(bySlug[source.slug], source.slug).toBe(deriveQuotaCapFromRateLimit(source.rateLimit));
    }
  });

  it("every PHASE_C1_THROTTLED_UPSTREAM_SOURCE entry has a well-formed rateLimit citation", async () => {
    const { PHASE_C1_THROTTLED_UPSTREAM_SOURCE } = await import("./startup-migrations.js");
    for (const source of PHASE_C1_THROTTLED_UPSTREAM_SOURCE as ReadonlyArray<{
      slug: string;
      rateLimit: { value: number; unit: string; source_url: string };
    }>) {
      expect(source.rateLimit.value, `${source.slug} value`).toBeGreaterThan(0);
      expect(["per_second", "per_minute", "per_day"], `${source.slug} unit`).toContain(source.rateLimit.unit);
      expect(source.rateLimit.source_url, `${source.slug} source_url`).toMatch(/^https?:\/\//);
    }
  });

  it("each reclassified capability's manifest known_rate_limit matches this migration's citation exactly", async () => {
    // Cross-file drift guard: the manifest is the authoring surface
    // (check-cost-class-coherence.mjs enforces it against cost_class/
    // quota_cap at CI time), this migration is what actually writes the
    // DB row — the two must cite the identical vendor fact. Reading the
    // manifests directly (not importing capability-manifest-types.ts's
    // YAML loader, which doesn't exist) mirrors how the CI lint reads
    // them.
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const yaml = (await import("js-yaml")).default;
    const { PHASE_C1_THROTTLED_UPSTREAM_SOURCE } = await import("./startup-migrations.js");
    const manifestsDir = resolve(import.meta.dirname, "../../../../manifests");

    // Slugs whose upstream changed after this block was written, so the
    // block's citation no longer describes their source. The block itself is
    // append-only and still runs (it only touches free_unlimited rows, and
    // these stay free_quota), so the manifest keeps cost_class/quota_cap in
    // step with the DB and simply drops the stale citation.
    const REBUILT_OFF_CITED_UPSTREAM: Record<string, string> = {
      "gas-price-check": "Etherscan → Alchemy, 2026-09-11 (vendor-terms audit batch 2)",
      "wallet-age-check": "Etherscan → Alchemy, 2026-09-11 (vendor-terms audit batch 2)",
      "wallet-balance-lookup": "Etherscan → Alchemy, 2026-09-11 (vendor-terms audit batch 2)",
      "wallet-transactions-lookup": "Etherscan → Alchemy, 2026-09-11 (vendor-terms audit batch 2)",
      "contract-verify-check": "Etherscan → Sourcify, 2026-09-11 (vendor-terms audit batch 2)",
      "brazilian-company-data": "ReceitaWS → OpenCNPJ, 2026-12-23 (states no fixed limit for single lookups)",
    };
    // Slugs that moved to an upstream with its own published limit, so the
    // manifest carries that new citation instead of the block's. Same reason
    // as above: the block is append-only and leaves free_quota rows alone.
    const RECITED_ON_NEW_UPSTREAM: Record<string, RegExp> = {
      // Nominatim → Geoapify, 2026-12-22 (DQ-49).
      "address-geocode": /nominatim/i,
      "address-validate": /nominatim/i,
      // Open-Meteo → MET Norway and Geoapify, 2026-12-23 (non-commercial free tier).
      "weather-lookup": /open-meteo/i,
    };

    for (const source of PHASE_C1_THROTTLED_UPSTREAM_SOURCE as ReadonlyArray<{
      slug: string;
      rateLimit: { value: number; unit: string; source_url: string };
    }>) {
      const manifestPath = resolve(manifestsDir, `${source.slug}.yaml`);
      const manifest = yaml.load(readFileSync(manifestPath, "utf8")) as {
        known_rate_limit?: { value: number; unit: string; source_url: string };
        data_source?: string;
        cost_class?: string;
      };
      if (source.slug in REBUILT_OFF_CITED_UPSTREAM) {
        // The exemption must stay true: the manifest has left the cited
        // vendor and does not claim its citation, and it is still free_quota
        // so this block leaves the DB row alone.
        expect(manifest.data_source ?? "", `${source.slug} data_source`).not.toMatch(/etherscan/i);
        expect(manifest.known_rate_limit, `${source.slug} must not keep the stale citation`).toBeUndefined();
        expect(manifest.cost_class, `${source.slug} cost_class`).toBe("free_quota");
        continue;
      }
      if (source.slug in RECITED_ON_NEW_UPSTREAM) {
        const oldUpstream = RECITED_ON_NEW_UPSTREAM[source.slug];
        expect(manifest.data_source ?? "", `${source.slug} data_source`).not.toMatch(oldUpstream);
        expect(manifest.known_rate_limit, `${source.slug} cites its new upstream's limit`).toBeDefined();
        expect(manifest.known_rate_limit?.source_url, `${source.slug} must not keep the stale citation`).not.toBe(source.rateLimit.source_url);
        expect(manifest.known_rate_limit?.source_url ?? "", `${source.slug} source_url`).not.toMatch(oldUpstream);
        expect(manifest.cost_class, `${source.slug} cost_class`).toBe("free_quota");
        continue;
      }
      expect(manifest.known_rate_limit, `${source.slug} manifest has known_rate_limit`).toBeDefined();
      expect(manifest.known_rate_limit?.value, `${source.slug} value`).toBe(source.rateLimit.value);
      expect(manifest.known_rate_limit?.unit, `${source.slug} unit`).toBe(source.rateLimit.unit);
      expect(manifest.known_rate_limit?.source_url, `${source.slug} source_url`).toBe(source.rateLimit.source_url);
    }
  });
});

describe("startup-migrations — block 0078 (transactions capability_id index)", () => {
  it("emits CREATE INDEX IF NOT EXISTS for the compound index", async () => {
    const stub = makeStub({ queue: [undefined] });
    const result = await runMigration0078_transactionsCapabilityIdCreatedAtIdx(stub);
    expect(result.outcome).toMatch(/compound index ensured/i);
    expect(stub.captured).toHaveLength(1);

    const sqlText = stub.renderedSql[0].toLowerCase();
    expect(sqlText).toContain("create index if not exists");
    expect(sqlText).toContain("transactions_capability_id_created_at_idx");
    expect(sqlText).toContain("transactions");
    expect(sqlText).toContain("capability_id");
    expect(sqlText).toContain("created_at");
  });

  it("idempotent re-run: IF NOT EXISTS makes re-runs a Postgres-level no-op", async () => {
    const stub = makeStub({ queue: [undefined, undefined] });
    await runMigration0078_transactionsCapabilityIdCreatedAtIdx(stub);
    const result = await runMigration0078_transactionsCapabilityIdCreatedAtIdx(stub);
    expect(result.outcome).toMatch(/compound index ensured/i);
    // Both runs issue the IF NOT EXISTS statement; PG handles the actual no-op.
    expect(stub.captured).toHaveLength(2);
    for (const sqlText of stub.renderedSql) {
      expect(sqlText.toLowerCase()).toContain("create index if not exists");
    }
  });
});

describe("startup-migrations — failure-aborts-boot semantics (orchestrator)", () => {
  // These tests target runStartupMigrations() itself — not per-block
  // functions — to pin the orchestrator's contract: if any block throws
  // for any reason, the throw propagates and aborts boot. Per
  // DEC-20260504-A this regression test must fail against the un-applied
  // fix: if a future engineer wraps the BLOCKS for-loop in a try/catch
  // (turning the orchestrator into catch-and-continue), this test fails.

  it("wires the pg notice handler onto every client it builds", async () => {
    // The boot blocks are idempotent DDL, so each boot emits a burst of
    // "already exists, skipping" notices. Unhandled, postgres-js prints each
    // as a raw multi-line console object, which crossed Railway's
    // 500-logs/sec-per-replica limit and made it drop real log lines —
    // including the one error that would have explained an unrelated
    // production failure. Handling it on getDb()'s pool alone did nothing,
    // because these runner-owned clients are what emit them.
    clientOptions.length = 0;
    // mockReturnValue, not ...Once: this file has no beforeEach reset, so a
    // single queued value is consumed by whichever test runs first and the
    // run then carries on into real blocks. CI proved that — it reached block
    // 0062 and failed on its post-condition instead of here. Every getDb()
    // must throw for the first block to abort deterministically, and the mock
    // is reset afterwards so later tests still see the bare default.
    mockGetDb.mockReturnValue({
      async execute() {
        throw new Error("stop after the clients are built");
      },
    });
    try {
      await expect(runStartupMigrations()).rejects.toThrow(
        /stop after the clients are built/
      );
    } finally {
      mockGetDb.mockReset();
    }
    expect(clientOptions.length).toBeGreaterThan(0);
    for (const options of clientOptions) {
      expect(options.onnotice, "every runner client needs onnotice").toBe(
        noticeHandler
      );
    }
  });

  it("propagates a throw from a block (executor-level failure on first query)", async () => {
    // Stub getDb() to return an executor whose every execute() throws.
    // Block 0028 runs first; its information_schema check is the very
    // first execute() call. The throw must bubble up through the for-loop
    // into runStartupMigrations()'s caller.
    mockGetDb.mockReturnValueOnce({
      async execute() {
        throw new Error("simulated executor failure on first query");
      },
    });

    await expect(runStartupMigrations().catch((err) => {
      // The reserved executor preserves drizzle's wrapper; inspect its cause.
      throw new Error(dbErrorMessage(err));
    })).rejects.toThrow(/simulated executor failure on first query/);
  });

  it("propagates a post-condition violation thrown by a later block", async () => {
    // Realistic scenario: blocks 0028–0060 take their no-op paths (table
    // exists / column exists / IF NOT EXISTS no-op), 0062's UPDATEs
    // capture 0 rows, but the post-condition SELECT finds remaining_zero
    // > 0 — block 0062 throws and the orchestrator must propagate.
    //
    // Order of execute() calls across all blocks until the throw
    // (0028 retired with the SQS engine — DEC-20260503-B):
    //   0029: information_schema → cnt:"1" (skip)              [1]
    //   0030: information_schema → cnt:"1" (skip)              [2]
    //   0031: CREATE INDEX IF NOT EXISTS                       [3]
    //   0060: ADD COLUMN IF NOT EXISTS marketplace_eligible    [4]
    //   0060: ADD COLUMN IF NOT EXISTS marketplace_eligible_…  [5]
    //   0062: UPDATE dilisense → {count: 0}                    [6]
    //   0062: UPDATE risk-narrative-generate → {count: 0}      [7]
    //   0062: SELECT remaining_zero → 1 → THROWS               [8]
    const queue: unknown[] = [
      [{ present: false }], // runner: startup_migration_applied not created yet
      [{ cnt: "1" }],
      [{ cnt: "1" }],
      undefined,
      undefined,
      undefined,
      { count: 0 },
      { count: 0 },
      [{ remaining_zero: 1 }],
    ];
    mockGetDb.mockReturnValueOnce({
      async execute() {
        return queue.length > 0 ? queue.shift() : { count: 0 };
      },
    });

    await expect(runStartupMigrations()).rejects.toThrow(
      /0062_paid_vendor_costs post-condition failed/,
    );
  });
});

describe("startup-migrations — block 0089 (deactivate us-court-search)", () => {
  it("takes the capability off every surface, not just x402", async () => {
    // The defect this executes against: DQ-4 recorded us-court-search as
    // switched off on 2026-08-15, but only x402_enabled was cleared. Verified
    // on production 2026-08-17 — still is_active, still visible, still on
    // /v1/capabilities at EUR 0.15, returning HTTP 500 to every caller because
    // CourtListener rejects the token with 403.
    const { runMigration0089_deactivateUsCourtSearch } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [{ count: 1 }] });
    const result = await runMigration0089_deactivateUsCourtSearch(stub);

    const rendered = stub.renderedSql[0].toLowerCase();
    expect(rendered).toContain("update capabilities");
    expect(rendered).toContain("is_active = false");
    expect(rendered).toContain("visible = false");
    expect(rendered).toContain("x402_enabled = false");
    expect(rendered).toContain("us-court-search");
    expect(result.rows_affected).toBe(1);
    expect(result.block).toBe("0089_deactivateUsCourtSearch");
  });

  it("is idempotent — the WHERE clause makes a re-run a no-op", async () => {
    const { runMigration0089_deactivateUsCourtSearch } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [{ count: 0 }] });
    const result = await runMigration0089_deactivateUsCourtSearch(stub);

    // Guards both re-running on an already-deactivated row AND re-deactivating
    // a capability an operator has since deliberately switched back on.
    expect(stub.renderedSql[0].toLowerCase()).toContain("is_active = true");
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toContain("no change");
  });

  it("records a reversible reason naming the credential to restore", async () => {
    const { runMigration0089_deactivateUsCourtSearch, US_COURT_SEARCH_DEACTIVATION_REASON } =
      await import("./startup-migrations.js");
    const stub = makeStub({ queue: [{ count: 1 }] });
    await runMigration0089_deactivateUsCourtSearch(stub);

    // The reason is bound as a parameter, so it is in the query's params, not
    // in the rendered SQL text — assert on the bound value, not on the string.
    expect(US_COURT_SEARCH_DEACTIVATION_REASON).toContain("COURTLISTENER_API_TOKEN");
    expect(US_COURT_SEARCH_DEACTIVATION_REASON).toContain("DQ-4");
    expect(dialect.sqlToQuery(stub.captured[0]).params).toContain(
      US_COURT_SEARCH_DEACTIVATION_REASON,
    );
  });

  it("no captured statement binds a Date instance (DEC-20260504-A bind-encoder shape)", async () => {
    const { runMigration0089_deactivateUsCourtSearch } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [{ count: 1 }] });
    await runMigration0089_deactivateUsCourtSearch(stub);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      const badChunks = chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c));
      expect(badChunks, "no Date/Buffer chunk reaches the SQL bind layer").toEqual([]);
    }
  });
});

describe("startup-migrations — block 0090 (capability output contracts)", () => {
  it("writes properties, reliability and the two replacement fixtures", async () => {
    const { runMigration0090_capabilityOutputContracts } = await import("./startup-migrations.js");
    const { CORRECTED_SLUGS, CAPABILITY_OUTPUT_CONTRACTS } = await import(
      "./capability-output-contracts.js"
    );
    const withFixture = CORRECTED_SLUGS.filter(
      (s) => CAPABILITY_OUTPUT_CONTRACTS[s]!.knownAnswerInput,
    );
    // 2 statements per slug, plus one more for each replacement fixture.
    const expected = CORRECTED_SLUGS.length * 2 + withFixture.length;
    const stub = makeStub({ default: { count: 1 } });
    const result = await runMigration0090_capabilityOutputContracts(stub);

    expect(stub.captured).toHaveLength(expected);
    expect(result.rows_affected).toBe(expected);

    // Slugs are bound parameters, not SQL text — assert on the binds.
    const boundParams = stub.captured.flatMap((c) => dialect.sqlToQuery(c).params);
    for (const slug of CORRECTED_SLUGS) expect(boundParams).toContain(slug);

    const all = stub.renderedSql.join(" ").toLowerCase();
    // Only `properties` is replaced, so a hand-written `example` survives.
    expect(all).toContain("jsonb_set");
    expect(all).toContain("'{properties}'");
    expect(all).toContain("update test_suites");
    expect(all).toContain("test_type = 'known_answer'");
  });

  it("is idempotent — every statement is guarded by IS DISTINCT FROM", async () => {
    const { runMigration0090_capabilityOutputContracts } = await import("./startup-migrations.js");
    const stub = makeStub({ default: { count: 0 } });
    const result = await runMigration0090_capabilityOutputContracts(stub);

    for (const rendered of stub.renderedSql) {
      expect(rendered.toLowerCase()).toContain("is distinct from");
    }
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toContain("no change");
  });

  it("no captured statement binds a Date instance (DEC-20260504-A bind-encoder shape)", async () => {
    const { runMigration0090_capabilityOutputContracts } = await import("./startup-migrations.js");
    const stub = makeStub({ default: { count: 1 } });
    await runMigration0090_capabilityOutputContracts(stub);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      const badChunks = chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c));
      expect(badChunks, "no Date/Buffer chunk reaches the SQL bind layer").toEqual([]);
    }
  });
});

describe("startup-migrations — block 0091 (stale beneficial-ownership assertions)", () => {
  it("asserts only fields the executor actually returns", async () => {
    const { BOL_DEPENDENCY_HEALTH_CHECKS, BOL_SCHEMA_CHECK_CHECKS } = await import(
      "./startup-migrations.js"
    );
    // Verbatim from production 2026-08-17, input {company_name:"Tesco PLC", jurisdiction:"GB"}.
    const PROD_KEYS = [
      "company_name", "company_number", "jurisdiction", "company_status",
      "beneficial_owners", "total_beneficial_owners", "has_psc_data", "data_source",
    ];
    for (const rules of [BOL_DEPENDENCY_HEALTH_CHECKS, BOL_SCHEMA_CHECK_CHECKS]) {
      for (const c of rules.checks) {
        expect(PROD_KEYS, `asserts a field production does not return: ${c.field}`).toContain(c.field);
      }
    }
    // The four dead names must be gone from both.
    const all = JSON.stringify([BOL_DEPENDENCY_HEALTH_CHECKS, BOL_SCHEMA_CHECK_CHECKS]);
    for (const dead of ["coverage_note", "total_owners", "lookup_date"]) {
      expect(all).not.toContain(dead);
    }
    // ...and the replacements must still assert something real, not nothing.
    expect(BOL_DEPENDENCY_HEALTH_CHECKS.checks.length).toBeGreaterThanOrEqual(3);
    expect(BOL_SCHEMA_CHECK_CHECKS.checks.length).toBeGreaterThanOrEqual(3);
  });

  it("targets only the schema_check suite carrying the dead names", async () => {
    const { runMigration0091_bolStaleValidationRules } = await import("./startup-migrations.js");
    const stub = makeStub({ default: { count: 1 } });
    await runMigration0091_bolStaleValidationRules(stub);
    const [depSql, schemaSql] = stub.renderedSql.map((x) => x.toLowerCase());
    expect(depSql).toContain("test_type = 'dependency_health'");
    expect(schemaSql).toContain("test_type = 'schema_check'");
    // Without this predicate the migration would overwrite the three sibling
    // schema_check suites that assert real fields.
    expect(schemaSql).toContain("coverage_note");
    expect(schemaSql).toContain("like");
  });

  it("is idempotent — both statements guard on IS DISTINCT FROM", async () => {
    const { runMigration0091_bolStaleValidationRules } = await import("./startup-migrations.js");
    const stub = makeStub({ default: { count: 0 } });
    const result = await runMigration0091_bolStaleValidationRules(stub);
    for (const rendered of stub.renderedSql) {
      expect(rendered.toLowerCase()).toContain("is distinct from");
    }
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toContain("no change");
  });

  it("no captured statement binds a Date instance (DEC-20260504-A bind-encoder shape)", async () => {
    const { runMigration0091_bolStaleValidationRules } = await import("./startup-migrations.js");
    const stub = makeStub({ default: { count: 1 } });
    await runMigration0091_bolStaleValidationRules(stub);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      expect(chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c))).toEqual([]);
    }
  });
});

describe("startup-migrations — block 0092 (growth bundles onto the x402 rail)", () => {
  // The defect this executes against: the four bundles created 2026-08-16 under
  // DQ-9 shipped is_active = true (publicly listed) and x402_enabled = false
  // (unpayable). Every euro of external revenue arrives over x402, so they have
  // earned nothing since. Verified 2026-08-18 in the DB, in GET /x402/catalog,
  // and by live probe.
  const freshRun = () => makeStub({ queue: [{ count: 0 }, [], { count: 4 }, { count: 1 }] });

  it("puts exactly the four growth bundles on the rail, and nothing else", async () => {
    const { runMigration0092_x402GrowthBundles, X402_GROWTH_BUNDLE_SLUGS } = await import(
      "./startup-migrations.js"
    );
    const stub = freshRun();
    const result = await runMigration0092_x402GrowthBundles(stub);

    const update = stub.renderedSql.find((s) => /update solutions/i.test(s));
    expect(update, "an UPDATE against solutions is issued on first run").toBeDefined();
    expect(update!.toLowerCase()).toContain("x402_enabled = true");
    // Guarded on is_active so it can never surface a deactivated bundle.
    expect(update!.toLowerCase()).toContain("is_active = true");
    expect(update!.toLowerCase()).toContain("x402_enabled = false");

    // The set is exact: these four and no others. lead-email-verify is already
    // on the rail and must not be touched by this block.
    expect([...X402_GROWTH_BUNDLE_SLUGS].sort()).toEqual([
      "competitor-read",
      "keyword-scout",
      "page-seo-check",
      "prospect-brief",
    ]);
    const updateQuery = dialect.sqlToQuery(stub.captured[2]);
    expect(JSON.stringify(updateQuery.params) + updateQuery.sql).not.toContain(
      "lead-email-verify",
    );
    expect(result.rows_affected).toBe(4);
    expect(result.block).toBe("0092_x402GrowthBundles");
  });

  it("retires itself: once applied, a later boot issues NO update at all", async () => {
    // This is the test that discriminates against the obvious implementation.
    // A block idempotent only by WHERE clause would re-issue the UPDATE on every
    // boot and re-enable a bundle an operator had deliberately switched off —
    // the scheduled_testing_eligible footgun in CLAUDE.md. The ledger check must
    // short-circuit before any write.
    const { runMigration0092_x402GrowthBundles } = await import("./startup-migrations.js");
    const stub = makeStub({
      queue: [{ count: 0 }, [{ block: "0092_x402GrowthBundles" }]],
    });
    const result = await runMigration0092_x402GrowthBundles(stub);

    expect(stub.renderedSql.some((s) => /update solutions/i.test(s))).toBe(false);
    expect(stub.renderedSql.some((s) => /insert into startup_migration_ledger/i.test(s))).toBe(
      false,
    );
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toContain("no change");
  });

  it("records the ledger row only after the update has succeeded", async () => {
    const { runMigration0092_x402GrowthBundles } = await import("./startup-migrations.js");
    const stub = freshRun();
    await runMigration0092_x402GrowthBundles(stub);

    const updateAt = stub.renderedSql.findIndex((s) => /update solutions/i.test(s));
    const ledgerAt = stub.renderedSql.findIndex((s) =>
      /insert into startup_migration_ledger/i.test(s),
    );
    expect(updateAt).toBeGreaterThanOrEqual(0);
    expect(ledgerAt).toBeGreaterThan(updateAt);
    // A crash between the two is safe: the retry's UPDATE matches nothing.
    expect(stub.renderedSql[ledgerAt].toLowerCase()).toContain("on conflict");
  });

  it("creates its ledger table idempotently before reading it", async () => {
    const { runMigration0092_x402GrowthBundles } = await import("./startup-migrations.js");
    const stub = freshRun();
    await runMigration0092_x402GrowthBundles(stub);
    expect(stub.renderedSql[0].toLowerCase()).toContain(
      "create table if not exists startup_migration_ledger",
    );
    expect(stub.renderedSql[1].toLowerCase()).toContain("select block from startup_migration_ledger");
  });

  it("never renders ANY((...)) — the row-value tuple Postgres rejects", async () => {
    // The bug this pins shipped in this very block and was caught before it
    // reached a booted process. drizzle's sql tag does not serialize a JS array
    // as a Postgres array bind: `slug = ANY(${array})` renders
    // `ANY(($1, $2, $3, $4))`, and Postgres answers "op ANY/ALL (array) requires
    // array on right side". lib/internal-accounts.ts documents the same defect
    // as the root cause of a production outage (4bf58d0), resurfaced three times.
    //
    // Here it is worse than a failed query: runStartupMigrations() throws on the
    // first failing block and index.ts exits the process, so this shape is the
    // difference between a deploy and a crash loop on every boot.
    const { runMigration0092_x402GrowthBundles } = await import("./startup-migrations.js");
    const stub = freshRun();
    await runMigration0092_x402GrowthBundles(stub);

    for (const rendered of stub.renderedSql) {
      expect(
        rendered,
        "a bound JS array must never reach ANY() through drizzle's sql tag",
      ).not.toMatch(/any\s*\(\s*\(/i);
    }
    // ...and the slugs must still each be bound, not string-interpolated.
    const update = stub.renderedSql.find((s) => /update solutions/i.test(s))!;
    expect(update).toMatch(/slug in \(\$\d+(, \$\d+)+\)/i);
    expect(update).not.toContain("competitor-read");
    expect(dialect.sqlToQuery(stub.captured[2]).params).toContain("competitor-read");
  });

  it("no captured statement binds a Date instance (DEC-20260504-A bind-encoder shape)", async () => {
    const { runMigration0092_x402GrowthBundles } = await import("./startup-migrations.js");
    const stub = freshRun();
    await runMigration0092_x402GrowthBundles(stub);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      expect(
        chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c)),
        "no Date/Buffer chunk reaches the SQL bind layer",
      ).toEqual([]);
    }
  });
});

/**
 * The 0066/0069 eligibility ping-pong (found 2026-08-21).
 *
 * Both blocks derived `test_suites.scheduled_testing_eligible`, from
 * different sources, on every boot. Where the sources disagreed the flag
 * flipped twice per boot and each block's post-condition still passed,
 * because each checked only its own derivation right after its own write.
 * Both UPDATEs also carried `updated_at = NOW()`, which test-runner.ts
 * reads as "this suite's content was edited" — so a scheduling-flag write
 * invalidated the fixture baseline every deploy, and paid suites (which
 * refuse to re-baseline without a human) were pinned at `passed: false`
 * forever. `eu-regulation-search` scored 51% over 24h that way with no
 * real failure behind it.
 *
 * Each assertion below fails against the pre-fix source: the UPDATEs
 * contained `updated_at = NOW()` and 0066 was unscoped.
 */
describe("startup-migrations — eligibility reconcile is not a content edit", () => {
  it("0066 does not stamp updated_at (a scheduling flag is not an edit)", async () => {
    const stub = makeStub({ queue: [undefined, { count: 0 }, [{ mismatched: 0 }]] });
    await runMigration0066_ensureEligibilityColumnAndReconcile(stub);
    const update = stub.renderedSql[1].toLowerCase();
    expect(update).toContain("scheduled_testing_eligible");
    expect(update).not.toContain("updated_at");
  });

  it("0069 does not stamp updated_at either", async () => {
    const stub = makeStub({ queue: [{ count: 0 }, [{ mismatched: 0 }]] });
    await runMigration0069_reconcileEligibilityFromCostClass(stub);
    const update = stub.renderedSql[0].toLowerCase();
    expect(update).toContain("scheduled_testing_eligible");
    expect(update).not.toContain("updated_at");
  });

  it("0066 claims only capabilities 0069 does not — UPDATE and post-check alike", async () => {
    const stub = makeStub({ queue: [undefined, { count: 0 }, [{ mismatched: 0 }]] });
    await runMigration0066_ensureEligibilityColumnAndReconcile(stub);
    // Both the write and the fail-boot assertion must carry the same
    // exclusion, or boot breaks the moment 0069 legitimately disagrees.
    for (const rendered of [stub.renderedSql[1], stub.renderedSql[2]]) {
      const q = rendered.toLowerCase().replace(/\s+/g, " ");
      expect(q).toContain("not exists");
      expect(q).toContain("cost_class is not null");
    }
  });
});

describe("startup-migrations — block 0094 (clear churn-invalidated baselines)", () => {
  it("clears only paid fixture baselines owned by a free-classified capability", async () => {
    const stub = makeStub({ queue: [{ count: 2 }] });
    const result = await runMigration0094_clearChurnInvalidatedBaselines(stub);
    expect(result.rows_affected).toBe(2);
    expect(result.outcome).toMatch(/cleared 2 baseline/i);
    const q = stub.renderedSql[0].toLowerCase().replace(/\s+/g, " ");
    expect(q).toContain("baseline_output = null");
    expect(q).toContain("baseline_captured_at = null");
    // Scope: paid-to-run fixture suites whose baseline predates the write...
    expect(q).toContain("ts.external_cost_cents > 0");
    expect(q).toContain("ts.test_mode = 'fixture'");
    expect(q).toContain("ts.baseline_captured_at < ts.updated_at");
    // ...and only where the capability is one 0069 calls free, which is
    // exactly the set the ping-pong could reach. Genuine paid-vendor
    // suites stay human-gated.
    expect(q).toContain("free_unlimited");
    expect(q).toContain("paid_with_free_tier");
  });

  it("is idempotent: requires a non-null baseline, so a recaptured suite is not re-cleared", async () => {
    const stub = makeStub({ queue: [{ count: 0 }] });
    const result = await runMigration0094_clearChurnInvalidatedBaselines(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no churn-invalidated baselines remain/i);
    const q = stub.renderedSql[0].toLowerCase().replace(/\s+/g, " ");
    expect(q).toContain("ts.baseline_output is not null");
  });
});

describe("startup-migrations — block 0100 (re-list url-to-markdown)", () => {
  /**
   * The 2026-08-22 quality-floor quarantine of `url-to-markdown` counted five
   * failures, none of them a defect in the capability. This block reverses it.
   *
   * What each test protects, stated because the failure modes are asymmetric:
   * a listing change without its evidence leaves the floor's window clamp and
   * the promotion job reading a stale takedown, and a re-listing that fires on
   * every boot would silently undo a LATER, legitimate quarantine.
   */
  const applied = () => [{ block: "0100_relistUrlToMarkdown" }] as unknown[];

  it("flips both flags and writes the promotion event together", async () => {
    const stub = makeStub({ queue: [{}, [], { count: 1 }, {}, {}] });
    const result = await runMigration0100_relistUrlToMarkdown(stub);
    const joined = stub.renderedSql.join(" | ").toLowerCase();
    expect(joined).toMatch(/set\s+visible = true/);
    expect(joined).toMatch(/x402_enabled = true/);
    expect(joined).toContain("insert into health_monitor_events");
    expect(joined).toContain("capability_promotion");
    expect(result.rows_affected).toBe(1);
  });

  it("writes the event in the shape the floor clamp and promotion job read", async () => {
    // jobs/quality-floor.ts clamps its window on
    //   action_taken LIKE 'promoted%' AND details->>'mode' = 'enforce'
    // and jobs/capability-promotion.ts treats any other last listing event as
    // an un-reversed takedown. An event that misses either field is invisible
    // to both, and the next tick re-quarantines on the same July rows.
    const stub = makeStub({ queue: [{}, [], { count: 1 }, {}, {}] });
    await runMigration0100_relistUrlToMarkdown(stub);
    const insert = stub.renderedSql.find((q) => /insert into health_monitor_events/i.test(q));
    expect(insert).toBeDefined();
    expect(insert!).toContain("promoted_with_x402");
    // The details payload is a bound parameter, not rendered SQL, so it has to
    // be read off the captured chunks. Parsed rather than substring-matched:
    // the assertion is about the VALUE the clamp reads, not about formatting.
    const boundStrings = stub.captured
      .flatMap((c) => ((c as { queryChunks?: unknown[] }).queryChunks ?? []) as unknown[])
      .filter((v): v is string => typeof v === "string");
    const details = boundStrings
      .map((v) => {
        try {
          return JSON.parse(v) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .find((v) => v !== null && typeof v === "object");
    expect(details, "the promotion event must bind a details payload").toBeTruthy();
    expect(details!.mode).toBe("enforce");
  });

  it("does not claim a promotion that did not happen", async () => {
    // UPDATE matched nothing (already listed) → no event. An event asserting a
    // listing change that never occurred is the same lie as a quarantine
    // without its evidence, and both consumers would read it as fact.
    const stub = makeStub({ queue: [{}, [], { count: 0 }, {}] });
    const result = await runMigration0100_relistUrlToMarkdown(stub);
    expect(result.rows_affected).toBe(0);
    expect(stub.renderedSql.join(" | ")).not.toMatch(/insert into health_monitor_events/i);
    expect(result.outcome).toMatch(/no change/);
  });

  it("never fires twice — a later quarantine is not undone on the next deploy", async () => {
    const stub = makeStub({ queue: [{}, applied()] });
    const result = await runMigration0100_relistUrlToMarkdown(stub);
    expect(result.rows_affected).toBe(0);
    const joined = stub.renderedSql.join(" | ").toLowerCase();
    expect(joined).not.toMatch(/update capabilities/);
    expect(joined).not.toMatch(/insert into health_monitor_events/);
    expect(result.outcome).toMatch(/already applied/);
  });

  it("cannot produce the half-quarantine state the WP8 constraint forbids", async () => {
    // capabilities_no_half_quarantine is CHECK (NOT (is_active AND NOT visible
    // AND x402_enabled)). Setting x402_enabled without visible in the same
    // statement would abort the UPDATE, and a throwing block aborts boot.
    const stub = makeStub({ queue: [{}, [], { count: 1 }, {}, {}] });
    await runMigration0100_relistUrlToMarkdown(stub);
    const update = stub.renderedSql.find((q) => /update capabilities/i.test(q));
    expect(update).toBeDefined();
    const setClause = update!.slice(update!.toLowerCase().indexOf("set"));
    expect(/visible = true/i.test(setClause) && /x402_enabled = true/i.test(setClause)).toBe(true);
  });
});

describe("startup-migrations — block identity is unique, not just the function name", () => {
  /**
   * Block 0100 (url-to-markdown re-listing) landed on main while WP9 was open,
   * and WP9's block was originally numbered 0100 too. Renaming the function is
   * the visible half of fixing that; the half that matters is the LEDGER ID,
   * because `startup_migration_ledger.block` is a primary key and it is what
   * tells a one-shot block it has already fired. Two blocks sharing an id means
   * whichever runs second reads the other's row and skips its own work forever.
   */
  const BLOCK_ID_RE = /const BLOCK = "([^"]+)"/g;

  it("no two blocks share a ledger id", async () => {
    const { readMigrationsSourceText } = await import("./migration-artifact-audit.js");
    const src = readMigrationsSourceText();
    const ids = [...src.matchAll(BLOCK_ID_RE)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect(new Set(ids).size, `duplicate ledger ids: ${ids.join(", ")}`).toBe(ids.length);
  });

  it("no two blocks share a BlockResult label either", async () => {
    // The label is what the deploy log and the admin endpoint report. Distinct
    // ledger ids with duplicate labels would make the log ambiguous about which
    // migration ran, which is the same failure one layer out.
    const { readMigrationsSourceText } = await import("./migration-artifact-audit.js");
    const src = readMigrationsSourceText();
    // Resolved, not just literal. Four return sites write `block: BLOCK,` where
    // BLOCK is a const -- and one of those four is
    // runMigration0100_relistUrlToMarkdown, the exact block the collision was
    // about. A literals-only regex could not see it, so the invariant was
    // decorative for precisely the case its docstring names. Ninth hollow
    // assertion in this program; this one was decorative from birth rather than
    // broken by a later edit.
    const labels = [...src.matchAll(/^\s*block: "([^"]+)",$/gm)].map((m) => m[1]);
    const constLabels = [...src.matchAll(/const BLOCK = "([^"]+)"/g)].map((m) => m[1]);
    labels.push(...constLabels);
    expect(constLabels.length, "block: BLOCK return sites must be resolvable")
      .toBeGreaterThanOrEqual(2);
    expect(labels).toContain("0100_relistUrlToMarkdown");
    // And every ledger lookup must match its own id EXACTLY. A predicate that
    // loosened to a prefix would make 0101 read main's 0100 row and conclude it
    // had already run -- the ledger collision, arriving through the query
    // instead of through the id. Production's ledger holds 0100 today, so this
    // is not hypothetical.
    // Exact on the block's own id, or on one of block 0132's two named
    // retirement keys (exact keys, written by the build that removed the SQS
    // fields), or block 0162's exact listing key (its once-only listing of
    // officer-pep-screen inside an every_boot block), or block 0170's, the
    // same shape for us-company-data-cobalt, block 0177's, the same shape
    // for keyword-rank-batch, block 0178's once-only relist, or block
    // 0182's exact key per holiday tool, or block 0232's exact relist key for
    // brazilian-company-data. Block 0212 has an exact listing key
    // per openFDA tool, under 0162's name.
    const lookups = [...src.matchAll(/FROM startup_migration_ledger WHERE block = \$\{(?:BLOCK|SQS_RETIREMENT_MARKER|SQS_RETIREMENT_LAST_BEAT|LISTING_LEDGER_KEY|COBALT_LISTING_LEDGER_KEY|KEYWORD_BATCH_LISTING_LEDGER_KEY|COBALT_RELIST_LEDGER_KEY|HOLIDAY_RELIST_LEDGER_KEY|RELIST_LEDGER_KEY_0232)\}/g)];
    const anyLedgerRead = [...src.matchAll(/FROM startup_migration_ledger WHERE /g)];
    expect(lookups.length).toBe(anyLedgerRead.length);
    expect(lookups.length).toBeGreaterThanOrEqual(2);
    expect(labels.length).toBeGreaterThanOrEqual(10);
    // Grouped by NUMBER, not deduped outright: several blocks legitimately
    // return the same label from more than one path (an early skip and a
    // completed run), and 0029/0030 do exactly that. The invariant that matters
    // is that one number never names two different migrations -- which is the
    // collision this describe exists for, arriving as a label rather than a
    // function name.
    const byNumber = new Map<string, Set<string>>();
    for (const label of labels) {
      const n = /^(\d+)_/.exec(label)?.[1];
      if (!n) continue;
      if (!byNumber.has(n)) byNumber.set(n, new Set());
      byNumber.get(n)!.add(label);
    }
    const collisions = [...byNumber.entries()]
      .filter(([, set]) => set.size > 1)
      .map(([n, set]) => `${n}: ${[...set].join(" vs ")}`);
    expect(collisions, `one block number naming two migrations: ${collisions.join("; ")}`).toEqual([]);
  });

  it("every registered block function has a distinct number prefix", () => {
    // The number IS the audit key. Two blocks numbered 0100 make it useless
    // even if their names and ledger ids differ.
    const numbers = BLOCKS.map((fn) => /runMigration(\d+)_/.exec(fn.name)?.[1] ?? fn.name);
    const dupes = numbers.filter((n, i) => numbers.indexOf(n) !== i);
    expect(dupes, `duplicate block numbers: ${dupes.join(", ")}`).toEqual([]);
  });

  it("block numbers only ever increase", () => {
    // A new block taking a number below the highest already registered is the
    // collision this whole describe exists for, arriving from the other side.
    const numbers = BLOCKS.map((fn) => Number(/runMigration(\d+)_/.exec(fn.name)?.[1] ?? "0"));
    const sorted = [...numbers].sort((a, b) => a - b);
    expect(numbers).toEqual(sorted);
    expect(Math.max(...numbers)).toBe(234);
  });
});

describe("startup-migrations — block 0101 runs its one-shot work exactly once", () => {
  /**
   * The DDL is idempotent by construction (CREATE IF NOT EXISTS, trigger created
   * only when absent), so re-running it is a no-op. The part that is NOT safe to
   * repeat is the purge of rows written while the table had no trigger, which is
   * a DELETE. It is gated on the ledger so it can only ever fire on a genuine
   * first install -- otherwise dropping the trigger for maintenance and
   * rebooting would destroy live data.
   */
  it("purges the unprotected era on first install, and never again", async () => {
    // First install: ledger empty, trigger absent, three stray rows.
    const first = makeStub({
      queue: [
        {},            // ensure ledger table
        [],            // ledger SELECT -> no prior run
        {},            // create table
        {}, {}, {},    // three indexes
        {},            // create-or-replace function
        [{ n: 0 }],    // hasImmutableTrigger -> absent
        [{ n: 3 }],    // bounded probe -> 3 stray rows
        { count: 3 },  // DELETE
        {},            // create trigger
        [{ n: 1 }],    // hasImmutableTrigger -> present
        {},            // ledger INSERT
      ],
    });
    const r1 = await runMigration0101_capabilityInvocations(first);
    expect(r1.outcome).toContain("verified");
    expect(r1.outcome).toContain("discarded 3");
    expect(first.renderedSql.join(" | ").toLowerCase()).toContain(
      'delete from "capability_invocations"',
    );

    // Second boot: the ledger already has the row. Even with the trigger somehow
    // absent, nothing is deleted.
    const second = makeStub({
      queue: [
        {},                                   // ensure ledger table
        [{ block: "0101_capability_invocations" }], // prior run recorded
        {},                                   // create table
        {}, {}, {},                           // indexes
        {},                                   // function
        {},                                   // create trigger
        [{ n: 1 }],                           // verification
        {},                                   // ledger INSERT (no-op)
      ],
    });
    const r2 = await runMigration0101_capabilityInvocations(second);
    expect(r2.outcome).toContain("verified");
    expect(r2.outcome).not.toContain("discarded");
    expect(second.renderedSql.join(" | ").toLowerCase()).not.toContain(
      'delete from "capability_invocations"',
    );
  });

  it("refuses rather than bulk-deleting when the unprotected backlog is large", async () => {
    // An unbounded DELETE at boot on a table holding ~6k rows a day is a bulk
    // operation, and DEC-20260504-B says those get a plan and an operator, not a
    // boot path. Refusing defers the block, which leaves the floor on billing
    // rows -- its pre-WP9 behaviour -- and destroys nothing.
    const stub = makeStub({
      queue: [
        {}, [], {}, {}, {}, {}, {},
        [{ n: 0 }],       // trigger absent
        [{ n: 10001 }],   // probe exceeds the ceiling
      ],
    });
    const result = await runMigration0101_capabilityInvocations(stub);
    expect(result.outcome).toContain("deferred to next boot");
    expect(result.outcome).toContain("UNPROTECTED-BACKLOG");
    expect(stub.renderedSql.join(" | ").toLowerCase()).not.toContain(
      'delete from "capability_invocations"',
    );
  });

  it("does not record itself as applied when it fails partway", async () => {
    // A block that failed halfway must not write its ledger row, or the next
    // boot skips the purge gate and the unprotected era becomes permanent.
    const stub = makeStub({
      queue: [
        {}, [], {}, {}, {}, {}, {},
        [{ n: 0 }],   // trigger absent
        [{ n: 0 }],   // nothing to purge
        {},           // create trigger
        [{ n: 0 }],   // verification FAILS -- trigger still absent
      ],
    });
    const result = await runMigration0101_capabilityInvocations(stub);
    expect(result.outcome).toContain("deferred to next boot");
    expect(result.outcome).toContain("UNPROTECTED");
    expect(stub.renderedSql.join(" | ").toLowerCase()).not.toContain(
      "insert into startup_migration_ledger",
    );
  });

  it("writes its ledger row after the verification, not before it", async () => {
    // Order is the whole property. The stub test above only proves the INSERT is
    // absent on the failure path it exercises; if the INSERT moved above the
    // verification it would be absent there too, for the wrong reason, and every
    // future boot would skip the purge gate with the unprotected era intact.
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const src = readFileSync(
      resolve(import.meta.dirname, "../startup-migrations/blocks/0101-capability-invocations.ts"), "utf8");
    const block = src.slice(src.indexOf("export async function runMigration0101_capabilityInvocations"));
    const verify = block.indexOf("if (triggerCount !== 1)");
    const ledger = block.indexOf("INSERT INTO startup_migration_ledger");
    expect(verify).toBeGreaterThan(-1);
    expect(ledger).toBeGreaterThan(-1);
    expect(ledger, "the ledger row must be written after the trigger is verified")
      .toBeGreaterThan(verify);
  });
});

describe("startup-migrations — block 0112 (list the eight free-public-API capabilities)", () => {
  /**
   * The eight PR #518 capabilities were onboarded dark on 2026-09-04 and could
   * not reach automatic promotion: six carried a `dependency_health` assertion
   * on a `status` field their output lacks (a permanent 80% against a 95% bar)
   * and the `free_quota` 24h suite floor put `minTests = 40` about ten days out.
   *
   * The failure modes these tests protect against are asymmetric. Listing
   * without moving `lifecycle_state` sells nothing while reporting success;
   * an event without its flags leaves the floor clamp reading a stale takedown;
   * firing twice would undo a LATER, legitimate quarantine; and widening the
   * rule fix to `cve-details` would delete a correct assertion.
   */
  const applied = () => [{ block: "0112_promoteFreeApiEight" }] as unknown[];
  const eight = () =>
    [
      { slug: "academic-paper-search" },
      { slug: "arxiv-search" },
      { slug: "cve-details" },
      { slug: "hacker-news-search" },
      { slug: "paper-details" },
      { slug: "pubmed-search" },
      { slug: "sec-edgar-filings" },
      { slug: "usgs-earthquake-search" },
    ] as unknown[];

  it("lists all eight and writes one promotion event each", async () => {
    const stub = makeStub({
      queue: [{}, [], { count: 6 }, eight(), {}, {}, {}, {}, {}, {}, {}, {}, {}],
    });
    const result = await runMigration0112_promoteFreeApiEight(stub);
    const events = stub.renderedSql.filter((q) => /insert into health_monitor_events/i.test(q));
    expect(events).toHaveLength(8);
    expect(result.rows_affected).toBe(14); // 8 listed + 6 rules corrected
    expect(result.outcome).toContain("listed 8");
  });

  it("moves lifecycle_state, without which the listing sells nothing", async () => {
    // /x402/* filters lifecycle_state IN ('active','probation') and
    // /v1/capabilities on ('active','degraded'). These rows are 'validating',
    // so flipping visible and x402_enabled alone is a silent no-op that still
    // reports success. This is the single most load-bearing line in the block.
    const stub = makeStub({ queue: [{}, [], { count: 6 }, eight(), ...Array(9).fill({})] });
    await runMigration0112_promoteFreeApiEight(stub);
    const update = stub.renderedSql.find((q) => /update capabilities/i.test(q));
    expect(update).toBeDefined();
    const setClause = update!.slice(update!.toLowerCase().indexOf("set"));
    expect(setClause).toMatch(/lifecycle_state = 'active'/i);
    // and the WP8 half-quarantine CHECK: visible and x402_enabled together.
    expect(/visible = true/i.test(setClause) && /x402_enabled = true/i.test(setClause)).toBe(true);
  });

  it("refuses any capability a vendor suspension has withdrawn", async () => {
    // The known_overlaps note for capabilities.lifecycle_state rests its
    // safety argument on this clause: block 0111 sets deactivation_reason to
    // its suspension marker whenever it withdraws a capability, and running
    // earlier in the same boot it would win. Without this predicate 0112
    // would silently un-suspend a vendor-withdrawn capability on the one boot
    // it fires. Independent review of PR #564 removed the clause and found
    // the whole suite still green — this test closes that.
    const stub = makeStub({ queue: [{}, [], { count: 6 }, eight(), ...Array(9).fill({}) ] });
    await runMigration0112_promoteFreeApiEight(stub);
    const update = stub.renderedSql.find((q) => /update capabilities/i.test(q));
    expect(update).toBeDefined();
    expect(update!.toLowerCase().replace(/\s+/g, " ")).toContain("deactivation_reason is null");
  });

  it("corrects the six fabricated rules and leaves cve-details alone", async () => {
    // cve-details genuinely returns `status` (NVD "Analyzed"), so the same
    // assertion is correct there. usgs-earthquake-search was already
    // auto-remediated to an empty check list. Widening this UPDATE to either
    // would delete a correct rule — bending the substrate, which the Scoring
    // Integrity rule forbids.
    const stub = makeStub({ queue: [{}, [], { count: 6 }, eight(), ...Array(9).fill({})] });
    await runMigration0112_promoteFreeApiEight(stub);
    const fix = stub.renderedSql.find((q) => /update test_suites/i.test(q));
    expect(fix).toBeDefined();
    const scope = fix!.slice(0, fix!.toLowerCase().indexOf("and validation_rules"));
    expect(scope).not.toContain("cve-details");
    expect(scope).not.toContain("usgs-earthquake-search");
    for (const slug of [
      "academic-paper-search",
      "arxiv-search",
      "hacker-news-search",
      "paper-details",
      "pubmed-search",
      "sec-edgar-filings",
    ]) {
      expect(scope).toContain(slug);
    }
    // Exact-match on the whole rules object: a rule edited since is not clobbered.
    expect(fix!).toContain('{"checks":[{"field":"status","operator":"not_null"}]}');
  });

  it("writes the event in the shape the floor clamp and promotion job read", async () => {
    const stub = makeStub({ queue: [{}, [], { count: 6 }, eight(), ...Array(9).fill({})] });
    await runMigration0112_promoteFreeApiEight(stub);
    const insert = stub.renderedSql.find((q) => /insert into health_monitor_events/i.test(q));
    expect(insert!).toContain("promoted_with_x402");
    const boundStrings = stub.captured
      .flatMap((c) => ((c as { queryChunks?: unknown[] }).queryChunks ?? []) as unknown[])
      .filter((v): v is string => typeof v === "string");
    const details = boundStrings
      .map((v) => {
        try {
          return JSON.parse(v) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .find((v) => v !== null && typeof v === "object");
    expect(details, "the promotion event must bind a details payload").toBeTruthy();
    expect(details!.mode).toBe("enforce");
  });

  it("does not claim a promotion that did not happen", async () => {
    const stub = makeStub({ queue: [{}, [], { count: 0 }, [], {}] });
    const result = await runMigration0112_promoteFreeApiEight(stub);
    expect(result.rows_affected).toBe(0);
    expect(stub.renderedSql.join(" | ")).not.toMatch(/insert into health_monitor_events/i);
    expect(result.outcome).toMatch(/no capability listed/);
  });

  it("never fires twice — a later quarantine is not undone on the next deploy", async () => {
    const stub = makeStub({ queue: [{}, applied()] });
    const result = await runMigration0112_promoteFreeApiEight(stub);
    expect(result.rows_affected).toBe(0);
    const joined = stub.renderedSql.join(" | ").toLowerCase();
    expect(joined).not.toMatch(/update capabilities/);
    expect(joined).not.toMatch(/update test_suites/);
    expect(joined).not.toMatch(/insert into health_monitor_events/);
    expect(result.outcome).toMatch(/already applied/);
  });
});

describe("startup-migrations: block 0114 (release corrected dependency_health fixtures)", () => {
  // The three rows this block targets, as the UPDATE ... RETURNING would hand
  // back in production. Order matches the WHERE clause's IN list.
  const releasedRows = () =>
    [
      { id: "dae1b5b2-f8fd-4ac8-9c23-300d27d6ac5d", capability_slug: "irish-company-data", test_type: "dependency_health" },
      { id: "c5260ec7-f02d-4d37-afc9-10e9a90f3497", capability_slug: "lithuanian-company-data", test_type: "dependency_health" },
      { id: "79197c2f-be82-4c2d-8f55-0f472768a48c", capability_slug: "swiss-company-data", test_type: "dependency_health" },
    ] as unknown[];

  it("releases all three suites, rewrites input to the corrected value, and writes one event each", async () => {
    const stub = makeStub({ queue: [{}, [], releasedRows(), {}, {}, {}, {}] });
    const result = await runMigration0114_releaseCorrectedDependencyHealthFixtures(stub);
    expect(result.rows_affected).toBe(3);
    expect(result.outcome).toContain("released 3");

    const update = stub.renderedSql.find((q) => /update test_suites/i.test(q));
    expect(update).toBeDefined();
    // The corrected values, verified live against each registry before this
    // block was written, see the block's own doc comment.
    expect(update!).toContain("513174");
    expect(update!).toContain("304151376");
    expect(update!).toContain("CHE-101.602.521");
    expect(update!.toLowerCase()).toContain("test_status = 'normal'");
    expect(update!.toLowerCase()).toContain("quarantine_reason = null");
    expect(update!.toLowerCase()).toContain("fixture_recapture_failures = 0");
    expect(update!.toLowerCase()).toContain("test_mode = 'live'");

    const events = stub.renderedSql.filter((q) => /insert into health_monitor_events/i.test(q));
    expect(events).toHaveLength(3);
  });

  // Exact predicate: cannot touch a row outside the three named slugs, and
  // cannot touch a different test_type on one of those three slugs.
  it("scopes the UPDATE to exactly the three named slugs and dependency_health only", async () => {
    const stub = makeStub({ queue: [{}, [], releasedRows(), {}, {}, {}, {}] });
    await runMigration0114_releaseCorrectedDependencyHealthFixtures(stub);
    const update = stub.renderedSql.find((q) => /update test_suites/i.test(q))!;
    const whereClause = update.slice(update.toLowerCase().indexOf("where"));
    expect(whereClause).toContain("test_type = 'dependency_health'");
    expect(whereClause).toContain("quarantine_reason LIKE 'fixture_recapture_exhausted:%'");
    for (const slug of ["irish-company-data", "lithuanian-company-data", "swiss-company-data"]) {
      expect(whereClause).toContain(slug);
    }
    // An unrelated capability's row is never named in the predicate, so the
    // WHERE clause cannot match it regardless of its own quarantine_reason.
    expect(whereClause).not.toContain("canadian-company-data");
    expect(whereClause).not.toContain("spanish-company-data");
  });

  it("does not claim a release when no matching quarantined suite remains", async () => {
    const stub = makeStub({ queue: [{}, [], [], {}] });
    const result = await runMigration0114_releaseCorrectedDependencyHealthFixtures(stub);
    expect(result.rows_affected).toBe(0);
    expect(stub.renderedSql.join(" | ")).not.toMatch(/insert into health_monitor_events/i);
    expect(result.outcome).toMatch(/no matching quarantined/);
  });

  it("never fires twice, idempotent on a second boot", async () => {
    const stub = makeStub({ queue: [{}, [{ block: "0114_releaseCorrectedDependencyHealthFixtures" }]] });
    const result = await runMigration0114_releaseCorrectedDependencyHealthFixtures(stub);
    expect(result.rows_affected).toBe(0);
    const joined = stub.renderedSql.join(" | ").toLowerCase();
    expect(joined).not.toMatch(/update test_suites/);
    expect(joined).not.toMatch(/insert into health_monitor_events/);
    expect(result.outcome).toMatch(/already applied/);
  });
});

describe("startup-migrations: block 0115 (resync canadian-company-data dependency_health)", () => {
  const releasedRow = () =>
    [{ id: "3f22ab0f-2bad-4dc6-a85d-ef0278d676c3", capability_slug: "canadian-company-data", test_type: "dependency_health" }] as unknown[];

  it("rewrites the stale corporation number to the manifest's corrected value and writes one event", async () => {
    const stub = makeStub({ queue: [{}, [], releasedRow(), {}, {}] });
    const result = await runMigration0115_resyncCanadianCompanyDataDependencyHealth(stub);
    expect(result.rows_affected).toBe(1);
    expect(result.outcome).toContain("resynced 1");

    const update = stub.renderedSql.find((q) => /update test_suites/i.test(q));
    expect(update).toBeDefined();
    // The corrected value, verified live against the Corporations Canada
    // API before this block was written (see the block's own doc comment).
    expect(update!).toContain("1007");
    expect(update!.toLowerCase()).toContain("test_mode = 'live'");
    // The stale literal in the predicate, not just the corrected one in SET.
    expect(update!).toContain("2408951");

    const events = stub.renderedSql.filter((q) => /insert into health_monitor_events/i.test(q));
    expect(events).toHaveLength(1);
    expect(events[0]).toContain("auto_fix");
  });

  // Exact predicate: matches on capability_slug, test_type, AND the exact
  // stale input literal, so it cannot touch a different capability, a
  // different test_type on this capability, or this capability's row once
  // it no longer holds the stale value.
  it("scopes the UPDATE to canadian-company-data, dependency_health, and the exact stale input", async () => {
    const stub = makeStub({ queue: [{}, [], releasedRow(), {}, {}] });
    await runMigration0115_resyncCanadianCompanyDataDependencyHealth(stub);
    const update = stub.renderedSql.find((q) => /update test_suites/i.test(q))!;
    const whereClause = update.slice(update.toLowerCase().indexOf("where"));
    expect(whereClause).toContain("test_type = 'dependency_health'");
    expect(whereClause).toContain("capability_slug = 'canadian-company-data'");
    expect(whereClause).toContain("2408951");
    // An unrelated capability is never named in the predicate.
    expect(whereClause).not.toContain("spanish-company-data");
    expect(whereClause).not.toContain("german-company-data");
  });

  it("does not claim a resync when no matching stale input remains", async () => {
    const stub = makeStub({ queue: [{}, [], [], {}] });
    const result = await runMigration0115_resyncCanadianCompanyDataDependencyHealth(stub);
    expect(result.rows_affected).toBe(0);
    expect(stub.renderedSql.join(" | ")).not.toMatch(/insert into health_monitor_events/i);
    expect(result.outcome).toMatch(/no matching stale/);
  });

  it("never fires twice, idempotent on a second boot", async () => {
    const stub = makeStub({ queue: [{}, [{ block: "0115_resyncCanadianCompanyDataDependencyHealth" }]] });
    const result = await runMigration0115_resyncCanadianCompanyDataDependencyHealth(stub);
    expect(result.rows_affected).toBe(0);
    const joined = stub.renderedSql.join(" | ").toLowerCase();
    expect(joined).not.toMatch(/update test_suites/);
    expect(joined).not.toMatch(/insert into health_monitor_events/);
    expect(result.outcome).toMatch(/already applied/);
  });
});

describe("startup-migrations: block 0116 (resync spanish-company-data dependency_health)", () => {
  const releasedRow = () =>
    [{ id: "f7f09533-7ff9-4ef7-957d-46d4bbd903bc", capability_slug: "spanish-company-data", test_type: "dependency_health" }] as unknown[];

  it("rewrites the refused company name to the manifest's NIF and writes one event", async () => {
    const stub = makeStub({ queue: [{}, [], releasedRow(), {}, {}] });
    const result = await runMigration0116_resyncSpanishCompanyDataDependencyHealth(stub);
    expect(result.rows_affected).toBe(1);
    expect(result.outcome).toContain("resynced 1");

    const update = stub.renderedSql.find((q) => /update test_suites/i.test(q));
    expect(update).toBeDefined();
    const setClause = update!.slice(0, update!.toLowerCase().indexOf("where"));
    // The corrected value, verified live on 2026-09-17 and 2026-09-18.
    expect(setClause).toContain('{"nif":"A20072302"}');
    expect(setClause.toLowerCase()).toContain("test_mode = 'live'");
    expect(setClause.toLowerCase()).toContain("baseline_output = null");

    const events = stub.renderedSql.filter((q) => /insert into health_monitor_events/i.test(q));
    expect(events).toHaveLength(1);
    expect(events[0]).toContain("auto_fix");
  });

  it("scopes the UPDATE to spanish-company-data, dependency_health, and the exact stale input", async () => {
    const stub = makeStub({ queue: [{}, [], releasedRow(), {}, {}] });
    await runMigration0116_resyncSpanishCompanyDataDependencyHealth(stub);
    const update = stub.renderedSql.find((q) => /update test_suites/i.test(q))!;
    const whereClause = update.slice(update.toLowerCase().indexOf("where"));
    expect(whereClause).toContain("test_type = 'dependency_health'");
    expect(whereClause).toContain("capability_slug = 'spanish-company-data'");
    // The stale literal, so the known_answer and schema_check suites that
    // already hold the NIF, and this suite once resynced, never match.
    expect(whereClause).toContain('{"company_name":"Telefonica"}');
    expect(whereClause).not.toContain("german-company-data");
    expect(whereClause).not.toContain("canadian-company-data");
  });

  it("does not claim a resync when no matching stale input remains", async () => {
    const stub = makeStub({ queue: [{}, [], [], {}] });
    const result = await runMigration0116_resyncSpanishCompanyDataDependencyHealth(stub);
    expect(result.rows_affected).toBe(0);
    expect(stub.renderedSql.join(" | ")).not.toMatch(/insert into health_monitor_events/i);
    expect(result.outcome).toMatch(/no matching stale/);
  });

  it("never fires twice, idempotent on a second boot", async () => {
    const stub = makeStub({ queue: [{}, [{ block: "0116_resyncSpanishCompanyDataDependencyHealth" }]] });
    const result = await runMigration0116_resyncSpanishCompanyDataDependencyHealth(stub);
    expect(result.rows_affected).toBe(0);
    const joined = stub.renderedSql.join(" | ").toLowerCase();
    expect(joined).not.toMatch(/update test_suites/);
    expect(joined).not.toMatch(/insert into health_monitor_events/);
    expect(result.outcome).toMatch(/already applied/);
  });

  it("no captured statement binds a Date or Buffer (DEC-20260504-A bind-encoder shape)", async () => {
    const stub = makeStub({ queue: [{}, [], releasedRow(), {}, {}] });
    await runMigration0116_resyncSpanishCompanyDataDependencyHealth(stub);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      expect(chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c))).toEqual([]);
    }
  });
});

describe("startup-migrations: block 0117 (clear standing catalogue alerts)", () => {
  const CZ = [
    "cz-bank-account-validate", "cz-birth-number-validate", "cz-datova-schranka-id-validate",
    "cz-ico-validate", "cz-unreliable-vat-payer",
  ];
  const geoRows = () => CZ.map((slug) => ({ slug })) as unknown[];
  const fixtureRows = () =>
    ["16b0562f-f3b4-4304-99f3-efa2958f584d", "cbfe8595-ff75-4785-aa51-21e3b5f81287", "7cc6d880-79d2-46e8-a248-3277f55cdab3"]
      .map((id) => ({ id, capability_slug: "adverse-media-check", test_type: "known_answer" })) as unknown[];

  it("fills geography, renames the alias input, and writes one event", async () => {
    const stub = makeStub({ queue: [{}, [], geoRows(), fixtureRows(), {}, {}] });
    const result = await runMigration0117_clearStandingCatalogueAlerts(stub);
    expect(result.rows_affected).toBe(8);
    expect(result.outcome).toContain("5 capability");
    expect(result.outcome).toContain("3 known_answer");
    const events = stub.renderedSql.filter((q) => /insert into health_monitor_events/i.test(q));
    expect(events).toHaveLength(1);
    expect(events[0]).toContain("auto_fix");
  });

  it("only fills a NULL geography, only for the five Czech slugs", async () => {
    const stub = makeStub({ queue: [{}, [], geoRows(), fixtureRows(), {}, {}] });
    await runMigration0117_clearStandingCatalogueAlerts(stub);
    const update = stub.renderedSql.find((q) => /update capabilities/i.test(q))!;
    expect(update).toContain("geography = 'eu'");
    const where = update.slice(update.toLowerCase().indexOf("where"));
    expect(where.toLowerCase()).toContain("geography is null");
    for (const slug of CZ) expect(where).toContain(`'${slug}'`);
    // The sibling that already holds 'eu' is never a target.
    expect(where).not.toContain("'cz-company-data'");
  });

  it("scopes the fixture rewrite to adverse-media-check known_answer and the exact stale literals", async () => {
    const stub = makeStub({ queue: [{}, [], geoRows(), fixtureRows(), {}, {}] });
    await runMigration0117_clearStandingCatalogueAlerts(stub);
    const update = stub.renderedSql.find((q) => /update test_suites/i.test(q))!;
    expect(update).toContain("jsonb_build_object('name', input->>'entity_name')");
    const where = update.slice(update.toLowerCase().indexOf("where"));
    expect(where).toContain("capability_slug = 'adverse-media-check'");
    expect(where).toContain("test_type = 'known_answer'");
    expect(where).toContain('{"entity_name":"Wirecard AG"}');
    expect(where).toContain('{"entity_name":"Spotify Technology SA"}');
    expect(where).not.toContain("aml-risk-score");
    expect(where).not.toContain("vasp");
  });

  it("does not claim a fix when nothing matches", async () => {
    const stub = makeStub({ queue: [{}, [], [], [], {}] });
    const result = await runMigration0117_clearStandingCatalogueAlerts(stub);
    expect(result.rows_affected).toBe(0);
    expect(stub.renderedSql.join(" | ")).not.toMatch(/insert into health_monitor_events/i);
    expect(result.outcome).toMatch(/no matching/);
  });

  it("never fires twice, idempotent on a second boot", async () => {
    const stub = makeStub({ queue: [{}, [{ block: "0117_clearStandingCatalogueAlerts" }]] });
    const result = await runMigration0117_clearStandingCatalogueAlerts(stub);
    expect(result.rows_affected).toBe(0);
    const joined = stub.renderedSql.join(" | ").toLowerCase();
    expect(joined).not.toMatch(/update capabilities/);
    expect(joined).not.toMatch(/update test_suites/);
    expect(result.outcome).toMatch(/already applied/);
  });

  it("no captured statement binds a Date or Buffer (DEC-20260504-A bind-encoder shape)", async () => {
    const stub = makeStub({ queue: [{}, [], geoRows(), fixtureRows(), {}, {}] });
    await runMigration0117_clearStandingCatalogueAlerts(stub);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      expect(chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c))).toEqual([]);
    }
  });
});

describe("startup-migrations: block 0118 (clear the false Danish breaker success)", () => {
  const cleared = () => [{ capability_slug: "danish-company-data" }] as unknown[];

  it("clears last_success_at on the one row and writes one event", async () => {
    const stub = makeStub({ queue: [{}, [], cleared(), {}, {}] });
    const result = await runMigration0118_clearDanishFalseBreakerSuccess(stub);
    expect(result.rows_affected).toBe(1);
    expect(result.outcome).toMatch(/cleared the false last_success_at/);
    const events = stub.renderedSql.filter((q) => /insert into health_monitor_events/i.test(q));
    expect(events).toHaveLength(1);
    expect(events[0]).toContain("auto_fix");
  });

  it("only nulls last_success_at, and never invents a failure", async () => {
    const stub = makeStub({ queue: [{}, [], cleared(), {}, {}] });
    await runMigration0118_clearDanishFalseBreakerSuccess(stub);
    const update = stub.renderedSql.find((q) => /update capability_health/i.test(q))!;
    const set = update.slice(update.toLowerCase().indexOf("set"), update.toLowerCase().indexOf("where"));
    expect(set.replace(/\s+/g, " ").trim()).toBe("SET last_success_at = NULL");
    expect(update).not.toMatch(/total_failures|last_failure_at|consecutive_failures|state\s*=\s*'open'/i);
  });

  it("scopes the write to the Danish row still holding the false timestamp", async () => {
    const stub = makeStub({ queue: [{}, [], cleared(), {}, {}] });
    await runMigration0118_clearDanishFalseBreakerSuccess(stub);
    const update = stub.renderedSql.find((q) => /update capability_health/i.test(q))!;
    const where = update.slice(update.toLowerCase().indexOf("where"));
    expect(where).toContain("capability_slug = 'danish-company-data'");
    expect(where).toContain("state = 'closed'");
    expect(where).toContain("total_successes = 0");
    // A one-second window around the false value: a genuine later success
    // (or any other timestamp) never matches.
    expect(where).toContain("last_success_at >= '2026-08-12T22:38:22Z'");
    expect(where).toContain("last_success_at <  '2026-08-12T22:38:23Z'");
  });

  it("does not claim a fix when nothing matches", async () => {
    const stub = makeStub({ queue: [{}, [], [], {}] });
    const result = await runMigration0118_clearDanishFalseBreakerSuccess(stub);
    expect(result.rows_affected).toBe(0);
    expect(stub.renderedSql.join(" | ")).not.toMatch(/insert into health_monitor_events/i);
    expect(result.outcome).toMatch(/no matching/);
  });

  it("never fires twice, idempotent on a second boot", async () => {
    const stub = makeStub({ queue: [{}, [{ block: "0118_clearDanishFalseBreakerSuccess" }]] });
    const result = await runMigration0118_clearDanishFalseBreakerSuccess(stub);
    expect(result.rows_affected).toBe(0);
    expect(stub.renderedSql.join(" | ").toLowerCase()).not.toMatch(/update capability_health/);
    expect(result.outcome).toMatch(/already applied/);
  });

  it("no captured statement binds a Date or Buffer (DEC-20260504-A bind-encoder shape)", async () => {
    const stub = makeStub({ queue: [{}, [], cleared(), {}, {}] });
    await runMigration0118_clearDanishFalseBreakerSuccess(stub);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      expect(chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c))).toEqual([]);
    }
  });
});

describe("startup-migrations: block 0119 (resync german-company-data dependency_health)", () => {
  const releasedRow = () =>
    [{ id: "69a00c0a-7eeb-4e9e-b6ad-e6314ac3a2be", capability_slug: "german-company-data", test_type: "dependency_health" }] as unknown[];

  it("rewrites the refused company name to the manifest's SAP SE and writes one event", async () => {
    const stub = makeStub({ queue: [{}, [], releasedRow(), {}, {}] });
    const result = await runMigration0119_resyncGermanCompanyDataDependencyHealth(stub);
    expect(result.rows_affected).toBe(1);
    expect(result.outcome).toContain("resynced 1");

    const update = stub.renderedSql.find((q) => /update test_suites/i.test(q));
    expect(update).toBeDefined();
    const setClause = update!.slice(0, update!.toLowerCase().indexOf("where"));
    // The manifest's health_check_input, passing live in production's
    // schema_check suite on 2026-10-07.
    expect(setClause).toContain('{"company_name":"SAP SE"}');
    expect(setClause.toLowerCase()).toContain("test_mode = 'live'");
    expect(setClause.toLowerCase()).toContain("baseline_output = null");

    const events = stub.renderedSql.filter((q) => /insert into health_monitor_events/i.test(q));
    expect(events).toHaveLength(1);
    expect(events[0]).toContain("auto_fix");
  });

  it("scopes the UPDATE to german-company-data, dependency_health, and the exact stale input", async () => {
    const stub = makeStub({ queue: [{}, [], releasedRow(), {}, {}] });
    await runMigration0119_resyncGermanCompanyDataDependencyHealth(stub);
    const update = stub.renderedSql.find((q) => /update test_suites/i.test(q))!;
    const whereClause = update.slice(update.toLowerCase().indexOf("where"));
    expect(whereClause).toContain("test_type = 'dependency_health'");
    expect(whereClause).toContain("capability_slug = 'german-company-data'");
    // The stale literal, so the known_answer and schema_check suites that
    // already hold SAP SE, and this suite once resynced, never match.
    expect(whereClause).toContain('{"company_name":"Google"}');
    expect(whereClause).not.toContain("SAP SE");
    expect(whereClause).not.toContain("spanish-company-data");
  });

  it("does not claim a resync when no matching stale input remains", async () => {
    const stub = makeStub({ queue: [{}, [], [], {}] });
    const result = await runMigration0119_resyncGermanCompanyDataDependencyHealth(stub);
    expect(result.rows_affected).toBe(0);
    expect(stub.renderedSql.join(" | ")).not.toMatch(/insert into health_monitor_events/i);
    expect(result.outcome).toMatch(/no matching stale/);
  });

  it("never fires twice, idempotent on a second boot", async () => {
    const stub = makeStub({ queue: [{}, [{ block: "0119_resyncGermanCompanyDataDependencyHealth" }]] });
    const result = await runMigration0119_resyncGermanCompanyDataDependencyHealth(stub);
    expect(result.rows_affected).toBe(0);
    const joined = stub.renderedSql.join(" | ").toLowerCase();
    expect(joined).not.toMatch(/update test_suites/);
    expect(joined).not.toMatch(/insert into health_monitor_events/);
    expect(result.outcome).toMatch(/already applied/);
  });

  it("no captured statement binds a Date or Buffer (DEC-20260504-A bind-encoder shape)", async () => {
    const stub = makeStub({ queue: [{}, [], releasedRow(), {}, {}] });
    await runMigration0119_resyncGermanCompanyDataDependencyHealth(stub);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      expect(chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c))).toEqual([]);
    }
  });
});

describe("startup-migrations: block 0120 (declare fear-greed-index attribution)", () => {
  const updatedRow = () => [{ slug: "fear-greed-index" }] as unknown[];

  it("adds attribution as guaranteed and as a string property, merging rather than replacing", async () => {
    const stub = makeStub({ queue: [{}, [], updatedRow(), {}] });
    const result = await runMigration0120_declareFearGreedAttribution(stub);
    expect(result.rows_affected).toBe(1);
    expect(result.outcome).toContain("now declares attribution");

    const update = stub.renderedSql.find((q) => /update capabilities/i.test(q));
    expect(update).toBeDefined();
    const setClause = update!.slice(0, update!.toLowerCase().indexOf("where"));
    // Merge (||) and jsonb_set, so the six existing keys survive.
    expect(setClause).toContain(`|| '{"attribution":"guaranteed"}'::jsonb`);
    expect(setClause).toContain("'{properties,attribution}'");
    expect(setClause).toContain(`'{"type":"string"}'::jsonb`);
  });

  it("scopes the UPDATE to fear-greed-index and to a row still missing the declaration", async () => {
    const stub = makeStub({ queue: [{}, [], updatedRow(), {}] });
    await runMigration0120_declareFearGreedAttribution(stub);
    const update = stub.renderedSql.find((q) => /update capabilities/i.test(q))!;
    const whereClause = update.slice(update.toLowerCase().indexOf("where"));
    expect(whereClause).toContain("slug = 'fear-greed-index'");
    expect(whereClause).toContain("? 'attribution'");
    expect(whereClause).toContain("? 'properties'");
  });

  it("is disjoint from M050: fear-greed-index has no entry in CAPABILITY_OUTPUT_CONTRACTS", async () => {
    const { CAPABILITY_OUTPUT_CONTRACTS } = await import("./capability-output-contracts.js");
    expect(Object.keys(CAPABILITY_OUTPUT_CONTRACTS)).not.toContain("fear-greed-index");
  });

  it("does not claim a change when the row already declares it", async () => {
    const stub = makeStub({ queue: [{}, [], [], {}] });
    const result = await runMigration0120_declareFearGreedAttribution(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no change/);
  });

  it("never fires twice, idempotent on a second boot", async () => {
    const stub = makeStub({ queue: [{}, [{ block: "0120_declareFearGreedAttribution" }]] });
    const result = await runMigration0120_declareFearGreedAttribution(stub);
    expect(result.rows_affected).toBe(0);
    expect(stub.renderedSql.join(" | ").toLowerCase()).not.toMatch(/update capabilities/);
    expect(result.outcome).toMatch(/already applied/);
  });

  it("no captured statement binds a Date or Buffer (DEC-20260504-A bind-encoder shape)", async () => {
    const stub = makeStub({ queue: [{}, [], updatedRow(), {}] });
    await runMigration0120_declareFearGreedAttribution(stub);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      expect(chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c))).toEqual([]);
    }
  });
});

describe("startup-migrations: block 0121 (Phase 0 catalogue repairs)", () => {
  const rows = (n: number, key = "slug") => Array.from({ length: n }, (_, i) => ({ [key]: `r${i}` })) as unknown[];
  // CREATE, ledger SELECT, DK delist, DELETE step, reorder, relist, bundles, caps, 5 descriptions, ledger INSERT.
  const fullQueue = () => [
    {}, [], rows(4), rows(1, "id"), {}, rows(1), rows(15), rows(3),
    rows(1), rows(1), rows(1), rows(1), rows(1), {},
  ];

  it("runs once: a ledgered block makes no writes on later boots", async () => {
    const stub = makeStub({ queue: [{}, [{ block: "0121_phase0CatalogueRepairs" }]] });
    const result = await runMigration0121_phase0CatalogueRepairs(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toContain("already applied once");
    expect(stub.renderedSql.some((q) => /^\s*(update|delete|insert)/i.test(q))).toBe(false);
  });

  it("applies all four repairs and records itself last", async () => {
    const stub = makeStub({ queue: fullQueue() });
    const result = await runMigration0121_phase0CatalogueRepairs(stub);
    expect(result.rows_affected).toBe(4 + 1 + 1 + 15 + 3 + 5);
    expect(result.outcome).toContain("4 Danish bundle(s) delisted");
    expect(result.outcome).toContain("1 description corrected (bundle stays inactive)");
    expect(result.outcome).toContain("15 bundle(s) and 3 capability(ies) put on x402");
    expect(result.outcome).toContain("5 description(s) narrowed");
    expect(stub.renderedSql.some((q) => /set step_order = 13/i.test(q))).toBe(true);
    expect(stub.renderedSql[stub.renderedSql.length - 1]).toMatch(/insert into startup_migration_ledger/i);
  });

  it("renumbers even when a retry finds the dead step already gone, never into an occupied slot", async () => {
    const queue = fullQueue();
    queue.splice(3, 1, []); // the DELETE already ran on an earlier, failed boot
    const stub = makeStub({ queue });
    await runMigration0121_phase0CatalogueRepairs(stub);
    const renumber = stub.renderedSql.find((q) => /set step_order = 13/i.test(q));
    expect(renumber).toBeDefined();
    const where = renumber!.toLowerCase().replace(/\s+/g, " ");
    expect(where).toContain("step_order = 14");
    expect(where).toContain("capability_slug = 'risk-narrative-generate'");
    expect(where).toContain("slug = 'kyb-complete-se'");
    expect(where).toContain("not exists");
    expect(where).toContain("s2.step_order = 13");
  });

  it("removes the dead step and corrects the copy, but never switches a solution on itself", async () => {
    const stub = makeStub({ queue: fullQueue() });
    await runMigration0121_phase0CatalogueRepairs(stub);
    const deleteAt = stub.renderedSql.findIndex((q) => /delete from solution_steps/i.test(q));
    expect(deleteAt).toBeGreaterThan(-1);
    expect(stub.renderedSql[deleteAt]).toContain("'credit-report-summary'");
    expect(stub.renderedSql[deleteAt]).toContain("'kyb-complete-se'");
    const recopy = stub.renderedSql.find((q) => /update solutions/i.test(q) && /long_description/i.test(q))!;
    expect(recopy.toLowerCase().replace(/\s+/g, " ")).toContain("and long_description = $");
    // Activation belongs to the shared predicate (solution-activation.ts), not to this block.
    const setClauses = stub.renderedSql
      .filter((q) => /update solutions/i.test(q))
      .map((q) => q.slice(0, q.toLowerCase().indexOf("where")));
    expect(setClauses.some((q) => /is_active\s*=\s*true/i.test(q))).toBe(false);
  });

  it("binds no array, Date or Buffer parameter (the boot crash-loop class)", async () => {
    const stub = makeStub({ queue: fullQueue() });
    await runMigration0121_phase0CatalogueRepairs(stub);
    for (const q of stub.captured) {
      for (const p of dialect.sqlToQuery(q).params) {
        expect(Array.isArray(p)).toBe(false);
        expect(p instanceof Date).toBe(false);
        expect(Buffer.isBuffer(p)).toBe(false);
      }
    }
    expect(stub.renderedSql.some((q) => /\bany\s*\(/i.test(q))).toBe(false);
  });

  it("guards every write on the row's current state", async () => {
    const stub = makeStub({ queue: fullQueue() });
    await runMigration0121_phase0CatalogueRepairs(stub);
    const sqls = stub.renderedSql.map((q) => q.toLowerCase().replace(/\s+/g, " "));
    const delist = sqls.find((q) => q.includes("update solutions") && q.includes("is_active = false,"))!;
    expect(delist).toContain("and is_active = true");
    const caps = sqls.find((q) => q.includes("update capabilities") && q.includes("x402_enabled = true"))!;
    expect(caps).toContain("visible = true");
    expect(caps).toContain("x402_enabled = false");
    expect(caps).toContain("deactivation_reason is null");
    const descriptions = sqls.filter((q) => q.includes("set description"));
    expect(descriptions).toHaveLength(5);
    for (const q of descriptions) expect(q).toContain("starts_with(description");
  });

  it("touches only the intended slugs, and the narrowed copy claims nothing unserved", () => {
    expect(PHASE0_X402_BUNDLE_SLUGS).toHaveLength(15);
    for (const slug of PHASE0_X402_BUNDLE_SLUGS) expect(slug).toMatch(/^(kyb-essentials|kyb-complete|invoice-verify)-(at|gr|hr|ie|sg)$/);
    for (const slug of PHASE0_DK_BUNDLE_SLUGS) expect(PHASE0_X402_BUNDLE_SLUGS).not.toContain(slug);
    for (const [, [, next]] of Object.entries(PHASE0_NARROWED_DESCRIPTIONS)) {
      expect(next).not.toMatch(/Base|Arbitrum|Optimism|Polygon|BNB|France|USAJOBS/);
    }
    expect(KYB_COMPLETE_SE_NEW_LONG_DESCRIPTION).not.toMatch(/credit/i);
    expect(KYB_COMPLETE_SE_OLD_LONG_DESCRIPTION).toMatch(/credit report summary/);
  });
});

describe("startup-migrations: block 0122 (DQ-36 sanctions source copy)", () => {
  it("runs once", async () => {
    const stub = makeStub({ queue: [{}, [{ block: "0122_correctSanctionsSourceCopy" }]] });
    const result = await runMigration0122_correctSanctionsSourceCopy(stub);
    expect(result.rows_affected).toBe(0);
    expect(stub.renderedSql.some((q) => /^\s*update/i.test(q))).toBe(false);
  });

  it("rewrites only sanctions-check, and only while it still carries the OFSI wording", async () => {
    const stub = makeStub({ queue: [{}, [], [{ slug: "sanctions-check" }], [{ slug: "sanctions-check" }], {}] });
    const result = await runMigration0122_correctSanctionsSourceCopy(stub);
    expect(result.rows_affected).toBe(2);
    const updates = stub.captured.filter((q) => /update capabilities/i.test(dialect.sqlToQuery(q).sql));
    expect(updates).toHaveLength(2);
    for (const q of updates) {
      const { sql: text, params } = dialect.sqlToQuery(q);
      expect(text).toContain("slug = 'sanctions-check'");
      expect(params.some((p) => typeof p === "string" && p.includes("UK OFSI"))).toBe(true);
      expect(params.some((p) => typeof p === "string" && p.includes("UK Sanctions List"))).toBe(true);
      for (const p of params) expect(Array.isArray(p) || p instanceof Date).toBe(false);
    }
  });

  it("the manifest carries 0122's data_source, and block 0123's description, which is guarded on 0122's", async () => {
    // The description pin moved on 2026-10-26: block 0123 (catalogue copy)
    // rewrites sanctions-check's description, guarded on exactly the text 0122
    // wrote, so the manifest now matches 0123's target. data_source is
    // untouched by 0123. Its pin moved on 2026-11-07: block 0149 (DQ-46)
    // rewrites it, guarded on exactly the text 0122 wrote, so the manifest now
    // matches 0149's target (startup-migration-0149.test.ts pins that).
    const { readFileSync } = await import("node:fs");
    const yaml = (await import("js-yaml")).default;
    const manifest = yaml.load(
      readFileSync(new URL("../../../../manifests/sanctions-check.yaml", import.meta.url), "utf8"),
    ) as { description: string; data_source: string };
    const row0123 = CATALOGUE_COPY_0123_CAPABILITIES.find((r) => r.slug === "sanctions-check")!;
    expect(row0123.old_description).toBe(DQ36_NEW_SANCTIONS_DESCRIPTION);
    expect(manifest.description).toBe(latestDescriptions.get("sanctions-check") ?? row0123.description);
    expect(manifest.data_source).toBe(DQ46_NEW_SANCTIONS_DATA_SOURCE);
    expect(DQ46_OLD_SANCTIONS_DATA_SOURCE).toBe(DQ36_NEW_SANCTIONS_DATA_SOURCE);
  });

  it("the new copy no longer names OFSI and keeps everything else", () => {
    expect(DQ36_NEW_SANCTIONS_DESCRIPTION).not.toMatch(/OFSI/);
    expect(DQ36_NEW_SANCTIONS_DATA_SOURCE).not.toMatch(/OFSI/);
    expect(DQ36_NEW_SANCTIONS_DESCRIPTION.replace("the UK Sanctions List", "UK OFSI")).toBe(DQ36_OLD_SANCTIONS_DESCRIPTION);
    expect(DQ36_NEW_SANCTIONS_DATA_SOURCE.replace("UK Sanctions List", "UK OFSI")).toBe(DQ36_OLD_SANCTIONS_DATA_SOURCE);
  });
});

describe("startup-migrations: block 0123 (catalogue copy)", () => {
  const nameRows = CATALOGUE_COPY_0123_CAPABILITIES.filter((r) => r.old_name !== r.name);
  const descriptionRows = CATALOGUE_COPY_0123_CAPABILITIES.filter((r) => r.old_description !== r.description);
  const solutionRows = (column: string) =>
    CATALOGUE_COPY_0123_SOLUTIONS.filter((r) => r.column === column && r.old_value !== r.value);
  const solDesc = solutionRows("description");
  const solLong = solutionRows("long_description");
  const solAgent = solutionRows("agent_description");
  const slugs = (n: number) => Array.from({ length: n }, (_, i) => ({ slug: `s${i}` })) as unknown[];
  // CREATE, ledger SELECT, the five UPDATEs (name, description, solution description,
  // long_description, agent_description), ledger INSERT.
  const fullQueue = (n: Partial<Record<"names" | "descriptions" | "solDesc" | "solLong" | "solAgent", number>> = {}) => [
    {}, [],
    slugs(n.names ?? nameRows.length),
    slugs(n.descriptions ?? descriptionRows.length),
    slugs(n.solDesc ?? solDesc.length),
    slugs(n.solLong ?? solLong.length),
    slugs(n.solAgent ?? solAgent.length),
    {},
  ];
  const updates = (stub: ReturnType<typeof makeStub>) =>
    stub.captured
      .map((q) => dialect.sqlToQuery(q))
      .filter((q) => /^\s*update/i.test(q.sql))
      .map((q) => ({ ...q, flat: q.sql.toLowerCase().replace(/\s+/g, " ") }));
  const solutionRow = (slug: string, column: string) =>
    CATALOGUE_COPY_0123_SOLUTIONS.find((r) => r.slug === slug && r.column === column)!;

  it("runs once: a ledgered block makes no writes on a second boot", async () => {
    const stub = makeStub({ queue: [{}, [{ block: "0123_catalogueCopy" }]] });
    const result = await runMigration0123_catalogueCopy(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toContain("already applied once");
    expect(stub.renderedSql.some((q) => /^\s*(update|delete|insert)/i.test(q))).toBe(false);
  });

  it("rewrites names, descriptions and solution copy, reports each count, and records itself last", async () => {
    const stub = makeStub({ queue: fullQueue() });
    const result = await runMigration0123_catalogueCopy(stub);
    expect(result.rows_affected).toBe(
      nameRows.length + descriptionRows.length + solDesc.length + solLong.length + solAgent.length,
    );
    expect(result.outcome).toBe(
      `capabilities: ${nameRows.length}/${nameRows.length} name(s), ` +
        `${descriptionRows.length}/${descriptionRows.length} description(s); ` +
        `solutions: ${solDesc.length}/${solDesc.length} description(s), ` +
        `${solLong.length}/${solLong.length} long_description(s), ` +
        `${solAgent.length}/${solAgent.length} agent_description(s)`,
    );
    expect(updates(stub)).toHaveLength(5);
    expect(stub.renderedSql[stub.renderedSql.length - 1]).toMatch(/insert into startup_migration_ledger/i);
  });

  it("only updates rows still holding the snapshot value: each UPDATE is guarded on its own column's exact prior value", async () => {
    const stub = makeStub({ queue: fullQueue() });
    await runMigration0123_catalogueCopy(stub);
    const [names, descriptions, solutions, longs, agents] = updates(stub);

    expect(names.flat).toContain("update capabilities as c set name = v.new_value from (values");
    expect(names.flat).toContain("where c.slug = v.slug and c.name = v.old_value");
    expect(names.flat).not.toContain("description");
    expect(descriptions.flat).toContain("update capabilities as c set description = v.new_value from (values");
    expect(descriptions.flat).toContain("where c.slug = v.slug and c.description = v.old_value");
    expect(descriptions.flat).not.toMatch(/\bname\b/);
    expect(solutions.flat).toContain("update solutions as s set description = v.new_value from (values");
    expect(solutions.flat).toContain("where s.slug = v.slug and s.description = v.old_value");
    expect(longs.flat).toContain("update solutions as s set long_description = v.new_value from (values");
    expect(longs.flat).toContain("where s.slug = v.slug and s.long_description = v.old_value");
    expect(agents.flat).toContain("update solutions as s set agent_description = v.new_value from (values");
    expect(agents.flat).toContain("where s.slug = v.slug and s.agent_description = v.old_value");
    // Copy only: no price, step or flag column is ever written.
    for (const u of [names, descriptions, solutions, longs, agents]) {
      expect(u.flat.slice(0, u.flat.indexOf(" from "))).not.toMatch(/price|is_active|x402|visible|step/);
    }

    // The bound rows are exactly (slug, snapshot value, new value) triples from the data module.
    expect(names.params).toEqual(nameRows.flatMap((r) => [r.slug, r.old_name, r.name]));
    expect(descriptions.params).toEqual(descriptionRows.flatMap((r) => [r.slug, r.old_description, r.description]));
    expect(solutions.params).toEqual(solDesc.flatMap((r) => [r.slug, r.old_value, r.value]));
    expect(longs.params).toEqual(solLong.flatMap((r) => [r.slug, r.old_value, r.value]));
    expect(agents.params).toEqual(solAgent.flatMap((r) => [r.slug, r.old_value, r.value]));
    // A tool whose name is not changing is not in the name UPDATE at all.
    const unchanged = CATALOGUE_COPY_0123_CAPABILITIES.find((r) => r.old_name === r.name)!;
    expect(names.params).not.toContain(unchanged.slug);
  });

  it("the copy states only what the executors do (independent review of PR #738)", () => {
    const target = (slug: string) => CATALOGUE_COPY_0123_CAPABILITIES.find((r) => r.slug === slug)!.description;
    // price-compare.ts: the Google Shopping fallback was removed; PriceRunner SE/NO/DK/FI only.
    expect(target("price-compare")).not.toMatch(/Google/);
    expect(target("price-compare")).toMatch(/PriceRunner in Sweden, Norway, Denmark and Finland/);
    // startup-domain-check.ts: the X handle is reported unchecked.
    expect(target("startup-domain-check")).not.toMatch(/\bX\b|Twitter/);
    // phone-validate.ts: carrier is always null.
    expect(target("phone-validate")).not.toMatch(/carrier/i);
    // c2pa-inspect.ts: AI-generation labels only (training-mining is consent, not generation).
    expect(target("c2pa-inspect")).toMatch(/any AI-generation flags/);
    expect(target("c2pa-inspect")).not.toMatch(/whether AI generated it/);
    // keyword-rank-check.ts: depth 10 by default, capped at 100.
    expect(target("keyword-rank-check")).toMatch(/top 10 results by default \(up to 100\)/);
    expect(target("uk-disqualified-director-check")).toMatch(/by officer ID/);
    expect(target("html-to-pdf")).toMatch(/base64/);
    expect(target("screenshot-url")).toMatch(/base64 PNG/);
    // charity-lookup-uk.ts calls findthatcharity.uk (England and Wales, then Scotland).
    expect(target("charity-lookup-uk")).toMatch(/Find that Charity/);
    expect(target("charity-lookup-uk")).not.toMatch(/Charity Commission/);
  });

  it("never sets updated_at: a copy-only change must not look like the tool changed", async () => {
    // invariant-checker.ts reads capabilities.updated_at as "the capability changed"
    // (stale auto-generated known_answer ground truth, and the suspended-tool clock).
    const stub = makeStub({ queue: fullQueue() });
    await runMigration0123_catalogueCopy(stub);
    const writes = stub.renderedSql.filter((q) => /^\s*(update|insert)/i.test(q));
    expect(writes).toHaveLength(6); // five UPDATEs and the ledger INSERT
    for (const q of writes) expect(q).not.toMatch(/updated_at/i);
  });

  it("reports rows the guard left alone instead of claiming them", async () => {
    const stub = makeStub({ queue: fullQueue({ names: nameRows.length - 2, solDesc: solDesc.length - 13, solLong: solLong.length - 13 }) });
    const result = await runMigration0123_catalogueCopy(stub);
    expect(result.rows_affected).toBe(
      nameRows.length - 2 + descriptionRows.length + solDesc.length - 13 + solLong.length - 13 + solAgent.length,
    );
    expect(result.outcome).toContain(`${nameRows.length - 2}/${nameRows.length} name(s) (2 left alone`);
    expect(result.outcome).toContain(`solutions: ${solDesc.length - 13}/${solDesc.length} description(s) (13 left alone`);
    expect(result.outcome).toContain(`${solLong.length - 13}/${solLong.length} long_description(s) (13 left alone`);
  });

  it("binds no array, Date or Buffer parameter and never uses ANY() (the boot crash-loop class)", async () => {
    const stub = makeStub({ queue: fullQueue() });
    await runMigration0123_catalogueCopy(stub);
    for (const q of stub.captured) {
      const chunks = (q as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      expect(chunks.filter((c) => c instanceof Date || Buffer.isBuffer(c))).toEqual([]);
      for (const p of dialect.sqlToQuery(q).params) {
        expect(Array.isArray(p)).toBe(false);
        expect(p instanceof Date).toBe(false);
        expect(Buffer.isBuffer(p)).toBe(false);
        expect(typeof p === "string" || typeof p === "number").toBe(true);
      }
    }
    expect(stub.renderedSql.some((q) => /\bany\s*\(/i.test(q))).toBe(false);
  });

  it("chains after blocks 0121 and 0122: it is guarded on their targets and never re-matches their guards", () => {
    const bySlug = new Map(CATALOGUE_COPY_0123_CAPABILITIES.map((r) => [r.slug, r]));
    for (const [slug, [oldPrefix, next]] of Object.entries(PHASE0_NARROWED_DESCRIPTIONS)) {
      const row = bySlug.get(slug)!;
      expect(row, slug).toBeDefined();
      expect(row.old_description, slug).toBe(next);
      expect(row.description.startsWith(oldPrefix), slug).toBe(false);
    }
    const sanctions = bySlug.get("sanctions-check")!;
    expect(sanctions.old_description).toBe(DQ36_NEW_SANCTIONS_DESCRIPTION);
    expect(sanctions.description).not.toBe(DQ36_OLD_SANCTIONS_DESCRIPTION);
    expect(sanctions.description).not.toMatch(/OFSI/);
    // kyb-complete-se's long_description: 0121 wrote it; 0123 is guarded on 0121's target.
    const se = solutionRow("kyb-complete-se", "long_description");
    expect(se.source).toBe("block-0121-target");
    expect(se.old_value).toBe(KYB_COMPLETE_SE_NEW_LONG_DESCRIPTION);
    expect(se.value).not.toBe(KYB_COMPLETE_SE_OLD_LONG_DESCRIPTION);
  });

  it("every manifest carries the block's target name and description; refused and excluded tools are absent", async () => {
    const { readFileSync } = await import("node:fs");
    const yaml = (await import("js-yaml")).default;
    const slugsSeen = new Set<string>();
    for (const r of CATALOGUE_COPY_0123_CAPABILITIES) {
      expect(slugsSeen.has(r.slug), `duplicate ${r.slug}`).toBe(false);
      slugsSeen.add(r.slug);
      const manifest = yaml.load(
        readFileSync(new URL(`../../../../manifests/${r.slug}.yaml`, import.meta.url), "utf8"),
      ) as { name: string; description: string };
      expect(manifest.name, r.slug).toBe(r.name);
      expect(manifest.description, r.slug).toBe(pinnedManifestDescription(r.slug, latestDescriptions.get(r.slug) ?? r.description));
    }
    expect(CATALOGUE_COPY_0123_CAPABILITIES.length).toBe(296);
    // password-strength's offered copy says the password is never stored; inputs are kept 90 days.
    expect(slugsSeen.has("password-strength")).toBe(false);
    expect(slugsSeen.has("social-profile-check")).toBe(false);
    const solutionSlugs = new Set(CATALOGUE_COPY_0123_SOLUTIONS.map((r) => `${r.slug}:${r.column}`));
    expect(solutionSlugs.size, "one row per slug and column").toBe(CATALOGUE_COPY_0123_SOLUTIONS.length);
  });

  it("web-extract-clean no longer claims to get past blocked pages in any copy column, and the source matches", async () => {
    const { SOLUTIONS } = await import("../db/solution-catalogue.js");
    const source = SOLUTIONS.find((s) => s.slug === "web-extract-clean")!;
    const blocked = /anti-bot|block|bypass|captcha/i;
    for (const [column, field] of [
      ["description", "description"],
      ["long_description", "longDescription"],
      ["agent_description", "agentDescription"],
    ] as const) {
      const row = solutionRow("web-extract-clean", column);
      expect(row.source, column).toBe("snapshot");
      expect(row.old_value, column).toMatch(blocked);
      expect(row.value, column).not.toMatch(blocked);
      expect(source[field], column).toBe(row.value);
    }
    // Narrowing only: the new text is the old text with the claim removed, nothing added.
    for (const column of ["long_description", "agent_description"]) {
      const row = solutionRow("web-extract-clean", column);
      const kept = row.value.split(/[ ,]+/).filter(Boolean);
      const before = new Set(row.old_value.split(/[ ,]+/));
      expect(kept.filter((w) => !before.has(w)), column).toEqual([]);
    }
  });

  it("the bundle copy drops the stale deadline and the 'for <Country>' template in description and long_description, and matches its sources", async () => {
    const { readFileSync } = await import("node:fs");
    const { SOLUTIONS } = await import("../db/solution-catalogue.js");
    expect(SOLUTIONS.find((s) => s.slug === "ai-act-assess")!.description).toBe(solutionRow("ai-act-assess", "description").value);
    expect(solutionRow("ai-act-assess", "description").old_value).toMatch(/August 2026 deadline/);
    for (const r of CATALOGUE_COPY_0123_SOLUTIONS) {
      expect(r.value, `${r.slug}:${r.column}`).not.toMatch(/deadline|\bfor (the )?[A-Z][a-z]+( [A-Z][a-z]+)?\./);
    }
    const family = /^(kyb-essentials|kyb-complete|invoice-verify)-[a-z]{2}$/;
    const descriptions = CATALOGUE_COPY_0123_SOLUTIONS.filter((r) => family.test(r.slug) && r.column === "description");
    const longs = CATALOGUE_COPY_0123_SOLUTIONS.filter((r) => family.test(r.slug) && r.column === "long_description");
    expect(descriptions).toHaveLength(66);
    expect(longs).toHaveLength(66);
    for (const r of descriptions) {
      expect(r.old_value, r.slug).toMatch(/^(Quick company verification|Comprehensive company verification|Invoice fraud detection) for [A-Z]/);
      expect(r.value, r.slug).toMatch(/^(Quick verification of an? |Comprehensive verification of an? |Fraud detection for invoices from )[A-Z][A-Za-z]+ compan(y|ies)\. /);
    }
    for (const r of longs) {
      expect(r.old_value, r.slug).toMatch(/^Performs \d+ automated checks for (invoices from )?[A-Z][a-z]+( [A-Z][a-z]+)?( companies)?: /);
      expect(r.value, r.slug).toMatch(/^Performs \d+ automated checks for (invoices from )?[A-Z][A-Za-z]+ companies: /);
      // Only the country phrase changes; the step count and everything after the colon are kept.
      expect(r.value.slice(r.value.indexOf(": ")), r.slug).toBe(r.old_value.slice(r.old_value.indexOf(": ")));
      expect(r.value.match(/^Performs (\d+)/)![1], r.slug).toBe(r.old_value.match(/^Performs (\d+)/)![1]);
    }
    expect(solutionRow("kyb-essentials-uk", "description").value).toMatch(/^Quick verification of a UK company\. /);
    expect(solutionRow("kyb-complete-at", "description").value).toMatch(/^Comprehensive verification of an Austrian company\. /);
    expect(solutionRow("invoice-verify-us", "description").value).toMatch(/^Fraud detection for invoices from US companies\. /);
    expect(solutionRow("invoice-verify-uk", "long_description").value).toMatch(/^Performs 14 automated checks for invoices from UK companies: /);
    expect(solutionRow("kyb-essentials-at", "long_description").value).toMatch(/^Performs 4 automated checks for Austrian companies: /);
    // The seed generator no longer produces the old templates either.
    const seed = readFileSync(new URL("../../scripts/seed-kyb-solutions.ts", import.meta.url), "utf8");
    expect(seed).not.toMatch(/verification for \$\{c\.name\}|fraud detection for \$\{c\.name\}|checks for \$\{c\.name\} companies|invoices from \$\{c\.name\}/);
  });
});

// Block 0123's SQL remains frozen; only the latest manifest target advances.
describe("startup-migrations: block 0124 (public descriptions)", () => {
  it("runs after 0123 and skips all writes on a later boot", async () => {
    expect(BLOCKS.indexOf(runMigration0124_publicDescriptions)).toBe(BLOCKS.indexOf(runMigration0123_catalogueCopy) + 1);
    const stub = makeStub({ queue: [{}, [{ block: "0124_publicDescriptions" }]] });
    const result = await runMigration0124_publicDescriptions(stub);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toContain("already applied once");
    expect(stub.captured).toHaveLength(2);
  });

  it("updates description only, matching both slug and exact production text with scalar binds", async () => {
    const stub = makeStub({ queue: [{}, [], [{ slug: "one" }], []] });
    const result = await runMigration0124_publicDescriptions(stub);
    expect(stub.captured).toHaveLength(4);
    const update = dialect.sqlToQuery(stub.captured[2]);
    expect(update.sql).toMatch(/UPDATE capabilities AS c\s+SET description = v\.new_value\s+FROM \(VALUES /);
    expect(update.sql).toMatch(/WHERE c\.slug = v\.slug\s+AND c\.description = v\.old_value\s+RETURNING c\.slug/);
    expect(update.sql.match(/\bSET\b([\s\S]+?)\bFROM\b/i)?.[1].trim()).toBe("description = v.new_value");
    expect(update.sql).not.toMatch(/updated_at|\bANY\s*\(/i);
    expect(update.params).toEqual(PUBLIC_DESCRIPTIONS_0124.flatMap((r) => [r.slug, r.old_description, r.description]));
    for (const q of stub.captured) {
      for (const p of dialect.sqlToQuery(q).params) {
        expect(typeof p === "string" || typeof p === "number").toBe(true);
        expect(Array.isArray(p) || p instanceof Date || Buffer.isBuffer(p)).toBe(false);
      }
    }
    expect(result.rows_affected).toBe(1);
    expect(result.outcome).toContain(`${PUBLIC_DESCRIPTIONS_0124.length - 1} left alone`);
    expect(dialect.sqlToQuery(stub.captured[3]).params).toEqual(["0124_publicDescriptions", 1]);
  });

  it("records zero matching rows and skips an empty change set without invalid VALUES SQL", async () => {
    const stub = makeStub({ queue: [{}, [], [], []] });
    expect((await runMigration0124_publicDescriptions(stub)).rows_affected).toBe(0);
    const empty = makeStub({ queue: [{}, [], []] });
    expect((await runMigration0124_publicDescriptions(empty, [])).rows_affected).toBe(0);
    expect(empty.captured).toHaveLength(3);
    expect(empty.renderedSql.some((q) => /UPDATE capabilities/i.test(q))).toBe(false);
  });

  it("propagates update errors without recording success", async () => {
    const stub = makeStub({ queue: [{}, []] });
    const error = new Error("copy update failed");
    const original = stub.execute;
    stub.execute = async (q) => {
      if (/UPDATE capabilities/.test(dialect.sqlToQuery(q).sql)) throw error;
      return original(q);
    };
    await expect(runMigration0124_publicDescriptions(stub)).rejects.toBe(error);
    expect(stub.renderedSql.some((q) => /INSERT INTO startup_migration_ledger/i.test(q))).toBe(false);
  });

  it("pins every changed manifest, keeps frozen 0123 history, and gives unlisted tools no guessed guard", async () => {
    const { readFileSync } = await import("node:fs");
    const yaml = (await import("js-yaml")).default;
    const seen = new Set<string>();
    for (const r of [...PUBLIC_DESCRIPTIONS_0124, ...UNLISTED_DESCRIPTIONS_0124]) {
      expect(seen.has(r.slug), r.slug).toBe(false);
      seen.add(r.slug);
      const manifest = yaml.load(readFileSync(new URL(`../../../../manifests/${r.slug}.yaml`, import.meta.url), "utf8")) as { description: string };
      expect(manifest.description, r.slug).toBe(pinnedManifestDescription(r.slug, r.description));
      expect(r.description.length, r.slug).toBeGreaterThanOrEqual(50);
      expect(r.description.length, r.slug).toBeLessThanOrEqual(160);
    }
    expect(PUBLIC_DESCRIPTIONS_0124.length).toBeGreaterThan(0);
    for (const r of UNLISTED_DESCRIPTIONS_0124) expect(r).not.toHaveProperty("old_description");
    for (const r of PUBLIC_DESCRIPTIONS_0124) {
      expect(r.old_description, r.slug).not.toBe(r.description);
      const previous = CATALOGUE_COPY_0123_CAPABILITIES.find((p) => p.slug === r.slug);
      if (previous) expect(r.old_description, r.slug).toBe(previous.description);
    }
  });
});


describe("startup-migrations — manifest text checkpoint", () => {
  it("adds only a bare nullable column with an existence guard and safe bind parameters", async () => {
    const { runMigration0128_manifestTextHash } = await import("./startup-migrations.js");
    const stub = makeStub({ default: [] });
    await runMigration0128_manifestTextHash(stub);
    const statement = stub.renderedSql.join("\n").toLowerCase();
    expect(statement).toContain("if not exists");
    expect(statement).toContain("add column manifest_text_hash text;");
    expect(statement).toContain("set_config('lock_timeout', '3s', true)");
    expect(statement).not.toMatch(/default|not null|update capabilities/);
    for (const query of stub.captured) {
      const chunks = (query as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
      expect(chunks.filter(c => c instanceof Date || Buffer.isBuffer(c))).toEqual([]);
    }
  });
});

describe("startup-migrations — block 0129 (marginal transaction costs)", () => {
  it("adds only bare nullable columns under schema guards, with no backfill or unsafe binds", async () => {
    const { runMigration0129_transactionCost } = await import("./startup-migrations.js");
    const statements: SQL[] = [];
    await runMigration0129_transactionCost({ execute: async (q: SQL) => { statements.push(q); return []; } });
    expect(statements).toHaveLength(1);
    const q = new PgDialect().sqlToQuery(statements[0]!);
    expect(q.sql).toContain("ADD COLUMN cost_cents numeric(24,9)");
    expect(q.sql).toContain("ADD COLUMN cost_breakdown jsonb");
    expect(q.sql.match(/IF NOT EXISTS/g)).toHaveLength(2);
    expect(q.sql.match(/set_config\('lock_timeout', '3s', true\)/g)).toHaveLength(2);
    expect(q.sql).not.toMatch(/DEFAULT|NOT NULL|UPDATE transactions/i);
    expect(q.params.some((v) => v instanceof Date || Buffer.isBuffer(v))).toBe(false);
  });
});


describe("H4 startup-migrations — block 0130", () => {
  it("adds hold mode and key attribution with branch-local lock limits, no backfill and scalar binds", async () => {
    const { runMigration0130_syncWalletHolds } = await import("./startup-migrations.js");
    const statements: SQL[] = [];
    await runMigration0130_syncWalletHolds({ execute: async (q: SQL) => { statements.push(q); return []; } });
    expect(statements).toHaveLength(8);
    const q = new PgDialect().sqlToQuery(statements[0]!);
    const branches = q.sql.split("IF NOT EXISTS").slice(1);
    expect(branches).toHaveLength(3);
    for (const branch of branches) {
      expect(branch.indexOf("set_config('lock_timeout', '3s', true)")).toBeGreaterThan(0);
      expect(branch.indexOf("ALTER TABLE")).toBeGreaterThan(branch.indexOf("set_config"));
    }
    expect(q.sql).toContain("ADD COLUMN mode varchar(8) NOT NULL DEFAULT 'debit'");
    expect(q.sql).toContain("ADD COLUMN api_key_id uuid");
    expect(q.sql).toContain("ADD COLUMN x402_execution_attempts jsonb");
    expect(q.sql).not.toMatch(/UPDATE transactions/i);
    const ddl = statements.map(s => new PgDialect().sqlToQuery(s).sql).join("\n");
    expect(ddl).toContain("CREATE INDEX CONCURRENTLY IF NOT EXISTS transactions_x402_execution_attempt_hash_idx");
    expect(ddl).toContain("WHERE x402_execution_attempts IS NOT NULL");
    expect(ddl).toContain("NOT i.indisvalid");
    expect(ddl).toContain("RESET lock_timeout");
    expect(q.sql).not.toMatch(/UPDATE wallet_reservations/i);
    expect(q.params.some(v => v instanceof Date || Buffer.isBuffer(v))).toBe(false);
  });

  it("skips all index DDL when the index is already valid", async () => {
    const { runMigration0130_syncWalletHolds } = await import("./startup-migrations.js");
    const statements: SQL[] = [];
    await runMigration0130_syncWalletHolds({ execute: async (q: SQL) => {
      statements.push(q);
      return new PgDialect().sqlToQuery(q).sql.includes("indisvalid") ? [{ indisvalid: true }] : [];
    } });
    const ddl = statements.map(st => new PgDialect().sqlToQuery(st).sql).join("\n");
    expect(statements).toHaveLength(2);
    expect(ddl).not.toContain("CREATE INDEX");
    expect(ddl).not.toContain("SET lock_timeout");
  });
});

describe("startup-migrations — block 0134 (capability_health → source_health)", () => {
  it("renames and creates the old-name view in one statement, so the old name never resolves to nothing", async () => {
    const { runMigration0134_renameCapabilityHealthToSourceHealth } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [[{ old_kind: "r", new_present: false }], [{ row_count: 312, bytes: "98304" }], []] });
    const result = await runMigration0134_renameCapabilityHealthToSourceHealth(stub);
    expect(result.outcome).toBe("renamed capability_health to source_health (312 rows, 98304 bytes) and left a capability_health view");
    expect(stub.renderedSql).toHaveLength(3);
    const ddl = stub.renderedSql[2];
    expect(ddl).toMatch(/^\s*DO \$rename\$/);
    const rename = ddl.indexOf("ALTER TABLE capability_health RENAME TO source_health");
    const view = ddl.indexOf("CREATE VIEW capability_health AS SELECT * FROM source_health");
    expect(rename).toBeGreaterThan(-1);
    expect(view).toBeGreaterThan(rename);
    // Re-checked inside the statement, so a second runner cannot rename twice.
    expect(ddl).toContain("IF (SELECT relkind FROM pg_class WHERE oid = to_regclass('capability_health')) = 'r' THEN");
  });

  it("skips once capability_health is the view, and on a fresh database", async () => {
    const { runMigration0134_renameCapabilityHealthToSourceHealth } = await import("./startup-migrations.js");
    for (const [kind, outcome] of [
      ["v", "skipped (capability_health is relkind v; source_health present)"],
      [null, "skipped (capability_health is absent; source_health present)"],
    ] as const) {
      const stub = makeStub({ queue: [[{ old_kind: kind, new_present: true }]] });
      const result = await runMigration0134_renameCapabilityHealthToSourceHealth(stub);
      expect(result.outcome).toBe(outcome);
      expect(stub.renderedSql).toHaveLength(1);
    }
  });

  it("refuses to rename when source_health already exists beside the table", async () => {
    const { runMigration0134_renameCapabilityHealthToSourceHealth } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [[{ old_kind: "r", new_present: true }]] });
    await expect(runMigration0134_renameCapabilityHealthToSourceHealth(stub)).rejects.toThrow(/both exist/);
    expect(stub.renderedSql).toHaveLength(1);
  });
});

describe("startup-migrations: block 0140 (deactivate price-compare)", () => {
  it("delists exactly price-compare from every surface and records the reason", async () => {
    const { runMigration0140_deactivatePriceCompare, PRICE_COMPARE_DEACTIVATION_REASON } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [{ count: 1 }] });
    const result = await runMigration0140_deactivatePriceCompare(stub);

    expect(stub.renderedSql).toHaveLength(1);
    const rendered = stub.renderedSql[0].toLowerCase().replace(/\s+/g, " ");
    expect(rendered).toContain("update capabilities");
    expect(rendered).toContain("is_active = false");
    expect(rendered).toContain("visible = false");
    expect(rendered).toContain("x402_enabled = false");
    expect(rendered).toContain("where slug = 'price-compare'");
    expect(rendered).not.toMatch(/slug (in|like|<>|!=)/);
    expect(PRICE_COMPARE_DEACTIVATION_REASON).toContain("DEC-20261023-A");
    expect(dialect.sqlToQuery(stub.captured[0]).params).toContain(PRICE_COMPARE_DEACTIVATION_REASON);
    expect(result.block).toBe("0140_deactivatePriceCompare");
    expect(result.rows_affected).toBe(1);
  });

  it("still records the reason after the boot sync has cleared the flags", async () => {
    // auto-register's DEACTIVATED sync runs before startup migrations and
    // clears the three flags without writing a reason; a flags-only guard
    // would match nothing and the once-policy would then retire the block.
    const { runMigration0140_deactivatePriceCompare, PRICE_COMPARE_DEACTIVATION_REASON } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [{ count: 1 }] });
    await runMigration0140_deactivatePriceCompare(stub);
    const rendered = stub.renderedSql[0].toLowerCase().replace(/\s+/g, " ");
    expect(rendered).toContain("or deactivation_reason is distinct from");
    const params = dialect.sqlToQuery(stub.captured[0]).params;
    expect(params.filter((p) => p === PRICE_COMPARE_DEACTIVATION_REASON)).toHaveLength(2);
  });

  it("is idempotent: only a row still listed or missing its reason matches", async () => {
    const { runMigration0140_deactivatePriceCompare } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [{ count: 0 }] });
    const result = await runMigration0140_deactivatePriceCompare(stub);
    const rendered = stub.renderedSql[0].toLowerCase().replace(/\s+/g, " ");
    expect(rendered).toContain("and (is_active = true or visible = true or x402_enabled = true or deactivation_reason is distinct from");
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toContain("no change");
  });

  it("binds no Date or Buffer parameter (DEC-20260504-A bind-encoder shape)", async () => {
    const { runMigration0140_deactivatePriceCompare } = await import("./startup-migrations.js");
    const stub = makeStub({ queue: [{ count: 1 }] });
    await runMigration0140_deactivatePriceCompare(stub);
    for (const q of stub.captured) {
      for (const p of dialect.sqlToQuery(q).params) {
        expect(p instanceof Date).toBe(false);
        expect(Buffer.isBuffer(p)).toBe(false);
      }
    }
  });
});
