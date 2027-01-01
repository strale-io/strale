import { describe, expect, it, beforeAll } from "vitest";

// audit.ts transitively imports audit-token.ts which requires
// AUDIT_HMAC_SECRET >= 32 chars at module load. Set before dynamic import.
beforeAll(() => {
  process.env.AUDIT_HMAC_SECRET ??= "unit-test-audit-secret-plenty-of-entropy-0123456789";
  process.env.ADMIN_SECRET ??= "unit-test-admin-secret-plenty-of-entropy-0123456789";
});

type Extractor = (auditTrail: unknown, fallbackTotalLatencyMs: number | null) => Map<string, number>;

let extract: Extractor;

beforeAll(async () => {
  const mod = await import("./audit.js");
  extract = mod.extractStoredStepLatencies as Extractor;
});

describe("extractStoredStepLatencies — CCO #1 + #2", () => {
  describe("solution rows (multi-step audit_trail.steps[])", () => {
    it("returns map of capabilitySlug → real latencyMs", () => {
      const auditTrail = {
        solutionSlug: "kyb-essentials-se",
        steps: [
          { index: 0, capabilitySlug: "vat-validate", status: "completed", latencyMs: 4500, error: null },
          { index: 1, capabilitySlug: "swedish-company-data", status: "completed", latencyMs: 12, error: null },
          { index: 2, capabilitySlug: "sanctions-check", status: "completed", latencyMs: 1, error: null },
        ],
        stepsSucceeded: 3,
        stepsFailed: 0,
        totalLatencyMs: 4513,
        refunded: false,
      };

      const map = extract(auditTrail, 4513);

      expect(map.get("vat-validate")).toBe(4500);
      expect(map.get("swedish-company-data")).toBe(12);
      expect(map.get("sanctions-check")).toBe(1);
      expect(map.size).toBe(3);
    });

    it("CCO #2 regression guard: does NOT fabricate even-division per-step latency", () => {
      // Pre-fix: every step rendered as ~floor(4513/3) = 1504ms. Fix
      // returns the REAL latencies so the 4500ms outlier is visible to
      // an auditor — exactly the failure pattern that needs to be visible.
      const auditTrail = {
        steps: [
          { capabilitySlug: "step-a", latencyMs: 4500 },
          { capabilitySlug: "step-b", latencyMs: 12 },
          { capabilitySlug: "step-c", latencyMs: 1 },
        ],
      };

      const map = extract(auditTrail, 4513);

      // The outlier is preserved
      expect(map.get("step-a")).toBe(4500);
      // The fast steps are NOT smeared into a fabricated average
      expect(map.get("step-b")).toBe(12);
      expect(map.get("step-c")).toBe(1);
      // None of the values are even-division of total_latency / step_count
      expect(map.get("step-a")).not.toBe(Math.floor(4513 / 3));
      expect(map.get("step-b")).not.toBe(Math.floor(4513 / 3));
    });

    it("skips steps with malformed entries", () => {
      const auditTrail = {
        steps: [
          { capabilitySlug: "good", latencyMs: 100 },
          { capabilitySlug: "bad", latencyMs: "not-a-number" }, // malformed
          { capabilitySlug: "alsoGood", latencyMs: 200 },
          { latencyMs: 300 }, // missing slug
        ],
      };

      const map = extract(auditTrail, null);

      expect(map.get("good")).toBe(100);
      expect(map.get("alsoGood")).toBe(200);
      expect(map.has("bad")).toBe(false);
      expect(map.size).toBe(2);
    });
  });

  describe("capability rows (single-step audit_trail with top-level latency_ms)", () => {
    it("returns single __single entry with stored latency_ms", () => {
      const auditTrail = {
        transaction_id: "txn_abc",
        capability: "sanctions-check",
        latency_ms: 437,
        data_source: "Dilisense consolidated",
      };

      const map = extract(auditTrail, 437);
      expect(map.get("__single")).toBe(437);
      expect(map.size).toBe(1);
    });
  });

  describe("legacy rows (no stored audit_trail)", () => {
    it("falls back to row-level latencyMs when audit_trail is null", () => {
      const map = extract(null, 250);
      expect(map.get("__single")).toBe(250);
    });

    it("returns empty map when both audit_trail and fallback are absent", () => {
      const map = extract(null, null);
      expect(map.size).toBe(0);
    });

    it("returns empty when audit_trail is wrong shape (no steps[], no latency_ms)", () => {
      const auditTrail = { someOtherShape: "ignored" };
      const map = extract(auditTrail, null);
      expect(map.size).toBe(0);
    });
  });

  describe("edge cases", () => {
    it("handles empty steps[] gracefully (returns empty map, not crash)", () => {
      const auditTrail = { steps: [] };
      const map = extract(auditTrail, null);
      expect(map.size).toBe(0);
    });

    it("does not throw on undefined input", () => {
      expect(() => extract(undefined, null)).not.toThrow();
    });

    it("does not throw on string input (defensive)", () => {
      expect(() => extract("not-an-object", null)).not.toThrow();
    });
  });
});

describe("what the record says about AI", () => {
  const profile = (over: Record<string, unknown>) => ({
    entity_slug: "summarize", ai_involvement: "fully_ai" as const, ai_steps_count: 1, total_steps: 1, data_sources: [{ slug: "summarize" }], ...over,
  });

  it("names Strale's own speech model, and never calls it an LLM's output", async () => {
    const { aiInvolvementLabel, stepClassification, stepTransparency, transparencyDescription } = await import("./audit.js");
    const own = "Speech recognition model run by Strale; no LLM and no outside AI provider involved";
    expect(transparencyDescription("speech-to-text", "ai_generated")).toBe(own);
    expect(stepClassification({ slug: "speech-to-text", type: "computed" })).toBe("AI model run by Strale");
    expect(stepTransparency({ slug: "speech-to-text", transparency: "ai_generated" })).toBe("ai_model");
    expect(["algorithmic", "ai_generated", "mixed"].map((transparency) => stepTransparency({ slug: "summarize", transparency })))
      .toEqual(["algorithmic", "llm_assisted", "llm_assisted"]);
    expect(["ai", "scrape", "computed", "api"].map((type) => stepClassification({ slug: "summarize", type })))
      .toEqual(["AI-assisted extraction", "Web source", "Deterministic computation", "Public API"]);
    expect(aiInvolvementLabel(profile({ entity_slug: "speech-to-text", data_sources: [{ slug: "speech-to-text" }] }))).toBe(own);
    expect(aiInvolvementLabel(profile({ entity_slug: "bundle", ai_involvement: "mixed", total_steps: 2, data_sources: [{ slug: "speech-to-text" }, { slug: "vat-validate" }] })))
      .toBe("Mixed — 1/2 steps uses AI");
  });

  it("says the same as before for every other tool", async () => {
    const { aiInvolvementLabel, transparencyDescription } = await import("./audit.js");
    expect(transparencyDescription("summarize", "ai_generated")).toBe("LLM generates or transforms the output");
    expect(aiInvolvementLabel(profile({}))).toBe("Fully AI — every step uses an LLM");
    expect(aiInvolvementLabel(profile({ ai_involvement: "none" }))).toBe("None — fully algorithmic");
  });
});

describe("extractStoredPersonalData", () => {
  let stored: typeof import("./audit.js")["extractStoredPersonalData"];
  beforeAll(async () => { stored = (await import("./audit.js")).extractStoredPersonalData; });

  it("returns the label the call stored, a stored no included", () => {
    expect(stored({ compliance: { personal_data_processed: false, personal_data_categories: [] } })).toEqual({ processed: false, categories: [] });
    expect(stored({ compliance: { personal_data_processed: true, personal_data_categories: ["name", "email"] } })).toEqual({ processed: true, categories: ["name", "email"] });
    expect(stored({ compliance: { personal_data_processed: true, personal_data_categories: null } })).toEqual({ processed: true, categories: [] });
  });

  it("returns null when no label is stored, so the tool's present label is used", () => {
    for (const trail of [null, undefined, "text", {}, { steps: [] }, { compliance: null }, { compliance: { personal_data_processed: "no" } }]) {
      expect(stored(trail)).toBeNull();
    }
  });
});
