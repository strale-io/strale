import { describe, expect, it } from "vitest";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import {
  BUNDLE_COPY_UPDATES,
  COMPANY_NAME_PEP_SLUGS,
  runMigration0161_dropCompanyNamePepSteps,
} from "../startup-migrations/blocks/0161-drop-company-name-pep-steps.js";
import { US_COPY_CHANGES } from "../startup-migrations/blocks/0188-fr-insolvency-step-us-copy.js";

describe("block 0161: company-name PEP steps (audit item 3)", () => {
  it("is registered after block 0160 with run policy once", () => {
    expect(BLOCKS.indexOf(runMigration0161_dropCompanyNamePepSteps)).toBeGreaterThan(
      BLOCKS.findIndex((b) => b.name.startsWith("runMigration0160_")),
    );
    expect(BLOCK_RUN_POLICY.runMigration0161_dropCompanyNamePepSteps?.policy).toBe("once");
  });

  it("writes the same copy the catalogue now declares, for every slug it touches", () => {
    expect(BUNDLE_COPY_UPDATES.map((u) => u.slug)).toEqual([...COMPANY_NAME_PEP_SLUGS]);
    for (const u of BUNDLE_COPY_UPDATES) {
      const def = SOLUTIONS.find((s) => s.slug === u.slug)!;
      // Block 0188 later narrowed the US text; its changes apply on top of this copy.
      const description = US_COPY_CHANGES
        .filter((c) => c.slug === u.slug && c.column === "description")
        .reduce((text, c) => text.replace(c.change.from, c.change.to), u.toDescription);
      expect(def.description).toBe(description);
      if (u.longDescription) expect(def.longDescription).toBe(u.longDescription.to);
      if (u.agentDescription) expect(def.agentDescription).toBe(u.agentDescription.to);
      expect(def.steps.some((st) => st.capabilitySlug === "pep-check")).toBe(false);
    }
  });
});
