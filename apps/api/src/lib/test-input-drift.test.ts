/**
 * Regression coverage for the fixture-input-drift gap:
 * `irish-company-data`, `lithuanian-company-data`, `swiss-company-data`
 * (handoff/_general/from-code/2026-09-11-recapture-refusal-lock.md).
 *
 * The `checkDependencyHealthDrift` tests were proved by planting: with
 * `deriveDependencyHealthInput` temporarily changed to always return `{}`
 * (ignoring `health_check_input` and the known_answer fallback) they failed;
 * restoring the real derivation made them pass again.
 */
import { describe, expect, it } from "vitest";
import { checkDependencyHealthDrift, deriveDependencyHealthInput } from "./test-input-drift.js";
import type { Manifest } from "./capability-manifest-types.js";

function manifestWith(testFixtures: Manifest["test_fixtures"]): Pick<Manifest, "test_fixtures"> {
  return { test_fixtures: testFixtures };
}

describe("deriveDependencyHealthInput", () => {
  it("uses health_check_input when the manifest declares one", () => {
    const manifest = manifestWith({ health_check_input: { cro_number: "513174" } });
    expect(deriveDependencyHealthInput(manifest)).toEqual({ cro_number: "513174" });
  });

  it("falls back to the first known_answer fixture's input when there is no health_check_input", () => {
    const manifest = manifestWith({
      known_answer: { input: { uid: "CHE-101.602.521" }, expected_fields: [] },
    });
    expect(deriveDependencyHealthInput(manifest)).toEqual({ uid: "CHE-101.602.521" });
  });

  it("falls back to {} when neither exists", () => {
    expect(deriveDependencyHealthInput(manifestWith(undefined))).toEqual({});
  });
});

describe("checkDependencyHealthDrift", () => {
  // The actual incident: manifest corrected (cro_number 461461 -> 513174),
  // stored dependency_health row never resynced.
  it("detects drift when the manifest's health_check_input changed after the row was written", () => {
    const staleManifest = manifestWith({ health_check_input: { cro_number: "461461" } });
    const correctedManifest = manifestWith({ health_check_input: { cro_number: "513174" } });

    const stored = { cro_number: "461461" }; // what the DB row still holds

    expect(checkDependencyHealthDrift("irish-company-data", stored, staleManifest).drifted).toBe(false);
    const afterCorrection = checkDependencyHealthDrift("irish-company-data", stored, correctedManifest);
    expect(afterCorrection.drifted).toBe(true);
    expect(afterCorrection.derivedInput).toEqual({ cro_number: "513174" });
  });

  it("reports no drift once the stored input matches the current manifest", () => {
    const manifest = manifestWith({ health_check_input: { company_code: "304151376" } });
    const stored = { company_code: "304151376" };
    expect(checkDependencyHealthDrift("lithuanian-company-data", stored, manifest).drifted).toBe(false);
  });
});
