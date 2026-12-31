// Hand-written public examples for the closed tools whose texts the boot sync
// only reports on (isReportOnly in lib/manifest-publication-policy.ts). The
// values are invented. The manifests carry the same objects;
// startup-migration-0215.pglite.test.ts keeps the two in step.

export const EXAMPLE_OUTPUTS_0215: Readonly<Record<string, Record<string, unknown>>> = {
  "aml-risk-score": {
    entity_name: "Example Trading Ltd",
    entity_type: "company",
    country_code: "GB",
    risk_score: 30,
    risk_level: "medium",
    risk_factors: [
      {
        factor: "pep_match",
        points: 30,
        description: "Entity is a Politically Exposed Person or close associate",
      },
    ],
    jurisdiction_risk: "standard",
    recommendation: "Standard Due Diligence (SDD) with enhanced monitoring. Review annually.",
    inputs_received: {
      sanctions_match: false,
      pep_match: true,
      adverse_media_match: false,
    },
    scored_at: "2026-01-01T09:00:00.000Z",
  },
  "beneficial-ownership-lookup": {
    company_name: "EXAMPLE TRADING LTD",
    company_number: "00000000",
    jurisdiction: "gb",
    company_status: "active",
    beneficial_owners: [
      {
        name: "Jane Example",
        type: "individual",
        nationality: "British",
        country_of_residence: "United Kingdom",
        date_of_birth: {
          month: 1,
          year: 1970,
        },
        ownership_level: "75-100%",
        natures_of_control: [
          "ownership-of-shares-75-to-100-percent",
        ],
        notified_on: "2020-01-01",
      },
    ],
    total_beneficial_owners: 1,
    has_psc_data: true,
    data_source: "UK Companies House PSC Register",
  },
  "cz-unreliable-vat-payer": {
    input_dic: "CZ00000000",
    dic: "00000000",
    is_registered_vat_payer: true,
    is_unreliable_payer: false,
    financial_office_code: "1",
    published_accounts: [
      {
        published_at: "2020-01-01",
        account_number: "19-2000145399",
        bank_code: "0800",
        is_standard: true,
      },
    ],
    published_account_count: 1,
    response_generated_at: "2026-01-01",
    joint_liability_risk: "LOW: Payer is reliable. Pay only to one of the published accounts to avoid §109 joint liability.",
  },
  "insolvency-check": {
    query: "Example Trading Ltd",
    company_number: "00000000",
    supported_country: true,
    has_insolvency_proceedings: true,
    proceedings: [
      {
        type: "creditors-voluntary-liquidation",
        date_started: "2025-01-01",
        status: "unknown",
        practitioners: [
          {
            name: "Jane Example",
            role: "practitioner",
            appointed_on: "2025-01-01",
          },
        ],
      },
    ],
    data_source: "companies-house-uk",
  },
  "invoice-counterparty-check": {
    tax_id: {
      status: "completed",
      source: "VIES",
      valid: true,
      verification: "vies",
      tax_id: "FI00000000",
      country: "FI",
      checked_at: "2026-01-01T09:00:00.000Z",
      registered_name: "Example Trading Oy",
      registered_address: "Example Street 1, 00000 Exampleton",
    },
    registry_status: {
      status: "completed",
      source: "PRH",
      found: true,
      company_status: "active",
      registry_status_raw: "registered",
      registered_name: "Example Trading Oy",
      identifier: "0000000-0",
      identifier_source: "tax_id_mapping",
      registry: {
        name: "PRH",
        slug: "finnish-company-data",
      },
      insolvency: {
        checked: false,
        reason: "No official insolvency source connected for FI.",
      },
      checked_at: "2026-01-01T09:00:00.000Z",
    },
    sanctions: {
      status: "completed",
      source: "dilisense.com",
      screened_name: "Example Trading Oy",
      name_source: "registry_status",
      potential_match_count: 0,
      matches: [],
      matches_truncated: false,
      checked_at: "2026-01-01T09:00:00.000Z",
      screenings: [
        {
          status: "completed",
          source: "dilisense.com",
          screened_name: "Example Trading Oy",
          name_source: "registry_status",
          potential_match_count: 0,
          matches: [],
          matches_truncated: false,
          checked_at: "2026-01-01T09:00:00.000Z",
        },
      ],
    },
    name_match: {
      status: "completed",
      source: "deterministic string comparison",
      match: "exact",
      legal_form_differs: false,
      invoice_name: "Example Trading Oy",
      registered_name: "Example Trading Oy",
    },
    identifiers: {},
    checks_completed: [
      "tax_id",
      "registry_status",
      "sanctions",
      "name_match",
    ],
    checks_not_available: [],
    checks_errored: [],
    findings: [
      "VIES reports the VAT number as valid.",
      "The registry reports the company status as active.",
      "Sanctions screening checks found 0 potential matches.",
    ],
  },
};
