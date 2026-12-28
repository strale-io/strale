import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  PEP_CHECK_0160,
  PUBLICATIONS_0160,
  SANCTIONS_CHECK_0160,
  runMigration0160_publishScreeningSchemas,
} from "../startup-migrations/blocks/0160-publish-screening-schemas.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { readTextManifests, textPayload } from "./manifest-text-sync.js";

const dialect = new PgDialect();
const flat = (s: string) => s.replace(/\s+/g, " ");

/** Records each query; answers each with `rows[i]` returned rows. */
function recordingTx(rows: number[]) {
  const queries: { sql: string; params: unknown[] }[] = [];
  let i = 0;
  const tx = {
    execute: async (q: SQL) => {
      queries.push(dialect.sqlToQuery(q));
      const n = rows[i++] ?? 0;
      return Array.from({ length: n }, () => ({ slug: "x" }));
    },
  } as unknown as MigrationExecutor;
  return { tx, queries };
}

/** What the boot sync's own textPayload derives from the manifest file. */
async function syncPayload(slug: string) {
  const source = (await readTextManifests()).find((s) => s.slug === slug);
  if (!source) throw new Error(`no manifest for ${slug}`);
  return textPayload(await source.load());
}

/**
 * On 2026-12-23 the routing of sanctions-check changed and its manifest text
 * for entity_type with it. The frozen block carries the earlier sentence;
 * everything else must still be exactly what it wrote.
 */
function asPublished(slug: string, inputSchema: unknown): unknown {
  if (slug !== "sanctions-check") return inputSchema;
  const now = "a name that ends in Ltd, Limited, Inc, GmbH or another form that cannot be a surname or initials is screened as a company, and any other name is screened both ways. That includes names ending in forms such as AB, SA, N.V., LLC, PLC or & Co, trading names (t/a, dba), and any name written all in capitals.";
  const then = "a name that ends in a written legal form such as Ltd, Inc or GmbH is screened as a company and any other name is screened both ways. A short form that can also be a surname, such as AB, SA or ASA, counts only after at least two other words, and a name written all in capitals is always screened both ways.";
  const text = JSON.stringify(inputSchema);
  expect(text.split(now)).toHaveLength(2);
  return JSON.parse(text.replace(now, then));
}

describe("block 0160: publish the sanctions-check and pep-check schemas of #1140", () => {
  for (const p of PUBLICATIONS_0160) {
    it(`${p.slug}: publishes exactly the schemas the manifest text sync would write`, async () => {
      const payload = await syncPayload(p.slug);
      expect(p.inputSchema).toEqual(asPublished(p.slug, payload.patch.inputSchema));
      expect(p.outputSchema).toEqual(payload.patch.outputSchema);
      expect(p.outputFieldReliability).toEqual(payload.patch.outputFieldReliability);
      // Both carry an example, so replacing the whole schema keeps no stored one.
      expect("example" in p.outputSchema).toBe(true);
    });
  }

  it("runs one guarded UPDATE per slug, sanctions-check first, writing only the three manifest columns", async () => {
    const { tx, queries } = recordingTx([0, 0]);
    await runMigration0160_publishScreeningSchemas(tx);
    expect(queries).toHaveLength(2);
    expect(PUBLICATIONS_0160.map((p) => p.slug)).toEqual(["sanctions-check", "pep-check"]);
    queries.forEach((q, i) => {
      const p = PUBLICATIONS_0160[i];
      const other = PUBLICATIONS_0160[1 - i];
      const text = flat(q.sql);
      expect(text).toMatch(
        /UPDATE capabilities SET input_schema = \$\d+::jsonb, output_schema = \$\d+::jsonb, output_field_reliability = \$\d+::jsonb WHERE slug = \$\d+ AND \(input_schema IS DISTINCT FROM \$\d+::jsonb OR output_schema IS DISTINCT FROM \$\d+::jsonb OR output_field_reliability IS DISTINCT FROM \$\d+::jsonb\)/,
      );
      expect(text).not.toContain("capability_limitations");
      expect(text).not.toContain("updated_at");
      expect(text).not.toContain("manifest_text_hash");
      expect(q.params).toContain(p.slug);
      expect(q.params).not.toContain(other.slug);
      expect(q.params).toContain(JSON.stringify(p.inputSchema));
      expect(q.params).toContain(JSON.stringify(p.outputSchema));
      expect(q.params).toContain(JSON.stringify(p.outputFieldReliability));
      for (const v of q.params) expect(typeof v, "bound value").toBe("string");
    });
  });

  it("reports the rows it changed, and no change on a second run", async () => {
    const first = await runMigration0160_publishScreeningSchemas(recordingTx([1, 1]).tx);
    expect(first.rows_affected).toBe(2);
    expect(first.outcome).toBe("published screening schemas (sanctions-check 1, pep-check 1)");
    const second = await runMigration0160_publishScreeningSchemas(recordingTx([0, 0]).tx);
    expect(second.rows_affected).toBe(0);
    expect(second.outcome).toMatch(/^no change/);
  });

  it("is disjoint from M050: neither slug has an entry in CAPABILITY_OUTPUT_CONTRACTS", async () => {
    const { CAPABILITY_OUTPUT_CONTRACTS } = await import("./capability-output-contracts.js");
    for (const p of PUBLICATIONS_0160) expect(CAPABILITY_OUTPUT_CONTRACTS[p.slug]).toBeUndefined();
  });

  it("keeps block 0149's lists_queried in both examples", async () => {
    const { DQ46_NEW_SANCTIONS_EXAMPLE_LISTS, DQ46_NEW_PEP_EXAMPLE_LISTS } = await import(
      "../startup-migrations/blocks/0149-publish-dilisense-source-text.js"
    );
    const example = (p: typeof SANCTIONS_CHECK_0160) => p.outputSchema.example as Record<string, unknown>;
    expect(example(SANCTIONS_CHECK_0160).lists_queried).toEqual(DQ46_NEW_SANCTIONS_EXAMPLE_LISTS);
    expect(example(PEP_CHECK_0160).lists_queried).toEqual(DQ46_NEW_PEP_EXAMPLE_LISTS);
  });

  it("is registered after block 0159 with run policy once", () => {
    expect(BLOCKS.indexOf(runMigration0160_publishScreeningSchemas)).toBeGreaterThan(
      BLOCKS.findIndex((b) => b.name.startsWith("runMigration0159_")),
    );
    expect(BLOCK_RUN_POLICY.runMigration0160_publishScreeningSchemas?.policy).toBe("once");
  });

  // Independent copy of what #1140 changed, so the published wording is
  // pinned even if the manifests and the constants move together.
  it("offers entity_type both and says what each tool does with country and dates", () => {
    const sProps = SANCTIONS_CHECK_0160.inputSchema.properties as Record<string, { enum?: string[]; description?: string }>;
    expect(sProps.entity_type.enum).toEqual(["person", "company", "both"]);
    expect(sProps.entity_type.description).toContain("any other name is screened both ways");
    expect(sProps.birth_date.description).toContain("Any other format is refused.");
    expect(sProps.country.description).toContain("the provider search is not restricted by it");
    const pProps = PEP_CHECK_0160.inputSchema.properties as Record<string, { description?: string }>;
    expect(pProps.country.description).toContain("the provider search is not restricted by it");
    expect(pProps.date_of_birth.description).toContain("Any other format is refused.");
    const sOut = SANCTIONS_CHECK_0160.outputSchema.properties as Record<string, unknown>;
    for (const k of ["screened_as", "country_filter_applied", "matches_truncated"]) expect(sOut).toHaveProperty(k);
    const pOut = PEP_CHECK_0160.outputSchema.properties as Record<string, unknown>;
    for (const k of ["country_filter_applied", "matches_truncated"]) expect(pOut).toHaveProperty(k);
  });

  it("declares a reliability for every top-level output field, so readiness stays green", () => {
    for (const p of PUBLICATIONS_0160) {
      const props = Object.keys(p.outputSchema.properties as Record<string, unknown>);
      for (const k of props) expect(p.outputFieldReliability, `${p.slug}.${k}`).toHaveProperty(k);
    }
    expect(SANCTIONS_CHECK_0160.outputFieldReliability.screened_as).toBe("guaranteed");
    expect(PEP_CHECK_0160.outputFieldReliability.matches_truncated).toBe("guaranteed");
  });
});
