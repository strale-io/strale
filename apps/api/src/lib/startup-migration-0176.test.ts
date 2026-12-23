import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  runMigration0176_x402EnableWebDevTools,
  X402_ENABLE_0176,
  X402_ENABLE_0176_LEDGER_KEY,
  X402_SYNC_LATENCY_CEILING_MS_0176,
} from "../startup-migrations/blocks/0176-x402-enable-web-dev-tools.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { ALWAYS_LLM_CAPABILITY_COSTS } from "../startup-migrations/data/llm-capability-costs.js";
import { ASYNC_THRESHOLD_MS } from "./execution-routing.js";
import { VENDOR_TERMS_RECORDS, prohibitedHostsIn } from "./vendor-terms.js";
import { eurCentsToUsdcAtomic } from "./x402-gateway.js";
import { isListingStateEvent } from "../jobs/capability-promotion.js";

/**
 * Block 0176 opens the x402 rail for a named list of web/developer tools.
 * The exclusions the list was built under are enforced here, against the
 * manifests and the code, so a slug added to the list later has to pass the
 * same rules rather than a sentence in a PR body.
 */

const repoRoot = resolve(import.meta.dirname, "../../../..");
const apiRoot = resolve(import.meta.dirname, "../..");

interface Manifest {
  slug: string;
  category: string;
  price_cents: number;
  is_free_tier?: boolean;
  processes_personal_data?: boolean;
  personal_data_categories?: string[];
  gdpr_art_22_classification?: string;
  external_cost_cents?: number;
  avg_latency_ms?: number;
  data_access?: { lane?: string };
}
const manifestOf = (slug: string): Manifest =>
  yaml.load(readFileSync(resolve(repoRoot, "manifests", `${slug}.yaml`), "utf8")) as Manifest;

/** The groups this block is for. */
const WEB_DEV_CATEGORIES = new Set(["developer-tools", "security", "web-scraping", "web-intelligence", "monitoring"]);
/** Never opened by this block, whatever else holds. */
const EXCLUDED_CATEGORIES = new Set(["compliance", "company-data", "finance", "financial"]);
const SCREENING_WORDS = /sanction|(^|-)pep(-|$)|adverse|kyb|kyc|aml|screen/;

const slugs = X402_ENABLE_0176.map((e) => e.slug);

describe("block 0176 slug list obeys the exclusions", () => {
  it("lists exactly the two tools, each once", () => {
    expect([...slugs].sort()).toEqual(["diff-review", "workflow-security-audit"]);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  for (const entry of X402_ENABLE_0176) {
    describe(entry.slug, () => {
      const m = manifestOf(entry.slug);

      it("is in a web or developer-tool group and in no excluded group", () => {
        expect(m.slug).toBe(entry.slug);
        expect(WEB_DEV_CATEGORIES.has(m.category), m.category).toBe(true);
        expect(EXCLUDED_CATEGORIES.has(m.category), m.category).toBe(false);
        expect(SCREENING_WORDS.test(entry.slug)).toBe(false);
      });

      it("processes no personal data and is a data_lookup", () => {
        expect(m.processes_personal_data).toBe(false);
        expect(m.personal_data_categories ?? []).toEqual([]);
        // The DB column defaults to 'data_lookup' when the manifest is silent.
        expect(m.gdpr_art_22_classification ?? "data_lookup").toBe("data_lookup");
        expect(m.data_access?.lane).not.toBe("never");
      });

      it("is not free tier and not DEACTIVATED", () => {
        expect(m.is_free_tier).toBe(false);
        expect(getDeactivatedCapabilities().has(entry.slug)).toBe(false);
      });

      it("has no vendor whose terms do not permit resale, and reaches no prohibited host", () => {
        const records = VENDOR_TERMS_RECORDS.filter((r) => r.capabilities.includes(entry.slug));
        for (const r of records) expect(r.resale, r.vendor).toBe("permitted");
        const src = readFileSync(resolve(apiRoot, "src/capabilities", `${entry.slug}.ts`), "utf8");
        expect(prohibitedHostsIn(src)).toEqual([]);
      });

      it("costs at most 60% of its price in external cost, inside the price band", () => {
        expect(m.price_cents).toBe(entry.priceCents);
        expect(m.price_cents).toBeGreaterThanOrEqual(2);
        expect(m.price_cents).toBeLessThanOrEqual(100);
        const external = ALWAYS_LLM_CAPABILITY_COSTS[entry.slug] ?? m.external_cost_cents ?? 0;
        expect(external).toBeLessThanOrEqual(0.6 * m.price_cents);
      });

      it("converts to an x402 price of at least one US cent, and runs synchronously", () => {
        // USDC atomic units (6 decimals); the cheapest tool on the rail today is $0.0216.
        expect(Number(eurCentsToUsdcAtomic(m.price_cents))).toBeGreaterThanOrEqual(10_000);
        expect(m.avg_latency_ms ?? 0).toBeLessThanOrEqual(ASYNC_THRESHOLD_MS);
      });
    });
  }

  it("uses the async threshold the x402 rails are bound by", () => {
    expect(X402_SYNC_LATENCY_CEILING_MS_0176).toBe(ASYNC_THRESHOLD_MS);
  });

  it("runs once, so a later delisting is not undone", () => {
    expect(BLOCK_RUN_POLICY.runMigration0176_x402EnableWebDevTools?.policy).toBe("once");
  });

  it("writes an event that does not restart the quality floor's window", () => {
    expect(isListingStateEvent("capability_promotion", "x402_opened", "enforce")).toBe(false);
  });
});

describe("block 0176 SQL shape", () => {
  const dialect = new PgDialect();

  function recorder(prior: boolean, opened: string[]) {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    return {
      queries,
      tx: {
        execute: async (q: SQL) => {
          const { sql, params } = dialect.sqlToQuery(q);
          queries.push({ sql, params });
          if (/FROM startup_migration_ledger WHERE/.test(sql)) return prior ? [{ block: X402_ENABLE_0176_LEDGER_KEY }] : [];
          if (/WITH opened AS/.test(sql)) return opened.map((slug) => ({ slug }));
          return [];
        },
      },
    };
  }

  it("binds no Date or Buffer, and only ever sets x402_enabled to true", async () => {
    const r = recorder(false, ["diff-review"]);
    await runMigration0176_x402EnableWebDevTools(r.tx as never);
    for (const q of r.queries) {
      for (const p of q.params) {
        expect(p instanceof Date).toBe(false);
        expect(Buffer.isBuffer(p)).toBe(false);
      }
      // Every SET clause (up to its WHERE) leaves x402_enabled true or alone.
      for (const set of q.sql.matchAll(/\bSET\b([\s\S]*?)\bWHERE\b/gi)) {
        expect(set[1]).not.toMatch(/x402_enabled\s*=\s*false/i);
      }
    }
    const update = r.queries.find((q) => /WITH opened AS/.test(q.sql))!;
    expect(update.sql).toMatch(/SET x402_enabled = true,\s*updated_at = now\(\)\s*WHERE slug IN/);
    // The slug list is bound, one parameter per slug, and nothing else names a slug.
    expect(update.params.filter((p) => typeof p === "string" && slugs.includes(p)).sort()).toEqual([...slugs].sort());
    expect(update.sql).not.toMatch(/visible\s*=\s*true\s*,|lifecycle_state\s*=\s*'/);
  });

  it("does nothing once its ledger key exists", async () => {
    const r = recorder(true, ["diff-review"]);
    const res = await runMigration0176_x402EnableWebDevTools(r.tx as never);
    expect(res.rows_affected).toBe(0);
    expect(r.queries.some((q) => /UPDATE capabilities/.test(q.sql))).toBe(false);
  });
});
