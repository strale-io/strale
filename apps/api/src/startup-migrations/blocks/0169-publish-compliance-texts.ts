import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0169 — publish the approved manifest text of thirteen report-only
 * (compliance-category) tools.
 *
 * These tools are report-only for the boot-time manifest text sync
 * (`isReportOnly`, lib/manifest-publication-policy.ts): the sync logs their
 * drift and never writes it, so a manifest change to their text reaches the
 * catalogue only through a block like this one (as in blocks 0155 and 0160).
 * The weekly drift sweep (issue #747, "Report-only tools: awaiting Petter's
 * publication") listed them.
 *
 * Approval: Petter, in session 2026-12-21 (session_01CR5YPsyHpCgqVKcS7bGmQt),
 * "compliance tool texts approved". The text describes behaviour the tools
 * already ship (the two limitations added by #1207 to fr-bodacc-lookup and
 * insolvency-check describe that PR's code, which this branch is built on)
 * and makes no new regulator-facing claim beyond the approved manifests: the
 * rewrites narrow or restate the old rows (DEC-20260822-A part 2). One schema
 * correction is not in the approved text as written: #877 (2026-11-02)
 * inserted two fields between adverse-media-check's `source` type and its
 * `enum`, which left the enum [dilisense, serper] on the boolean
 * link_resolution_attempted; the manifest is corrected in this change so the
 * enum is back on `source`, where production already has it.
 *
 * What is published, and why only this. For each slug the columns the sync
 * owns (TEXT_COLUMNS) and the active limitations were compared, on
 * 2026-12-21, between what the sync's own `textPayload` derives from
 * manifests/<slug>.yaml and the public catalogue (GET /v1/capabilities/<slug>
 * and GET /v1/public/ops/limitations/capabilities/<slug>). Only what differed
 * is written:
 *  - limitations, all thirteen slugs;
 *  - output_schema of adverse-media-check, gdpr-website-check and
 *    no-bankruptcy-check (each manifest carries an example, so the whole
 *    schema is replaced and no stored example is kept);
 *  - output_field_reliability of adverse-media-check and no-bankruptcy-check.
 *    No public endpoint returns this column. The 2026-12-15 sweep, which read
 *    the database, reported it for these two and no other slug here; no
 *    manifest's output_field_reliability changed after that sweep, and no
 *    block since writes it for these slugs, so these two are the ones that
 *    differ. Both schemas gain fields their reliability map declares, so the
 *    two are published together (as in block 0160) and readiness stays green.
 * name, description, category, data_source and input_schema already equal the
 * manifests for every slug here.
 *
 * Left out, and why: cz-unreliable-vat-payer, domain-reputation,
 * sanctions-check, pep-check and aml-risk-score already equal their manifests
 * (blocks 0155 and 0160 published the first four). uk-cop-check,
 * us-court-search, us-ein-match, company-status-check and
 * invoice-counterparty-check are not in the public catalogue (404), so what
 * differs could not be established without reading the production database;
 * us-court-search is also switched off (block 0089). us-sec-filings-extended
 * is being switched off (PR #1217).
 *
 * Approach (as block 0155): the text is frozen here as constants, so the
 * block publishes exactly the approved text and not whatever the files say on
 * the day it deploys; the test proves each constant equals what `textPayload`
 * derives from its manifest. The block declares its own file as migration
 * data, so the ledger hash covers the constants.
 *
 * Per slug, one statement (data-modifying CTEs, which commit or fail as a
 * whole, since the runner gives a block no transaction):
 *  - capabilities: output_schema and output_field_reliability where the
 *    publication lists them, each guarded by IS DISTINCT FROM; an unlisted
 *    column is bound as null and keeps its stored value;
 *  - capability_limitations, with the effect of `diffAndUpdateLimitations`:
 *    active rows not in the manifest are deleted, missing ones inserted with
 *    sort_order = manifest position, kept ones that moved get the new
 *    sort_order; inactive rows are left alone; nothing is written when the
 *    capability row does not exist.
 * manifest_text_hash is not set (the sync compares a report-only row's values,
 * which this block makes equal). No updated_at is written (a copy-only change
 * must not move it; blocks 0123, 0143, 0155).
 *
 * Run policy "once": a re-run must not undo a later edit; every part is also
 * idempotent. Rows touched: at most thirteen capabilities rows and about a
 * hundred limitation rows; no bulk operation (DEC-20260504-B). Only strings
 * and integers (and null workarounds) are bound; no Date reaches a sql
 * template (DEC-20260504-A).
 */

export interface Limitation0169 {
  title: string | null;
  limitationText: string;
  category: string;
  severity: string;
  workaround: string | null;
}

export interface Publication0169 {
  slug: string;
  /** The manifest's output_schema, exactly; absent when production already equals it. */
  outputSchema?: Record<string, unknown>;
  /** The manifest's output_field_reliability, exactly; absent when production already equals it. */
  outputFieldReliability?: Record<string, string>;
  /** In manifest order; the array index is the sort_order. */
  limitations: readonly Limitation0169[];
}

export const ADVERSE_MEDIA_CHECK_0169: Publication0169 = {
  slug: "adverse-media-check",
  outputSchema: {
    "type": "object",
    "example": {
      "query": "Wirecard AG",
      "risk_level": "high",
      "risk_level_thresholds": {
        "none": "total_hits == 0",
        "low": "total_hits > 0 AND no hits in severe categories (financial_crime, organized_crime, terrorism, violent_crime)",
        "medium": "1+ hits in any severe category",
        "high": "10+ hits in any single severe category"
      },
      "total_hits": 312,
      "categories": {
        "financial_crime": 187,
        "regulatory": 94,
        "organized_crime": 12,
        "political": 19
      },
      "categories_found": [
        "financial_crime",
        "regulatory",
        "organized_crime",
        "political"
      ],
      "severe_categories": [
        "financial_crime",
        "organized_crime",
        "terrorism",
        "violent_crime"
      ],
      "top_articles": [
        {
          "headline": "Wirecard scandal: how the German fintech collapsed",
          "source_link": "https://example.com/wirecard-scandal",
          "timestamp": "2026-04-20T10:00:00",
          "language": "en",
          "category": "financial_crime"
        }
      ],
      "lists_queried": {
        "collection": "dilisense/adverse-media",
        "source_count": 235000,
        "version": null,
        "last_updated_at": null
      },
      "screened_at": "2026-04-27T13:00:00.000Z",
      "period": "last 12 months",
      "source": "dilisense"
    },
    "properties": {
      "query": {
        "type": "string"
      },
      "risk_level": {
        "type": "string",
        "enum": [
          "none",
          "low",
          "medium",
          "high"
        ]
      },
      "risk_level_thresholds": {
        "type": "object"
      },
      "total_hits": {
        "type": "integer"
      },
      "categories": {
        "type": "object"
      },
      "categories_found": {
        "type": "array"
      },
      "severe_categories": {
        "type": "array"
      },
      "top_articles": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "headline": {
              "type": "string"
            },
            "source_link": {
              "type": [
                "string",
                "null"
              ]
            },
            "source_link_unresolved": {
              "type": "boolean"
            },
            "timestamp": {
              "type": [
                "string",
                "null"
              ]
            },
            "language": {
              "type": [
                "string",
                "null"
              ]
            },
            "category": {
              "type": "string"
            }
          }
        }
      },
      "lists_queried": {
        "type": "object",
        "properties": {
          "collection": {
            "type": "string"
          },
          "source_count": {
            "type": [
              "integer",
              "null"
            ]
          },
          "version": {
            "type": [
              "string",
              "null"
            ]
          },
          "last_updated_at": {
            "type": [
              "string",
              "null"
            ]
          }
        }
      },
      "screened_at": {
        "type": "string"
      },
      "period": {
        "type": "string"
      },
      "source": {
        "type": "string",
        "enum": [
          "dilisense",
          "serper"
        ]
      },
      "unresolved_source_links": {
        "type": "integer"
      },
      "link_resolution_attempted": {
        "type": "boolean"
      },
      "fallback_reason": {
        "type": [
          "string",
          "null"
        ]
      }
    }
  },
  outputFieldReliability: {
    "query": "guaranteed",
    "risk_level": "guaranteed",
    "risk_level_thresholds": "guaranteed",
    "total_hits": "guaranteed",
    "categories": "guaranteed",
    "categories_found": "guaranteed",
    "severe_categories": "guaranteed",
    "top_articles": "guaranteed",
    "lists_queried": "guaranteed",
    "source": "guaranteed",
    "screened_at": "guaranteed",
    "period": "guaranteed",
    "fallback_reason": "rare",
    "unresolved_source_links": "common",
    "link_resolution_attempted": "common"
  },
  limitations: [
    {
      "title": "Language coverage is not fully documented",
      "limitationText": "Dilisense lists over 235,000 sources and explicitly names English, French and German coverage, but does not publish a breakdown by language. Coverage in other EU, UK, Norwegian and Swiss languages is not confirmed by its public documentation; relevant articles may be missing.",
      "category": "coverage",
      "severity": "warning",
      "workaround": "For high-stakes screening of a non-DE/FR/EN payee, supplement with a native-language source check or accept residual risk explicitly."
    },
    {
      "title": "Risk-level rule is heuristic, not regulatory",
      "limitationText": "`risk_level` uses total hits and severe-category counts, with thresholds in `risk_level_thresholds`; it is not a regulatory classification. A high level indicates dense severe-category coverage within 12 months and requires human review of the articles.",
      "category": "accuracy",
      "severity": "warning",
      "workaround": "Always review top_articles for context before deciding to block a payment or onboard a counterparty."
    },
    {
      "title": "Fallback results have lower coverage and accuracy",
      "limitationText": "If Dilisense is unavailable, Serper.dev supplies Google search results classified by keywords, with materially lower coverage and category accuracy. These responses identify serper in `source` and include `fallback_reason`.",
      "category": "coverage",
      "severity": "info",
      "workaround": "Review fallback articles individually and supplement them with other sources for audit decisions."
    },
    {
      "title": "Recency window is fixed at last 12 months",
      "limitationText": "Both paths filter to the last 12 months of articles. Older adverse coverage is not surfaced.",
      "category": "freshness",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Search requires the registered corporate name",
      "limitationText": "Brand names, branch names and added country suffixes can miss coverage indexed under the registered corporate name. The tool searches the name supplied without rewriting it; try the parent company name for branch-related coverage.",
      "category": "accuracy",
      "severity": "warning",
      "workaround": "When total_hits=0 for a major entity, retry with the parent corporate name (drop country suffixes; drop consumer brand names in favour of the registered corporate name)."
    },
    {
      "title": "Coverage gap for some major regional bank failures",
      "limitationText": "Coverage varies by country and can miss major regional bank failures, including Banca Popolare di Vicenza under several name variants. Italian regional banking coverage may be weaker than UK, German, French and English-language coverage.",
      "category": "coverage",
      "severity": "warning",
      "workaround": "For high-stakes Italian banking-counterparty screening, supplement with a native-source check."
    }
  ],
};

export const BENEFICIAL_OWNERSHIP_LOOKUP_0169: Publication0169 = {
  slug: "beneficial-ownership-lookup",
  limitations: [
    {
      "title": "UK only — non-GB inputs return a coverage notice",
      "limitationText": "Covers UK Companies House Persons of Significant Control records only. Non-GB inputs return a structured coverage notice instead of ownership data.",
      "category": "coverage",
      "severity": "warning",
      "workaround": null
    },
    {
      "title": "PSC data may lag real ownership changes",
      "limitationText": "Companies House PSC data may lag real ownership changes by weeks to months between filings.",
      "category": "freshness",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Complex ownership chains may not be fully resolved",
      "limitationText": "Cross-border ownership chains where intermediate entities are non-UK companies cannot be traced from this dataset alone.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "PSC data is self-reported by companies to Companies House",
      "limitationText": "PSC data is self-reported by companies to Companies House. Accuracy depends on the filing company; the data is not independently verified.",
      "category": "accuracy",
      "severity": "info",
      "workaround": "Cross-reference with other compliance data sources for high-value due diligence."
    },
    {
      "title": "Companies listed on regulated markets are exempt from PSC filing",
      "limitationText": "Companies listed on regulated markets (for example the London Stock Exchange) are exempt from PSC filing requirements, so they return no beneficial owners here.",
      "category": "coverage",
      "severity": "info",
      "workaround": "For listed companies, check shareholder registers and annual reports instead."
    }
  ],
};

export const BREACH_EXPOSURE_CHECK_0169: Publication0169 = {
  slug: "breach-exposure-check",
  limitations: [
    {
      "title": "Breaches OF the domain, not breaches affecting its people",
      "limitationText": "This reports incidents where the service running on that domain was itself breached. It does not tell you whether staff at that company had accounts exposed in someone else's breach — that is a per-account question this capability deliberately does not answer.",
      "category": "coverage",
      "severity": "warning",
      "workaround": null
    },
    {
      "title": "No per-email or per-password checking, by design",
      "limitationText": "Per-email and password-hash lookups are rejected with an explanatory error; only domain-level breach queries are supported. Submitted tool inputs are retained for 90 days without redaction at submission, so do not pass an email address or password hash.",
      "category": "coverage",
      "severity": "warning",
      "workaround": "Query Have I Been Pwned directly from your own environment for account-level checks."
    },
    {
      "title": "A clean domain and an unknown domain look identical",
      "limitationText": "Both return breached false with an empty list. The upstream does not distinguish \"we know this domain and it is clean\" from \"we have no record of this domain at all\", so absence of a breach is not evidence of good security.",
      "category": "accuracy",
      "severity": "warning",
      "workaround": null
    },
    {
      "title": "Coverage is curated, not exhaustive",
      "limitationText": "Have I Been Pwned lists breaches that were disclosed, obtained and verified by its operator. Undisclosed breaches, breaches still under embargo, and incidents never traded publicly are absent.",
      "category": "coverage",
      "severity": "warning",
      "workaround": null
    },
    {
      "title": "Qualifier flags change what a row means",
      "limitationText": "is_verified false means the operator could not confirm the dump's provenance; is_fabricated, is_spam_list and is_stealer_log mark rows that are not conventional service breaches. Counting every row equally overstates exposure.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "total_accounts_exposed double-counts across breaches",
      "limitationText": "It is the sum of each breach's account count. One person present in three breaches of the same company is counted three times; it is not a distinct-person figure.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    }
  ],
};

export const EU_REGULATION_SEARCH_0169: Publication0169 = {
  slug: "eu-regulation-search",
  limitations: [
    {
      "title": "Topics absent from legislation titles can be missed",
      "limitationText": "All query words must appear in the official English title. Abbreviations or topics absent from that title are missed, so spell out the subject in full.",
      "category": "coverage",
      "severity": "warning",
      "workaround": "Use full subject words (\"artificial intelligence\", not \"AI\"); add the year filter to narrow results"
    },
    {
      "title": "Only adopted sector-3 legislation is covered",
      "limitationText": "Results are restricted to adopted regulations, directives, and decisions (CELEX sector 3). Draft proposals (COM documents), corrigenda, communications, and consolidated versions are excluded by design.",
      "category": "coverage",
      "severity": "info",
      "workaround": "Check EUR-Lex directly for legislative procedure status or consolidated texts of returned acts"
    },
    {
      "title": "An empty result set is a valid answer, not an error",
      "limitationText": "A query matching no legislation returns result_count 0 with an empty regulations array. This is a correct \"nothing matches\" answer — it does not indicate a service fault.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    }
  ],
};

export const FR_BODACC_LOOKUP_0169: Publication0169 = {
  slug: "fr-bodacc-lookup",
  limitations: [
    {
      "title": "Coverage limited to French registered entities",
      "limitationText": "Covers announcements for entities registered in the French commercial register (RCS) with a SIREN identifier. Foreign entities without RCS registration and entities without SIREN identifiers cannot be looked up.",
      "category": "coverage",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Annual-accounts deposits (\"dpc\") dominate the corpus",
      "limitationText": "The most common announcement type is \"Dépôts des comptes\" (annual accounts deposit) — these are routine compliance filings, not risk signals. Use has_insolvency_filing or insolvency_count to isolate the litigation/bankruptcy signal.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Recovery from insolvency is not auto-detected",
      "limitationText": "`has_insolvency_filing` is true for any recorded collective proceeding and does not distinguish current proceedings from closed ones or recovery. Check `most_recent_insolvency.judgment_nature` for the latest action, such as Jugement de clôture for closure.",
      "category": "accuracy",
      "severity": "warning",
      "workaround": "Read most_recent_insolvency.judgment_nature and judgment_date to determine current status."
    },
    {
      "title": "Insolvency count is separate from the display limit",
      "limitationText": "insolvency_count and has_insolvency_filing come from a dedicated query on collective procedures, not from the announcements returned in the `announcements` list (capped by `limit`). The detail of most_recent_insolvency is taken from the newest 100 collective announcements.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    }
  ],
};

export const FRENCH_INSOLVENCY_CHECK_0169: Publication0169 = {
  slug: "french-insolvency-check",
  limitations: [
    {
      "title": "General company filings are not included",
      "limitationText": "Scoped to familleavis=\"collective\" (redressement judiciaire, liquidation judiciaire, sauvegarde, procédure de rétablissement professionnel). Company creation, deregistration, and annual account filings are out of scope — use french-company-data for general registry lookup.",
      "category": "coverage",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "An empty result does not prove absence of insolvency",
      "limitationText": "BODACC coverage begins in the 2000s in this open dataset; older proceedings, and any procedure not published to BODACC, will not appear. An empty result does not affirmatively prove the company has never been insolvent.",
      "category": "accuracy",
      "severity": "warning",
      "workaround": "Cross-check company_name search results manually — company names are not deduplicated across SIREN in BODACC's own data"
    },
    {
      "title": "Name search uses literal substring matching",
      "limitationText": "The 'like' filter on commercant is a literal substring match against BODACC's stored company name, which is not accent- or legal-form-normalized. Prefer 'siren' when known for an exact match.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    }
  ],
};

export const GDPR_WEBSITE_CHECK_0169: Publication0169 = {
  slug: "gdpr-website-check",
  outputSchema: {
    "type": "object",
    "example": {
      "url": "https://www.google.com/",
      "grade": "D",
      "findings": [
        "No cookie consent mechanism detected",
        "No privacy policy link found",
        "Missing HSTS header",
        "Cookies set without SameSite attribute"
      ],
      "gdpr_score": 30,
      "uses_https": true,
      "cookie_issues": [
        "Cookies set without SameSite attribute"
      ],
      "tracker_count": 0,
      "security_headers": {
        "csp": false,
        "hsts": false
      },
      "tracking_scripts": {
        "hotjar": false,
        "segment": false,
        "mixpanel": false,
        "tiktok_pixel": false,
        "facebook_pixel": false,
        "google_analytics": false,
        "linkedin_insight": false
      },
      "has_cookie_policy": false,
      "has_cookie_consent": false,
      "has_privacy_policy": false,
      "has_terms_of_service": false
    },
    "properties": {
      "grade": {
        "type": "string"
      },
      "gdpr_score": {
        "type": "integer"
      },
      "tracking_scripts": {
        "type": "object"
      },
      "has_cookie_consent": {
        "type": "boolean"
      },
      "has_privacy_policy": {
        "type": "boolean"
      }
    }
  },
  limitations: [
    {
      "title": "Automated checks do not constitute a legal audit",
      "limitationText": "Automated scan checks for common compliance indicators — does not constitute a legal compliance audit",
      "category": "accuracy",
      "severity": "info",
      "workaround": "Use the flagged items as a checklist for your DPO or legal team to prioritise their manual review"
    },
    {
      "title": "Internal data-processing practices are not checked",
      "limitationText": "Checks visible elements only — cannot assess internal data processing practices",
      "category": "coverage",
      "severity": "info",
      "workaround": "Combine with a manual review of the company's data processing agreements and internal privacy impact assessments"
    },
    {
      "title": "Pages are limited to 16 MiB of HTML",
      "limitationText": "Pages with more than 16 MiB of HTML are refused with a caller_input error naming the input field. The call is not charged, and the page is not retried through another fetch or rendering route.",
      "category": "coverage",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "A page that refuses or fails the request is not read",
      "limitationText": "When the site answers HTTP 401, 403, 407 or 429, shows an anti-bot challenge page instead of the content, or disallows the page in robots.txt, or its robots.txt cannot be fetched (a network or server error), the call fails with an error and is not billed. Strale does not try another route around the block. Any other error status, a timeout or a network error also fails the call unbilled, because the page was not read.",
      "category": "availability",
      "severity": "info",
      "workaround": "Retry after a server error, a timeout or a temporary network error. When robots.txt could not be fetched, wait at least 5 minutes before trying again; any other block gets the same answer while the site keeps refusing."
    }
  ],
};

export const GLEIF_L2_CHILDREN_LOOKUP_0169: Publication0169 = {
  slug: "gleif-l2-children-lookup",
  limitations: [
    {
      "title": "Coverage is limited to entities that have an LEI",
      "limitationText": "Only subsidiaries with registered LEIs appear in GLEIF’s child-company records. A subsidiary without an LEI is absent even when its parent relationship is recorded elsewhere; check national company registries for businesses outside LEI coverage.",
      "category": "coverage",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Direct and ultimate child lists differ",
      "limitationText": "The default `level` value direct returns immediate children only; ultimate returns entities reporting this LEI as their ultimate parent. Ultimate-child lists can be large, so use `limit` to bound the response.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Only the first page of children is returned",
      "limitationText": "`total_children` gives the full count, but only the first page is returned. If the count exceeds the returned list length, `paginated` is true; subsequent pages cannot be retrieved through this tool.",
      "category": "coverage",
      "severity": "warning",
      "workaround": null
    }
  ],
};

export const GLEIF_L2_UBO_LOOKUP_0169: Publication0169 = {
  slug: "gleif-l2-ubo-lookup",
  limitations: [
    {
      "title": "Coverage is limited to entities that have an LEI",
      "limitationText": "GLEIF relationship data covers only entities with LEIs, approximately 2.6 million mainly large or regulated entities worldwide. Small and medium-sized businesses without LEIs return no relationship data.",
      "category": "coverage",
      "severity": "info",
      "workaround": "For UK ownership records, use beneficial-ownership-lookup; for other countries, check the national beneficial-ownership register."
    },
    {
      "title": "Reporting exceptions are common",
      "limitationText": "Many entities report a structured \"reporting exception\" instead of naming a parent (NATURAL_PERSONS, NON_CONSOLIDATING, NO_KNOWN_PERSON, LEGAL_OBSTACLES, DISCLOSURE_DETRIMENTAL, BINDING_LEGAL_COMMITMENTS). The exception is structured data and is surfaced verbatim in direct_parent_exception / ultimate_parent_exception, but it does not name an ultimate beneficiary.",
      "category": "coverage",
      "severity": "warning",
      "workaround": null
    },
    {
      "title": "Parent relationships are self-reported",
      "limitationText": "Entities report parent relationships during annual LEI renewal, so restructurings between renewals can be missing. Check the source LEI record’s update date when assessing freshness.",
      "category": "freshness",
      "severity": "info",
      "workaround": null
    }
  ],
};

export const INSOLVENCY_CHECK_0169: Publication0169 = {
  slug: "insolvency-check",
  limitations: [
    {
      "title": "Currently UK only",
      "limitationText": "Insolvency checks currently only available for UK companies via Companies House",
      "category": "coverage",
      "severity": "warning",
      "workaround": "Check the relevant national insolvency register directly for companies outside the UK."
    },
    {
      "title": "UK checks depend on registry access",
      "limitationText": "UK checks require access to the Companies House API and are unavailable if that connection is not configured.",
      "category": "dependency",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Unknown company numbers are reported as not found",
      "limitationText": "Companies House answers 404 on the insolvency endpoint both for a company with no insolvency history and for a number that does not exist. The check confirms the company profile first: an unknown number returns found false (no has_insolvency_proceedings field), never a clean no-insolvency answer.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    }
  ],
};

export const NO_BANKRUPTCY_CHECK_0169: Publication0169 = {
  slug: "no-bankruptcy-check",
  outputSchema: {
    "type": "object",
    "example": {
      "org_number": "923609016",
      "company_name": "EQUINOR ASA",
      "has_bankruptcy_filing": false,
      "bankruptcy_date": null,
      "is_under_dissolution": false,
      "is_under_compulsory_dissolution": false,
      "has_any_distress_signal": false,
      "registry_annotations": [],
      "data_source": "Brønnøysundregistrene Enhetsregisteret"
    },
    "properties": {
      "org_number": {
        "type": "string"
      },
      "company_name": {
        "type": [
          "string",
          "null"
        ]
      },
      "is_deleted": {
        "type": "boolean"
      },
      "deletion_date": {
        "type": [
          "string",
          "null"
        ]
      },
      "has_bankruptcy_filing": {
        "type": "boolean"
      },
      "bankruptcy_date": {
        "type": [
          "string",
          "null"
        ]
      },
      "is_under_dissolution": {
        "type": "boolean"
      },
      "is_under_compulsory_dissolution": {
        "type": "boolean"
      },
      "has_any_distress_signal": {
        "type": "boolean"
      },
      "registry_annotations": {
        "type": "array"
      },
      "data_source": {
        "type": "string"
      }
    }
  },
  outputFieldReliability: {
    "is_deleted": "guaranteed",
    "deletion_date": "common",
    "org_number": "guaranteed",
    "has_bankruptcy_filing": "guaranteed",
    "is_under_dissolution": "guaranteed",
    "is_under_compulsory_dissolution": "guaranteed",
    "has_any_distress_signal": "guaranteed",
    "registry_annotations": "guaranteed",
    "data_source": "guaranteed",
    "company_name": "common",
    "bankruptcy_date": "rare"
  },
  limitations: [
    {
      "title": "Official registry data access",
      "limitationText": "Data comes from the official registry's public API under its open-data terms (https://www.brreg.no/en/use-of-data-from-the-bronnoysund-register-centre/datasets-and-api/); results carry the registry as their source.",
      "category": "coverage",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Registry status interpretation",
      "limitationText": "Deleted-unit tombstones set is_deleted and deletion_date and count in has_any_distress_signal. Deletion alone does not imply bankruptcy; bankruptcy and dissolution flags remain separate.",
      "category": "coverage",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Only registered Norwegian entities are covered",
      "limitationText": "Only Norwegian entities registered in Enhetsregisteret are covered. Foreign entities and informal businesses without an org number cannot be looked up.",
      "category": "coverage",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Recovery is not reported separately",
      "limitationText": "`has_bankruptcy_filing` reflects current registry state, so a restored entity or one with completed liquidation may not show a bankruptcy flag. Check `registry_annotations` for historical events.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Detailed bankruptcy case records are not included",
      "limitationText": "Brønnøysundregistrene's free open-data API exposes only the structured booleans and bankruptcy_date. Full case-by-case detail (handling court, appointed trustee, creditor schedule) is held in Konkursregisteret and Norsk Lysingsblad and is not free machine-readable.",
      "category": "coverage",
      "severity": "warning",
      "workaround": null
    }
  ],
};

export const RISK_NARRATIVE_GENERATE_0169: Publication0169 = {
  slug: "risk-narrative-generate",
  limitations: [
    {
      "title": "Some registry findings use fixed assessment rules",
      "limitationText": "Recognised non-active company statuses and Norwegian distress signals use fixed rules with source-cited manual-review findings; these do not establish that a company is active. Other statuses use AI synthesis where available, or a rule-based fallback.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Narratives can oversimplify complex risks",
      "limitationText": "Risk narratives are generated by AI and may oversimplify complex scenarios. The narrative should be reviewed by a qualified professional for high-stakes decisions.",
      "category": "accuracy",
      "severity": "warning",
      "workaround": null
    },
    {
      "title": "Wording rules are enforced but not guaranteed",
      "limitationText": "Generated wording can fail to follow the requested rules, including avoiding claims that a payment is safe. Check the wording before using a narrative in a decision.",
      "category": "accuracy",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Context-dependent output quality",
      "limitationText": "Narrative quality depends on the completeness of input check_results. Missing or incomplete check data will produce less useful narratives.",
      "category": "coverage",
      "severity": "info",
      "workaround": null
    }
  ],
};

export const UK_DISQUALIFIED_DIRECTOR_CHECK_0169: Publication0169 = {
  slug: "uk-disqualified-director-check",
  limitations: [
    {
      "title": "Search returns candidates without selecting a match",
      "limitationText": "Names are not unique, so search returns candidates with names, dates of birth and address snippets rather than selecting a person. Confirm the date of birth or address, then request full details using the chosen `officer_id`.",
      "category": "accuracy",
      "severity": "warning",
      "workaround": "Always confirm date_of_birth or address before treating a search candidate as a confirmed match"
    },
    {
      "title": "Only the UK public disqualification register is covered",
      "limitationText": "Covers formal director disqualifications recorded by UK Companies House / the Insolvency Service. Disqualifications or equivalent sanctions under other jurisdictions' regimes are out of scope.",
      "category": "coverage",
      "severity": "info",
      "workaround": null
    },
    {
      "title": "Checks depend on Companies House access",
      "limitationText": "The tool returns an error if the Companies House connection is not configured.",
      "category": "coverage",
      "severity": "info",
      "workaround": null
    }
  ],
};

/** In run order. */
export const PUBLICATIONS_0169: readonly Publication0169[] = [
  ADVERSE_MEDIA_CHECK_0169,
  BENEFICIAL_OWNERSHIP_LOOKUP_0169,
  BREACH_EXPOSURE_CHECK_0169,
  EU_REGULATION_SEARCH_0169,
  FR_BODACC_LOOKUP_0169,
  FRENCH_INSOLVENCY_CHECK_0169,
  GDPR_WEBSITE_CHECK_0169,
  GLEIF_L2_CHILDREN_LOOKUP_0169,
  GLEIF_L2_UBO_LOOKUP_0169,
  INSOLVENCY_CHECK_0169,
  NO_BANKRUPTCY_CHECK_0169,
  RISK_NARRATIVE_GENERATE_0169,
  UK_DISQUALIFIED_DIRECTOR_CHECK_0169,
];

export async function runMigration0169_publishComplianceTexts(tx: MigrationExecutor): Promise<BlockResult> {
  // The constants above are this block's data: declaring this file puts its
  // whole text under the ledger hash, so editing them is a hash mismatch.
  // migration-data: apps/api/src/startup-migrations/blocks/0169-publish-compliance-texts.ts
  const startedAt = Date.now();
  let total = 0;
  const parts: string[] = [];
  for (const p of PUBLICATIONS_0169) {
    // Static SQL, so the ledger reads the columns this block writes. A
    // column the slug does not publish is bound as null: its assignment keeps
    // the stored value and its guard is false, so only the listed columns can
    // change, and a slug that publishes neither matches no row.
    const schema = p.outputSchema ? JSON.stringify(p.outputSchema) : null;
    const reliability = p.outputFieldReliability ? JSON.stringify(p.outputFieldReliability) : null;
    const capabilityUpdate = sql`UPDATE capabilities
         SET output_schema = COALESCE(${schema}::jsonb, output_schema),
             output_field_reliability = COALESCE(${reliability}::jsonb, output_field_reliability)
       WHERE slug = ${p.slug}
         AND ((${schema}::jsonb IS NOT NULL AND output_schema IS DISTINCT FROM ${schema}::jsonb)
              OR (${reliability}::jsonb IS NOT NULL AND output_field_reliability IS DISTINCT FROM ${reliability}::jsonb))
      RETURNING 1`;
    const keep = sql.join(
      p.limitations.map(
        (l) => sql`(${l.title}::text, ${l.limitationText}::text, ${l.category}::text, ${l.severity}::text, ${l.workaround}::text)`,
      ),
      sql`, `,
    );
    const wanted = sql.join(
      p.limitations.map(
        (l, i) =>
          sql`(${i}::int, ${l.title}::text, ${l.limitationText}::text, ${l.category}::text, ${l.severity}::text, ${l.workaround}::text)`,
      ),
      sql`, `,
    );
    // Active rows that are not one of the manifest's, compared on every
    // field the sync compares.
    const deleteRemoved = sql`DELETE FROM capability_limitations cl
       WHERE cl.capability_slug = ${p.slug}
         AND cl.active = true
         AND EXISTS (SELECT 1 FROM capabilities c WHERE c.slug = ${p.slug})
         AND NOT EXISTS (
           SELECT 1 FROM (VALUES ${keep}) AS k(title, limitation_text, category, severity, workaround)
            WHERE k.title IS NOT DISTINCT FROM cl.title
              AND k.limitation_text = cl.limitation_text
              AND k.category = cl.category
              AND k.severity = cl.severity
              AND k.workaround IS NOT DISTINCT FROM cl.workaround
         )
      RETURNING 1`;
    const insertMissing = sql`INSERT INTO capability_limitations (capability_slug, title, limitation_text, category, severity, workaround, sort_order)
      SELECT ${p.slug}, w.title, w.limitation_text, w.category, w.severity, w.workaround, w.sort_order
        FROM (VALUES ${wanted}) AS w(sort_order, title, limitation_text, category, severity, workaround)
       WHERE EXISTS (SELECT 1 FROM capabilities c WHERE c.slug = ${p.slug})
         AND NOT EXISTS (
           SELECT 1 FROM capability_limitations cl
            WHERE cl.capability_slug = ${p.slug}
              AND cl.active = true
              AND cl.title IS NOT DISTINCT FROM w.title
              AND cl.limitation_text = w.limitation_text
              AND cl.category = w.category
              AND cl.severity = w.severity
              AND cl.workaround IS NOT DISTINCT FROM w.workaround
         )
      RETURNING 1`;
    const reorderKept = sql`UPDATE capability_limitations cl SET sort_order = w.sort_order
        FROM (VALUES ${wanted}) AS w(sort_order, title, limitation_text, category, severity, workaround)
       WHERE cl.capability_slug = ${p.slug}
         AND cl.active = true
         AND cl.title IS NOT DISTINCT FROM w.title
         AND cl.limitation_text = w.limitation_text
         AND cl.category = w.category
         AND cl.severity = w.severity
         AND cl.workaround IS NOT DISTINCT FROM w.workaround
         AND cl.sort_order IS DISTINCT FROM w.sort_order
      RETURNING 1`;
    // One statement, so the slug's columns and limitations commit together.
    // Every CTE reads the tables as they were before the statement: the rows
    // the delete removes are exactly the active rows not in the manifest, and
    // the reorder touches only rows that are, so no row is written twice.
    const rows = (await tx.execute(sql`
      WITH capability_updated AS (${capabilityUpdate}),
           deleted AS (${deleteRemoved}),
           inserted AS (${insertMissing}),
           reordered AS (${reorderKept})
      SELECT (SELECT count(*) FROM capability_updated)::int AS capability_updated,
             (SELECT count(*) FROM deleted)::int AS deleted,
             (SELECT count(*) FROM inserted)::int AS inserted,
             (SELECT count(*) FROM reordered)::int AS reordered
    `)) as unknown as Array<{ capability_updated: number; deleted: number; inserted: number; reordered: number }>;
    const r = rows[0];
    const counts = [r?.capability_updated, r?.deleted, r?.inserted, r?.reordered].map((v) => Number(v ?? 0));
    const n = counts.reduce((a, b) => a + b, 0);
    total += n;
    if (n) parts.push(`${p.slug} (columns ${counts[0]}, limitations -${counts[1]}/+${counts[2]}/~${counts[3]})`);
  }
  return {
    block: "0169_publishComplianceTexts",
    outcome: total === 0 ? "no change (compliance tool texts already published)" : `manifest text published: ${parts.join("; ")}`,
    rows_affected: total,
    duration_ms: Date.now() - startedAt,
  };
}
