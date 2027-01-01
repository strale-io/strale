import { recordVendorCost } from "./call-cost.js";
/** Shared fetch wrapper for APIs whose calls consume credits or cash. */
import {
  assertVendorAvailable,
  recordVendorHttpFailure,
  recordVendorUsage,
} from "./vendor-control-tower.js";
import { assertPageLoadingRules } from "./browserless-launch.js";
import { logWarn } from "./log.js";
import { readErrorTextTruncated } from "./resource-limits.js";
import { assertPaidCallAllowed, BILLABLE_METERED_VENDORS } from "./paid-call-guard.js";

export async function meteredVendorFetch(
  providerName: string,
  url: string | URL,
  init: RequestInit,
  units = 1,
  fetchImpl: (url: string | URL, init?: RequestInit) => Promise<Response> = fetch,
  classifyHttpFailures = true,
): Promise<Response> {
  // Strale's own test traffic never pays a vendor (lib/paid-call-guard.ts).
  if (BILLABLE_METERED_VENDORS.has(providerName)) assertPaidCallAllowed(providerName);
  // Unit capability tests replace fetch with a local spy and intentionally run
  // without DATABASE_URL. Requiring a database before reaching that spy would
  // make input-validation tests fail without strengthening production. The
  // explicit force flag keeps this wrapper's own control-path tests live.
  const unitTestWithoutDb =
    process.env.NODE_ENV === "test" &&
    !process.env.DATABASE_URL &&
    process.env.VENDOR_CONTROL_TOWER_FORCE !== "1";
  if (unitTestWithoutDb) {
    try {
      const response = await fetchImpl(url, init);
      recordVendorCost(providerName, units, response.ok ? "success" : "failure");
      return response;
    } catch (error) {
      recordVendorCost(providerName, units);
      throw error;
    }
  }

  await assertVendorAvailable(providerName);
  let response: Response;
  try {
    response = await fetchImpl(url, init);
    recordVendorCost(providerName, units, response.ok ? "success" : "failure");
  } catch (error) {
    recordVendorCost(providerName, units);
    throw error;
  }
  try {
    if (response.ok) await recordVendorUsage(providerName, units);
    else if (classifyHttpFailures) {
      if (providerName === "esortcode" && response.status === 403) {
        // #428 review: bounded + truncated. A vendor error body read for
        // diagnostics should never be unbounded, and this one is a clone —
        // it holds a second full copy of whatever the vendor sent.
        const detail = await readErrorTextTruncated(response.clone());
        await recordVendorHttpFailure(providerName, response.status, detail);
      } else {
        await recordVendorHttpFailure(providerName, response.status);
      }
    }
  } catch (error) {
    // Accounting/control-plane persistence must be visible, but it must not
    // replace the vendor response the capability needs to classify.
    logWarn("vendor-control-record-failed", "could not record metered vendor response", {
      provider: providerName,
      http_status: response.status,
      err: error instanceof Error ? error.message : String(error),
    });
  }
  return response;
}

/** Zero-unit reachability probe: preflight account state, but never interpret
 * an intentionally unauthenticated 401/403 as an authenticated account error. */
export function vendorReachabilityFetch(
  providerName: string,
  url: string | URL,
  init: RequestInit,
  fetchImpl: (url: string | URL, init?: RequestInit) => Promise<Response> = fetch,
): Promise<Response> {
  return meteredVendorFetch(providerName, url, init, 0, fetchImpl, false);
}

/**
 * Browserless relays the target page's HTTP status, so a 401/403 here is as
 * likely to be the caller's site refusing a browser as Browserless refusing
 * our token: with a valid token, production recorded 42 such target 403s
 * between 2026-07-14 and 2026-08-13. Reading them as an account failure would
 * withdraw every Browserless capability on one customer's bot-protected URL,
 * so they are never classified here. The container's own refusal (HTTP 403,
 * body "Unauthorized" — the executors quote the body after the status, and
 * all 52 refusals from 2026-08-26 read exactly that) would need a zero-cost
 * authenticated check that renders no page. Until one exists, credential
 * evidence is a successful render's last_success_at, which the control tower
 * reads in recordBalanceNotApplicable.
 *
 * Only takes an address that carries the page-loading rules
 * (browserless-launch.ts).
 */
export async function browserlessFetch(
  url: string | URL,
  init: RequestInit,
  units = 1,
  fetchImpl: (url: string | URL, init?: RequestInit) => Promise<Response> = fetch,
): Promise<Response> {
  assertPageLoadingRules(url);
  return meteredVendorFetch("browserless", url, init, units, fetchImpl, false);
}
