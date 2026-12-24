import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0204 — what no-bankruptcy-check says about a company name (2026-12-24).
 * The manifest holds the same values, but the manifest text sync leaves
 * compliance tools alone, so they reach production only through a block.
 *
 *  - input_schema: a company name must be the registered name.
 *  - output_schema and output_field_reliability: the two fields that an answer
 *    found by name now has.
 *  - one new limitation with the same rule, after the present ones.
 *
 * The input schema only when it is still the one read from the public catalogue
 * on 2026-12-24; a field or a limitation only when it is absent. The outcome
 * names every value as changed, already so, or left alone. No price.
 *
 * Once only (startup_migration_ledger key and run policy "once"). One row in
 * capabilities and one in capability_limitations, so not a bulk operation
 * (DEC-20260504-B). Only strings and integers are bound (DEC-20260504-A).
 */
export const SLUG_0204 = "no-bankruptcy-check";

const ORG_NUMBER = {
  "type": "string",
  "description": "9-digit Norwegian organization number (with or without spaces). Canonical input.",
};

export const INPUT_SCHEMA_0204 = {
  from: {
    "type": "object",
    "required": [],
    "properties": {
      "org_number": ORG_NUMBER,
      "company_name": {
        "type": "string",
        "description": "Optional fallback input — Norwegian company name to search Brønnøysundregistrene if no org number is known.",
      },
    },
  },
  to: {
    "type": "object",
    "required": [],
    "properties": {
      "org_number": ORG_NUMBER,
      "company_name": {
        "type": "string",
        "description": "Registered company name, for when no org number is known. Only a company with exactly this name is checked; capitals, punctuation and accents do not matter, and the legal form can be left out when one company has the name",
      },
    },
  },
};

export const OUTPUT_FIELDS_0204 = {
  "match_confidence": {
    "type": "string",
    "description": "Only when the company was found by name. Always \"exact\"",
  },
  "matched_registry_name": {
    "type": "string",
    "description": "Only when the company was found by name. The name of the company in the register's search",
  },
};

export const RELIABILITY_0204 = { "match_confidence": "rare", "matched_registry_name": "rare" };

export const LIMITATION_0204 = {
  title: "A name must be the registered name",
  text: "A company name is matched exactly. When no company has the name, or several have it, the call is refused without charge, with up to five candidates and their numbers when the register has names close to it. The same goes for a name that the register has too many entries for to list them all",
  category: "coverage",
  severity: "info",
  workaround: "Send org_number, for example the number of one of the candidates",
};

/** Block label and startup_migration_ledger key. */
const BLOCK = "0204_noBankruptcyCheckNames";
export const LEDGER_KEY_0204 = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0204_noBankruptcyCheckNames(tx: MigrationExecutor): Promise<BlockResult> {
  // The constants above are this block's data: declaring this file puts its
  // whole text under the ledger hash, so editing them is a hash mismatch.
  // migration-data: apps/api/src/startup-migrations/blocks/0204-no-bankruptcy-check-names.ts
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
  /** `write` returns the row it wrote; `current` returns a row when the new value is there. */
  const step = async (label: string, write: ReturnType<typeof sql>, current: ReturnType<typeof sql>) => {
    if (rowsOf(await tx.execute(write)).length > 0) changed.push(label);
    else (rowsOf(await tx.execute(current)).length > 0 ? already : left).push(label);
  };

  // ::text first, so no driver encodes the JSON a second time.
  const input = { from: JSON.stringify(INPUT_SCHEMA_0204.from), to: JSON.stringify(INPUT_SCHEMA_0204.to) };
  await step(
    "input_schema",
    sql`UPDATE capabilities SET input_schema = ${input.to}::text::jsonb
         WHERE slug = ${SLUG_0204} AND input_schema = ${input.from}::text::jsonb
        RETURNING slug`,
    sql`SELECT slug FROM capabilities WHERE slug = ${SLUG_0204} AND input_schema = ${input.to}::text::jsonb`,
  );

  // `new || old`, so a field that is there already keeps what it says.
  const fields = JSON.stringify(OUTPUT_FIELDS_0204);
  await step(
    "output fields",
    sql`UPDATE capabilities
           SET output_schema = jsonb_set(output_schema, '{properties}', ${fields}::text::jsonb || (output_schema -> 'properties'))
         WHERE slug = ${SLUG_0204} AND jsonb_typeof(output_schema -> 'properties') = 'object'
           AND output_schema -> 'properties' <> ${fields}::text::jsonb || (output_schema -> 'properties')
        RETURNING slug`,
    sql`SELECT slug FROM capabilities WHERE slug = ${SLUG_0204} AND output_schema -> 'properties' @> ${fields}::text::jsonb`,
  );

  const reliability = JSON.stringify(RELIABILITY_0204);
  await step(
    "reliability of the output fields",
    sql`UPDATE capabilities SET output_field_reliability = ${reliability}::text::jsonb || output_field_reliability
         WHERE slug = ${SLUG_0204} AND jsonb_typeof(output_field_reliability) = 'object'
           AND output_field_reliability <> ${reliability}::text::jsonb || output_field_reliability
        RETURNING slug`,
    sql`SELECT slug FROM capabilities WHERE slug = ${SLUG_0204} AND output_field_reliability @> ${reliability}::text::jsonb`,
  );

  const l = LIMITATION_0204;
  await step(
    "limitation on names",
    sql`INSERT INTO capability_limitations (capability_slug, title, limitation_text, category, severity, workaround, sort_order)
        SELECT c.slug, ${l.title}::text, ${l.text}::text, ${l.category}::text, ${l.severity}::text, ${l.workaround}::text,
               (SELECT COALESCE(max(o.sort_order) + 1, 0) FROM capability_limitations o WHERE o.capability_slug = c.slug AND o.active = true)
          FROM capabilities c
         WHERE c.slug = ${SLUG_0204}
           AND NOT EXISTS (
             SELECT 1 FROM capability_limitations o
              WHERE o.capability_slug = c.slug AND o.active = true AND o.title = ${l.title}::text)
        RETURNING id`,
    sql`SELECT id FROM capability_limitations
         WHERE capability_slug = ${SLUG_0204} AND active = true AND title = ${l.title} AND limitation_text = ${l.text}`,
  );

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
