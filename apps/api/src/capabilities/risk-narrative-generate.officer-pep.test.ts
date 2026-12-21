/**
 * Audit item 3 (2026-12-21): KYB Complete now runs officer-pep-screen, which
 * reports `any_pep` over the company's officers rather than pep-check's
 * `is_pep`. The deterministic assessment (used without an Anthropic key and
 * whenever a registry status must be preserved) has to flag it the same way,
 * and say when the screen did not cover every listed officer.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./risk-narrative-generate.js";

afterEach(() => { vi.unstubAllEnvs(); });

async function assess(checkResults: Record<string, unknown>) {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  const { output } = await getDirectExecutor("risk-narrative-generate")!({ check_results: checkResults, context: "kyb" });
  return output as { flags: Array<{ severity: string; finding: string; source_check?: string }> };
}

const registry = { "norwegian-company-data": { company_name: "EXAMPLE AS", status: "active" } };

describe("deterministic assessment of officer-pep-screen", () => {
  it("flags a PEP among the officers", async () => {
    const out = await assess({ ...registry, "officer-pep-screen": { any_pep: true, all_people_screened: true, screened_count: 2 } });
    expect(out.flags).toContainEqual(expect.objectContaining({
      source_check: "officer-pep-screen", severity: "medium",
      finding: "A company officer matched a Politically Exposed Person (PEP) list",
    }));
  });

  it("raises nothing when every officer was screened and none matched", async () => {
    const out = await assess({ ...registry, "officer-pep-screen": { any_pep: false, all_people_screened: true, screened_count: 2 } });
    expect(out.flags.filter((f) => f.source_check === "officer-pep-screen")).toEqual([]);
  });

  it("notes officers left unscreened", async () => {
    const out = await assess({ ...registry, "officer-pep-screen": { any_pep: false, all_people_screened: false, screened_count: 5, unscreened_count: 3 } });
    expect(out.flags).toContainEqual(expect.objectContaining({
      source_check: "officer-pep-screen", severity: "low",
      finding: "Not every officer the registry lists was screened for PEP status",
    }));
  });

  it("keeps pep-check's own wording", async () => {
    const out = await assess({ ...registry, "pep-check": { is_pep: true } });
    expect(out.flags).toContainEqual(expect.objectContaining({ source_check: "pep-check", finding: "Politically Exposed Person (PEP) match detected" }));
  });
});
