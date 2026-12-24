import { describe, expect, it } from "vitest";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import {
  BUNDLE_COPY_UPDATES,
  COMPANY_NAME_PEP_SLUGS,
  runMigration0161_dropCompanyNamePepSteps,
} from "../startup-migrations/blocks/0161-drop-company-name-pep-steps.js";
import { AGENT_DESCRIPTIONS_0199, DESCRIPTIONS_0199, LONG_DESCRIPTIONS_0199 } from "../startup-migrations/blocks/0199-diligence-bundle-records.js";

/** The text a bundle has once block 0199, which runs later and matches the exact old text, has run. */
const after0199 = (changes: typeof DESCRIPTIONS_0199, slug: string, text: string) =>
  changes.find((c) => c.slug === slug && c.from === text)?.to ?? text;

describe("block 0161: company-name PEP steps (audit item 3)", () => {
  it("is registered after block 0160 with run policy once", () => {
    expect(BLOCKS.indexOf(runMigration0161_dropCompanyNamePepSteps)).toBeGreaterThan(
      BLOCKS.findIndex((b) => b.name.startsWith("runMigration0160_")),
    );
    expect(BLOCK_RUN_POLICY.runMigration0161_dropCompanyNamePepSteps?.policy).toBe("once");
  });

  it("writes the copy the catalogue declares, with block 0199 after it, for every slug it touches", () => {
    expect(BUNDLE_COPY_UPDATES.map((u) => u.slug)).toEqual([...COMPANY_NAME_PEP_SLUGS]);
    for (const u of BUNDLE_COPY_UPDATES) {
      const def = SOLUTIONS.find((s) => s.slug === u.slug)!;
      expect(def.description).toBe(after0199(DESCRIPTIONS_0199, u.slug, u.toDescription));
      if (u.longDescription) expect(def.longDescription).toBe(after0199(LONG_DESCRIPTIONS_0199, u.slug, u.longDescription.to));
      if (u.agentDescription) expect(def.agentDescription).toBe(after0199(AGENT_DESCRIPTIONS_0199, u.slug, u.agentDescription.to));
      expect(def.steps.some((st) => st.capabilitySlug === "pep-check")).toBe(false);
    }
  });
});
