/**
 * KYB bundle builders — data only.
 *
 * Split out of scripts/seed-kyb-solutions.ts so the 60 generated definitions
 * (KYB Essentials, KYB Complete, Invoice Verify across 20 countries) can be
 * imported and checked statically without reading .env or touching a database,
 * as db/solution-catalogue.ts does for the hand-written bundles. The seed
 * script imports `buildAllKybSolutions()` from here and keeps all the writing.
 */

// apps/web reads this file as source (src/lib/off-sale.ts), so it must import nothing.

// ─── Country definitions ───────────────────────────────────────────────────

export interface Country {
  code: string;
  name: string;
  /** Adjective for public copy ("a Swedish company", "a UK company"). */
  adjective: string;
  companyDataSlug: string;
  isEU: boolean;
  geography: string;
  inputField: string;
  inputLabel: string;
  exampleId: string;
}

/**
 * Where each registry capability returns the company's officers, for the
 * officer-pep-screen step (audit item 3, 2026-12-21). Countries absent here
 * return no officer list, so their bundle screens only a contact_name given.
 */
export const OFFICER_LIST_FIELD: Record<string, string> = {
  no: "legal_representatives",
  uk: "legal_representatives",
  at: "legal_representatives",
  es: "legal_representatives",
  de: "directors",
  fr: "directors",
  gr: "directors",
};

/**
 * The company record is what a company check is sold on. When the register step
 * gives none, because the register is down or does not know the company, the run
 * stops there and is not charged, whatever the other checks could have answered.
 *
 * The gate reads the one identifier each register tool puts in every record it
 * returns. Not the company name: a real record can lack it. A run whose sanctions
 * check then has no name stops too, with its own reason: see `missingNameGate` in
 * lib/register-gap.ts. Null or blank means there is no record at all. So a register
 * tool must take the identifier from the register's answer and never fill it in
 * itself: see `registerIdentifier` in capabilities/lib/register-record.ts.
 * `company-record-gate.test.ts` holds each field against the tool's manifest.
 */
export const COMPANY_RECORD_FIELD: Readonly<Record<string, string>> = {
  "au-company-data": "abn",
  "austrian-company-data": "registration_number",
  "belgian-company-data": "registration_number",
  "canadian-company-data": "registration_number",
  "croatian-company-data": "mbs",
  "danish-company-data": "cvr_number",
  "dutch-company-data": "registration_number",
  "finnish-company-data": "business_id",
  "french-company-data": "siren",
  // registration_number is null for a company that is not in the commercial register.
  "german-company-data": "company_id",
  "greek-company-data": "org_number",
  "irish-company-data": "cro_number",
  "italian-company-data": "registration_number",
  "norwegian-company-data": "org_number",
  "polish-company-data": "krs_number",
  "portuguese-company-data": "registration_number",
  "singapore-company-data": "uen",
  // nif is not in every record; the tool itself refuses a record without a name.
  "spanish-company-data": "company_name",
  "swedish-company-data": "org_number",
  "swiss-company-data": "uid",
  "uk-company-data": "company_number",
  "us-company-data": "cik",
};

export const NO_COMPANY_RECORD =
  "The company register gave us no complete company record, so the other checks were not run. You were not charged.";

/** The gate for a bundle's register step. Throws on a register the map does not know. */
export function companyRecordGate(registerSlug: string): { field: string; equals: null; reason: string } {
  const field = COMPANY_RECORD_FIELD[registerSlug];
  if (!field) throw new Error(`No company-record field is set for ${registerSlug}; add it to COMPANY_RECORD_FIELD.`);
  return { field, equals: null, reason: NO_COMPANY_RECORD };
}

/** The PEP clause of KYB Complete copy: who is actually screened. */
function pepScreeningPhrase(c: { code: string }): string {
  return OFFICER_LIST_FIELD[c.code]
    ? "PEP screening of up to 5 company officers and of any contact person you name"
    : "PEP screening of a contact person you name";
}

export const COUNTRIES: Country[] = [
  { code: "se", name: "Sweden", adjective: "Swedish", companyDataSlug: "swedish-company-data", isEU: true, geography: "nordic", inputField: "org_number", inputLabel: "Swedish organization number", exampleId: "556703-7485" },
  { code: "no", name: "Norway", adjective: "Norwegian", companyDataSlug: "norwegian-company-data", isEU: true, geography: "nordic", inputField: "org_number", inputLabel: "Norwegian org number (9 digits)", exampleId: "984851006" },
  { code: "dk", name: "Denmark", adjective: "Danish", companyDataSlug: "danish-company-data", isEU: true, geography: "nordic", inputField: "cvr_number", inputLabel: "Danish CVR number", exampleId: "10150817" },
  { code: "fi", name: "Finland", adjective: "Finnish", companyDataSlug: "finnish-company-data", isEU: true, geography: "nordic", inputField: "business_id", inputLabel: "Finnish business ID", exampleId: "0112038-9" },
  { code: "uk", name: "United Kingdom", adjective: "UK", companyDataSlug: "uk-company-data", isEU: true, geography: "eu", inputField: "company_number", inputLabel: "UK Companies House number", exampleId: "00445790" },
  { code: "de", name: "Germany", adjective: "German", companyDataSlug: "german-company-data", isEU: true, geography: "eu", inputField: "company_name", inputLabel: "German company name or registration number", exampleId: "Siemens AG" },
  { code: "fr", name: "France", adjective: "French", companyDataSlug: "french-company-data", isEU: true, geography: "eu", inputField: "siren", inputLabel: "French SIREN/SIRET number", exampleId: "542051180" },
  { code: "nl", name: "Netherlands", adjective: "Dutch", companyDataSlug: "dutch-company-data", isEU: true, geography: "eu", inputField: "vat_number", inputLabel: "Dutch VAT (BTW) number, e.g. NL803441526B01. KvK numbers are not accepted.", exampleId: "NL803441526B01" },
  { code: "be", name: "Belgium", adjective: "Belgian", companyDataSlug: "belgian-company-data", isEU: true, geography: "eu", inputField: "enterprise_number", inputLabel: "Belgian enterprise number", exampleId: "0403.170.701" },
  { code: "at", name: "Austria", adjective: "Austrian", companyDataSlug: "austrian-company-data", isEU: true, geography: "eu", inputField: "company_name", inputLabel: "Austrian company name or register number", exampleId: "OMV Aktiengesellschaft" },
  { code: "ie", name: "Ireland", adjective: "Irish", companyDataSlug: "irish-company-data", isEU: true, geography: "eu", inputField: "company_name", inputLabel: "Irish company name or CRO number", exampleId: "Ryanair Holdings plc" },
  { code: "es", name: "Spain", adjective: "Spanish", companyDataSlug: "spanish-company-data", isEU: true, geography: "eu", inputField: "company_name", inputLabel: "Spanish company name or CIF", exampleId: "Banco Santander" },
  { code: "it", name: "Italy", adjective: "Italian", companyDataSlug: "italian-company-data", isEU: true, geography: "eu", inputField: "vat_number", inputLabel: "Italian VAT number (P.IVA) with the IT prefix, e.g. IT00484960588", exampleId: "IT00484960588" },
  { code: "ch", name: "Switzerland", adjective: "Swiss", companyDataSlug: "swiss-company-data", isEU: true, geography: "eu", inputField: "company_name", inputLabel: "Swiss company name or UID", exampleId: "Nestlé SA" },
  { code: "pl", name: "Poland", adjective: "Polish", companyDataSlug: "polish-company-data", isEU: true, geography: "eu", inputField: "krs_number", inputLabel: "Polish KRS number", exampleId: "0000019193" },
  { code: "pt", name: "Portugal", adjective: "Portuguese", companyDataSlug: "portuguese-company-data", isEU: true, geography: "eu", inputField: "vat_number", inputLabel: "Portuguese VAT number (NIPC) with the PT prefix, e.g. PT504499777", exampleId: "PT504499777" },
  { code: "hr", name: "Croatia", adjective: "Croatian", companyDataSlug: "croatian-company-data", isEU: true, geography: "eu", inputField: "oib", inputLabel: "Croatian OIB (11 digits), MBS, or company name", exampleId: "81793146560" },
  { code: "gr", name: "Greece", adjective: "Greek", companyDataSlug: "greek-company-data", isEU: true, geography: "eu", inputField: "gemi_number", inputLabel: "Greek GEMI registry number", exampleId: "296601000" },
  { code: "us", name: "United States", adjective: "US", companyDataSlug: "us-company-data", isEU: false, geography: "us", inputField: "company_name", inputLabel: "US company name or EIN", exampleId: "Apple Inc" },
  { code: "ca", name: "Canada", adjective: "Canadian", companyDataSlug: "canadian-company-data", isEU: false, geography: "us", inputField: "company_name", inputLabel: "Canadian company name or corporation number", exampleId: "Shopify Inc" },
  { code: "au", name: "Australia", adjective: "Australian", companyDataSlug: "au-company-data", isEU: false, geography: "us-global", inputField: "abn", inputLabel: "Australian Business Number (11 digits)", exampleId: "51824753556" },
  // Singapore retired 2026-04-21 (DEC-20260421-I). Country count now 19.
  // See archive/sessions/audit-reports/2026-04-21-singapore-kyb-investigation.md.
];

// "a Swedish company", "an Austrian company", "a UK company": public copy names the
// company, not the country dropped into a template ("verification for United Kingdom").
function companyPhrase(c: Country): string {
  return `${/^[AEIO]/.test(c.adjective) ? "an" : "a"} ${c.adjective} company`;
}

// ─── Disclaimer (reused across solutions) ──────────────────────────────────

export const DISCLAIMER = {
  text: "This report is based on automated checks against public registries and screening databases. It does not constitute legal advice, compliance advice, or a risk decision.",
  not_a_substitute_for: [
    "Legal advice from a qualified attorney",
    "Compliance officer review",
    "Direct registry verification",
    "Ongoing monitoring",
  ],
  limitations: [
    "OpenSanctions data may not include all global sanctions lists",
    "AI-generated assessments may contain errors",
    "Registry data may have filing lag of days to weeks",
  ],
};

// ─── Solution builders ─────────────────────────────────────────────────────

export interface SolutionStep {
  capabilitySlug: string;
  stepOrder: number;
  canParallel: boolean;
  parallelGroup: number | null;
  inputMap: Record<string, string>;
  /** See SolutionStep in solution-catalogue.ts. */
  gateCondition?: { field: string; equals: unknown; reason?: string };
}

export interface SolutionDef {
  slug: string;
  name: string;
  marketingName: string;
  description: string;
  longDescription: string;
  agentDescription: string;
  category: string;
  priceCents: number;
  componentSumCents: number;
  valueTier: string;
  maintenanceLevel: string;
  geography: string;
  targetAudience: string;
  transparencyTag: string | null;
  extendsWith: string[];
  inputSchema: Record<string, unknown>;
  exampleInput: Record<string, unknown>;
  exampleOutput: Record<string, unknown>;
  steps: SolutionStep[];
}

/**
 * Countries with a VAT check whose company lookup never returns a VAT number,
 * with the prefix a VAT number has there. The check then runs only on a number
 * the caller sends, so the input text says that and promises no derivation.
 * `solution-catalogue.integrity.test.ts` fails when a country is missing here
 * or no longer belongs here.
 */
export const REGISTER_WITHOUT_VAT: Readonly<Record<string, string>> = { at: "AT", de: "DE", ie: "IE", ch: "CHE", uk: "GB" };

export const callerVatText = (prefix: string) =>
  `VAT number with its ${prefix} prefix. Optional. The company register does not return one, so the VAT check runs only when you send it.`;

/** vat-validate has no UK source yet (`capabilities/lib/vat-providers/hmrc.ts`), so a UK number ends in an error. */
export const UK_VAT_TEXT =
  "UK VAT numbers (GB) cannot be checked at present, so leave this out. If you send one, the VAT check returns an error and the other checks still run.";

const vatInputText = (countryCode: string) => (countryCode === "uk" ? UK_VAT_TEXT : callerVatText(REGISTER_WITHOUT_VAT[countryCode]));

/** kyb-complete lists vat_number for every country, also where the bundle has no VAT step. */
export const VAT_NOT_USED = "Not used: this bundle has no VAT check.";

/** SEC data shows that a company files, not that it exists. */
function registryExample(c: Country): Record<string, boolean> {
  return c.code === "us" ? { sec_filer_found: true } : { company_exists: true };
}

export function buildKybEssentials(c: Country): SolutionDef {
  const steps: SolutionStep[] = [
    {
      capabilitySlug: c.companyDataSlug,
      stepOrder: 1,
      canParallel: false,
      parallelGroup: null,
      inputMap: { [c.inputField]: `$input.${c.inputField}` },
      gateCondition: companyRecordGate(c.companyDataSlug),
    },
  ];

  let stepOrder = 2;
  const group2: SolutionStep[] = [];

  if (c.isEU) {
    group2.push({
      capabilitySlug: "vat-validate",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 1,
      inputMap: { vat_number: "$steps[0].vat_number" },
    });
  }
  group2.push({
    capabilitySlug: "sanctions-check",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 1,
    inputMap: { name: "$steps[0].company_name" },
  });
  group2.push({
    capabilitySlug: "lei-lookup",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 1,
    inputMap: { company_name: "$steps[0].company_name" },
  });

  // The French registry reports only open or closed. BODACC is free and
  // official. Production carries this step from startup block 0188.
  if (c.code === "fr") {
    group2.push({
      capabilitySlug: "french-insolvency-check",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 1,
      inputMap: { siren: "$steps[0].siren" },
    });
  }

  steps.push(...group2);

  const isFr = c.code === "fr";
  const isUs = c.code === "us";
  const checkCount = steps.length;

  return {
    slug: `kyb-essentials-${c.code}`,
    name: `KYB Essentials — ${c.name}`,
    marketingName: `KYB Essentials — ${c.name}`,
    description: `Quick verification of ${companyPhrase(c)}. ${isUs ? "Looks the company up among those that file with the SEC and returns its filing dates (SEC data does not show legal status)" : "Confirms the company exists in the official registry"}, ${c.isEU ? "validates VAT registration (from registry data or a VAT number you provide), " : ""}screens against international sanctions lists, ${isFr ? "checks LEI status, and lists insolvency notices from the official French gazette (BODACC)" : "and checks LEI status"}.`,
    longDescription: `Performs ${checkCount} automated checks for ${c.adjective} companies: ${isUs ? "SEC filer lookup with filing dates" : "official registry lookup"} via ${c.companyDataSlug}, ${c.isEU ? "EU VAT validation via VIES (using the registry's VAT number where the registry publishes one — some registries, e.g. the Austrian Firmenbuch and Slovak RPO, do not — otherwise the optional vat_number input; the step is skipped when neither is available), " : ""}sanctions screening against OFAC/EU/UN lists, ${isFr ? "LEI (Legal Entity Identifier) lookup, and insolvency notices from the official French gazette (BODACC)" : "and LEI (Legal Entity Identifier) lookup"}. Returns structured check results with a disclaimer.`,
    agentDescription: `verify ${c.name.toLowerCase()} company, kyb ${c.code}, check ${c.name.toLowerCase()} business, ${c.code} company verification, onboard ${c.name.toLowerCase()} customer`,
    category: "compliance-verification",
    priceCents: 150,
    // France: the sum of its live step prices. The other countries' figures are
    // the frozen ones in solution-catalogue.integrity.test.ts.
    componentSumCents: isFr ? 40 : c.isEU ? 120 : 100,
    valueTier: "verification",
    maintenanceLevel: "very-low",
    geography: c.geography,
    targetAudience: "Developers building onboarding flows, KYB checks, or compliance automation",
    transparencyTag: "mixed",
    extendsWith: [],
    inputSchema: {
      type: "object",
      properties: {
        // The VIES step maps $steps[0].vat_number with an $input fallback.
        // Registries that publish no VAT number (Austrian Firmenbuch, Slovak
        // RPO) can only run VIES off this optional input — undeclared, the
        // fallback exists but no caller knows to use it.
        ...(c.isEU
          ? {
              vat_number: {
                type: "string",
                description: REGISTER_WITHOUT_VAT[c.code]
                  ? vatInputText(c.code)
                  : "EU VAT number with country prefix (e.g. ATU14189108). Optional — used for VIES validation when the registry lookup does not return one (e.g. AT, SK); auto-derived from registry data where possible.",
              },
            }
          : {}),
        // Declared last so a registry keyed on the VAT number (NL, IT, PT)
        // keeps its own description and is not overridden by the optional one.
        [c.inputField]: { type: "string", description: c.inputLabel },
      },
      required: [c.inputField],
    },
    exampleInput: { [c.inputField]: c.exampleId },
    exampleOutput: {
      checks: { ...registryExample(c), sanctions_clear: true, lei_found: false },
      disclaimer: DISCLAIMER,
    },
    steps,
  };
}

export function buildKybComplete(c: Country): SolutionDef {
  const steps: SolutionStep[] = [];
  let stepOrder = 1;

  // Group 1: Company data (sequential)
  steps.push({
    capabilitySlug: c.companyDataSlug,
    stepOrder: stepOrder++,
    canParallel: false,
    parallelGroup: null,
    inputMap: { [c.inputField]: `$input.${c.inputField}` },
    gateCondition: companyRecordGate(c.companyDataSlug),
  });

  // Group 2: VAT + LEI + UBO supplement (parallel)
  if (c.isEU) {
    steps.push({
      capabilitySlug: "vat-validate",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 1,
      inputMap: { vat_number: "$steps[0].vat_number" },
    });
  }
  steps.push({
    capabilitySlug: "lei-lookup",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 1,
    inputMap: { company_name: "$steps[0].company_name" },
  });
  // GLEIF L2 UBO supplement — fills UBO for any LEI-bearing entity
  // (returns reporting exception when no parent is reported, or a
  // structured direct + ultimate parent record when one exists).
  // Pairs with country-specific UBO sources (UK PSC, future
  // OpenOwnership for UK/DK/SK) which target SMEs without LEIs.
  steps.push({
    capabilitySlug: "gleif-l2-ubo-lookup",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 1,
    inputMap: { company_name: "$steps[0].company_name" },
  });

  // Group 3: Sanctions + PEP + Adverse media (parallel)
  steps.push({
    capabilitySlug: "sanctions-check",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 2,
    inputMap: { name: "$steps[0].company_name" },
  });
  steps.push({
    capabilitySlug: "pep-check",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 2,
    inputMap: { name: "$input.contact_name" },
  });
  steps.push({
    capabilitySlug: "adverse-media-check",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 2,
    inputMap: { entity_name: "$steps[0].company_name" },
  });

  // PEP screening of the company's own officers, where the registry lists
  // them (audit item 3, 2026-12-21). It runs with the digital-presence group,
  // not group 2: alongside sanctions, PEP and adverse media it would put
  // about nine Dilisense calls in flight at once. Production carries this
  // step from startup block 0162; keep the two in step.
  const officerField = OFFICER_LIST_FIELD[c.code];
  if (officerField) {
    steps.push({
      capabilitySlug: "officer-pep-screen",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 3,
      inputMap: { officers: `$steps[0].${officerField}` },
    });
  }

  // Group 4: Digital presence (parallel)
  steps.push({
    capabilitySlug: "domain-reputation",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 3,
    inputMap: { domain: "$input.domain" },
  });
  steps.push({
    capabilitySlug: "whois-lookup",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 3,
    inputMap: { domain: "$input.domain" },
  });
  steps.push({
    capabilitySlug: "ssl-check",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 3,
    inputMap: { domain: "$input.domain" },
  });
  steps.push({
    capabilitySlug: "dns-lookup",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 3,
    inputMap: { domain: "$input.domain" },
  });
  steps.push({
    capabilitySlug: "email-validate",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 3,
    inputMap: { email: "$input.contact_email" },
  });

  // Group 4b: Country-specific litigation/bankruptcy bonus. (SE's
  // credit-report-summary step was removed 2026-10-23, block 0121: that
  // capability has no compliant source and is in the DEACTIVATED map.)
  if (c.code === "fr") {
    // BODACC official commercial-registry events feed; elevates insolvency
    // signal (procédures collectives) for FR risk decisions.
    steps.push({
      capabilitySlug: "fr-bodacc-lookup",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 4,
      inputMap: { siren: "$input.siren" },
    });
  }
  if (c.code === "no") {
    // Brreg Enhetsregisteret bankruptcy/dissolution detail — surfaces
    // bankruptcy_date, is_under_dissolution, registry_annotations beyond
    // the binary status from norwegian-company-data.
    steps.push({
      capabilitySlug: "no-bankruptcy-check",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 4,
      inputMap: { org_number: "$input.org_number" },
    });
  }
  if (c.code === "uk") {
    // UK Companies House insolvency endpoint — already shipped as the
    // multi-country insolvency-check capability.
    steps.push({
      capabilitySlug: "insolvency-check",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 4,
      inputMap: { company_number: "$input.company_number", country_code: "GB" },
    });
  }

  // Group 5: Risk narrative (sequential, final)
  steps.push({
    capabilitySlug: "risk-narrative-generate",
    stepOrder: stepOrder++,
    canParallel: false,
    parallelGroup: null,
    inputMap: { check_results: "$all_results", context: "kyb" },
  });

  const checkCount = steps.length - 1; // exclude narrative step

  return {
    slug: `kyb-complete-${c.code}`,
    name: `KYB Complete — ${c.name}`,
    marketingName: `KYB Complete — ${c.name}`,
    description: `Comprehensive verification of ${companyPhrase(c)}. Full compliance check including ${c.code === "us" ? "an SEC filer lookup with filing dates (SEC data does not show legal status)" : "registry verification"}, sanctions screening, ${pepScreeningPhrase(c)}, adverse media search, digital presence analysis, and a plain-language risk narrative.`,
    longDescription: `Performs ${checkCount} automated checks for ${c.adjective} companies: ${c.code === "us" ? "SEC filer lookup with filing dates" : "official registry lookup"}, ${c.isEU ? "VAT validation (registry-derived or caller-provided), " : ""}LEI check, GLEIF L2 UBO supplement (parent ownership for LEI-bearing entities), sanctions screening, ${pepScreeningPhrase(c)}, adverse media search, domain reputation, WHOIS, SSL, DNS, and email validation${
      c.code === "fr" ? " plus BODACC commercial-registry and insolvency events" :
      c.code === "no" ? " plus Brreg bankruptcy / dissolution detail" :
      c.code === "uk" ? " plus Companies House insolvency cases" : ""
    }. Produces a dual-output response with structured checks and a human-readable risk narrative.`,
    agentDescription: `comprehensive ${c.name.toLowerCase()} company check, full kyb ${c.code}, deep ${c.name.toLowerCase()} verification, compliance check ${c.code}, due diligence ${c.name.toLowerCase()}`,
    category: "compliance-verification",
    priceCents: 250,
    componentSumCents: (c.isEU ? 170 : 150) + (OFFICER_LIST_FIELD[c.code] ? 25 : 0),
    valueTier: "compliance",
    maintenanceLevel: "low",
    geography: c.geography,
    targetAudience: "Compliance teams, fintech platforms, and AI agents performing KYB due diligence",
    transparencyTag: "mixed",
    extendsWith: c.code === "se" ? [] : ["credit-report-summary"],
    inputSchema: {
      type: "object",
      properties: {
        vat_number: {
          type: "string",
          description: !c.isEU
            ? VAT_NOT_USED
            : REGISTER_WITHOUT_VAT[c.code]
              ? vatInputText(c.code)
              : "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible.",
        },
        [c.inputField]: { type: "string", description: c.inputLabel },
        domain: { type: "string", description: "Company website domain (e.g., example.com)" },
        contact_name: { type: "string", description: "Name of contact person for PEP screening" },
        contact_email: { type: "string", description: "Contact email for validation" },
      },
      required: [c.inputField],
    },
    exampleInput: { vat_number: "SE556059030801", [c.inputField]: c.exampleId, domain: "example.com", contact_name: "John Doe", contact_email: "john@example.com" },
    exampleOutput: {
      checks: { ...registryExample(c), sanctions_clear: true, pep_clear: true, adverse_media_clear: true },
      narrative: { risk_level: "low", summary: "No risk indicators found in the sources consulted." },
      disclaimer: DISCLAIMER,
    },
    steps,
  };
}

export function buildInvoiceVerify(c: Country): SolutionDef {
  const steps: SolutionStep[] = [];
  let stepOrder = 1;

  // Group 1: Company data (sequential)
  steps.push({
    capabilitySlug: c.companyDataSlug,
    stepOrder: stepOrder++,
    canParallel: false,
    parallelGroup: null,
    inputMap: { [c.inputField]: `$input.${c.inputField}` },
    gateCondition: companyRecordGate(c.companyDataSlug),
  });

  // Group 2: Payment validation (parallel)
  if (c.isEU) {
    steps.push({
      capabilitySlug: "vat-validate",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 1,
      inputMap: { vat_number: "$input.vat_number" },
    });
    steps.push({
      capabilitySlug: "vat-format-validate",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 1,
      inputMap: { vat_number: "$input.vat_number" },
    });
  }
  steps.push({
    capabilitySlug: "iban-validate",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 1,
    inputMap: { iban: "$input.iban" },
  });
  steps.push({
    capabilitySlug: "bank-bic-lookup",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 1,
    inputMap: { bic: "$input.bic" },
  });

  // Group 3: Risk screening (parallel)
  steps.push({
    capabilitySlug: "sanctions-check",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 2,
    inputMap: { name: "$steps[0].company_name" },
  });
  steps.push({
    capabilitySlug: "adverse-media-check",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 2,
    inputMap: { entity_name: "$steps[0].company_name" },
  });
  steps.push({
    capabilitySlug: "invoice-validate",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 2,
    inputMap: { invoice: "$input.invoice_data" },
  });

  // Country-specific litigation/bankruptcy bonus — runs alongside
  // sanctions/adverse-media as another risk-screening signal. An invoice
  // from a counterparty in active insolvency is materially higher risk.
  if (c.code === "fr") {
    steps.push({
      capabilitySlug: "fr-bodacc-lookup",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 2,
      inputMap: { siren: "$input.siren" },
    });
  }
  if (c.code === "no") {
    steps.push({
      capabilitySlug: "no-bankruptcy-check",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 2,
      inputMap: { org_number: "$input.org_number" },
    });
  }
  if (c.code === "uk") {
    steps.push({
      capabilitySlug: "insolvency-check",
      stepOrder: stepOrder++,
      canParallel: true,
      parallelGroup: 2,
      inputMap: { company_number: "$input.company_number", country_code: "GB" },
    });
  }

  // Group 4: Sender domain checks (parallel)
  steps.push({
    capabilitySlug: "domain-reputation",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 3,
    inputMap: { domain: "$input.sender_domain" },
  });
  steps.push({
    capabilitySlug: "whois-lookup",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 3,
    inputMap: { domain: "$input.sender_domain" },
  });
  steps.push({
    capabilitySlug: "email-validate",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 3,
    inputMap: { email: "$input.sender_email" },
  });
  steps.push({
    capabilitySlug: "dns-lookup",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 3,
    inputMap: { domain: "$input.sender_domain" },
  });
  steps.push({
    capabilitySlug: "redirect-trace",
    stepOrder: stepOrder++,
    canParallel: true,
    parallelGroup: 3,
    inputMap: { url: "$input.sender_url" },
  });

  // Group 5: Risk narrative (sequential, final)
  steps.push({
    capabilitySlug: "risk-narrative-generate",
    stepOrder: stepOrder++,
    canParallel: false,
    parallelGroup: null,
    inputMap: { check_results: "$all_results", context: "invoice_fraud" },
  });

  const checkCount = steps.length - 1;

  return {
    slug: `invoice-verify-${c.code}`,
    name: `Invoice Verify — ${c.name}`,
    marketingName: `Invoice Verify — ${c.name}`,
    description: `Fraud detection for invoices from ${c.adjective} companies. ${c.code === "us" ? "Looks the invoicing company up among those that file with the SEC (SEC data does not show legal status)" : "Verifies the invoicing company exists"}, validates payment details (IBAN, BIC${c.isEU ? ", VAT" : ""}), screens for sanctions and adverse media, analyzes sender domain trustworthiness, and produces a plain-language fraud assessment.`,
    longDescription: `Performs ${checkCount} automated checks for invoices from ${c.adjective} companies: ${c.code === "us" ? "SEC filer lookup with filing dates" : "company registry verification"}, ${c.isEU ? "VAT validation, " : ""}IBAN and BIC validation, sanctions screening, adverse media search, invoice format validation, domain reputation, WHOIS, email validation, DNS check, and redirect tracing. Returns a dual-output response with structured checks and a human-readable fraud assessment.`,
    agentDescription: `verify ${c.name.toLowerCase()} invoice, invoice fraud check ${c.code}, is this ${c.name.toLowerCase()} invoice legitimate, validate ${c.name.toLowerCase()} payment, ${c.code} invoice verification`,
    category: "compliance-verification",
    priceCents: 250,
    componentSumCents: c.isEU ? 180 : 150,
    valueTier: "compliance",
    maintenanceLevel: "low",
    geography: c.geography,
    targetAudience: "Finance teams, AP automation, and AI agents reviewing incoming invoices",
    transparencyTag: "mixed",
    extendsWith: [],
    inputSchema: {
      type: "object",
      properties: {
        vat_number: { type: "string", description: "VAT number from the invoice" },
        [c.inputField]: { type: "string", description: c.inputLabel },
        iban: { type: "string", description: "IBAN from the invoice payment details" },
        bic: { type: "string", description: "BIC/SWIFT code from the invoice" },
        sender_domain: { type: "string", description: "Domain of the invoice sender" },
        sender_email: { type: "string", description: "Email address of the invoice sender" },
        sender_url: { type: "string", description: "URL from the invoice for redirect tracing" },
        invoice_data: { type: "object", description: "Structured invoice data for validation" },
      },
      required: [c.inputField],
    },
    exampleInput: { [c.inputField]: c.exampleId, iban: "SE4550000000058398257466", bic: "ESSESESS", sender_domain: "example.com" },
    exampleOutput: {
      checks: { ...registryExample(c), iban_valid: true, sanctions_clear: true },
      narrative: { risk_level: "none", summary: "All automated checks passed." },
      disclaimer: DISCLAIMER,
    },
    steps,
  };
}

// ─── Build all 60 solutions ────────────────────────────────────────────────

export function buildAllKybSolutions(): SolutionDef[] {
  const all: SolutionDef[] = [];
  for (const c of COUNTRIES) {
    all.push(buildKybEssentials(c));
    all.push(buildKybComplete(c));
    all.push(buildInvoiceVerify(c));
  }
  return all;
}
