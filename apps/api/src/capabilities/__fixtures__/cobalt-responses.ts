/**
 * Offline contract fixtures for us-company-data-cobalt: one per response
 * shape Cobalt Intelligence documents for its Secretary of State search
 * (GET /v1/search).
 *
 * Sources, read 2026-12-22 without an API key:
 *   - the public Postman collection behind https://documentation.cobaltintelligence.com/
 *     (folder secretaryOfStateSearch, its 17 saved example responses);
 *   - the response guide https://help.cobaltintelligence.com/response-guide
 *     (updated 2026-12-15), which says per answer whether it is charged;
 *   - https://help.cobaltintelligence.com/article/sandbox-test-values.
 *
 * Company names, ids and addresses are invented; field names, status words,
 * statusCodes and messages are Cobalt's. Nothing here was recorded from a
 * paid call.
 *
 * Cobalt's sandbox (`test=complete|incomplete|failed|retryIdInvalid|badRequest`)
 * ALWAYS answers HTTP 200 and carries the scenario's code in the body's
 * `statusCode`; the `sandbox*` fixtures reproduce that. Whether production
 * uses the same HTTP codes as the body is not documented, so the executor
 * reads both.
 *
 * `charged` is what Cobalt's response guide says about each answer; the
 * executor's slot handling follows it.
 */

export interface CobaltFixture {
  http: number;
  /** JSON body, or a raw string when `raw` is set (malformed bodies). */
  body: unknown;
  raw?: boolean;
  charged: "yes" | "no" | "undocumented";
}

const verificationId = "ver_00000000-0000-0000-0000-000000000000";

/** A full documented result row ("200 Response with Result"). */
export const ACME_ROW = {
  title: "ACME ROOFING LLC",
  filingDate: "03/14/2011",
  stateOfFormation: "Texas",
  stateOfSosRegistration: "texas",
  status: "In existence",
  agentName: "SAMPLE REGISTERED AGENTS INC",
  agentCity: "Austin",
  agentState: "TX",
  agentZip: "78701",
  agentStreetAddress: "100 Example St",
  physicalAddressStreet: "200 Sample Ave",
  physicalAddressCity: "Austin",
  physicalAddressState: "TX",
  physicalAddressZip: "78702",
  mailingAddressStreet: "PO Box 1",
  mailingAddressCity: "Austin",
  mailingAddressState: "TX",
  mailingAddressZip: "78703",
  entityType: "Domestic Limited Liability Company (LLC)",
  normalizedEntityType: "LLC",
  url: "https://example.invalid/sos/acme-roofing",
  sosId: "0801234567",
  confidenceLevel: 1,
  normalizedFilingDate: "2011-03-14",
  normalizedStatus: "Active",
  inactiveDate: null,
  lastVerifiedAt: "2026-12-22",
  officers: [{ name: "JANE SAMPLE", title: "Managing Member", streetAddress: "200 Sample Ave", city: "Austin", state: "TX", zip: "78702", current: "true" }],
  documents: [{ name: "Certificate of Formation", url: "https://example.invalid/doc/1", date: "03/14/2011", comment: "" }],
};

const OTHER_ROW = { ...ACME_ROW, title: "ACME ROOFING SUPPLY CO", sosId: "0809999999", url: "https://example.invalid/sos/acme-supply" };
const HOLDINGS_ROW = { ...ACME_ROW, title: "ACME ROOFING HOLDINGS LLC", sosId: "0808888888" };

const alt = (businessName: string, sosId: string) => ({
  businessName, status: "Active", normalizedEntityType: "LLC", sosId, url: "https://example.invalid/sos/alt",
  agentName: null, agentTitle: null, street: null, city: "Austin", zip: null, state: "TX", confidenceLevel: 0.7,
});

export const COBALT = {
  /** "Business found." — charged. */
  found: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [ACME_ROW], verificationId } },
  /** Several rows: one with the exact name, one a different company listed first. */
  foundExactAmongOthers: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [HOLDINGS_ROW, ACME_ROW], verificationId } },
  /** Results that name only a different company. */
  foundNonExactOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [OTHER_ROW], verificationId } },
  /** "No exact match, but close matches" — charged. */
  alternatives: {
    http: 200, charged: "yes",
    body: {
      status: "Complete", statusCode: 200,
      message: "No result found with exact name of Acme Roofing LLC. Did you mean one of the alternativeResults?",
      alternativeResults: [alt("ACME ROOFING SUPPLY CO", "0809999999"), alt("ACME ROOF REPAIR LLC", "0807777777")],
      verificationId,
    },
  },
  /** The same answer with an empty list ("This may be empty"). */
  alternativesEmpty: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, message: "No result found with exact name of Acme Roofing LLC. Did you mean one of the alternativeResults?", alternativeResults: [], verificationId },
  },
  /** Complete with an empty results array and nothing else: not a documented live answer. */
  emptyResults: { http: 200, charged: "undocumented", body: { status: "Complete", statusCode: 200, results: [] } },
  /** "No results liveData = false" — charged no; this executor always asks live. */
  storedNoResults: {
    http: 200, charged: "no",
    body: { status: "Complete", statusCode: 200, results: [], message: "No business found in database. Try with liveDate=true to search the registry in real time.", verificationId },
  },
  /** "Live search failed, recent results returned" — charged yes. */
  storedRecent: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, message: "We were unable to complete a live search for this business. We do have recent results, however.", results: [{ ...ACME_ROW, updatedAt: 1765000000000 }], verificationId },
  },
  /** "State down, recent results returned" — charged no. */
  maintenanceRecent: {
    http: 200, charged: "no",
    body: { status: "Complete", statusCode: 200, message: "This state is currently down for maintenance. However, We do have recent results.", results: [{ ...ACME_ROW, updatedAt: 1765000000000 }], verificationId },
  },
  /** "202 Response retryId" — charged yes (billed even if never collected). */
  incomplete: {
    http: 202, charged: "yes",
    body: { status: "Incomplete", statusCode: 202, retryId: "retry-0000", message: "texas is taking a longer time to acquire the data. Use this retryId to check back in for your data.", verificationId: "retry-0000" },
  },
  /** A later poll that is still running: 202 without the retryId. */
  incompleteNoRetryId: {
    http: 202, charged: "yes",
    body: { status: "Incomplete", statusCode: 202, message: "texas is taking a longer time to acquire the data. Use this retryId to check back in for your data." },
  },
  /** "500 Response error with no results" — charged no. */
  failed: { http: 500, charged: "no", body: { status: "Failed", statusCode: 500, message: "Error happened while searching for this business. You have not been charged." } },
  /** "State down, no recent results" — charged no. */
  maintenanceFailed: { http: 500, charged: "no", body: { status: "Failed", statusCode: 500, message: "This state is currently down for maintenance. You have not been charged." } },
  /** "500 Response error with results": stored OTHER businesses on a failed search — charged no. */
  failedWithStoredOthers: {
    http: 500, charged: "no",
    body: {
      status: "Failed", statusCode: 500,
      message: "Error happened while searching for this business. You have not been charged. However, we have found other businesses in our database that match your search. Please check the results.",
      results: [{ ...ACME_ROW, updatedAt: 1700000000000 }],
    },
  },
  /** "Something unexpected went wrong": statusCode 500 and no status field — charged no. */
  error500NoStatus: { http: 500, charged: "no", body: { statusCode: 500, message: "An error happened. You have not been charged." } },
  /** A gateway 5xx with no Cobalt body — not documented. */
  gateway502: { http: 502, charged: "undocumented", raw: true, body: "<html>502 Bad Gateway</html>" },
  /** "400 Response: Missing required parameters" — charged no. */
  badRequest: { http: 400, charged: "no", body: { status: "Bad request", statusCode: 400, message: "searchQuery, sosId, or searchByPersonQuery is required" } },
  /** "400 Response: Search query to short" — charged no. */
  shortQuery: { http: 400, charged: "no", body: { status: "Bad request", statusCode: 400, message: "searchQuery must be at least 3 characters long." } },
  /** "400 Response: Invalid retry Id" — charged no. */
  retryIdInvalid: { http: 400, charged: "no", body: { status: "Retry Id invalid", statusCode: 400 } },
  /** "404 Response: State not available" — charged no. */
  stateNotAvailable: {
    http: 404, charged: "no",
    body: { status: "Bad request", statusCode: 404, message: "texas currently not available for search. The state parameter must be camelCased (northCarolina) or abbreviated (nc)." },
  },
  /** "429 Response: Trial limit exceeded" — charged no. */
  trialLimit: { http: 429, charged: "no", body: { status: "Bad request", statusCode: 429, message: "Trial limit exceeded. Please contact support@cobaltintelligence.com to upgrade." } },
  /** "Usage cap reached" — charged no. */
  usageCap: {
    http: 429, charged: "no",
    body: { status: "Bad request", statusCode: 429, message: "Usage cap exceeded. Choose a plan at https://app.cobaltintelligence.com/dashboard/upgrade-pricing or email support@cobaltintelligence.com." },
  },
  /** "Too many requests at once": the gateway throttle, message only — charged no. */
  throttle: { http: 429, charged: "no", body: { message: "Too Many Requests" } },
  /** "API key missing or not recognized" — charged no. */
  forbidden: { http: 403, charged: "no", body: { message: "Forbidden" } },
  /** "Wrong URL path" — charged no. */
  wrongPath: { http: 403, charged: "no", body: { message: "Missing Authentication Token" } },
  unauthorized: { http: 401, charged: "no", body: { message: "Unauthorized" } },
  /** A 200 whose body is not JSON. */
  malformedJson: { http: 200, charged: "undocumented", raw: true, body: '{"status":"Complete","results":[{"title":"ACME' },
  /** A 200 with a JSON body in no documented shape. */
  unexpected2xx: { http: 200, charged: "undocumented", body: { ok: true, data: { name: "ACME ROOFING LLC" } } },
  /** A pre-review fixture shape: results but no status word. */
  resultsWithoutStatus: { http: 200, charged: "undocumented", body: { results: [ACME_ROW] } },
  /** A bare array body. */
  bareArray: { http: 200, charged: "undocumented", body: [ACME_ROW] },

  // Sandbox answers: always HTTP 200, the real code in the body.
  sandboxComplete: { http: 200, charged: "no", body: { status: "Complete", statusCode: 200, results: [ACME_ROW], verificationId } },
  sandboxIncomplete: { http: 200, charged: "no", body: { status: "Incomplete", statusCode: 202, retryId: "sandbox-retry", message: "texas is taking a longer time to acquire the data. Use this retryId to check back in for your data." } },
  sandboxFailed: { http: 200, charged: "no", body: { status: "Failed", statusCode: 500, message: "Error happened while searching for this business. You have not been charged." } },
  sandboxRetryIdInvalid: { http: 200, charged: "no", body: { status: "Retry Id invalid", statusCode: 400 } },
  sandboxBadRequest: { http: 200, charged: "no", body: { status: "Bad request", statusCode: 400, message: "searchQuery, sosId, or searchByPersonQuery is required" } },
  sandboxStateNotAvailable: { http: 200, charged: "no", body: { status: "Bad request", statusCode: 404, message: "texas currently not available for search." } },
  sandboxTrialLimit: { http: 200, charged: "no", body: { status: "Bad request", statusCode: 429, message: "Trial limit exceeded. Please contact support@cobaltintelligence.com to upgrade." } },
} satisfies Record<string, CobaltFixture>;

export type CobaltFixtureName = keyof typeof COBALT;

/** The fixture as a fetch Response. */
export function cobaltResponse(name: CobaltFixtureName): Response {
  const f: CobaltFixture = COBALT[name];
  const text = f.raw ? String(f.body) : JSON.stringify(f.body);
  return new Response(text, { status: f.http, headers: { "content-type": f.raw ? "text/html" : "application/json" } });
}
