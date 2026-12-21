/**
 * Vendors that must never be called by sweep tooling — metered, expensive, or
 * on informal grace quotas. This is a money-safety control: EXTEND the list,
 * never empty it. Shared by sweep-paid-fixtures.ts and sweep-prod-catalog.ts
 * so the two can't silently diverge.
 */
export const SWEEP_DENYLIST = new Map<string, string>([
  ["us-company-data-cobalt", "Cobalt Intelligence, USD 2.00/call to Strale (sold at €2.50), 25 calls/month cap"],
  ["us-ein-match", "€0.75/call"],
  ["us-sec-filings-extended", "€0.25/call, paired with the Cobalt stack"],
  ["uk-cop-check", "Pay.UK CoP via eSortcode — metered scheme access"],
  ["pep-check", "Dilisense — informal Starter-tier grace, do not burn quota"],
  ["officer-pep-screen", "Dilisense — same, up to 5 calls per run"],
  ["sanctions-check", "Dilisense — same"],
  ["adverse-media-check", "Dilisense — same"],
]);
