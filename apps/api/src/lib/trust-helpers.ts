import { eq, and, desc, asc, sql, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { testSuites, testResults } from "../db/schema.js";
import { sanitizeFailureReason } from "./sanitize.js";
import { isSettingFailureText } from "./settings-error-text.js";

// ─── Batch test results (replaces N+1 per-suite loop) ────────────────────────

export type TestResultsData = Awaited<ReturnType<typeof getTestResultsForSlug>>;

/**
 * Batch-fetch test results for multiple capability slugs in 2 queries
 * instead of S queries per slug (where S = number of test suites).
 *
 * Returns the exact same data shape as getTestResultsForSlug per slug.
 */
export async function getTestResultsForSlugs(
  slugs: string[],
): Promise<Map<string, TestResultsData>> {
  if (slugs.length === 0) return new Map();
  const db = getDb();
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  // Query 1: Get all active suites for all slugs
  const allSuites = await db
    .select({
      id: testSuites.id,
      capabilitySlug: testSuites.capabilitySlug,
      testName: testSuites.testName,
      testType: testSuites.testType,
    })
    .from(testSuites)
    .where(and(
      inArray(testSuites.capabilitySlug, slugs),
      eq(testSuites.active, true),
    ));

  if (allSuites.length === 0) {
    const emptyMap = new Map<string, TestResultsData>();
    for (const slug of slugs) {
      emptyMap.set(slug, {
        last_run: null, total_tests: 0, passed: 0, failed: 0,
        pass_rate: null, avg_response_time_ms: null, by_type: {}, history_30d: [],
      });
    }
    return emptyMap;
  }

  // Query 2: Get latest result per suite in a single DISTINCT ON query
  const suiteIds = allSuites.map((s) => s.id);
  const suiteIdList = sql.join(suiteIds.map((id) => sql`${id}::uuid`), sql`, `);
  const latestRows = await db.execute(sql`
    SELECT DISTINCT ON (tr.test_suite_id)
      tr.test_suite_id,
      tr.capability_slug,
      tr.passed,
      tr.failure_reason,
      tr.response_time_ms,
      tr.executed_at,
      tr.failure_classification
    FROM test_results tr
    WHERE tr.test_suite_id IN (${suiteIdList})
    ORDER BY tr.test_suite_id, tr.executed_at DESC
  `);
  const latestBysuiteId = new Map<string, any>();
  for (const row of (Array.isArray(latestRows) ? latestRows : (latestRows as any)?.rows ?? []) as any[]) {
    latestBysuiteId.set(row.test_suite_id, row);
  }

  // Query 3: Batch 30-day history for all slugs
  const historyRows = await db.execute(sql`
    WITH latest_per_suite_per_day AS (
      SELECT DISTINCT ON (tr.test_suite_id, DATE(tr.executed_at AT TIME ZONE 'UTC'))
        tr.capability_slug,
        DATE(tr.executed_at AT TIME ZONE 'UTC') AS date,
        tr.passed,
        tr.response_time_ms
      FROM test_results tr
      JOIN test_suites ts ON ts.id = tr.test_suite_id
      WHERE tr.capability_slug IN (${sql.join(slugs.map((s) => sql`${s}`), sql`, `)})
        AND ts.active = true
        AND tr.executed_at >= ${thirtyDaysAgo.toISOString()}::timestamptz
      ORDER BY tr.test_suite_id, DATE(tr.executed_at AT TIME ZONE 'UTC'), tr.executed_at DESC
    )
    SELECT
      capability_slug,
      date,
      ROUND(SUM(CASE WHEN passed THEN 1 ELSE 0 END)::numeric / COUNT(*) * 100, 1)::text AS pass_rate,
      ROUND(AVG(response_time_ms))::text AS avg_response_time_ms
    FROM latest_per_suite_per_day
    GROUP BY capability_slug, date
    ORDER BY capability_slug, date
  `);

  // Group history by slug
  const historyBySlug = new Map<string, Array<{ date: string; pass_rate: number; avg_response_time_ms: number }>>();
  for (const row of (Array.isArray(historyRows) ? historyRows : (historyRows as any)?.rows ?? []) as any[]) {
    const slug = row.capability_slug;
    if (!historyBySlug.has(slug)) historyBySlug.set(slug, []);
    historyBySlug.get(slug)!.push({
      date: row.date,
      pass_rate: parseFloat(row.pass_rate),
      avg_response_time_ms: parseInt(row.avg_response_time_ms, 10),
    });
  }

  // Assemble per-slug results (same shape as getTestResultsForSlug)
  const resultMap = new Map<string, TestResultsData>();

  // Group suites by slug
  const suitesBySlug = new Map<string, typeof allSuites>();
  for (const suite of allSuites) {
    if (!suitesBySlug.has(suite.capabilitySlug)) suitesBySlug.set(suite.capabilitySlug, []);
    suitesBySlug.get(suite.capabilitySlug)!.push(suite);
  }

  for (const slug of slugs) {
    const suites = suitesBySlug.get(slug) ?? [];
    let passed = 0;
    let failed = 0;
    let totalResponseTime = 0;
    let withResults = 0;
    let lastRun: string | null = null;
    const byType: Record<string, { total: number; passed: number; failed: number }> = {};
    const failures: Array<{
      test_name: string;
      test_type: string;
      failure_reason: string;
      failure_category: FailureCategory;
    failure_category_legacy: "external_service" | "internal" | "unknown";
    }> = [];

    for (const suite of suites) {
      const testType = suite.testType ?? "unknown";
      if (!byType[testType]) byType[testType] = { total: 0, passed: 0, failed: 0 };
      byType[testType].total++;

      const latest = latestBysuiteId.get(suite.id);
      if (latest) {
        withResults++;
        if (latest.passed) {
          passed++;
          byType[testType].passed++;
        } else {
          failed++;
          byType[testType].failed++;
          if (latest.failure_reason) {
            const cat = categorizeFailureReason(latest.failure_reason);
            failures.push({
              test_name: suite.testName,
              test_type: testType,
              failure_reason: sanitizeFailureReason(latest.failure_reason),
              failure_category: cat,
              failure_category_legacy: toLegacyCategory(cat),
            });
          }
        }
        totalResponseTime += latest.response_time_ms ?? 0;
        const ts = latest.executed_at instanceof Date
          ? latest.executed_at.toISOString()
          : String(latest.executed_at);
        if (!lastRun || ts > lastRun) lastRun = ts;
      }
    }

    resultMap.set(slug, {
      last_run: lastRun,
      total_tests: suites.length,
      passed,
      failed,
      pass_rate: withResults > 0
        ? parseFloat(((passed / withResults) * 100).toFixed(1))
        : null,
      avg_response_time_ms: withResults > 0
        ? Math.round(totalResponseTime / withResults)
        : null,
      by_type: byType,
      ...(failures.length > 0 ? { failures } : {}),
      history_30d: historyBySlug.get(slug) ?? [],
    });
  }

  return resultMap;
}

// ─── Solution complete-run helpers ───────────────────────────────────────────

/**
 * Get the most recent complete solution run (where all steps were tested).
 * Uses 30-minute time windows to group cross-step capability tests.
 * Returns timestamp, passed, failed, total, avg_response_time_ms, by_type, failures.
 */
export async function getLatestCompleteRunForSolution(
  capabilitySlugs: string[],
  stepCount: number,
): Promise<{
  last_run: string | null;
  total_tests: number;
  passed: number;
  failed: number;
  pass_rate: number | null;
  avg_response_time_ms: number | null;
  by_type: Record<string, { total: number; passed: number; failed: number }>;
  failures: Array<{ test_name: string; test_type: string; failure_reason: string; failure_category: FailureCategory;
    failure_category_legacy: "external_service" | "internal" | "unknown"; capability_slug: string }>;
} | null> {
  const db = getDb();
  const slugList = sql.join(capabilitySlugs.map((s) => sql`${s}`), sql`, `);
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const cutoff = thirtyDaysAgo.toISOString();
  const bucket = sql`TO_TIMESTAMP(FLOOR(EXTRACT(EPOCH FROM tr.executed_at) / 1800) * 1800)`;

  // Find the most recent 30-min window where all steps were tested
  const windowRows = await db.execute(sql`
    SELECT
      ${bucket} AS run_window,
      MAX(tr.executed_at) AS window_end,
      COUNT(*)::text AS total,
      SUM(CASE WHEN tr.passed THEN 1 ELSE 0 END)::text AS passed,
      SUM(CASE WHEN NOT tr.passed THEN 1 ELSE 0 END)::text AS failed,
      ROUND(AVG(tr.response_time_ms))::text AS avg_response_time_ms
    FROM test_results tr
    WHERE tr.capability_slug IN (${slugList})
      AND tr.executed_at >= ${cutoff}::timestamptz
    GROUP BY ${bucket}
    HAVING COUNT(DISTINCT tr.capability_slug) >= ${stepCount}
    ORDER BY run_window DESC
    LIMIT 1
  `);

  const rows = (Array.isArray(windowRows) ? windowRows : (windowRows as any)?.rows ?? []) as any[];
  if (rows.length === 0) return null;

  const row = rows[0];
  const total = parseInt(row.total, 10);
  const passed = parseInt(row.passed, 10);
  const failed = parseInt(row.failed, 10);
  const withResults = passed + failed;

  // Get by_type breakdown for this window
  const typeRows = await db.execute(sql`
    SELECT
      ts.test_type,
      COUNT(*)::text AS total,
      SUM(CASE WHEN tr.passed THEN 1 ELSE 0 END)::text AS passed,
      SUM(CASE WHEN NOT tr.passed THEN 1 ELSE 0 END)::text AS failed
    FROM test_results tr
    INNER JOIN test_suites ts ON ts.id = tr.test_suite_id
    WHERE tr.capability_slug IN (${slugList})
      AND ${bucket} = ${row.run_window}::timestamptz
    GROUP BY ts.test_type
  `);
  const typeData = (Array.isArray(typeRows) ? typeRows : (typeRows as any)?.rows ?? []) as any[];
  const by_type: Record<string, { total: number; passed: number; failed: number }> = {};
  for (const t of typeData) {
    by_type[t.test_type ?? "unknown"] = {
      total: parseInt(t.total, 10),
      passed: parseInt(t.passed, 10),
      failed: parseInt(t.failed, 10),
    };
  }

  // Get failures for this window
  const failures: Array<{ test_name: string; test_type: string; failure_reason: string; failure_category: FailureCategory;
    failure_category_legacy: "external_service" | "internal" | "unknown"; capability_slug: string }> = [];
  if (failed > 0) {
    const failRows = await db.execute(sql`
      SELECT
        ts.test_name,
        ts.test_type,
        tr.capability_slug,
        tr.failure_reason
      FROM test_results tr
      INNER JOIN test_suites ts ON ts.id = tr.test_suite_id
      WHERE tr.capability_slug IN (${slugList})
        AND ${bucket} = ${row.run_window}::timestamptz
        AND tr.passed = false
    `);
    const failData = (Array.isArray(failRows) ? failRows : (failRows as any)?.rows ?? []) as any[];
    for (const f of failData) {
      const cat = categorizeFailureReason(f.failure_reason);
      failures.push({
        test_name: f.test_name,
        test_type: f.test_type ?? "unknown",
        failure_reason: sanitizeFailureReason(f.failure_reason),
        failure_category: cat,
        failure_category_legacy: toLegacyCategory(cat),
        capability_slug: f.capability_slug,
      });
    }
  }

  return {
    last_run: row.window_end instanceof Date ? row.window_end.toISOString() : String(row.window_end),
    total_tests: total,
    passed,
    failed,
    pass_rate: withResults > 0 ? parseFloat(((passed / withResults) * 100).toFixed(1)) : null,
    avg_response_time_ms: withResults > 0 ? parseInt(row.avg_response_time_ms, 10) : null,
    by_type,
    failures,
  };
}

// ─── Badge logic ────────────────────────────────────────────────────────────

/**
 * The badge /v1/suggest shows. None until the automated suite has a recorded
 * run: "Tested by Strale's automated quality suite" on a tool with no test
 * results (tests_total 0, last_tested_at null) told agents something untrue.
 * Same rule as GET /v1/public/trust, which returns badge null when untested.
 */
export function suiteBadge(
  testsTotal: number,
  lastTestedAt: string | null,
  successRate: number | null,
): { badge: string | null; badge_label: string | null } {
  if (testsTotal <= 0 || !lastTestedAt) return { badge: null, badge_label: null };
  return determineBadge(testsTotal, 0, successRate);
}

export function determineBadge(
  testTransactions: number,
  customerTransactions: number,
  successRate: number | null,
): { badge: string; badge_label: string } {
  if (
    customerTransactions > 500 &&
    successRate != null &&
    successRate > 80
  ) {
    return {
      badge: "strale_verified",
      badge_label: "Verified by 500+ customer transactions with sustained >80% success",
    };
  }
  if (customerTransactions > 0) {
    return {
      badge: "strale_monitored",
      badge_label: "Monitored with real customer usage data and automated testing",
    };
  }
  if (testTransactions > 0) {
    return {
      badge: "strale_tested",
      badge_label: "Tested by Strale's automated quality suite",
    };
  }
  return {
    badge: "strale_tested",
    badge_label: "Tested by Strale's automated quality suite",
  };
}

// ─── Failure sanitization ────────────────────────────────────────────────────

/** Strip HTML tags and collapse whitespace from error messages */
export function sanitizeErrorMessage(msg: string | null): string | null {
  if (!msg) return msg;
  let clean = msg.replace(/<[^>]*>/g, "");
  clean = clean.replace(/\s+/g, " ").trim();
  if (clean.length > 500) clean = clean.slice(0, 497) + "...";
  return clean;
}

// ─── Failure categorization ─────────────────────────────────────────────────

/**
 * Detailed failure categories for health monitoring and alerting.
 * NOTE: This is separate from isExternalServiceFailure() in sqs.ts which is
 * used for SQS scoring. Do NOT modify sqs.ts patterns here (Scoring Integrity).
 */
export type FailureCategory =
  | "transient"           // timeout, rate limit, 429, 503, temp network error — retry will help
  | "permanent_move"      // 301, 308 — endpoint moved permanently
  | "endpoint_gone"       // 404, 410 on a previously-working URL
  | "auth_expired"        // 401, 403 — credentials invalid or expired
  | "format_changed"      // 200 response but parsing fails — upstream changed response format
  | "dependency_missing"  // env var not set or not configured
  | "scraping_broken"     // HTML/regex extraction returns no data from a 200 response
  | "manifest_drift"      // PR #109 sentinel: declared-guaranteed field absent from actual_output
  | "internal"            // Strale code error, not upstream
  | "unknown";            // cannot determine

export function categorizeFailureReason(reason: string | null): FailureCategory {
  if (!reason) return "unknown";
  const lower = reason.toLowerCase();

  // 0. manifest_drift — Phase 3a runtime sentinel (DEC-20260513-B + DEC-20260513-C)
  //    emits `guaranteed_field_missing:<field-path>` when the executor's
  //    actual_output omits a key declared `guaranteed` in
  //    output_field_reliability. This is maintainer signal — the capability
  //    is still serving valid data, the manifest is just incomplete or wrong
  //    about what it guarantees. Per the Phase 3 closure decision, this
  //    category is skipped at the circuit-breaker entry (see
  //    circuit-breaker.ts recordFailure) so a manifest drift surfaces in
  //    test_results without tripping the customer-facing breaker. Genuine
  //    upstream failures (HTTP 5xx, exception, timeout) continue to trip
  //    via the existing classifications below.
  if (reason.startsWith("guaranteed_field_missing:")) return "manifest_drift";

  // 1. dependency_missing — env var / credential not configured
  if (/not (configured|set)|is required/i.test(reason) && /[A-Z_]{3,}/.test(reason)) return "dependency_missing";
  if (isSettingFailureText(reason)) return "dependency_missing";
  if (lower.includes("enoent")) return "dependency_missing";

  // 2. auth_expired — credentials present but rejected
  if (lower.includes("401") || lower.includes("403") || lower.includes("unauthorized") ||
      lower.includes("forbidden") || lower.includes("invalid api key") ||
      lower.includes("invalid token") || lower.includes("authentication failed")) return "auth_expired";

  // 3. permanent_move — endpoint URL has changed
  if (lower.includes("301") || lower.includes("308") || lower.includes("moved permanently") ||
      lower.includes("permanent redirect")) return "permanent_move";

  // 4. endpoint_gone — URL no longer exists
  if ((lower.includes("404") || lower.includes("410") || lower.includes("gone")) &&
      !lower.includes("no matching capability")) return "endpoint_gone";

  // 5. transient — temporary failures, retry will help
  // Phase 3 Harden Fix C — quota matching broadened from "quota_exceeded"
  // (underscore-only) to any "quota" + "exceeded"|"exhausted" combination,
  // so phrasings like the cvrapi.dk error "The Danish business registry API
  // quota has been temporarily exceeded" classify correctly.
  if (lower.includes("timeout") || lower.includes("timed out") || lower.includes("etimedout") ||
      lower.includes("rate limit") || lower.includes("429") || lower.includes("too many") ||
      lower.includes("econnrefused") || lower.includes("enotfound") || lower.includes("502") ||
      lower.includes("503") || lower.includes("504") || lower.includes("fetch failed") ||
      lower.includes("econnreset") || lower.includes("epipe") || lower.includes("network error") ||
      lower.includes("ms_max_concurrent") ||
      (lower.includes("quota") && (lower.includes("exceeded") || lower.includes("exhausted"))) ||
      lower.includes("dns")) return "transient";

  // 6. scraping_broken — HTTP succeeded but content extraction failed
  if (lower.includes("could not extract") || lower.includes("could not fetch transcript") ||
      lower.includes("could not parse") || lower.includes("no data found") ||
      lower.includes("no match") || lower.includes("expected marker")) return "scraping_broken";

  // 7. format_changed — response arrived but format is wrong
  if (lower.includes("unexpected token") || lower.includes("invalid json") ||
      lower.includes("is not valid json") || lower.includes("expected csv") ||
      lower.includes("no exchange rate data") || lower.includes("could not retrieve any")) return "format_changed";

  // 8. internal — clear JS runtime errors
  if (lower.includes("typeerror") || lower.includes("referenceerror") || lower.includes("syntaxerror") ||
      lower.includes("cannot read propert") || lower.includes("is not a function") ||
      lower.includes("stack overflow")) return "internal";

  // 9. unknown — cannot determine
  return "unknown";
}

/** Whether a failure category suggests retry will help */
export function isRetryableFailure(category: FailureCategory): boolean {
  return category === "transient" || category === "unknown";
}

/** Map detailed categories to legacy 3-value API categories for backward compatibility */
export function toLegacyCategory(category: FailureCategory): "external_service" | "internal" | "unknown" {
  switch (category) {
    case "transient":
    case "permanent_move":
    case "endpoint_gone":
    case "auth_expired":
    case "format_changed":
    case "scraping_broken":
    case "dependency_missing":
      return "external_service";
    case "manifest_drift":
    case "internal":
      return "internal";
    case "unknown":
      return "unknown";
  }
}

// ─── Test results helper ────────────────────────────────────────────────────

export async function getTestResultsForSlug(slug: string) {
  const db = getDb();

  const suites = await db
    .select()
    .from(testSuites)
    .where(
      and(eq(testSuites.capabilitySlug, slug), eq(testSuites.active, true)),
    );

  let passed = 0;
  let failed = 0;
  let totalResponseTime = 0;
  let withResults = 0;
  let lastRun: string | null = null;
  const byType: Record<string, { total: number; passed: number; failed: number }> = {};
  const failures: Array<{
    test_name: string;
    test_type: string;
    failure_reason: string;
    failure_category: FailureCategory;
    failure_category_legacy: "external_service" | "internal" | "unknown";
  }> = [];

  for (const suite of suites) {
    const testType = suite.testType ?? "unknown";
    if (!byType[testType]) byType[testType] = { total: 0, passed: 0, failed: 0 };
    byType[testType].total++;

    const [latest] = await db
      .select()
      .from(testResults)
      .where(eq(testResults.testSuiteId, suite.id))
      .orderBy(desc(testResults.executedAt))
      .limit(1);

    if (latest) {
      withResults++;
      if (latest.passed) {
        passed++;
        byType[testType].passed++;
      } else {
        failed++;
        byType[testType].failed++;
        if (latest.failureReason) {
          const cat = categorizeFailureReason(latest.failureReason);
          failures.push({
            test_name: suite.testName,
            test_type: testType,
            failure_reason: sanitizeFailureReason(latest.failureReason),
            failure_category: cat,
            failure_category_legacy: toLegacyCategory(cat),
          });
        }
      }
      totalResponseTime += latest.responseTimeMs;
      const ts = latest.executedAt.toISOString();
      if (!lastRun || ts > lastRun) lastRun = ts;
    }
  }

  // 30-day history — latest result per test suite per day (not daily average)
  // so the chart matches the hero metric which shows latest state
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const historyRows = await db.execute(sql`
    WITH latest_per_suite_per_day AS (
      SELECT DISTINCT ON (tr.test_suite_id, DATE(tr.executed_at AT TIME ZONE 'UTC'))
        DATE(tr.executed_at AT TIME ZONE 'UTC') AS date,
        tr.passed,
        tr.response_time_ms
      FROM test_results tr
      WHERE tr.capability_slug = ${slug}
        AND tr.executed_at >= ${thirtyDaysAgo.toISOString()}::timestamptz
      ORDER BY tr.test_suite_id, DATE(tr.executed_at AT TIME ZONE 'UTC'), tr.executed_at DESC
    )
    SELECT
      date,
      ROUND(SUM(CASE WHEN passed THEN 1 ELSE 0 END)::numeric / COUNT(*) * 100, 1)::text AS pass_rate,
      ROUND(AVG(response_time_ms))::text AS avg_response_time_ms
    FROM latest_per_suite_per_day
    GROUP BY date
    ORDER BY date
  `);
  const history = (Array.isArray(historyRows) ? historyRows : (historyRows as any)?.rows ?? [])
    .map((r: any) => ({
      date: r.date,
      pass_rate: parseFloat(r.pass_rate),
      avg_response_time_ms: parseInt(r.avg_response_time_ms, 10),
    }));

  return {
    last_run: lastRun,
    total_tests: suites.length,
    passed,
    failed,
    pass_rate:
      withResults > 0
        ? parseFloat(((passed / withResults) * 100).toFixed(1))
        : null,
    avg_response_time_ms:
      withResults > 0 ? Math.round(totalResponseTime / withResults) : null,
    by_type: byType,
    ...(failures.length > 0 ? { failures } : {}),
    history_30d: history,
  };
}
