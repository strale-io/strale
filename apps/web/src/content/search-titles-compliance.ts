// Search titles of the tools and bundled checks that screen people or companies, or report a legal or
// regulatory status. They are kept apart from content/search-titles.ts because each one is a claim that
// has to be approved: `null` means the page goes out under its plain catalogue name until it is. A title
// uses only words of the approved name and description (for a bundle, also the names of its steps).
//
// Which tools belong here is read from the tool's own data (src/lib/regulated.ts), and
// test/search-text.test.ts fails when one of them has no entry. So a new one is never titled by a machine.
import type { SearchTitle } from "./search-titles.ts";

export const COMPLIANCE_TOOL_TITLES: Record<string, SearchTitle | null> = {
  "adverse-media-check": ["Adverse Media Check API", "risk level and linked headlines"],
  "beneficial-ownership-lookup": ["UK Beneficial Ownership API", "persons of significant control"],
  "breach-exposure-check": ["Breach Exposure Check API", "reported breaches of a domain"],
  "company-status-check": ["Company Status Check API", "still registered and active"],
  "cz-unreliable-vat-payer": ["Czech Unreliable VAT Payer Check API", "flag and bank accounts"],
  "data-protection-authority-lookup": ["Data Protection Authority Lookup API", "EU and EEA"],
  "domain-reputation": ["Domain Reputation API", "score from DNS, HTTPS, SPF and DMARC"],
  "eu-ai-act-classify": ["EU AI Act Classification API", "risk level of an AI system"],
  "eu-regulation-search": ["EU Regulation Search API", "CELEX numbers and EUR-Lex links"],
  "fr-bodacc-lookup": ["French BODACC Announcements API", "insolvency, sales, changes"],
  "french-insolvency-check": ["French Insolvency Check API", "BODACC by SIREN or name"],
  "gdpr-website-check": ["GDPR Website Check API", "cookie consent and privacy policy"],
  "gleif-l2-children-lookup": ["LEI Subsidiaries Lookup API", "reported child entities"],
  "gleif-l2-ubo-lookup": ["LEI Parent Lookup API", "reported direct and ultimate parents"],
  "insolvency-check": ["UK Insolvency Check API", "Companies House status and key dates"],
  "invoice-counterparty-check": ["Invoice Counterparty Check API", "tax ID, status, sanctions"],
  "no-bankruptcy-check": ["Norwegian Bankruptcy Check API", "registry dissolution flags"],
  "officer-pep-screen": ["Officer PEP Screen API", "up to 5 of a company's officers"],
  "pep-check": ["PEP Check API", "potential matches, positions, countries"],
  "privacy-policy-analyze": ["Privacy Policy Analysis API", "data collected and user rights"],
  "risk-narrative-generate": ["Risk Summary Writer API", "from company or invoice checks"],
  "uk-cop-check": ["UK Confirmation of Payee API", "account name match result"],
  "uk-disqualified-director-check": ["UK Disqualified Director Check API", "dates, court, reason"],
  "uk-gazette-notice-search": ["UK Gazette Insolvency Notice Search API", "by name"],
  "us-bank-check": ["US Bank Check API", "FDIC insured, by name or certificate"],
  "us-carrier-check": ["US Motor Carrier Check API", "FMCSA data by USDOT or MC number"],
  "us-ein-match": ["US EIN Match API", "look up a business by EIN or name"],
  "us-medical-device-check": ["US Medical Device Check API", "FDA 510(k) clearances, listing"],
  "vasp-non-compliant-check": ["VASP Non-Compliant Check API", "ESMA's list under MiCA"],
  "vasp-verify": ["VASP Verification API", "MiCA status in ESMA's register"],
};

export const COMPLIANCE_BUNDLE_TITLES: Record<string, SearchTitle | null> = {
  "ai-act-assess": null,
  "crypto-counterparty-kyb": ["Crypto Counterparty KYB API", "sanctions lists, domain", "Screens a crypto counterparty's name against sanctions lists and checks its domain: registration, reputation, SSL certificate and email set-up."],
  "customer-risk-screen": ["Customer Risk Screen API", "sanctions, PEP, adverse media"],
  "defi-risk-check": ["DeFi Protocol Risk Check API", "sanctions, domain, SSL", "Screens a DeFi protocol's name against sanctions lists and checks its domain: registration, reputation and SSL certificate."],
  "enhanced-due-diligence": ["UK Enhanced Due Diligence API", "registry, ownership, sanctions", "Due diligence on a UK company: Companies House record, persons of significant control, sanctions screening and adverse media."],
  "gdpr-audit": ["Website GDPR Audit API", "cookies, consent, privacy policy", "Checks a website for common GDPR signals: cookies, consent, privacy policy and SSL, and names the data protection authority for the country you give."],
  "hr-candidate-screen": ["HR Candidate Screening API", "resume, email, phone, sanctions"],
  "kyc-denmark": null,
  "kyc-finland": ["Nordic KYC API — Finland", "registry data, VAT, sanctions", "Check a Finnish company: official registry data, VAT validation, sanctions screening and adverse media scan in one call."],
  "kyc-norway": ["Nordic KYC API — Norway", "registry data, VAT, sanctions", "Check a Norwegian company: official registry data, VAT validation, sanctions screening and adverse media scan in one call."],
  "kyc-sweden": null,
  "token-project-dd": ["Token Project Due Diligence API", "domain, security, sanctions"],
  "vendor-onboard": ["Vendor Onboarding Check API", "VAT, sanctions and address", "Onboard a new Swedish vendor: VAT validation, bank account verification, sanctions screening and address validation in one call."],
  "vendor-risk-assess": ["Vendor Risk Assessment API", "SEC data, sanctions, domain", "SEC filing data, sanctions screening and domain security checks on a US company in one call."],
  "verify-us-company": ["US Company Verify API", "SEC filing data, sanctions, media"],
  "web3-counterparty-dd": null,
  "web3-counterparty-kyb": ["Web3 Counterparty KYB API", "sanctions and domain audit"],
  "web3-pre-tx-gate": null,
  "web3-vasp-check": ["Web3 VASP Compliance Check API", "ESMA register, sanctions", "Check a crypto service provider: the ESMA register of authorized CASPs, the non-compliant entity list, sanctions status and domain reputation."],
};

/** The bundles that exist once per country. src/lib/country-bundles.ts titles each from its own description. */
export const COUNTRY_BUNDLE = /^(kyb-essentials|kyb-complete|invoice-verify)-[a-z]{2}$/;
