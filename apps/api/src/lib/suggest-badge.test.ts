// /v1/suggest must not say "Tested by Strale's automated quality suite" about
// a tool the suite has never run: tests_total 0 or last_tested_at null.
import { describe, expect, it, vi } from "vitest";

vi.mock("../db/index.js", () => ({ getDb: () => { throw new Error("no db in this test"); } }));

import { suiteBadge } from "./trust-helpers.js";
import { responseFromPicks, type CatalogItem } from "./suggest.js";

const TESTED_LABEL = "Tested by Strale's automated quality suite";

describe("suggest badge", () => {
  it("gives no badge without a recorded test run", () => {
    expect(suiteBadge(0, null, null)).toEqual({ badge: null, badge_label: null });
    expect(suiteBadge(0, "2026-12-01T00:00:00.000Z", null)).toEqual({ badge: null, badge_label: null });
    expect(suiteBadge(4, null, null)).toEqual({ badge: null, badge_label: null });
  });

  it("keeps the tested badge when the suite has run", () => {
    expect(suiteBadge(4, "2026-12-01T00:00:00.000Z", null)).toEqual({ badge: "strale_tested", badge_label: TESTED_LABEL });
  });

  it("does not stamp an untested solution with the tested badge", () => {
    const solution = (badge: string | null) => ({
      type: "solution", slug: "kyb-essentials-se", name: "KYB Essentials", description: "Bundle", priceCents: 150,
      steps: [], stepCount: 0, geography: "SE",
      trustSummary: { badge, badge_label: badge ? TESTED_LABEL : null, avg_response_time_ms: null,
        tests_passing: 0, tests_total: badge ? 3 : 0, last_tested_at: badge ? "2026-12-01T00:00:00.000Z" : null, data_source: "internal_testing" },
    }) as unknown as CatalogItem;
    const untested = responseFromPicks("kyb", [{ item: solution(null), reason: "r" }], 3, 1).recommendation!;
    expect(untested.badge).toBeUndefined();
    expect(JSON.stringify(untested)).not.toContain(TESTED_LABEL);
    const tested = responseFromPicks("kyb", [{ item: solution("strale_tested"), reason: "r" }], 3, 1).recommendation!;
    expect(tested.badge).toBe("strale_tested");
  });
});
