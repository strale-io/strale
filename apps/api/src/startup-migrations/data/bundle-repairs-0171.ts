// Generated 2026-12-21 from the catalogue before and after this change; frozen.
// Each value is what production holds (the old catalogue text) and what block 0171 writes over it.
export interface BundleFieldChange { from: unknown; to: unknown }
export interface BundleStepMapChange { order: number; capability: string; from: Record<string, string>; to: Record<string, string> }
export interface BundleDroppedStep { order: number; capability: string; map: Record<string, string> }
export interface BundleRepair {
  slug: string;
  fields: Partial<Record<"description" | "longDescription" | "agentDescription" | "priceCents" | "componentSumCents" | "geography" | "inputSchema" | "exampleInput" | "exampleOutput", BundleFieldChange>>;
  mapChanges: BundleStepMapChange[];
  dropped: BundleDroppedStep[];
}

export const BUNDLE_REPAIRS_0171: readonly BundleRepair[] = [
 {
  "slug": "website-health",
  "fields": {},
  "mapChanges": [
   {
    "order": 1,
    "capability": "ssl-certificate-chain",
    "from": {
     "domain": "$input.domain"
    },
    "to": {
     "host": "$input.domain"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "ai-act-assess",
  "fields": {
   "longDescription": {
    "from": "Analyzes your AI system description against EU AI Act risk categories, identifies matched articles and specific obligations, looks up the relevant national supervisory authority, and checks for prior enforcement actions in your sector. Use before deploying any AI system in the EU.",
    "to": "Analyzes your AI system description against EU AI Act risk categories, identifies matched articles and specific obligations, and looks up the relevant national supervisory authority. Use before deploying any AI system in the EU."
   },
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "description": {
       "type": "string",
       "description": "Describe what your AI system does"
      },
      "deployment_country": {
       "type": "string",
       "description": "ISO 3166-1 alpha-2 country code"
      },
      "company": {
       "type": "string"
      }
     },
     "required": [
      "description",
      "deployment_country"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "description": {
       "type": "string",
       "description": "Describe what your AI system does"
      },
      "deployment_country": {
       "type": "string",
       "description": "ISO 3166-1 alpha-2 country code"
      }
     },
     "required": [
      "description",
      "deployment_country"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "description": "AI system that triages patient symptoms and recommends urgency level for GP appointments",
     "deployment_country": "SE",
     "company": "Kry"
    },
    "to": {
     "description": "AI system that triages patient symptoms and recommends urgency level for GP appointments",
     "deployment_country": "SE"
    }
   },
   "exampleOutput": {
    "from": {
     "risk_level": "high",
     "category": "Access to essential services",
     "obligations": [
      "Conformity assessment",
      "Risk management system",
      "Data governance"
     ],
     "supervisory_authority": {
      "name": "IMY",
      "country": "SE"
     },
     "prior_enforcement": []
    },
    "to": {
     "risk_level": "high",
     "category": "Access to essential services",
     "obligations": [
      "Conformity assessment",
      "Risk management system",
      "Data governance"
     ],
     "supervisory_authority": {
      "name": "IMY",
      "country": "SE"
     }
    }
   },
   "componentSumCents": {
    "from": 45,
    "to": 25
   }
  },
  "mapChanges": [],
  "dropped": [
   {
    "order": 3,
    "capability": "gdpr-fine-lookup",
    "map": {
     "company": "$input.company"
    }
   }
  ]
 },
 {
  "slug": "company-intelligence-sdr",
  "fields": {
   "description": {
    "from": "Everything your SDR agent needs to decide whether to pursue a company: filing events, news sentiment, officers, tech stack, email patterns, social presence, domain age, and hiring signals. One call, 9 steps.",
    "to": "Everything your SDR agent needs to decide whether to pursue a company: filing events, news sentiment, tech stack, email patterns, social presence, domain age, and hiring signals. One call, 8 steps."
   },
   "longDescription": {
    "from": "The complete company research package for AI SDR agents. Given a company name and domain, returns: recent filing events (SEC/Companies House), news sentiment from global media, company officers and directors from public records, technology stack detection, email pattern discovery, social media presence across 11 platforms, domain registration age and registrar (WHOIS, for domains under common TLDs), and hiring activity from job boards. Replaces the manual process of querying 9+ APIs separately.",
    "to": "The complete company research package for AI SDR agents. Given a company name and domain, returns: recent filing events (SEC/Companies House), news sentiment from global media, technology stack detection, email pattern discovery, social media presence across 11 platforms, domain registration age and registrar (WHOIS, for domains under common TLDs), and hiring activity from job boards. Replaces the manual process of querying 8+ APIs separately."
   },
   "exampleOutput": {
    "from": {
     "company_name": "Stripe, Inc.",
     "registry": {
      "status": "active",
      "cik": "0001779474"
     },
     "filing_events": [
      {
       "date": "2026-03-15",
       "type": "financial_results"
      }
     ],
     "news": {
      "articles": 5,
      "sentiment": "positive"
     },
     "tech_stack": [
      "Next.js",
      "Nginx",
      "Google Analytics"
     ],
     "officers": [
      {
       "name": "John Collison",
       "role": "President"
      }
     ],
     "email_pattern": "first.last@stripe.com"
    },
    "to": {
     "company_name": "Stripe, Inc.",
     "registry": {
      "status": "active",
      "cik": "0001779474"
     },
     "filing_events": [
      {
       "date": "2026-03-15",
       "type": "financial_results"
      }
     ],
     "news": {
      "articles": 5,
      "sentiment": "positive"
     },
     "tech_stack": [
      "Next.js",
      "Nginx",
      "Google Analytics"
     ],
     "email_pattern": "first.last@stripe.com"
    }
   },
   "componentSumCents": {
    "from": 200,
    "to": 53
   }
  },
  "mapChanges": [],
  "dropped": [
   {
    "order": 3,
    "capability": "officer-search",
    "map": {
     "company_name": "$input.company_name",
     "country": "$input.country"
    }
   }
  ]
 },
 {
  "slug": "invoice-process",
  "fields": {
   "priceCents": {
    "from": 50,
    "to": 83
   },
   "componentSumCents": {
    "from": 23,
    "to": 59
   },
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "text": {
       "type": "string",
       "description": "Invoice text or OCR output"
      },
      "target_currency": {
       "type": "string",
       "description": "Convert amounts to this currency (optional)"
      }
     },
     "required": [
      "text"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "url": {
       "type": "string",
       "description": "URL of the invoice image or PDF to extract"
      },
      "target_currency": {
       "type": "string",
       "description": "Convert amounts to this currency (optional)"
      }
     },
     "required": [
      "url"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "text": "Invoice #2024-001\nFrom: Acme Ltd, VAT: GB123456789\nIBAN: GB82WEST12345698765432\nTotal: \u20ac1,250.00",
     "target_currency": "SEK"
    },
    "to": {
     "url": "https://example.com/invoices/2024-001.pdf",
     "target_currency": "SEK"
    }
   }
  },
  "mapChanges": [
   {
    "order": 1,
    "capability": "invoice-extract",
    "from": {
     "text": "$input.text"
    },
    "to": {
     "url": "$input.url"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "vendor-onboard",
  "fields": {
   "description": {
    "from": "Everything a procurement agent needs to onboard a new vendor: company verification, VAT validation, bank account verification, sanctions screening, and address validation. One call replaces a 45-minute manual check.",
    "to": "Everything a procurement agent needs to onboard a new Swedish vendor: company verification, VAT validation, bank account verification, sanctions screening, and address validation. One call replaces a 45-minute manual check."
   },
   "geography": {
    "from": "eu-global",
    "to": "nordic"
   },
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "company_name": {
       "type": "string",
       "description": "Vendor company name"
      },
      "country_code": {
       "type": "string",
       "description": "Vendor country code"
      },
      "vat_number": {
       "type": "string",
       "description": "Vendor VAT number (optional)"
      },
      "iban": {
       "type": "string",
       "description": "Vendor bank IBAN (optional)"
      },
      "address": {
       "type": "string",
       "description": "Vendor address (optional)"
      }
     },
     "required": [
      "company_name",
      "country_code"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "company_name": {
       "type": "string",
       "description": "Vendor company name"
      },
      "org_number": {
       "type": "string",
       "description": "Vendor Swedish organization number (e.g. 556012-5790)"
      },
      "vat_number": {
       "type": "string",
       "description": "Vendor VAT number (optional)"
      },
      "iban": {
       "type": "string",
       "description": "Vendor bank IBAN (optional)"
      },
      "address": {
       "type": "string",
       "description": "Vendor address (optional)"
      }
     },
     "required": [
      "company_name",
      "org_number"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "company_name": "Volvo AB",
     "country_code": "SE",
     "vat_number": "SE556012573201",
     "iban": "SE3550000000054910000003"
    },
    "to": {
     "company_name": "Volvo AB",
     "org_number": "556012-5790",
     "vat_number": "SE556012579001",
     "iban": "SE3550000000054910000003"
    }
   }
  },
  "mapChanges": [
   {
    "order": 1,
    "capability": "swedish-company-data",
    "from": {
     "org_number": "$input.company_name"
    },
    "to": {
     "org_number": "$input.org_number"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "web3-counterparty-dd",
  "fields": {
   "description": {
    "from": "Full compliance check on a wallet address before transacting. Combines on-chain risk scoring with off-chain entity compliance \u2014 wallet risk, wallet age, ENS identity resolution, sanctions screening, PEP check, and adverse media scan.",
    "to": "Full compliance check on a wallet address before transacting. Combines on-chain wallet checks with off-chain entity compliance \u2014 wallet age, ENS identity resolution, sanctions screening, PEP check, and adverse media scan."
   },
   "priceCents": {
    "from": 15,
    "to": 86
   },
   "componentSumCents": {
    "from": 12,
    "to": 49
   }
  },
  "mapChanges": [],
  "dropped": [
   {
    "order": 1,
    "capability": "wallet-risk-score",
    "map": {
     "address": "$input.wallet_address",
     "chain_id": "$input.chain_id"
    }
   }
  ]
 },
 {
  "slug": "web3-protocol-health",
  "fields": {
   "priceCents": {
    "from": 8,
    "to": 18
   },
   "componentSumCents": {
    "from": 8,
    "to": 14
   }
  },
  "mapChanges": [],
  "dropped": []
 },
 {
  "slug": "web3-wallet-snapshot",
  "fields": {
   "description": {
    "from": "Understand any wallet before acting. Balance, recent transactions, age, ENS identity, and current market prices \u2014 the quickest way to size up a wallet.",
    "to": "Understand any wallet before acting. Balance, recent transactions, age and ENS identity \u2014 the quickest way to size up a wallet."
   },
   "priceCents": {
    "from": 5,
    "to": 10
   },
   "componentSumCents": {
    "from": 5,
    "to": 8
   }
  },
  "mapChanges": [],
  "dropped": [
   {
    "order": 5,
    "capability": "crypto-price",
    "map": {
     "coin": "ethereum"
    }
   }
  ]
 },
 {
  "slug": "web3-vasp-check",
  "fields": {
   "priceCents": {
    "from": 10,
    "to": 51
   },
   "componentSumCents": {
    "from": 8,
    "to": 29
   }
  },
  "mapChanges": [],
  "dropped": []
 },
 {
  "slug": "web3-wallet-identity",
  "fields": {
   "description": {
    "from": "Given a wallet address, discover everything knowable about the entity behind it. Starts with ENS reverse lookup to find a human-readable name, then assesses risk, age, and holdings. The entry point to the full compliance pipeline.",
    "to": "Given a wallet address, discover everything knowable about the entity behind it. Starts with ENS reverse lookup to find a human-readable name, then assesses age and holdings. The entry point to the full compliance pipeline."
   },
   "componentSumCents": {
    "from": 8,
    "to": 6
   }
  },
  "mapChanges": [],
  "dropped": [
   {
    "order": 2,
    "capability": "wallet-risk-score",
    "map": {
     "address": "$input.wallet_address",
     "chain_id": "$input.chain_id"
    }
   }
  ]
 },
 {
  "slug": "nl-property-check",
  "fields": {
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "postcode": {
       "type": "string",
       "description": "Dutch postcode (format 1234AB)"
      },
      "huisnummer": {
       "type": "string",
       "description": "House number"
      },
      "city": {
       "type": "string",
       "description": "Municipality name (e.g. 'Amsterdam') \u2014 used for CBS stats"
      }
     },
     "required": [
      "city"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "postcode": {
       "type": "string",
       "description": "Dutch postcode (format 1234AB)"
      },
      "huisnummer": {
       "type": "string",
       "description": "House number"
      },
      "city": {
       "type": "string",
       "description": "Municipality name (e.g. 'Amsterdam') \u2014 used for CBS stats"
      }
     },
     "required": [
      "postcode",
      "huisnummer",
      "city"
     ]
    }
   }
  },
  "mapChanges": [],
  "dropped": []
 },
 {
  "slug": "dependency-risk-check",
  "fields": {},
  "mapChanges": [
   {
    "order": 2,
    "capability": "license-compatibility-check",
    "from": {
     "licenses": "$steps[0].license.spdx",
     "use_case": "$input.use_case"
    },
    "to": {
     "licenses": "$steps[0].license.spdx_list",
     "use_case": "$input.use_case"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-se",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-no",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-dk",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-fi",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-uk",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-de",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-fr",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "kyb-essentials-nl",
  "fields": {
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "kvk_number": {
       "type": "string",
       "description": "Dutch KVK number"
      },
      "vat_number": {
       "type": "string",
       "description": "EU VAT number with country prefix (e.g. ATU14189108). Optional \u2014 used for VIES validation when the registry lookup does not return one (e.g. AT, SK); auto-derived from registry data where possible."
      }
     },
     "required": [
      "kvk_number"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "vat_number": {
       "type": "string",
       "description": "Dutch VAT (BTW) number, e.g. NL803441526B01. KvK numbers are not accepted."
      }
     },
     "required": [
      "vat_number"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "kvk_number": "34186284"
    },
    "to": {
     "vat_number": "NL803441526B01"
    }
   }
  },
  "mapChanges": [
   {
    "order": 1,
    "capability": "dutch-company-data",
    "from": {
     "kvk_number": "$input.kvk_number"
    },
    "to": {
     "vat_number": "$input.vat_number"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "kyb-complete-nl",
  "fields": {
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "kvk_number": {
       "type": "string",
       "description": "Dutch KVK number"
      },
      "vat_number": {
       "type": "string",
       "description": "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible."
      },
      "domain": {
       "type": "string",
       "description": "Company website domain (e.g., example.com)"
      },
      "contact_name": {
       "type": "string",
       "description": "Name of contact person for PEP screening"
      },
      "contact_email": {
       "type": "string",
       "description": "Contact email for validation"
      }
     },
     "required": [
      "kvk_number"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "vat_number": {
       "type": "string",
       "description": "Dutch VAT (BTW) number, e.g. NL803441526B01. KvK numbers are not accepted."
      },
      "domain": {
       "type": "string",
       "description": "Company website domain (e.g., example.com)"
      },
      "contact_name": {
       "type": "string",
       "description": "Name of contact person for PEP screening"
      },
      "contact_email": {
       "type": "string",
       "description": "Contact email for validation"
      }
     },
     "required": [
      "vat_number"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "kvk_number": "34186284",
     "vat_number": "SE556059030801",
     "domain": "example.com",
     "contact_name": "John Doe",
     "contact_email": "john@example.com"
    },
    "to": {
     "vat_number": "NL803441526B01",
     "domain": "example.com",
     "contact_name": "John Doe",
     "contact_email": "john@example.com"
    }
   }
  },
  "mapChanges": [
   {
    "order": 1,
    "capability": "dutch-company-data",
    "from": {
     "kvk_number": "$input.kvk_number"
    },
    "to": {
     "vat_number": "$input.vat_number"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-nl",
  "fields": {
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "kvk_number": {
       "type": "string",
       "description": "Dutch KVK number"
      },
      "vat_number": {
       "type": "string",
       "description": "VAT number from the invoice"
      },
      "iban": {
       "type": "string",
       "description": "IBAN from the invoice payment details"
      },
      "bic": {
       "type": "string",
       "description": "BIC/SWIFT code from the invoice"
      },
      "sender_domain": {
       "type": "string",
       "description": "Domain of the invoice sender"
      },
      "sender_email": {
       "type": "string",
       "description": "Email address of the invoice sender"
      },
      "sender_url": {
       "type": "string",
       "description": "URL from the invoice for redirect tracing"
      },
      "invoice_data": {
       "type": "object",
       "description": "Structured invoice data for validation"
      }
     },
     "required": [
      "kvk_number"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "vat_number": {
       "type": "string",
       "description": "Dutch VAT (BTW) number, e.g. NL803441526B01. KvK numbers are not accepted."
      },
      "iban": {
       "type": "string",
       "description": "IBAN from the invoice payment details"
      },
      "bic": {
       "type": "string",
       "description": "BIC/SWIFT code from the invoice"
      },
      "sender_domain": {
       "type": "string",
       "description": "Domain of the invoice sender"
      },
      "sender_email": {
       "type": "string",
       "description": "Email address of the invoice sender"
      },
      "sender_url": {
       "type": "string",
       "description": "URL from the invoice for redirect tracing"
      },
      "invoice_data": {
       "type": "object",
       "description": "Structured invoice data for validation"
      }
     },
     "required": [
      "vat_number"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "kvk_number": "34186284",
     "iban": "SE4550000000058398257466",
     "bic": "ESSESESS",
     "sender_domain": "example.com"
    },
    "to": {
     "vat_number": "NL803441526B01",
     "iban": "SE4550000000058398257466",
     "bic": "ESSESESS",
     "sender_domain": "example.com"
    }
   }
  },
  "mapChanges": [
   {
    "order": 1,
    "capability": "dutch-company-data",
    "from": {
     "kvk_number": "$input.kvk_number"
    },
    "to": {
     "vat_number": "$input.vat_number"
    }
   },
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-be",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-at",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-ie",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-es",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "kyb-essentials-it",
  "fields": {
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "company_name": {
       "type": "string",
       "description": "Italian company name or codice fiscale"
      },
      "vat_number": {
       "type": "string",
       "description": "EU VAT number with country prefix (e.g. ATU14189108). Optional \u2014 used for VIES validation when the registry lookup does not return one (e.g. AT, SK); auto-derived from registry data where possible."
      }
     },
     "required": [
      "company_name"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "vat_number": {
       "type": "string",
       "description": "Italian VAT number (P.IVA) with the IT prefix, e.g. IT00484960588"
      }
     },
     "required": [
      "vat_number"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "company_name": "Ferrari"
    },
    "to": {
     "vat_number": "IT00484960588"
    }
   }
  },
  "mapChanges": [
   {
    "order": 1,
    "capability": "italian-company-data",
    "from": {
     "company_name": "$input.company_name"
    },
    "to": {
     "vat_number": "$input.vat_number"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "kyb-complete-it",
  "fields": {
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "company_name": {
       "type": "string",
       "description": "Italian company name or codice fiscale"
      },
      "vat_number": {
       "type": "string",
       "description": "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible."
      },
      "domain": {
       "type": "string",
       "description": "Company website domain (e.g., example.com)"
      },
      "contact_name": {
       "type": "string",
       "description": "Name of contact person for PEP screening"
      },
      "contact_email": {
       "type": "string",
       "description": "Contact email for validation"
      }
     },
     "required": [
      "company_name"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "vat_number": {
       "type": "string",
       "description": "Italian VAT number (P.IVA) with the IT prefix, e.g. IT00484960588"
      },
      "domain": {
       "type": "string",
       "description": "Company website domain (e.g., example.com)"
      },
      "contact_name": {
       "type": "string",
       "description": "Name of contact person for PEP screening"
      },
      "contact_email": {
       "type": "string",
       "description": "Contact email for validation"
      }
     },
     "required": [
      "vat_number"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "company_name": "Ferrari",
     "vat_number": "SE556059030801",
     "domain": "example.com",
     "contact_name": "John Doe",
     "contact_email": "john@example.com"
    },
    "to": {
     "vat_number": "IT00484960588",
     "domain": "example.com",
     "contact_name": "John Doe",
     "contact_email": "john@example.com"
    }
   }
  },
  "mapChanges": [
   {
    "order": 1,
    "capability": "italian-company-data",
    "from": {
     "company_name": "$input.company_name"
    },
    "to": {
     "vat_number": "$input.vat_number"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-it",
  "fields": {
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "company_name": {
       "type": "string",
       "description": "Italian company name or codice fiscale"
      },
      "vat_number": {
       "type": "string",
       "description": "VAT number from the invoice"
      },
      "iban": {
       "type": "string",
       "description": "IBAN from the invoice payment details"
      },
      "bic": {
       "type": "string",
       "description": "BIC/SWIFT code from the invoice"
      },
      "sender_domain": {
       "type": "string",
       "description": "Domain of the invoice sender"
      },
      "sender_email": {
       "type": "string",
       "description": "Email address of the invoice sender"
      },
      "sender_url": {
       "type": "string",
       "description": "URL from the invoice for redirect tracing"
      },
      "invoice_data": {
       "type": "object",
       "description": "Structured invoice data for validation"
      }
     },
     "required": [
      "company_name"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "vat_number": {
       "type": "string",
       "description": "Italian VAT number (P.IVA) with the IT prefix, e.g. IT00484960588"
      },
      "iban": {
       "type": "string",
       "description": "IBAN from the invoice payment details"
      },
      "bic": {
       "type": "string",
       "description": "BIC/SWIFT code from the invoice"
      },
      "sender_domain": {
       "type": "string",
       "description": "Domain of the invoice sender"
      },
      "sender_email": {
       "type": "string",
       "description": "Email address of the invoice sender"
      },
      "sender_url": {
       "type": "string",
       "description": "URL from the invoice for redirect tracing"
      },
      "invoice_data": {
       "type": "object",
       "description": "Structured invoice data for validation"
      }
     },
     "required": [
      "vat_number"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "company_name": "Ferrari",
     "iban": "SE4550000000058398257466",
     "bic": "ESSESESS",
     "sender_domain": "example.com"
    },
    "to": {
     "vat_number": "IT00484960588",
     "iban": "SE4550000000058398257466",
     "bic": "ESSESESS",
     "sender_domain": "example.com"
    }
   }
  },
  "mapChanges": [
   {
    "order": 1,
    "capability": "italian-company-data",
    "from": {
     "company_name": "$input.company_name"
    },
    "to": {
     "vat_number": "$input.vat_number"
    }
   },
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-ch",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-pl",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "kyb-essentials-pt",
  "fields": {
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "company_name": {
       "type": "string",
       "description": "Portuguese company name or NIPC"
      },
      "vat_number": {
       "type": "string",
       "description": "EU VAT number with country prefix (e.g. ATU14189108). Optional \u2014 used for VIES validation when the registry lookup does not return one (e.g. AT, SK); auto-derived from registry data where possible."
      }
     },
     "required": [
      "company_name"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "vat_number": {
       "type": "string",
       "description": "Portuguese VAT number (NIPC) with the PT prefix, e.g. PT504499777"
      }
     },
     "required": [
      "vat_number"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "company_name": "EDP"
    },
    "to": {
     "vat_number": "PT504499777"
    }
   }
  },
  "mapChanges": [
   {
    "order": 1,
    "capability": "portuguese-company-data",
    "from": {
     "company_name": "$input.company_name"
    },
    "to": {
     "vat_number": "$input.vat_number"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "kyb-complete-pt",
  "fields": {
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "company_name": {
       "type": "string",
       "description": "Portuguese company name or NIPC"
      },
      "vat_number": {
       "type": "string",
       "description": "EU VAT number with country prefix (e.g. DE811128135). Auto-derived from registry data when possible."
      },
      "domain": {
       "type": "string",
       "description": "Company website domain (e.g., example.com)"
      },
      "contact_name": {
       "type": "string",
       "description": "Name of contact person for PEP screening"
      },
      "contact_email": {
       "type": "string",
       "description": "Contact email for validation"
      }
     },
     "required": [
      "company_name"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "vat_number": {
       "type": "string",
       "description": "Portuguese VAT number (NIPC) with the PT prefix, e.g. PT504499777"
      },
      "domain": {
       "type": "string",
       "description": "Company website domain (e.g., example.com)"
      },
      "contact_name": {
       "type": "string",
       "description": "Name of contact person for PEP screening"
      },
      "contact_email": {
       "type": "string",
       "description": "Contact email for validation"
      }
     },
     "required": [
      "vat_number"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "company_name": "EDP",
     "vat_number": "SE556059030801",
     "domain": "example.com",
     "contact_name": "John Doe",
     "contact_email": "john@example.com"
    },
    "to": {
     "vat_number": "PT504499777",
     "domain": "example.com",
     "contact_name": "John Doe",
     "contact_email": "john@example.com"
    }
   }
  },
  "mapChanges": [
   {
    "order": 1,
    "capability": "portuguese-company-data",
    "from": {
     "company_name": "$input.company_name"
    },
    "to": {
     "vat_number": "$input.vat_number"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-pt",
  "fields": {
   "inputSchema": {
    "from": {
     "type": "object",
     "properties": {
      "company_name": {
       "type": "string",
       "description": "Portuguese company name or NIPC"
      },
      "vat_number": {
       "type": "string",
       "description": "VAT number from the invoice"
      },
      "iban": {
       "type": "string",
       "description": "IBAN from the invoice payment details"
      },
      "bic": {
       "type": "string",
       "description": "BIC/SWIFT code from the invoice"
      },
      "sender_domain": {
       "type": "string",
       "description": "Domain of the invoice sender"
      },
      "sender_email": {
       "type": "string",
       "description": "Email address of the invoice sender"
      },
      "sender_url": {
       "type": "string",
       "description": "URL from the invoice for redirect tracing"
      },
      "invoice_data": {
       "type": "object",
       "description": "Structured invoice data for validation"
      }
     },
     "required": [
      "company_name"
     ]
    },
    "to": {
     "type": "object",
     "properties": {
      "vat_number": {
       "type": "string",
       "description": "Portuguese VAT number (NIPC) with the PT prefix, e.g. PT504499777"
      },
      "iban": {
       "type": "string",
       "description": "IBAN from the invoice payment details"
      },
      "bic": {
       "type": "string",
       "description": "BIC/SWIFT code from the invoice"
      },
      "sender_domain": {
       "type": "string",
       "description": "Domain of the invoice sender"
      },
      "sender_email": {
       "type": "string",
       "description": "Email address of the invoice sender"
      },
      "sender_url": {
       "type": "string",
       "description": "URL from the invoice for redirect tracing"
      },
      "invoice_data": {
       "type": "object",
       "description": "Structured invoice data for validation"
      }
     },
     "required": [
      "vat_number"
     ]
    }
   },
   "exampleInput": {
    "from": {
     "company_name": "EDP",
     "iban": "SE4550000000058398257466",
     "bic": "ESSESESS",
     "sender_domain": "example.com"
    },
    "to": {
     "vat_number": "PT504499777",
     "iban": "SE4550000000058398257466",
     "bic": "ESSESESS",
     "sender_domain": "example.com"
    }
   }
  },
  "mapChanges": [
   {
    "order": 1,
    "capability": "portuguese-company-data",
    "from": {
     "company_name": "$input.company_name"
    },
    "to": {
     "vat_number": "$input.vat_number"
    }
   },
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-hr",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-gr",
  "fields": {},
  "mapChanges": [
   {
    "order": 8,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-us",
  "fields": {},
  "mapChanges": [
   {
    "order": 6,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-ca",
  "fields": {},
  "mapChanges": [
   {
    "order": 6,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 },
 {
  "slug": "invoice-verify-au",
  "fields": {},
  "mapChanges": [
   {
    "order": 6,
    "capability": "invoice-validate",
    "from": {
     "invoice_data": "$input.invoice_data"
    },
    "to": {
     "invoice": "$input.invoice_data"
    }
   }
  ],
  "dropped": []
 }
];

/** Bundles delisted by block 0171, slug to deactivation_reason. Equal to DELISTED_SOLUTIONS in db/solution-catalogue.ts (a test pins that). */
export const DELISTED_BUNDLES_0171: Readonly<Record<string, string>> = {
  "web3-token-safety":
    "delisted 2026-12-21 (block 0171): its core steps token-security-check and wallet-risk-score are deactivated tools (GoPlus licence, vendor-terms audit batch 2); the bundle cannot do what it describes. Relist only after a rebuild on tools that are switched on.",
  "web3-pre-tx-gate":
    "delisted 2026-12-21 (block 0171): three of its five steps, wallet-risk-score, token-security-check and approval-security-check, are deactivated tools (GoPlus licence, vendor-terms audit batch 2); the bundle cannot give the go/no-go it describes. Relist only after a rebuild on tools that are switched on.",
  "web3-dapp-trust":
    "delisted 2026-12-21 (block 0171): its core step phishing-site-check is a deactivated tool (GoPlus licence, vendor-terms audit batch 2) and the bundle is sold as phishing detection. Relist only after a rebuild on tools that are switched on.",
  "web3-pre-trade":
    "delisted 2026-12-21 (block 0171): three of its six steps, crypto-price, token-security-check and wallet-risk-score, are deactivated tools (CoinGecko plan, GoPlus licence); it was already taken down on 2026-09-06 and 2026-09-10 when they were deactivated. Relist only after a rebuild on tools that are switched on.",
  "keyword-scout":
    "delisted 2026-12-21 (block 0171): its core step keyword-suggest is a deactivated tool (undocumented Google endpoint, vendor-terms audit 2026-09-06); there is no compliant reactivation without a licensed keyword-data vendor.",
};
