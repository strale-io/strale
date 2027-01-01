/**
 * P-035 (promise audit): the regulatory statements written into every audit
 * record must say what the record holds, and no more.
 *
 * Before this change the records said "Full execution logging", "Complete
 * processing record", claimed EU AI Act Article 14 ("Human oversight
 * classification documented") on calls that run with no oversight at all,
 * offered GET/DELETE access on free-tier rows nobody can reach, and told the
 * reader "No human review required" — a call that is the customer's to make.
 * Each assertion below fails against that text.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("./audit-token.js", () => ({
  getShareableUrl: () => ({ url: "https://example.test/audit", expiresAt: "2026-12-31T00:00:00.000Z" }),
}));

import { buildFullAudit, buildFailureAudit } from "./do/audit.js";
import { buildRegulatoryMapping } from "./compliance-profile.js";
import { __buildX402AuditTrailForTests as buildX402 } from "../routes/x402-gateway-v2.js";
import { AUDIT_REGULATION_TEXT } from "./audit-regulation-text.js";
import type { CapabilityInfo } from "./do/types.js";

function cap(transparencyTag: string): CapabilityInfo {
  return {
    id: "c1",
    slug: "test-capability",
    name: "Test",
    priceCents: 5,
    lifecycleState: "active",
    capabilityType: "stable_api",
    transparencyTag,
    dataSource: "Test source",
    dataClassification: "public",
    inputSchema: { type: "object", properties: { q: { type: "string" } } },
    freshnessCategory: "live-fetch",
    isFreeTier: false,
    dataUpdateCycleDays: null,
    datasetLastUpdated: null,
    processesPersonalData: false,
    personalDataCategories: [],
  };
}

function full(tag: string, marker: string) {
  return buildFullAudit({
    transactionId: "tx-1",
    startTime: Date.parse("2026-12-19T12:00:00Z"),
    capability: cap(tag),
    marker,
    executionMode: "sync",
    latencyMs: 10,
    executionInput: { q: "x" },
    output: { a: 1 },
    outputSchema: null,
    provenance: { source: "test", fetched_at: "2026-12-19T12:00:00Z" },
  });
}

function failure(tag: string) {
  return buildFailureAudit({
    transactionId: "tx-1",
    startTime: Date.parse("2026-12-19T12:00:00Z"),
    capability: cap(tag),
    executionInput: { q: "x" },
    errorMessage: "upstream failed",
    executionMode: "sync",
  });
}

// Words that overstate what one call's metadata is.
const OVERSTATEMENT = /\b(full|complete|fully compliant|compliant|guarantee|ensures?|required)\b/i;

function allStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(allStrings);
  if (value && typeof value === "object") return Object.values(value).flatMap(allStrings);
  return [];
}

describe("audit record regulatory statements (P-035)", () => {
  for (const [label, build] of [
    ["success, AI capability", () => full("ai_generated", "ai_generated")],
    ["failure, AI capability", () => failure("ai_generated")],
  ] as const) {
    it(`${label}: no Article 14 and no overstatement`, () => {
      const regs = build().compliance.regulations_addressed as Record<string, Record<string, string>>;
      expect(regs.eu_ai_act).toBeDefined();
      expect(Object.keys(regs.eu_ai_act)).not.toContain("article_14");
      for (const text of allStrings(regs.eu_ai_act).concat(regs.gdpr.article_30)) {
        expect(text).not.toMatch(OVERSTATEMENT);
      }
    });

    it(`${label}: access and deletion are scoped to API-key calls`, () => {
      const gdpr = (build().compliance.regulations_addressed as { gdpr: Record<string, string> }).gdpr;
      expect(gdpr.article_15).toMatch(/^For calls made with an API key, /);
      expect(gdpr.article_17).toMatch(/^For calls made with an API key, /);
      expect(gdpr.article_15).toContain("GET /v1/transactions/tx-1");
      expect(gdpr.article_17).toContain("DELETE /v1/transactions/tx-1");
    });
  }

  it("algorithmic calls make no EU AI Act statement, success or failure", () => {
    expect(full("algorithmic", "algorithmic").compliance.regulations_addressed).not.toHaveProperty("eu_ai_act");
    expect(failure("algorithmic").compliance.regulations_addressed).not.toHaveProperty("eu_ai_act");
  });

  it("human oversight description states what happened, not what is required", () => {
    const d = full("ai_generated", "ai_generated").compliance.human_oversight_description;
    expect(d).not.toMatch(/required/i);
    expect(d).not.toMatch(/schema validation/i);
    expect(d).toMatch(/No person reviewed this call/);
  });

  it("every shared statement avoids overstatement", () => {
    for (const text of Object.values(AUDIT_REGULATION_TEXT)) {
      expect(text).not.toMatch(OVERSTATEMENT);
    }
  });

  it("the compliance profile no longer lists EU AI Act Article 14", () => {
    const items = buildRegulatoryMapping({ hasAI: true, geography: "eu", capabilitySlugs: [] });
    const refs = items.filter((i) => i.framework === "EU AI Act").map((i) => i.reference);
    expect(refs).toEqual(["Article 12", "Article 13", "Article 50"]);
  });

  it("each statement names only fields its record actually carries", () => {
    const ok = full("ai_generated", "ai_generated");
    for (const f of ["timestamp", "completed_at", "data_source", "latency_ms", "input_hash", "data_classification", "data_jurisdiction", "transparency_marker"]) {
      expect(ok, f).toHaveProperty(f);
    }
    const failed = failure("ai_generated");
    for (const f of ["started_at", "failed_at", "data_source", "latency_ms", "input_hash", "error_message", "data_classification", "data_jurisdiction", "transparency_marker"]) {
      expect(failed, f).toHaveProperty(f);
    }
  });
});

describe("x402 audit record statements (P-035)", () => {
  function x402(tag: string, slug = "test-capability") {
    return buildX402({
      transactionId: "tx-9",
      cap: {
        slug,
        transparencyTag: tag,
        capabilityType: "stable_api",
        dataSource: "Test source",
        dataClassification: "public",
        processesPersonalData: false,
        personalDataCategories: [],
        outputSchema: null,
      },
      inputs: { q: "x" },
      output: { a: 1 },
      latencyMs: 10,
      priceUsd: 0.05,
      settlementId: "0xsettle",
      payerAddress: "0xpayer",
    }) as Record<string, unknown> & { compliance: Record<string, unknown> };
  }

  it("names an LLM only for a tool that uses one", () => {
    const said = (slug?: string) => (x402("ai_generated", slug).compliance as { ai_involvement: string }).ai_involvement;
    expect(said()).toBe("Fully AI — LLM generates or transforms output");
    expect(said("speech-to-text")).toBe("Speech recognition model run by Strale; no LLM and no outside AI provider involved");
  });

  it("algorithmic x402 calls make no EU AI Act statement", () => {
    expect(x402("algorithmic").compliance.regulations_addressed).not.toHaveProperty("eu_ai_act");
  });

  it("AI x402 calls state articles 12, 13 and 50 in the shared wording, and no article 14", () => {
    const regs = x402("ai_generated").compliance.regulations_addressed as { eu_ai_act: Record<string, string> };
    expect(regs.eu_ai_act).toEqual({
      article_12: AUDIT_REGULATION_TEXT.x402_ai_act_article_12,
      article_13: AUDIT_REGULATION_TEXT.ai_act_article_13,
      article_50: AUDIT_REGULATION_TEXT.ai_act_article_50,
    });
  });

  it("offers no access or deletion endpoint, since x402 rows have no account", () => {
    const c = x402("ai_generated").compliance;
    expect(c).not.toHaveProperty("access_endpoint");
    expect(c).not.toHaveProperty("deletion_endpoint");
    expect((c.regulations_addressed as { gdpr: Record<string, string> }).gdpr).toEqual({
      article_30: AUDIT_REGULATION_TEXT.gdpr_article_30,
    });
  });

  it("carries the fields its article 12 statement names", () => {
    const r = x402("ai_generated");
    for (const f of ["timestamp", "data_source", "latency_ms", "input_hash", "payment_method", "price_usd"]) {
      expect(r, f).toHaveProperty(f);
    }
  });
});
