import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0203 — what beneficial-ownership-lookup accepts and says (2026-12-24).
 * The manifest holds the same values, but the manifest text sync leaves
 * compliance tools alone, so they reach production only through a block.
 *
 *  - input_schema: a company number alone is enough, and the texts say when a
 *    name is answered and which country codes give owners.
 *  - the output example: the shape of an answer without a current owner, for a
 *    made-up company.
 *  - the limitation on listed companies: some of them are exempt, not all.
 *  - stored test inputs that ask by a name no company has, for this tool and for
 *    uk-companies-house-officers: they ask by number instead, as the manifests
 *    do (nothing syncs test_suites from a manifest). Their stored answer is
 *    cleared, to be captured again. Tests that expect a refusal are left.
 *
 * The output fields and their reliability are not written here: block 0090 sets
 * them from lib/capability-output-contracts.ts at every start.
 *
 * Only a value that is still the old one: for the texts, the one read from the
 * public catalogue on 2026-12-24; for the tests, the one the seed and the old
 * manifest had. The outcome names every value as changed, already so, or left
 * alone. No price.
 *
 * Once only (startup_migration_ledger key and run policy "once"): a value set
 * back on purpose stays. A handful of rows, so not a bulk operation (DEC-20260504-B).
 * Only strings and integers are bound (DEC-20260504-A).
 */
export const SLUG_0203 = "beneficial-ownership-lookup";

export const INPUT_SCHEMA_0203 = {
  from: {
    "type": "object",
    "required": [
      "company_name"
    ],
    "properties": {
      "company_name": {
        "type": "string",
        "description": "Company name"
      },
      "jurisdiction": {
        "type": "string",
        "description": "Country code (ISO 2-letter) for narrowing results (optional)"
      },
      "company_number": {
        "type": "string",
        "description": "Company registration number if known (optional)"
      }
    }
  },
  to: {
    "type": "object",
    "anyOf": [
      {
        "required": [
          "company_number"
        ]
      },
      {
        "required": [
          "company_name"
        ]
      }
    ],
    "properties": {
      "company_name": {
        "type": "string",
        "description": "Registered company name. Answered only when exactly one of the companies the register's search returns has this name; otherwise the refusal names close companies and their numbers"
      },
      "jurisdiction": {
        "type": "string",
        "description": "Country code (ISO 2-letter, optional). Only gb or uk returns owners; any other code returns a coverage notice"
      },
      "company_number": {
        "type": "string",
        "description": "UK Companies House number (8 characters, including any letter prefix). When sent, it decides which company is looked up"
      }
    }
  },
};

export const EXAMPLE_0203 = {
  from: {
    "data_source": "UK Companies House PSC Register",
    "company_name": "TESCO PLC",
    "has_psc_data": true,
    "jurisdiction": "gb",
    "company_number": "00445790",
    "company_status": "active",
    "beneficial_owners": [],
    "total_beneficial_owners": 0
  },
  to: {
    "company_name": "EXAMPLE TRADING LIMITED",
    "company_number": "00000000",
    "jurisdiction": "gb",
    "company_status": "active",
    "beneficial_owners": [],
    "total_beneficial_owners": 0,
    "owners_list_complete": true,
    "owners_reported_missing": true,
    "has_psc_data": false,
    "no_owners_reason": "statement_filed",
    "register_exemptions": [],
    "register_statements": [
      {
        "type": "psc-exists-but-not-identified",
        "description": "The company knows or has reasonable cause to believe that there is a registrable person in relation to the company but it has not identified the registrable person",
        "notified_on": "2020-01-31"
      }
    ],
    "note": "The register shows no current person with significant control for EXAMPLE TRADING LIMITED. Statement filed for the company: \"The company knows or has reasonable cause to believe that there is a registrable person in relation to the company but it has not identified the registrable person\". This does not show that nobody owns or controls the company.",
    "data_source": "UK Companies House PSC Register"
  },
};

export const LIMITATION_0203 = {
  from: {
    title: "Companies listed on regulated markets are exempt from PSC filing",
    text: "Companies listed on regulated markets (for example the London Stock Exchange) are exempt from PSC filing requirements, so they return no beneficial owners here.",
  },
  to: {
    title: "Some listed companies are exempt from PSC filing",
    text: "Some companies with shares traded on a stock market are exempt from PSC filing requirements, so they can have no beneficial owners here. When no owner is listed, the answer gives the exemption or statement the register holds, if it holds one.",
  },
};

/** By number, because "Tesco" and "Google" alone are not the registered name of the company meant. */
export const TEST_INPUTS_0203 = [
  { slug: SLUG_0203, from: { company_name: "Tesco" }, to: { company_number: "00445790" } },
  { slug: "uk-companies-house-officers", from: { company_name: "Google" }, to: { company_number: "00445790" } },
];

/** Block label and startup_migration_ledger key. */
const BLOCK = "0203_ukOwnersLookupTexts";
export const LEDGER_KEY_0203 = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0203_ukOwnersLookupTexts(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);

  const prior = rowsOf(
    await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${BLOCK}`),
  );
  if (prior.length > 0) {
    return {
      block: BLOCK,
      outcome: "no change (already applied once; a value that was changed since is not put back)",
      rows_affected: 0,
      duration_ms: Date.now() - startedAt,
    };
  }

  const changed: string[] = [];
  const already: string[] = [];
  const left: string[] = [];
  /** `update` returns the row it wrote; `current` returns a row when the new value is there. */
  const write = async (label: string, update: ReturnType<typeof sql>, current: ReturnType<typeof sql>) => {
    if (rowsOf(await tx.execute(update)).length > 0) changed.push(label);
    else (rowsOf(await tx.execute(current)).length > 0 ? already : left).push(label);
  };

  // ::text first, so no driver encodes the JSON a second time.
  const input = { from: JSON.stringify(INPUT_SCHEMA_0203.from), to: JSON.stringify(INPUT_SCHEMA_0203.to) };
  await write(
    "input_schema",
    sql`UPDATE capabilities SET input_schema = ${input.to}::text::jsonb
         WHERE slug = ${SLUG_0203} AND input_schema = ${input.from}::text::jsonb
        RETURNING slug`,
    sql`SELECT slug FROM capabilities WHERE slug = ${SLUG_0203} AND input_schema = ${input.to}::text::jsonb`,
  );

  const example = { from: JSON.stringify(EXAMPLE_0203.from), to: JSON.stringify(EXAMPLE_0203.to) };
  await write(
    "output example",
    sql`UPDATE capabilities SET output_schema = jsonb_set(output_schema, '{example}', ${example.to}::text::jsonb)
         WHERE slug = ${SLUG_0203} AND output_schema -> 'example' = ${example.from}::text::jsonb
        RETURNING slug`,
    sql`SELECT slug FROM capabilities WHERE slug = ${SLUG_0203} AND output_schema -> 'example' = ${example.to}::text::jsonb`,
  );

  const { from, to } = LIMITATION_0203;
  await write(
    "limitation on listed companies",
    sql`UPDATE capability_limitations SET title = ${to.title}, limitation_text = ${to.text}
         WHERE capability_slug = ${SLUG_0203} AND active = true
           AND title = ${from.title} AND limitation_text = ${from.text}
        RETURNING id`,
    sql`SELECT id FROM capability_limitations
         WHERE capability_slug = ${SLUG_0203} AND active = true AND title = ${to.title} AND limitation_text = ${to.text}`,
  );

  for (const test of TEST_INPUTS_0203) {
    const stored = { from: JSON.stringify(test.from), to: JSON.stringify(test.to) };
    await write(
      `test input of ${test.slug}`,
      sql`UPDATE test_suites
             SET input = ${stored.to}::text::jsonb, baseline_output = NULL, baseline_captured_at = NULL, updated_at = now()
           WHERE capability_slug = ${test.slug} AND input = ${stored.from}::text::jsonb
             AND test_type NOT IN ('negative', 'edge_case', 'known_bad', 'piggyback')
          RETURNING id`,
      sql`SELECT id FROM test_suites WHERE capability_slug = ${test.slug} AND input = ${stored.to}::text::jsonb`,
    );
  }

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${changed.length}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return {
    block: BLOCK,
    outcome:
      `changed: ${changed.join(", ") || "nothing"}` +
      (already.length ? `; already so: ${already.join(", ")}` : "") +
      (left.length ? `; left alone (absent, or not as expected): ${left.join(", ")}` : ""),
    rows_affected: changed.length,
    duration_ms: Date.now() - startedAt,
  };
}
