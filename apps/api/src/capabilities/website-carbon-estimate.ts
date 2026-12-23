import { registerCapability, type CapabilityInput } from "./index.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { MAX_MEASURED_TRANSFER_BYTES, countBodyBytes } from "../lib/resource-limits.js";
import { assertNotBlockStatus } from "../lib/site-access.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { targetUnavailable } from "../lib/upstream-result.js";
import { UrlValidationError } from "../lib/url-validator.js";
import { toFetchUrl } from "../lib/target-input.js";

// Constants from the Sustainable Web Design model / Website Carbon methodology
const ENERGY_PER_GB_KWH = 0.81; // kWh per GB transferred
const CARBON_PER_KWH_GRAMS = 442; // grams CO2 per kWh (global grid average)
const BYTES_PER_GB = 1024 * 1024 * 1024;
const MEDIAN_PAGE_SIZE_BYTES = 2.3 * 1024 * 1024; // ~2.3 MB median page size (2024)
const DEFAULT_MONTHLY_VIEWS = 10_000;
const RETURNING_VISITOR_RATIO = 0.25; // 25% returning visitors
const RETURNING_DATA_FACTOR = 0.02; // returning visitors transfer ~2% of data (caching)

registerCapability("website-carbon-estimate", async (input: CapabilityInput) => {
  const rawUrl = ((input.url as string) ?? (input.task as string) ?? "").trim();
  if (!rawUrl) throw new Error("'url' is required. Provide a URL to estimate carbon emissions.");

  const url = toFetchUrl(rawUrl);

  // The caller's own page. Its failures are the caller's target: unbilled and
  // never counted against this capability. Before, a non-2xx was a plain
  // error naming the URL and the status, and a timeout or network error went
  // out raw; both were counted, and the breaker read a 404, a 403 or a URL
  // containing either as a permanent failure (promise-audit T1 follow-up 40).
  // EAI_AGAIN and network errors with no code are still counted, since they
  // may be ours, but under fixed text that names no host.
  // The User-Agent is safeFetch's honest one: a page read sets it.
  const site = `website ${hostOf(url)}`;
  let resp: Response;
  try {
    // F-0-006: safeFetch validates + re-validates redirects.
    resp = await safeFetch(url, {
      headers: { Accept: "text/html,application/xhtml+xml,*/*" },
      signal: AbortSignal.timeout(30000),
    });
  } catch (err) {
    // The caller's URL failing Strale's URL guard is their input, as before.
    if (err instanceof UrlValidationError || isCapabilityRefusal(err)) throw err;
    throw targetUnavailable(site, err);
  }

  if (!resp.ok) {
    await discardBody(resp, "website-carbon-estimate: non-2xx");
    assertNotBlockStatus(url, resp.status);
    throw targetUnavailable(site, resp.status);
  }

  // #426: counted, not buffered. This capability only ever needed the SIZE of
  // the page, so retaining the body was pure exposure — a caller URL pointing
  // at a huge file made the process hold all of it for the sake of one
  // number. countBodyBytes drops each chunk after counting (O(1) memory), and
  // deliberately does NOT use the 4/8 MiB input caps: heavy pages are exactly
  // what a carbon estimator exists to measure, so the stop is a generous work
  // bound, not an input limit.
  let transferSizeBytes: number;
  try {
    transferSizeBytes = await countBodyBytes(resp, MAX_MEASURED_TRANSFER_BYTES, "url", "a page transferring");
  } catch (err) {
    // The connection dropped or timed out mid-body. The size cap is a refusal.
    if (isCapabilityRefusal(err)) throw err;
    throw targetUnavailable(site, err);
  }
  const transferSizeKb = Math.round(transferSizeBytes / 1024);

  // Response headers
  const transferEncoding =
    resp.headers.get("content-encoding") ??
    resp.headers.get("transfer-encoding") ??
    "none";

  // CO2 calculation using Sustainable Web Design model
  // Energy per page view = (transfer size in GB) * (energy per GB)
  const energyPerView = (transferSizeBytes / BYTES_PER_GB) * ENERGY_PER_GB_KWH;

  // Adjust for returning visitors:
  // new visitor energy = full page load
  // returning visitor energy = full * RETURNING_DATA_FACTOR (cached)
  const newVisitorRatio = 1 - RETURNING_VISITOR_RATIO;
  const adjustedEnergy =
    energyPerView * newVisitorRatio +
    energyPerView * RETURNING_DATA_FACTOR * RETURNING_VISITOR_RATIO;

  // CO2 grams per page view
  const co2GramsPerView = adjustedEnergy * CARBON_PER_KWH_GRAMS;

  // Annual CO2 at default monthly views
  const annualViews = DEFAULT_MONTHLY_VIEWS * 12;
  const annualCo2Kg = (co2GramsPerView * annualViews) / 1000;

  // "Cleaner than" percentage based on median page size
  // If this page is smaller than median, it's cleaner than a proportion of sites
  let cleanerThanPercent: number;
  if (transferSizeBytes <= 0) {
    cleanerThanPercent = 100;
  } else if (transferSizeBytes >= MEDIAN_PAGE_SIZE_BYTES * 3) {
    cleanerThanPercent = 0;
  } else {
    // Simple linear model: median = 50th percentile
    // Smaller pages → higher percentile
    cleanerThanPercent = Math.round(
      Math.min(100, Math.max(0, (1 - transferSizeBytes / (MEDIAN_PAGE_SIZE_BYTES * 2)) * 100)),
    );
  }

  // Rating based on CO2 per page view
  let rating: string;
  if (co2GramsPerView < 0.1) rating = "A";
  else if (co2GramsPerView < 0.3) rating = "B";
  else if (co2GramsPerView < 0.5) rating = "C";
  else if (co2GramsPerView < 1.0) rating = "D";
  else rating = "F";

  // Recommendations
  const recommendations: string[] = [];
  if (transferSizeBytes > 3 * 1024 * 1024) {
    recommendations.push("Page exceeds 3MB. Optimize images, minify CSS/JS, and remove unused resources.");
  }
  if (transferSizeBytes > 1 * 1024 * 1024) {
    recommendations.push("Consider lazy-loading images and deferring non-critical JavaScript.");
  }
  if (transferEncoding === "none") {
    recommendations.push("Enable gzip or Brotli compression on your server to reduce transfer size.");
  }
  if (co2GramsPerView >= 0.5) {
    recommendations.push("Consider switching to a green hosting provider powered by renewable energy.");
  }
  if (transferSizeBytes > 500 * 1024) {
    recommendations.push("Use modern image formats (WebP, AVIF) to reduce image payload.");
  }
  if (recommendations.length === 0) {
    recommendations.push("This page is already lightweight. Maintain current optimization practices.");
  }

  return {
    output: {
      url,
      page_size_bytes: transferSizeBytes,
      page_size_kb: transferSizeKb,
      co2_grams_per_view: +co2GramsPerView.toFixed(4),
      cleaner_than_percent: cleanerThanPercent,
      green_hosting: "unknown" as const,
      annual_co2_kg: +annualCo2Kg.toFixed(2),
      annual_co2_kg_custom: null,
      rating,
      transfer_encoding: transferEncoding,
      methodology: "Website Carbon / Sustainable Web Design model",
      recommendations,
    },
    provenance: { source: "page-analysis", fetched_at: new Date().toISOString() },
  };
});

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "unknown";
}
