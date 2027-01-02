import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  ADVERSE_MEDIA_CHECK_0169,
  BENEFICIAL_OWNERSHIP_LOOKUP_0169,
  FR_BODACC_LOOKUP_0169,
  INSOLVENCY_CHECK_0169,
  NO_BANKRUPTCY_CHECK_0169,
  PUBLICATIONS_0169,
  runMigration0169_publishComplianceTexts,
} from "../startup-migrations/blocks/0169-publish-compliance-texts.js";
import { EXAMPLE_OUTPUTS_0215 } from "../startup-migrations/data/example-outputs-0215.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { isReportOnly, readTextManifests, textPayload } from "./manifest-text-sync.js";

const dialect = new PgDialect();
const flat = (s: string) => s.replace(/\s+/g, " ");

type Counts = { capability_updated: number; deleted: number; inserted: number; reordered: number };
const none: Counts = { capability_updated: 0, deleted: 0, inserted: 0, reordered: 0 };
function recordingTx(results: Counts[] = []) {
  const queries: { sql: string; params: unknown[] }[] = [];
  let i = 0;
  const tx = {
    execute: async (q: SQL) => {
      queries.push(dialect.sqlToQuery(q));
      return [results[i++] ?? none];
    },
  } as unknown as MigrationExecutor;
  return { tx, queries };
}

async function manifestOf(slug: string) {
  const source = (await readTextManifests()).find((s) => s.slug === slug);
  if (!source) throw new Error(`no manifest for ${slug}`);
  return source.load();
}

/**
 * Fields added to the manifest after block 0169 froze its copy. They are not
 * published by it; everything else must still be exactly what the block wrote.
 */
function withoutLaterFields(slug: string, value: unknown): unknown {
  if (slug !== "adverse-media-check") return value;
  const later = new Set(["screened_as", "hit_counts_may_include_duplicates", "matched_as"]); // 2026-12-23
  return JSON.parse(JSON.stringify(value, (k, v) => (later.has(k) ? undefined : v)));
}

/** Block 0215 replaced this example (2026-12-31), so the manifest no longer has the one block 0169 wrote. */
function withoutReplacedExample(slug: string, schema: Record<string, unknown>): Record<string, unknown> {
  if (slug !== "adverse-media-check") return schema;
  expect(EXAMPLE_OUTPUTS_0215[slug]).toBeDefined();
  const { example, ...rest } = schema;
  expect(example).toBeDefined();
  return rest;
}

/** The sentence added to one limitation on 2026-12-23, taken off again; it must be there exactly once. */
function withoutLaterText(slug: string, limitations: unknown): unknown {
  if (slug !== "adverse-media-check") return limitations;
  const later =
    " When a name is searched both as a person and as a company and only one of the two searches fails, the fallback is used only if the other found nothing; otherwise the call fails.";
  const text = JSON.stringify(limitations);
  expect(text.split(later)).toHaveLength(2);
  return JSON.parse(text.replace(later, ""));
}

const EXPECTED_SLUGS = [
  "adverse-media-check",
  "beneficial-ownership-lookup",
  "breach-exposure-check",
  "eu-regulation-search",
  "fr-bodacc-lookup",
  "french-insolvency-check",
  "gdpr-website-check",
  "gleif-l2-children-lookup",
  "gleif-l2-ubo-lookup",
  "insolvency-check",
  "no-bankruptcy-check",
  "risk-narrative-generate",
  "uk-disqualified-director-check",
];

describe("block 0169: publish the approved compliance tool texts", () => {
  it("publishes the thirteen slugs found to differ, and none of the excluded ones", () => {
    expect(PUBLICATIONS_0169.map((p) => p.slug)).toEqual(EXPECTED_SLUGS);
    for (const excluded of [
      "us-sec-filings-extended",
      "uk-cop-check",
      "us-court-search",
      "us-ein-match",
      "company-status-check",
      "invoice-counterparty-check",
      "sanctions-check",
      "pep-check",
      "cz-unreliable-vat-payer",
      "domain-reputation",
      "aml-risk-score",
    ]) {
      expect(PUBLICATIONS_0169.map((p) => p.slug)).not.toContain(excluded);
    }
  });

  for (const p of PUBLICATIONS_0169) {
    it(`${p.slug}: publishes exactly what the manifest text sync would write`, async () => {
      const manifest = await manifestOf(p.slug);
      // Only report-only rows need a block; the sync writes every other one.
      expect(isReportOnly(manifest)).toBe(true);
      const payload = textPayload(manifest);
      expect(p.limitations).toEqual(withoutLaterText(p.slug, payload.limitations));
      if (p.outputSchema) {
        const now = withoutReplacedExample(p.slug, payload.patch.outputSchema as Record<string, unknown>);
        expect(withoutReplacedExample(p.slug, p.outputSchema)).toEqual(withoutLaterFields(p.slug, now));
      }
      if (p.outputFieldReliability) expect(p.outputFieldReliability).toEqual(withoutLaterFields(p.slug, payload.patch.outputFieldReliability));
    });
  }

  it("writes output_schema only for the three slugs whose schema differs, and reliability only for two", () => {
    expect(PUBLICATIONS_0169.filter((p) => p.outputSchema).map((p) => p.slug)).toEqual([
      "adverse-media-check",
      "gdpr-website-check",
      "no-bankruptcy-check",
    ]);
    expect(PUBLICATIONS_0169.filter((p) => p.outputFieldReliability).map((p) => p.slug)).toEqual([
      "adverse-media-check",
      "no-bankruptcy-check",
    ]);
    // Every published schema carries an example, so replacing it keeps no stored one.
    for (const p of PUBLICATIONS_0169) if (p.outputSchema) expect("example" in p.outputSchema, p.slug).toBe(true);
  });

  it("declares a reliability for every top-level output field where both are published", () => {
    for (const p of PUBLICATIONS_0169) {
      if (!p.outputSchema || !p.outputFieldReliability) continue;
      for (const k of Object.keys(p.outputSchema.properties as Record<string, unknown>)) {
        expect(p.outputFieldReliability, `${p.slug}.${k}`).toHaveProperty(k);
      }
    }
  });

  it("runs one statement per slug, each scoped to its own slug, writing only the listed capability columns", async () => {
    const { tx, queries } = recordingTx();
    await runMigration0169_publishComplianceTexts(tx);
    expect(queries).toHaveLength(PUBLICATIONS_0169.length);
    queries.forEach((q, i) => {
      const p = PUBLICATIONS_0169[i];
      const text = flat(q.sql);
      expect(q.params).toContain(p.slug);
      for (const other of PUBLICATIONS_0169) if (other.slug !== p.slug) expect(q.params).not.toContain(other.slug);
      // One static UPDATE: each column is set from its bound value or kept.
      expect(text).toMatch(
        /UPDATE capabilities SET output_schema = COALESCE\(\$(\d+)::jsonb, output_schema\), output_field_reliability = COALESCE\(\$(\d+)::jsonb, output_field_reliability\) WHERE slug = \$\d+ AND \(\(\$\d+::jsonb IS NOT NULL AND output_schema IS DISTINCT FROM \$\d+::jsonb\) OR \(\$\d+::jsonb IS NOT NULL AND output_field_reliability IS DISTINCT FROM \$\d+::jsonb\)\)/,
      );
      // The first seven params are the capability UPDATE's: schema x3 and
      // reliability x3 around the slug, null where the slug does not publish it.
      const schema = p.outputSchema ? JSON.stringify(p.outputSchema) : null;
      const reliability = p.outputFieldReliability ? JSON.stringify(p.outputFieldReliability) : null;
      expect(q.params.slice(0, 7)).toEqual([schema, reliability, p.slug, schema, schema, reliability, reliability]);
      expect(text).toMatch(/DELETE FROM capability_limitations cl WHERE cl\.capability_slug = \$\d+ AND cl\.active = true/);
      expect(text).toMatch(/INSERT INTO capability_limitations/);
      expect(text).toMatch(
        /UPDATE capability_limitations cl SET sort_order = w\.sort_order .* AND cl\.active = true .* AND cl\.sort_order IS DISTINCT FROM w\.sort_order/,
      );
      // Delete and insert only where the capability exists (no orphan rows on a fresh database).
      expect(text.match(/EXISTS \(SELECT 1 FROM capabilities c WHERE c\.slug = \$\d+\)/g)).toHaveLength(2);
    });
  });

  it("never touches the columns the sync owns that already match", async () => {
    const { tx, queries } = recordingTx();
    await runMigration0169_publishComplianceTexts(tx);
    for (const q of queries) {
      const sets = [...flat(q.sql).matchAll(/UPDATE capabilities SET (.*?) WHERE slug/g)].map((m) => m[1]);
      expect(sets).toHaveLength(1);
      expect([...sets[0].matchAll(/(\w+) = COALESCE/g)].map((m) => m[1])).toEqual(["output_schema", "output_field_reliability"]);
    }
  });

  it("writes no updated_at and binds only strings, integers and null (DEC-20260504-A)", async () => {
    const { tx, queries } = recordingTx();
    await runMigration0169_publishComplianceTexts(tx);
    for (const q of queries) {
      expect(q.sql).not.toContain("updated_at");
      expect(q.sql).not.toContain("manifest_text_hash");
      for (const v of q.params) {
        expect(v === null || typeof v === "string" || Number.isInteger(v), `bound ${typeof v}`).toBe(true);
      }
    }
  });

  it("binds every limitation in manifest order, with its index as sort_order", async () => {
    const { tx, queries } = recordingTx();
    await runMigration0169_publishComplianceTexts(tx);
    queries.forEach((q, i) => {
      const p = PUBLICATIONS_0169[i];
      const params = q.params;
      p.limitations.forEach((l, n) => {
        const at = params.findIndex(
          (v, k) => v === n && params[k + 1] === l.title && params[k + 2] === l.limitationText && params[k + 3] === l.category,
        );
        expect(at, `${p.slug} limitation ${n} bound with sort_order ${n}`).toBeGreaterThanOrEqual(0);
        expect(params[at + 4]).toBe(l.severity);
        expect(params[at + 5]).toBe(l.workaround);
      });
      if (p.outputSchema) expect(params).toContain(JSON.stringify(p.outputSchema));
      if (p.outputFieldReliability) expect(params).toContain(JSON.stringify(p.outputFieldReliability));
    });
  });

  it("reports the rows it changed, and no change on a second run", async () => {
    const first = await runMigration0169_publishComplianceTexts(
      recordingTx([
        { capability_updated: 1, deleted: 6, inserted: 6, reordered: 0 },
        { capability_updated: 0, deleted: 6, inserted: 3, reordered: 0 },
      ]).tx,
    );
    expect(first.rows_affected).toBe(22);
    expect(first.outcome).toContain("adverse-media-check (columns 1, limitations -6/+6/~0)");
    expect(first.outcome).toContain("beneficial-ownership-lookup (columns 0, limitations -6/+3/~0)");
    const second = await runMigration0169_publishComplianceTexts(recordingTx().tx);
    expect(second.rows_affected).toBe(0);
    expect(second.outcome).toMatch(/^no change/);
  });

  it("is disjoint from M050 where it writes capability columns", async () => {
    const { CAPABILITY_OUTPUT_CONTRACTS } = await import("./capability-output-contracts.js");
    for (const p of PUBLICATIONS_0169) {
      if (p.outputSchema || p.outputFieldReliability) expect(CAPABILITY_OUTPUT_CONTRACTS[p.slug], p.slug).toBeUndefined();
    }
  });

  it("names no slug another output_schema, reliability or limitations writer touches (ledger known_overlaps)", () => {
    const others = [
      "fear-greed-index", // M063
      "sanctions-check", // M092, M094, M103
      "pep-check", // M092, M093, M102, M103
      "cz-unreliable-vat-payer", // M098
      "domain-reputation", // M086, M098
      "dependency-audit", // M087
      // M106's example slugs
      "contract-extract",
      "agent-trace-analyze",
      "api-docs-generate",
      "meeting-notes-extract",
      "sql-optimize",
      "terms-of-service-extract",
      "crontab-generate",
      "job-posting-analyze",
      "test-case-generate",
    ];
    for (const p of PUBLICATIONS_0169) expect(others).not.toContain(p.slug);
  });

  it("is registered after block 0167 with run policy once", () => {
    expect(BLOCKS.indexOf(runMigration0169_publishComplianceTexts)).toBeGreaterThan(
      BLOCKS.findIndex((b) => b.name.startsWith("runMigration0167_")),
    );
    expect(BLOCK_RUN_POLICY.runMigration0169_publishComplianceTexts?.policy).toBe("once");
  });

  // Independent copies of what changed, so the published wording is pinned
  // even if the manifests and the constants move together.
  it("puts adverse-media-check's source enum back on source, not on the boolean link_resolution_attempted", () => {
    const props = ADVERSE_MEDIA_CHECK_0169.outputSchema?.properties as Record<string, { type: unknown; enum?: unknown }>;
    expect(props.source).toEqual({ type: "string", enum: ["dilisense", "serper"] });
    expect(props.link_resolution_attempted).toEqual({ type: "boolean" });
    expect(props.unresolved_source_links).toEqual({ type: "integer" });
  });

  it("publishes no-bankruptcy-check's deletion fields with their reliability", () => {
    const props = NO_BANKRUPTCY_CHECK_0169.outputSchema?.properties as Record<string, unknown>;
    expect(props).toHaveProperty("is_deleted");
    expect(props).toHaveProperty("deletion_date");
    expect(NO_BANKRUPTCY_CHECK_0169.outputFieldReliability?.is_deleted).toBe("guaranteed");
    expect(NO_BANKRUPTCY_CHECK_0169.outputFieldReliability?.deletion_date).toBe("common");
  });

  it("carries the #1207 limitations and the UK-only ownership coverage", () => {
    expect(INSOLVENCY_CHECK_0169.limitations.map((l) => l.title)).toContain("Unknown company numbers are reported as not found");
    expect(FR_BODACC_LOOKUP_0169.limitations.map((l) => l.title)).toContain("Insolvency count is separate from the display limit");
    expect(BENEFICIAL_OWNERSHIP_LOOKUP_0169.limitations[0].title).toBe("UK only — non-GB inputs return a coverage notice");
  });
});
