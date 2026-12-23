import { registerCapability, type CapabilityInput } from "./index.js";
import { assertPlainPreflightAllowed } from "./lib/web-provider.js";
import { getBrowserlessConfig } from "./lib/browserless-extract.js";
import { measureWithLighthouse } from "./lib/lighthouse/engine.js";
import { LOAD_WAIT_MS, type DocumentSeen, type LighthouseReport, type Strategy } from "./lib/lighthouse/shared.js";
import { buildBrowserlessSocketUrl } from "../lib/browserless-launch.js";
import { currentCallCost, remainingCallMs } from "../lib/call-cost.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { DO_MAX_TIMEOUT_SECONDS, PAGE_SPEED_DEFAULT_TIMEOUT_SECONDS } from "../lib/do/timeout.js";
import { browserlessFetch } from "../lib/metered-vendor-fetch.js";
import { assertRobotsAllowed } from "../lib/robots-txt.js";
import { isBlockStatus, looksLikeJsChallenge, siteAccessRefusal } from "../lib/site-access.js";
import { toFetchUrl } from "../lib/target-input.js";
import { assertTargetAllowed } from "../lib/tos-blocklist.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { validateUrl } from "../lib/url-validator.js";
import { STRALE_LIGHTHOUSE_USER_AGENTS } from "../lib/user-agent.js";

/**
 * Measures a page with our own Lighthouse run (lib/lighthouse/engine.ts). The
 * numbers are lab data: one simulated visit from Strale's server, never field
 * data from real visitors, and `measurement` in the output says so.
 *
 * No score is ever filled in. A report without one returns null with the
 * reason; a run that measured nothing throws, so it is not billed.
 */

/** The time a call has unless it asked for another; the same number is this tool's budget on /v1/do and x402. */
const DEFAULT_BUDGET_MS = PAGE_SPEED_DEFAULT_TIMEOUT_SECONDS * 1000;
/** A caller who asked for longer (timeout_seconds on /v1/do) gets it. */
const MAX_BUDGET_MS = DO_MAX_TIMEOUT_SECONDS * 1000;
/** A whole run (MIN_RUN_MS in lib/lighthouse/engine.ts), the first look at the page and the answer. */
const MIN_BUDGET_SECONDS = 40;
/** Slack for the milliseconds between the route setting the deadline and this reading it. */
const BUDGET_TOLERANCE_MS = 500;
/** Kept back so our own answer, or our own failure, arrives before the rail's timeout. */
const ANSWER_MARGIN_MS = 1_500;

/** Where the browser service runs (Railway europe-west4, read 2026-12-23), not the API; change it if the service moves. */
const LOCATION = "Strale's server in the Netherlands";

/** What Lighthouse simulates for each strategy (its default phone and desktop settings). */
const DEVICES: Record<Strategy, string> = {
  mobile: "simulated phone (412x823 screen, slow 4G, 4x slower processor)",
  desktop: "simulated desktop (1350x940 screen, fast connection)",
};

/** Lighthouse codes that mean the caller's page did not load or showed nothing. */
const PAGE_NOT_LOADED = new Set([
  "NO_DOCUMENT_REQUEST",
  "FAILED_DOCUMENT_REQUEST",
  "ERRORED_DOCUMENT_REQUEST",
  "INSECURE_DOCUMENT_REQUEST",
  "CHROME_INTERSTITIAL_ERROR",
  "DNS_FAILURE",
  "NOT_HTML",
  "NO_FCP",
  "PAGE_HUNG",
]);

const SCORED_METRICS = [
  "largest-contentful-paint",
  "first-contentful-paint",
  "cumulative-layout-shift",
  "total-blocking-time",
  "speed-index",
] as const;

/** Lighthouse 13's successors to the page-loading audits this tool has always reported. */
const INSIGHT_IDS = [
  "render-blocking-insight",
  "image-delivery-insight",
  "font-display-insight",
  "dom-size-insight",
  "network-dependency-tree-insight",
  "third-parties-insight",
] as const;

const DIAGNOSTIC_IDS = [
  "mainthread-work-breakdown",
  "bootup-time",
  "unminified-css",
  "unminified-javascript",
  "unused-css-rules",
  "unused-javascript",
  ...INSIGHT_IDS,
] as const;

function gradeOf(score: number): string {
  if (score >= 90) return "A";
  if (score >= 70) return "B";
  if (score >= 50) return "C";
  if (score >= 30) return "D";
  return "F";
}

function opportunitiesIn(audits: LighthouseReport["audits"]) {
  const insights = new Set<string>(INSIGHT_IDS);
  return Object.entries(audits)
    .map(([id, audit]) => ({
      title: audit.title,
      savings_ms: Math.round(
        audit.detailsType === "opportunity"
          ? (audit.overallSavingsMs ?? 0)
          : insights.has(id)
            ? Math.max(0, audit.metricSavings.FCP ?? 0, audit.metricSavings.LCP ?? 0)
            : 0,
      ),
      description: audit.description,
    }))
    .filter((o) => o.savings_ms > 0)
    .sort((a, b) => b.savings_ms - a.savings_ms);
}

/** Why there is no score, in Lighthouse's own metric names. */
function missingScoreReason(audits: LighthouseReport["audits"]): string {
  const failed = SCORED_METRICS.filter((id) => audits[id]?.numericValue == null)
    .map((id) => audits[id]?.title || id);
  return failed.length > 0
    ? `Lighthouse could not measure ${failed.join(", ")} on this page, so it gave no performance score.`
    : "Lighthouse gave no performance score for this page.";
}

/** The caller's page, not our fault: named as their field so neither the breaker nor the quality floor counts it (#434 round 2). */
function notLoadable(url: string): Error {
  return inputRefusal(
    `'url' must be a page Lighthouse can load. It could not load ${url}: the page ` +
      "may be down, blocking automated visitors, behind a login, redirecting in a loop, empty, or not a web page.",
    "url",
    "Send 'url' as the address of a web page that opens in a browser without a login; nothing was charged.",
  );
}

/**
 * The page was still loading when the fixed load wait ended. Its numbers would
 * describe part of a page, usually far too kindly, so there is no score and no
 * charge. The caller's site, like any other site that does not answer in time.
 */
function stillLoading(url: string): UpstreamUnavailableError {
  return new UpstreamUnavailableError(
    new URL(url).hostname,
    `URL did not answer completely: the page was still loading after ${LOAD_WAIT_MS / 1000} seconds, so it was not scored. You were not charged.`,
    { code: "page_load_timeout", retryable: false, targetFault: true },
  );
}

/** Lighthouse refuses these answers too, but only after a browser has opened the page. */
function isWebPage(status: number, contentType: string): boolean {
  if (status >= 200 && status < 300) return contentType === "" || /html|xml/i.test(contentType);
  // 416 answers the first look's request for only the start of the page; a 5xx may pass.
  return status < 400 || status === 416 || status >= 500;
}

registerCapability("page-speed-test", async (input: CapabilityInput) => {
  const rawUrl = ((input.url as string) ?? (input.task as string) ?? "").trim();
  assertTargetAllowed(rawUrl);
  if (!rawUrl) throw new Error("'url' is required. Provide a URL to test page speed.");

  const url = toFetchUrl(rawUrl);
  const strategy = ((input.strategy as string) ?? "mobile").trim().toLowerCase();
  if (strategy !== "mobile" && strategy !== "desktop") {
    throw new Error("'strategy' must be 'mobile' or 'desktop'.");
  }

  const budgetMs = remainingCallMs(currentCallCost()?.deadline === undefined ? DEFAULT_BUDGET_MS : MAX_BUDGET_MS);
  if (budgetMs < MIN_BUDGET_SECONDS * 1000 - BUDGET_TOLERANCE_MS) {
    // Not a refusal of the input: timeout_seconds belongs to the call, not to this tool's input.
    throw new UpstreamUnavailableError(
      "Lighthouse measurement",
      `timeout: a page speed test needs at least ${MIN_BUDGET_SECONDS} seconds and this call had ${Math.floor(budgetMs / 1000)} left. Nothing was measured and you were not charged. On POST /v1/do send timeout_seconds between ${MIN_BUDGET_SECONDS} and ${DO_MAX_TIMEOUT_SECONDS}, or leave it out.`,
      { code: "timeout", retryable: false, ownBudget: true },
    );
  }
  const deadline = Date.now() + budgetMs - ANSWER_MARGIN_MS;

  // The same gates as every other tool that opens a caller's page in the
  // browser: private addresses, robots.txt, and a plain look first, so a site
  // that blocks us is never opened in Chrome (DEC-20261023-A).
  await validateUrl(url);
  await assertRobotsAllowed(url);
  let webPage = true;
  await assertPlainPreflightAllowed(url, {
    opaqueRender: true,
    onAnswer: (status, contentType) => { webPage = isWebPage(status, contentType); },
  });
  if (!webPage) throw notLoadable(url);

  const { url: browserUrl, key } = getBrowserlessConfig();
  const socketUrl = buildBrowserlessSocketUrl(browserUrl, key, Math.max(1, deadline - Date.now()));

  let report!: LighthouseReport;
  // One browser session, counted like every other Browserless call.
  await browserlessFetch(browserUrl, {}, 1, async () => {
    report = await measureWithLighthouse({
      browserWSEndpoint: socketUrl,
      url,
      strategy,
      userAgent: STRALE_LIGHTHOUSE_USER_AGENTS[strategy],
      deadline,
      checkRequest: async (address, navigation) => {
        await validateUrl(address);
        if (!navigation || address === url) return;
        // Chrome is being sent somewhere the caller did not name.
        assertTargetAllowed(address);
        await assertRobotsAllowed(address);
      },
      checkDocument: (seen: DocumentSeen) => {
        if (isBlockStatus(seen.status)) throw siteAccessRefusal(seen.url, { kind: "http", status: seen.status });
        if (seen.challenge || looksLikeJsChallenge(seen.head)) throw siteAccessRefusal(seen.url, { kind: "challenge" });
      },
    });
    return new Response(null, { status: 200 });
  });

  // NO_FCP is also what a page that is merely slow to show anything gets.
  if (report.loadCut && (report.runtimeErrorCode === null || report.runtimeErrorCode === "NO_FCP")) throw stillLoading(url);
  if (report.runtimeErrorCode && PAGE_NOT_LOADED.has(report.runtimeErrorCode)) throw notLoadable(url);

  const { audits } = report;
  const measured = SCORED_METRICS.some((id) => audits[id]?.numericValue != null);
  if (report.runtimeErrorCode || !measured) {
    throw new UpstreamUnavailableError(
      "Lighthouse measurement",
      `no part of the page could be measured (${report.runtimeErrorCode ?? "no metrics"}). You were not charged.`,
      { code: report.runtimeErrorCode ?? "no_metrics", retryable: false },
    );
  }

  const score = report.score === null ? null : Math.round(report.score * 100);
  const ms = (id: string): number | null => {
    const value = audits[id]?.numericValue ?? null;
    return value === null ? null : Math.round(value);
  };
  const cls = audits["cumulative-layout-shift"]?.numericValue ?? null;

  return {
    output: {
      url,
      strategy,
      performance_score: score,
      performance_score_missing_reason: score === null ? missingScoreReason(audits) : null,
      metrics: {
        lcp_ms: ms("largest-contentful-paint"),
        fcp_ms: ms("first-contentful-paint"),
        cls_score: cls === null ? null : +cls.toFixed(3),
        tbt_ms: ms("total-blocking-time"),
        ttfb_ms: ms("server-response-time"),
        speed_index: ms("speed-index"),
      },
      opportunities: opportunitiesIn(audits),
      diagnostics: DIAGNOSTIC_IDS.flatMap((id) => {
        const audit = audits[id];
        if (!audit || audit.score === null || audit.score >= 1) return [];
        return [{ title: audit.title || id, description: audit.description, displayValue: audit.displayValue }];
      }),
      grade: score === null ? null : gradeOf(score),
      measurement: {
        tool: `Lighthouse ${report.lighthouseVersion}`,
        browser: report.chromeVersion === null ? null : `Chrome ${report.chromeVersion}`,
        data_type: "lab",
        device: DEVICES[strategy],
        location: LOCATION,
        warnings: report.warnings,
      },
    },
    provenance: { source: "lighthouse", fetched_at: new Date().toISOString() },
  };
});
