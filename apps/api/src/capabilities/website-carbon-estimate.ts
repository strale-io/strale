import { registerCapability, type CapabilityInput } from "./index.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { MAX_MEASURED_TRANSFER_BYTES, countBodyBytes } from "../lib/resource-limits.js";
import { assertNotBlockStatus } from "../lib/site-access.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { targetUnavailable } from "../lib/upstream-result.js";
import { UrlValidationError } from "../lib/url-validator.js";
import { toFetchUrl } from "../lib/target-input.js";

// Sustainable Web Design Model v4: sustainablewebdesign.org/estimating-digital-emissions/
// Operational 0.055 + 0.059 + 0.080 and embodied 0.012 + 0.013 + 0.081 kWh/GB, for data
// centres, networks and user devices. A GB is 10^9 bytes there.
export const SWDM_CHECKED_ON = "2026-12-24";
const ENERGY_PER_GB_KWH = 0.194 + 0.106;
const CARBON_PER_KWH_GRAMS = 494; // world average, Ember
// Highest grams per view for each rating: sustainablewebdesign.org/digital-carbon-ratings/
const RATINGS: [number, string][] = [[0.04, "A+"], [0.079, "A"], [0.145, "B"], [0.209, "C"], [0.278, "D"], [0.359, "E"]];
const DEFAULT_MONTHLY_VIEWS = 10_000;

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
  let pageBytes: number;
  try {
    pageBytes = await countBodyBytes(resp, MAX_MEASURED_TRANSFER_BYTES, "url", "a page transferring");
  } catch (err) {
    // The connection dropped or timed out mid-body. The size cap is a refusal.
    if (isCapabilityRefusal(err)) throw err;
    throw targetUnavailable(site, err);
  }
  // Response headers
  const transferEncoding =
    resp.headers.get("content-encoding") ??
    resp.headers.get("transfer-encoding") ??
    "none";

  // The model counts bytes on the wire. The body read here is unpacked, so a
  // compressed page's own size is known only from its Content-Length.
  const contentEncoding = resp.headers.get("content-encoding");
  const compressed = contentEncoding !== null && contentEncoding.toLowerCase() !== "identity";
  const contentLength = Number(resp.headers.get("content-length") ?? "");
  const transferredBytes = !compressed ? pageBytes : contentLength > 0 ? contentLength : null;
  const countedBytes = transferredBytes ?? pageBytes;

  const co2GramsPerView = (countedBytes / 1e9) * ENERGY_PER_GB_KWH * CARBON_PER_KWH_GRAMS;
  const annualViews = DEFAULT_MONTHLY_VIEWS * 12;
  const annualCo2Kg = (co2GramsPerView * annualViews) / 1000;
  const rating = RATINGS.find(([limit]) => co2GramsPerView <= limit)?.[1] ?? "F";

  const notes = [
    "Only the HTML document was measured. Images, scripts, styles and fonts are not counted, so the whole page emits more and can have a lower rating.",
    `The yearly figure assumes ${annualViews.toLocaleString("en-US")} views, each without a browser cache.`,
  ];
  if (transferredBytes === null) {
    notes.push("The server did not say how large the compressed document is, so its unpacked size was used, which is larger.");
  }

  const recommendations: string[] = [];
  if (countedBytes > 500_000) {
    recommendations.push("The HTML document is over 500 KB. Move images, styles, scripts and data out of it.");
  }
  if (!compressed) {
    recommendations.push("Enable gzip or Brotli compression on your server to reduce transfer size.");
  }
  if (recommendations.length === 0) {
    recommendations.push("The HTML document is small and compressed. Check the size of images and scripts next.");
  }

  return {
    output: {
      url,
      page_size_bytes: pageBytes,
      page_size_kb: Math.round(pageBytes / 1024),
      transferred_bytes: transferredBytes,
      measured: "html_document",
      co2_grams_per_view: +co2GramsPerView.toFixed(4),
      cleaner_than_percent: null,
      green_hosting: "unknown" as const,
      annual_co2_kg: +annualCo2Kg.toFixed(2),
      annual_views_assumed: annualViews,
      annual_co2_kg_custom: null,
      rating,
      transfer_encoding: transferEncoding,
      methodology: "Sustainable Web Design Model v4",
      notes,
      recommendations,
    },
    provenance: { source: "page-analysis", fetched_at: new Date().toISOString() },
  };
});

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "unknown";
}
