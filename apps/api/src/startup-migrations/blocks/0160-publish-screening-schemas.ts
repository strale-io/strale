import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0160 — publish the sanctions-check and pep-check input and output
 * schemas, and output field reliability, that PR #1140 (audit batch 0.2, 2026-12-20) put in the manifests.
 *
 * #1140 changed how both tools screen a name: sanctions-check takes
 * entity_type "both" and, without it, screens a name both ways unless it ends
 * in a written legal form; both tools refuse a date of birth in any format
 * but YYYY-MM-DD; pep-check's country input is echoed but does not restrict
 * the provider search; and the output gains screened_as, matched_as,
 * country_filter_applied and matches_truncated. The executors already do
 * this. The catalogue did not say so: both slugs are compliance-category, so
 * the boot-time manifest text sync only reports their drift (`isReportOnly`,
 * manifest-publication-policy.ts) and never writes it. On 2026-12-20, after
 * #1140 deployed, GET /v1/capabilities/sanctions-check still offered
 * entity_type person or company only, and both tools still called country a
 * filter. This block publishes the manifests' schemas.
 *
 * Approval: Petter, in session 2026-12-20 (session_01CR5YPsyHpCgqVKcS7bGmQt),
 * "Yes to all" on the audit action plan that includes batch 0.2. The text
 * describes what the shipped code does; it narrows the country claim of both
 * tools (neither provider search takes a country)
 * (DEC-20260822-A part 2) and makes no new regulator-facing claim.
 *
 * What is published, and why only this: input_schema, output_schema and
 * output_field_reliability of the two slugs. #1140 declared its new output
 * fields guaranteed in output_field_reliability; publishing the schema
 * without them would make checkReadiness (capability-readiness.ts) report
 * both slugs not ready ("Missing output_field_reliability for fields") and
 * leave the piggyback monitor and receipt snapshots on the old map. The
 * other text columns the sync owns (name, description, category,
 * data_source) already equal the manifests (compared with
 * GET /v1/capabilities/<slug> on 2026-12-20). Limitations are not touched:
 * the one pep-check row #1140 changed is block 0159's, and sanctions-check's
 * limitations did not change in #1140.
 *
 * As in block 0155, the schemas are frozen here as constants rather than read
 * from manifests/*.yaml at boot, so the block publishes exactly the approved
 * text; the test proves they equal what the sync's own `textPayload` derives
 * from each manifest. Both manifests carry an output example, so the whole
 * output_schema is replaced (no stored example to keep). The block declares
 * its own file as migration data, so the ledger hash covers the constants.
 *
 * Block 0149 wrote only the example.lists_queried subtree of these two
 * output schemas, once and guarded on its old value; the manifests already
 * carry 0149's lists, so this block keeps that change and cannot fight it.
 *
 * Per slug, one UPDATE of capabilities setting input_schema, output_schema
 * and output_field_reliability, guarded by IS DISTINCT FROM on any of them.
 * Block 0090 (every boot) writes output_field_reliability only for the
 * CAPABILITY_OUTPUT_CONTRACTS slugs, which these two are not. No updated_at is
 * written (a copy-only change must not move it; blocks 0123, 0143, 0155).
 * Run policy "once": a re-run must not undo a later edit. Rows touched: at
 * most two; no bulk operation (DEC-20260504-B). Only strings are bound; no
 * Date reaches a sql template (DEC-20260504-A).
 */

export interface Publication0160 {
  slug: string;
  /** The manifest's input_schema, exactly. */
  inputSchema: Record<string, unknown>;
  /** The manifest's output_schema, exactly. */
  outputSchema: Record<string, unknown>;
  /** The manifest's output_field_reliability, exactly. */
  outputFieldReliability: Record<string, string>;
}

export const SANCTIONS_CHECK_0160: Publication0160 = {
  slug: "sanctions-check",
  inputSchema: {
    "type": "object",
    "required": [
      "name"
    ],
    "properties": {
      "name": {
        "type": "string",
        "description": "Person or company name to check"
      },
      "country": {
        "type": "string",
        "description": "ISO country code (optional). Echoed in country_filter; the provider search is not restricted by it."
      },
      "entity_type": {
        "type": "string",
        "enum": [
          "person",
          "company",
          "both"
        ],
        "description": "Screen the name as a person or a company only, or both (optional). Without it, a name that ends in a written legal form such as Ltd, Inc or GmbH is screened as a company and any other name is screened both ways. A short form that can also be a surname, such as AB, SA or ASA, counts only after at least two other words, and a name written all in capitals is always screened both ways."
      },
      "birth_date": {
        "type": "string",
        "format": "date",
        "description": "ISO date of birth (YYYY-MM-DD) for person disambiguation, reduces false positives on common names (optional). Any other format is refused."
      }
    }
  },
  outputSchema: {
    "type": "object",
    "example": {
      "query": "Vladimir Putin",
      "schema": "Both",
      "screened_as": [
        "person",
        "company"
      ],
      "country_filter": null,
      "country_filter_applied": false,
      "birth_date_filter": "1952-10-07",
      "is_sanctioned": true,
      "match_count": 14,
      "total_results": 14,
      "matches_truncated": true,
      "matches": [
        {
          "name": "Vladimir Vladimirovich Putin",
          "entity_id": "us_ofac_sdn",
          "matched_as": "person",
          "datasets": [
            "us_ofac_sdn"
          ],
          "countries": [
            "ru"
          ],
          "sanction_details": [
            "Executive Order 14024"
          ],
          "last_updated_at": null
        }
      ],
      "lists_queried": {
        "collection": "dilisense/consolidated-sanctions",
        "source_count": 120,
        "major_lists": [
          "OFAC — Specially Designated Nationals (SDN)",
          "European Commission — Consolidated List of Financial Sanctions",
          "UN Security Council — Consolidated List",
          "UK Government — Sanctions List",
          "SECO — Switzerland Sanctions",
          "BIS — Entity List",
          "(plus ~114 more)"
        ],
        "freshness_note": "Dilisense consolidates 120 sanctions and restrictive-measure lists into one index, and states that it is updated every 60 minutes. Per-list timestamps are not exposed by the screening API.",
        "source_catalog_url": "https://dilisense.com/en/sources/sanction-sources",
        "version": null,
        "last_updated_at": null
      },
      "source": "dilisense",
      "queried_at": "2026-04-27T13:00:00.000Z"
    },
    "properties": {
      "query": {
        "type": "string"
      },
      "schema": {
        "type": "string",
        "enum": [
          "Person",
          "Company",
          "Both"
        ]
      },
      "screened_as": {
        "type": "array",
        "items": {
          "type": "string",
          "enum": [
            "person",
            "company"
          ]
        }
      },
      "country_filter": {
        "type": [
          "string",
          "null"
        ]
      },
      "country_filter_applied": {
        "type": "boolean"
      },
      "birth_date_filter": {
        "type": [
          "string",
          "null"
        ]
      },
      "is_sanctioned": {
        "type": "boolean"
      },
      "match_count": {
        "type": "integer"
      },
      "total_results": {
        "type": "integer"
      },
      "matches_truncated": {
        "type": "boolean"
      },
      "matches": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "name": {
              "type": "string"
            },
            "entity_id": {
              "type": "string"
            },
            "matched_as": {
              "type": "string",
              "enum": [
                "person",
                "company"
              ]
            },
            "datasets": {
              "type": "array"
            },
            "countries": {
              "type": "array"
            },
            "sanction_details": {
              "type": "array"
            },
            "last_updated_at": {
              "type": [
                "string",
                "null"
              ]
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
            "type": "integer"
          },
          "major_lists": {
            "type": "array"
          },
          "freshness_note": {
            "type": "string"
          },
          "source_catalog_url": {
            "type": "string"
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
      "source": {
        "type": "string",
        "enum": [
          "dilisense"
        ]
      },
      "queried_at": {
        "type": "string"
      }
    }
  },
  outputFieldReliability: {
    "query": "guaranteed",
    "schema": "guaranteed",
    "screened_as": "guaranteed",
    "country_filter_applied": "guaranteed",
    "matches_truncated": "guaranteed",
    "is_sanctioned": "guaranteed",
    "match_count": "guaranteed",
    "total_results": "guaranteed",
    "matches": "guaranteed",
    "lists_queried": "guaranteed",
    "source": "guaranteed",
    "queried_at": "guaranteed",
    "country_filter": "common",
    "birth_date_filter": "common"
  },
};

export const PEP_CHECK_0160: Publication0160 = {
  slug: "pep-check",
  inputSchema: {
    "type": "object",
    "required": [
      "name"
    ],
    "properties": {
      "name": {
        "type": "string",
        "description": "Full name of person to screen"
      },
      "date_of_birth": {
        "type": "string",
        "format": "date",
        "description": "ISO date of birth (YYYY-MM-DD) for disambiguation, reduces false positives on common names (optional). Any other format is refused."
      },
      "birth_date": {
        "type": "string",
        "format": "date",
        "description": "Alias for date_of_birth (optional)"
      },
      "country": {
        "type": "string",
        "description": "ISO country code (optional). Echoed in country_filter; the provider search is not restricted by it."
      }
    }
  },
  outputSchema: {
    "type": "object",
    "example": {
      "query": "Angela Merkel",
      "country_filter": "DE",
      "country_filter_applied": false,
      "birth_date_filter": "1954-07-17",
      "is_pep": true,
      "match_count": 1,
      "total_results": 1,
      "matches_truncated": false,
      "matches": [
        {
          "name": "Angela Dorothea Merkel",
          "entity_id": "dilisense_pep",
          "classification": "head_of_state",
          "positions": [
            "Chancellor of Germany",
            "Member of the Bundestag"
          ],
          "countries": [
            "DE"
          ],
          "datasets": [
            "dilisense_pep"
          ],
          "last_updated_at": null
        }
      ],
      "lists_queried": {
        "collection": "dilisense/consolidated-pep",
        "source_count": 230,
        "major_lists": [
          "EU C/2023/724 — public functions defining PEPs in each Member State",
          "Politicians",
          "Relatives and close associates (RCAs)",
          "Example given by the publisher for Germany: Federal President, Bundestag, Bundesrat, Bundesbank, and state-owned enterprises (Deutsche Bahn, Bundesdruckerei, BwConsulting)",
          "(plus the other categories in the publisher's catalogue)"
        ],
        "freshness_note": "Dilisense states PEP coverage of 230+ geopolitical territories in 12 categories, updated once a day by default and more often for highly important PEPs, and describes EU PEPs by the C/2023/724 public-function lists. Per-list timestamps are not exposed by the screening API.",
        "source_catalog_url": "https://dilisense.com/en/sources/politically-exposed-persons-list",
        "version": null,
        "last_updated_at": null
      },
      "source": "dilisense",
      "screened_at": "2026-04-27T13:00:00.000Z"
    },
    "properties": {
      "query": {
        "type": "string"
      },
      "country_filter": {
        "type": [
          "string",
          "null"
        ]
      },
      "country_filter_applied": {
        "type": "boolean"
      },
      "birth_date_filter": {
        "type": [
          "string",
          "null"
        ]
      },
      "is_pep": {
        "type": "boolean"
      },
      "match_count": {
        "type": "integer"
      },
      "total_results": {
        "type": "integer"
      },
      "matches_truncated": {
        "type": "boolean"
      },
      "matches": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "name": {
              "type": "string"
            },
            "entity_id": {
              "type": "string"
            },
            "classification": {
              "type": [
                "string",
                "null"
              ],
              "description": "Dilisense pep_type passthrough (EU C/2023/724 function type when present)"
            },
            "positions": {
              "type": "array"
            },
            "countries": {
              "type": "array"
            },
            "datasets": {
              "type": "array"
            },
            "last_updated_at": {
              "type": [
                "string",
                "null"
              ]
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
            "type": "integer"
          },
          "major_lists": {
            "type": "array"
          },
          "freshness_note": {
            "type": "string"
          },
          "source_catalog_url": {
            "type": "string"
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
      "source": {
        "type": "string",
        "enum": [
          "dilisense"
        ]
      },
      "screened_at": {
        "type": "string"
      }
    }
  },
  outputFieldReliability: {
    "query": "guaranteed",
    "is_pep": "guaranteed",
    "match_count": "guaranteed",
    "total_results": "guaranteed",
    "matches_truncated": "guaranteed",
    "country_filter_applied": "guaranteed",
    "matches": "guaranteed",
    "lists_queried": "guaranteed",
    "source": "guaranteed",
    "screened_at": "guaranteed",
    "country_filter": "common",
    "birth_date_filter": "common"
  },
};

export const PUBLICATIONS_0160: readonly Publication0160[] = [SANCTIONS_CHECK_0160, PEP_CHECK_0160];

export async function runMigration0160_publishScreeningSchemas(tx: MigrationExecutor): Promise<BlockResult> {
  // The constants above are this block's data: declaring this file puts its
  // whole text under the ledger hash, so editing them is a hash mismatch.
  // migration-data: apps/api/src/startup-migrations/blocks/0160-publish-screening-schemas.ts
  const startedAt = Date.now();
  let total = 0;
  const parts: string[] = [];
  for (const p of PUBLICATIONS_0160) {
    const input = JSON.stringify(p.inputSchema);
    const output = JSON.stringify(p.outputSchema);
    const reliability = JSON.stringify(p.outputFieldReliability);
    const rows = (await tx.execute(sql`
      UPDATE capabilities
         SET input_schema = ${input}::jsonb,
             output_schema = ${output}::jsonb,
             output_field_reliability = ${reliability}::jsonb
       WHERE slug = ${p.slug}
         AND (input_schema IS DISTINCT FROM ${input}::jsonb
              OR output_schema IS DISTINCT FROM ${output}::jsonb
              OR output_field_reliability IS DISTINCT FROM ${reliability}::jsonb)
      RETURNING slug
    `)) as unknown as Array<{ slug: string }>;
    const n = Array.isArray(rows) ? rows.length : 0;
    total += n;
    parts.push(`${p.slug} ${n}`);
  }
  return {
    block: "0160_publishScreeningSchemas",
    outcome: total ? `published screening schemas (${parts.join(", ")})` : "no change (schemas already published)",
    rows_affected: total,
    duration_ms: Date.now() - startedAt,
  };
}
