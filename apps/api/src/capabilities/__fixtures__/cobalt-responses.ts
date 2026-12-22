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
 * HTTP codes: Cobalt's help pages say an Incomplete answer is HTTP 200 with
 * statusCode 202 in the body ("The 202 is the statusCode in the response
 * body. The HTTP status itself is 200") and "Retry Id invalid" is HTTP 200
 * with statusCode 400; the `incomplete*` and `retryIdInvalid` fixtures use
 * that. The sandbox (`test=complete|incomplete|failed|retryIdInvalid|badRequest`)
 * answers every scenario with HTTP 200 and the code in the body; the
 * `sandbox*` fixtures reproduce it. Other fixtures use the HTTP code the
 * response guide names; the executor reads both, the body's statusCode first.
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
  /** A real-HTTP 202 variant of Incomplete, in case production ever sends one. */
  incompleteHttp202: { http: 202, charged: "yes", body: { status: "Incomplete", statusCode: 202, retryId: "retry-0202", message: "texas is taking a longer time to acquire the data." } },
  /** Review finding 1: "Acme Roofing LLC" asked; the only row is a different company whose name adds "Holdings". */
  holdingsOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [HOLDINGS_ROW], verificationId } },
  /** Review finding 1: "Acme Inc" asked; the only row is "THE ACME GROUP COMPANY". */
  groupCompanyOnly: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "THE ACME GROUP COMPANY", sosId: "0806666666" }], verificationId },
  },
  /** Review finding 2: two registrations with the exact name, the forfeited one first. */
  sameNameTwoEntities: {
    http: 200, charged: "yes",
    body: {
      status: "Complete", statusCode: 200, verificationId,
      results: [{ ...ACME_ROW, sosId: "0800000001", status: "Forfeited", normalizedStatus: "Inactive" }, ACME_ROW],
    },
  },
  /** The same registration listed twice (one sosId): one entity, found. */
  sameNameOneEntity: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [ACME_ROW, { ...ACME_ROW, sosId: "801234567" }], verificationId } },
  /** "Acme Roofing L.L.C." for "Acme Roofing LLC": the same legal form spelt differently. */
  dottedLegalForm: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "Acme Roofing L.L.C." }], verificationId } },
  /** Second review: the only row is "ACME LLC" (asked: "Acme PC", or "Acme LP LLC"). */
  acmeLlcOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME LLC", sosId: "0805555555" }], verificationId } },
  /** Second review: the only row is "ACME INC" (asked: "Acme PA Inc"). */
  acmeIncOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME INC", sosId: "0804444444" }], verificationId } },
  /** "ACME ROOFING, L.P.": LP is compared, never dropped, so it matches "Acme Roofing LP" only. */
  limitedPartnershipDotted: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME ROOFING, L.P.", sosId: "0803333333" }], verificationId } },
  /**
   * Second review nit: the row's registered name (title) is a different
   * company; only its display fields carry the name asked for. Matched on
   * title alone, so not found.
   */
  displayNameOnly: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...OTHER_ROW, searchResultTitle: "ACME ROOFING LLC", businessName: "ACME ROOFING LLC" }] },
  },
  /** Third review: the only row is "ACME ROOFING INC" (a corporation; asked: "Acme Roofing Corporation" or "Acme Roofing LLC"). */
  roofingIncOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME ROOFING INC", sosId: "0807777777" }], verificationId } },
  /**
   * Third review: the exact row, and among Cobalt's alternativeResults
   * another registration with the same root name in another legal form.
   */
  foundWithSameRootAlternative: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [ACME_ROW], alternativeResults: [alt("ACME ROOFING INC", "0807777777")] },
  },
  /** The same, the rival in possibleAlternatives. */
  foundWithSameRootPossibleAlternative: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [ACME_ROW], possibleAlternatives: [alt("Acme Roofing, L.L.C.", "0800000002")] },
  },
  /** Control: the alternative is the same registration (same sosId) and a different-root name. */
  foundWithHarmlessAlternatives: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [ACME_ROW], alternativeResults: [alt("ACME ROOFING LLC", "0801234567"), alt("ACME ROOFING SUPPLY CO", "0809999999")] },
  },
  /**
   * Fourth review S1: the request ends in a form word that is not dropped
   * ("Acme LP", "Smith PC", "Acme PLC", "Acme Co"); the only row adds a
   * recognised form word after it. A different name, so not found.
   */
  acmeLpLlcOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME LP LLC", sosId: "0802000001" }], verificationId } },
  smithPcPllcOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "SMITH PC PLLC", sosId: "0802000002" }], verificationId } },
  acmePlcIncOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME PLC INC", sosId: "0802000003" }], verificationId } },
  acmeCoLlcOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME CO LLC", sosId: "0802000004" }], verificationId } },
  /** S1 controls: the same name in a dotted spelling, no form word added. */
  acmeLpDottedOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME, L.P.", sosId: "0802000005" }], verificationId } },
  smithPcDottedOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "SMITH, P.C.", sosId: "0802000006" }], verificationId } },
  /**
   * Fourth review N1: the exact row, and in `results` (not the
   * alternatives) another registration with the same root name.
   */
  foundWithSameRootResult: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [ACME_ROW, { ...ACME_ROW, title: "ACME ROOFING INC", sosId: "0807777777", status: "Active" }] },
  },
  /** N1: a legal-form-variant pick ("Acme Roofing Corporation" is ACME ROOFING INC) with a same-root LLC in `results`. */
  variantWithSameRootResult: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "ACME ROOFING INC", sosId: "0807777777" }, ACME_ROW] },
  },
  /** Fourth review S1, second round: "Acme PA" against a row that adds a form word after PA. */
  acmePaIncOnly: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME PA INC", sosId: "0802000010" }], verificationId } },
  /**
   * Fourth review S1, second round: Co, Company, Pty and PBC are part of
   * the name, with the registered form after them. Each is found for the
   * request without the form ("Goldman Sachs & Co").
   */
  goldmanSachsCoLlc: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "GOLDMAN SACHS & CO. LLC", sosId: "0802000011" }], verificationId } },
  morganStanleyCoLlc: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "MORGAN STANLEY & CO. LLC", sosId: "0802000012" }], verificationId } },
  bainCompanyInc: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "BAIN & COMPANY, INC.", sosId: "0802000013" }], verificationId } },
  mckinseyCompanyInc: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "MCKINSEY & COMPANY, INC.", sosId: "0802000014" }], verificationId } },
  smithCoLlc: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "SMITH & CO., LLC", sosId: "0802000015" }], verificationId } },
  acmeHoldingsCoInc: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME HOLDINGS CO., INC.", sosId: "0802000016" }], verificationId } },
  pacCoInc: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "PAC CO INC", sosId: "0802000017" }], verificationId } },
  acmePtyLtd: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME PTY LTD", sosId: "0802000018" }], verificationId } },
  acmePbcInc: { http: 200, charged: "yes", body: { status: "Complete", statusCode: 200, results: [{ ...ACME_ROW, title: "ACME PBC INC", sosId: "0802000019" }], verificationId } },
  /** S1 second round: ACME CO and ACME CO LLC both in results (asked: "Acme Co"): a rival, so ambiguous. */
  acmeCoAndCoLlc: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "ACME CO", sosId: "0802000020" }, { ...ACME_ROW, title: "ACME CO LLC", sosId: "0802000004" }] },
  },
  /** The same for "Bain & Company". */
  bainCompanyAndInc: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "BAIN & COMPANY", sosId: "0802000021" }, { ...ACME_ROW, title: "BAIN & COMPANY, INC.", sosId: "0802000013" }] },
  },
  /** N1 second round: ACME INC beside ACME LLC (asked: "Acme Inc"): another form, not a rival. */
  acmeIncAndLlc: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "ACME INC", sosId: "0804444444" }, { ...ACME_ROW, title: "ACME LLC", sosId: "0805555555" }] },
  },
  /** N1 second round: ACME INC beside ACME CORP, the same form family: a rival. */
  acmeIncAndCorp: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "ACME INC", sosId: "0804444444" }, { ...ACME_ROW, title: "ACME CORP", sosId: "0804444445" }] },
  },
  /** N1 second round: "Apple Inc" with APPLE INC., APPLE LLC and APPLE CORPORATION (Inc family): ambiguous. */
  appleIncLlcCorporation: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "APPLE INC.", sosId: "0806000001" }, { ...ACME_ROW, title: "APPLE LLC", sosId: "0806000002" }, { ...ACME_ROW, title: "APPLE CORPORATION", sosId: "0806000003" }] },
  },
  /** N1 second round: the exact row and, in results, another registration in the same form (L.L.C. is LLC). */
  foundWithSameFamilyResult: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [ACME_ROW, { ...ACME_ROW, title: "ACME ROOFING, L.L.C.", sosId: "0800000003" }] },
  },
  /** The same, the rival in alternativeResults. */
  foundWithSameFamilyAlternative: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [ACME_ROW], alternativeResults: [alt("ACME ROOFING, L.L.C.", "0800000003")] },
  },
  /** N1 second round: the exact row and, in results, the same root with no form: a rival. */
  foundWithNoFormResult: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [ACME_ROW, { ...ACME_ROW, title: "ACME ROOFING", sosId: "0800000004" }] },
  },
  /** N1 second round: a legal-form-variant pick ("Acme Roofing Corporation" is ACME ROOFING INC) with ACME ROOFING CORP in alternativeResults. */
  variantWithSameFamilyAlternative: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "ACME ROOFING INC", sosId: "0807777777" }], alternativeResults: [alt("ACME ROOFING CORP", "0800000005")] },
  },
  /** Review round three F2: ACME CO LLC and ACME COMPANY LLC (asked: "Acme Co"). Company is Co, so two registrations. */
  acmeCoAndCompanyLlc: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "ACME CO LLC", sosId: "0802000004" }, { ...ACME_ROW, title: "ACME COMPANY LLC", sosId: "0802000022" }] },
  },
  /** F2: the exact ACME CO, and ACME COMPANY LLC as a rival. */
  acmeCoAndCompanyLlcRival: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "ACME CO", sosId: "0802000020" }, { ...ACME_ROW, title: "ACME COMPANY LLC", sosId: "0802000022" }] },
  },
  /** Round three F4: Company is Co ("Ford Motor Co"). */
  fordMotorCompany: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "FORD MOTOR COMPANY", sosId: "0802000023" }] },
  },
  /** F4: a leading The, & for "and" and Company for Co ("Procter & Gamble Co"). */
  procterGambleCompany: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "THE PROCTER & GAMBLE COMPANY", sosId: "0802000024" }] },
  },
  /** F4: initials spaced out ("J.P. Morgan Inc"). */
  jpMorganInc: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "J P MORGAN INC", sosId: "0802000025" }] },
  },
  /** F3/F4: the same initials spaced and run together, in one form family: a rival, so ambiguous. */
  jpMorganIncAndCorp: {
    http: 200, charged: "yes",
    body: { status: "Complete", statusCode: 200, verificationId, results: [{ ...ACME_ROW, title: "J P MORGAN INC", sosId: "0802000025" }, { ...ACME_ROW, title: "JP MORGAN CORP", sosId: "0802000026" }] },
  },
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
  /** "202 Response retryId" — charged yes (billed even if never collected). HTTP 200, 202 in the body. */
  incomplete: {
    http: 200, charged: "yes",
    body: { status: "Incomplete", statusCode: 202, retryId: "retry-0000", message: "texas is taking a longer time to acquire the data. Use this retryId to check back in for your data.", verificationId: "retry-0000" },
  },
  /** A later poll that is still running: 202 without the retryId. */
  incompleteNoRetryId: {
    http: 200, charged: "yes",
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
  retryIdInvalid: { http: 200, charged: "no", body: { status: "Retry Id invalid", statusCode: 400 } },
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
