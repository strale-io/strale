/**
 * For the guard in platform-resale.test.ts: addresses in a tool's code that are not where its data
 * comes from, each with the reason. A new address is either a source, which needs a record in
 * vendor-terms.data.json, or belongs here because no customer's answer is read from it.
 */

/** Pages that state a licence or a format. Nothing is read from them. */
export const REFERENCE_HOSTS = [
  "creativecommons.org", "opendatacommons.org", "cdla.dev", "www.apache.org", "www.nationalarchives.gov.uk", "open.canada.ca",
  "www.w3.org", "schema.org",
  // Example addresses in help texts, and our own addresses in links and the user agent.
  "example.com", "www.example.com", "strale.io", "strale.dev", "api.strale.io",
];

/** Code many tools share. Its addresses serve our own running of the service, not an answer. */
export const SHARED_CODE: Record<string, string> = {
  "lib/alert-bus.ts": "opens an issue for us when something breaks",
  "lib/anthropic-client.ts": "links to the model account pages in our own alerts",
  "lib/models.ts": "link to the model price page",
  "lib/call-cost.ts": "link to a price page",
  "lib/dependency-manifest.ts": "the services our health checks watch",
  "lib/situation-assessment.ts": "health checks",
  "lib/vendor-control-tower.ts": "reads how much credit we have left",
};

/** Links a tool's own file returns or shows in an error, by file. "all" is for a table of links. */
export const LINK_ONLY: Record<string, { hosts: string[] | "all"; why: string }> = {
  "capabilities/data-protection-authority-lookup.ts": { hosts: "all", why: "our own table of authorities and their complaint pages" },
  "capabilities/work-permit-requirements.ts": { hosts: "all", why: "our own table of official pages to read" },
  "capabilities/shipping-track.ts": { hosts: "all", why: "tracking links built from the number the customer sends" },
  "capabilities/llm-cost-calculate.ts": { hosts: "all", why: "our own price table, with a link to each price page" },
  "capabilities/country-economic-indicators.ts": { hosts: ["data.worldbank.org"], why: "link to the source's site" },
  "capabilities/croatian-company-data.ts": { hosts: ["data.gov.hr", "sudreg.pravosudje.hr"], why: "links to the dataset, its licence and the register" },
  "capabilities/cve-details.ts": { hosts: ["nvd.nist.gov"], why: "link to the entry" },
  "capabilities/email-pattern-discover.ts": { hosts: ["stripe.com"], why: "example in an error text" },
  "capabilities/tech-stack-detect.ts": { hosts: ["stripe.com"], why: "example in an error text" },
  "capabilities/lib/time-zone-at.ts": { hosts: ["www.openstreetmap.org"], why: "link in the credit text" },
  "capabilities/eu-regulation-search.ts": { hosts: ["eur-lex.europa.eu"], why: "link to the legal text" },
  "capabilities/fear-greed-index.ts": { hosts: ["alternative.me"], why: "link to the source's page" },
  "capabilities/food-safety-rating-uk.ts": { hosts: ["ratings.food.gov.uk"], why: "link to the source's site" },
  "capabilities/au-company-data.ts": { hosts: ["abr.business.gov.au"], why: "links in error texts; the data comes from the recorded address" },
  "capabilities/french-company-data.ts": { hosts: ["github.com"], why: "link to the licence text" },
  "capabilities/fr-bodacc-lookup.ts": { hosts: ["www.bodacc.fr", "github.com"], why: "links to the gazette and its licence text" },
  "capabilities/french-insolvency-check.ts": { hosts: ["www.bodacc.fr", "www.data.gouv.fr", "github.com"], why: "links to the gazette, its dataset and its licence text" },
  "capabilities/greek-company-data.ts": { hosts: ["opendata.businessportal.gr", "publicity.businessportal.gr"], why: "links to the register" },
  "capabilities/irish-company-data.ts": { hosts: ["opendata.cro.ie"], why: "link to the dataset" },
  "capabilities/lib/overture-places/attribution.ts": { hosts: ["docs.overturemaps.org"], why: "link to the credit text" },
  "capabilities/lib/page-metadata/google-required-properties.ts": { hosts: ["developers.google.com"], why: "link to the rule each check follows" },
  "capabilities/lib/slovak-legal-situation.ts": { hosts: ["metais.slovensko.sk"], why: "where the official code list is published; the codes are in our own table" },
  "capabilities/nl-bag-address.ts": { hosts: ["formulieren.kadaster.nl"], why: "link in a setup error" },
  "capabilities/paper-details.ts": { hosts: ["doi.org"], why: "the form in which the source takes a DOI" },
  "capabilities/polish-company-data.ts": { hosts: ["wyszukiwarka-krs.ms.gov.pl"], why: "link in an error text" },
  "capabilities/pypi-package-info.ts": { hosts: ["pypi.org"], why: "link to the package page; the data comes from the recorded address" },
  "capabilities/slovak-company-data.ts": { hosts: ["rpo.statistics.sk"], why: "link in an error text" },
  "capabilities/spanish-company-data.ts": { hosts: ["www.boe.es"], why: "links to the gazette and its legal notice" },
  "capabilities/ted-procurement.ts": { hosts: ["ted.europa.eu"], why: "link to the notice" },
  "capabilities/uk-company-data.ts": { hosts: ["developer.company-information.service.gov.uk"], why: "link in a setup error" },
  "capabilities/uk-disqualified-director-check.ts": { hosts: ["www.gov.uk"], why: "link to the official search page" },
  "capabilities/uk-filing-events.ts": { hosts: ["developer.company-information.service.gov.uk", "find-and-update.company-information.service.gov.uk"], why: "links to the company's page" },
  "capabilities/us-product-recall-search.ts": { hosts: ["www.cpsc.gov"], why: "links to the source's policy and recall pages" },
  "lib/brreg-fetch.ts": { hosts: ["data.norge.no"], why: "link to the licence" },
  "lib/nta-corporate.ts": { hosts: ["www.houjin-bangou.nta.go.jp"], why: "link to the register" },
};

/** Files that import another tool's executor without asking its source, as "importer < executor file". */
export const BORROWED_HELPERS: Record<string, string> = {
  "capabilities/paper-details.ts < capabilities/academic-paper-search.ts": "takes a function that puts an abstract's words back in order; it makes no request",
};

export function explained(file: string, host: string): boolean {
  if (REFERENCE_HOSTS.includes(host) || Object.hasOwn(SHARED_CODE, file)) return true;
  const links = Object.hasOwn(LINK_ONLY, file) ? LINK_ONLY[file] : undefined;
  return links !== undefined && (links.hosts === "all" || links.hosts.includes(host));
}
