// Search titles of the tools and bundled checks that screen people or companies, or report a legal or
// regulatory status. They are kept apart from content/search-titles.ts because each one is a claim that
// has to be approved: `null` means the page goes out under its plain catalogue name until it is.
//
// Which tools belong here is read from the tool's own data (src/lib/regulated.ts), and
// test/search-text.test.ts fails when one of them has no entry. So a new one is never titled by a machine.
import type { SearchTitle } from "./search-titles.ts";

export const COMPLIANCE_TOOL_TITLES: Record<string, SearchTitle | null> = {
  "adverse-media-check": null,
  "aml-risk-score": null,
  "beneficial-ownership-lookup": null,
  "breach-exposure-check": null,
  "company-status-check": null,
  "cz-unreliable-vat-payer": null,
  "data-protection-authority-lookup": null,
  "domain-reputation": null,
  "eu-ai-act-classify": null,
  "eu-regulation-search": null,
  "fr-bodacc-lookup": null,
  "french-insolvency-check": null,
  "gdpr-website-check": null,
  "gleif-l2-children-lookup": null,
  "gleif-l2-ubo-lookup": null,
  "insolvency-check": null,
  "invoice-counterparty-check": null,
  "no-bankruptcy-check": null,
  "officer-pep-screen": null,
  "pep-check": null,
  "privacy-policy-analyze": null,
  "risk-narrative-generate": null,
  "sanctions-check": null,
  "uk-cop-check": null,
  "uk-disqualified-director-check": null,
  "uk-gazette-notice-search": null,
  "us-bank-check": null,
  "us-carrier-check": null,
  "us-ein-match": null,
  "us-medical-device-check": null,
  "vasp-non-compliant-check": null,
  "vasp-verify": null,
};

export const COMPLIANCE_BUNDLE_TITLES: Record<string, SearchTitle | null> = {
  "ai-act-assess": null,
  "crypto-counterparty-kyb": null,
  "customer-risk-screen": null,
  "defi-risk-check": null,
  "enhanced-due-diligence": null,
  "gdpr-audit": null,
  "hr-candidate-screen": null,
  "kyc-denmark": null,
  "kyc-finland": null,
  "kyc-norway": null,
  "kyc-sweden": null,
  "token-project-dd": null,
  "vendor-onboard": null,
  "vendor-risk-assess": null,
  "verify-us-company": null,
  "web3-counterparty-dd": null,
  "web3-counterparty-kyb": null,
  "web3-pre-tx-gate": null,
  "web3-vasp-check": null,
};

/** The bundles that exist once per country. Each goes out under its own name, which says the country. */
export const COUNTRY_BUNDLE = /^(kyb-essentials|kyb-complete|invoice-verify)-[a-z]{2}$/;
