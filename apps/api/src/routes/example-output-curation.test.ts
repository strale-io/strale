/**
 * WP0 §3 (CR-14 / N3) — public example output must be curated, never
 * customer-derived.
 *
 * GET /v1/internal/capabilities/:slug/example-output is exposed anonymously
 * through the /v1/public/ops allowlist and rendered on the public capability
 * detail page. It selects the newest passing row from `test_results`.
 *
 * The hazard: `recordPiggybackResult()` writes the verbatim output of real
 * customer /v1/do calls into `test_results` as `test_type = 'piggyback'` with
 * `passed = true`. Paid capabilities are not proactively tested, so for many of
 * them the freshest qualifying row was a customer's actual output — for a
 * compliance capability, personal data about a screened individual — published
 * as an "example" and labelled "real fixture data" by the frontend. Production
 * held 508 such rows at re-audit time.
 *
 * Discriminating property: pre-fix the query carried no test_type restriction,
 * so a piggyback row could be selected. This test asserts the restriction is
 * present in the SQL the handler actually builds at runtime, and that the
 * customer-derived type is not among the permitted ones.
 *
 * WP1's ephemeral-Postgres lane upgrades this to a data-level test (insert a
 * piggyback row, assert it is never returned). Until that lane exists, the
 * generated query is the strongest mechanizable artifact available.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { registerDataAccess } from "../lib/data-access.js";
import { registerPersonalDataLabel } from "../lib/example-output-policy.js";

const executed: unknown[] = [];

vi.mock("../db/index.js", () => ({
  getDb: () => ({
    execute: (query: unknown) => {
      executed.push(query);
      return Promise.resolve([]);
    },
  }),
}));

/** Rebuild the SQL text from a drizzle sql`` template object. */
function sqlTextOf(query: any): string {
  const chunks = query?.queryChunks ?? [];
  return chunks
    .map((chunk: any) => {
      if (typeof chunk === "string") return chunk;
      if (Array.isArray(chunk?.value)) return chunk.value.join("");
      return "";
    })
    .join(" ");
}

/** Give a made-up tool the manifest facts that open its example, so the query itself is what a test sees. */
function openExample(slug: string) {
  registerDataAccess(slug, { lane: "not_applicable", acquisition_method: "computed" });
  registerPersonalDataLabel(slug, false);
}

async function callExampleOutput(slug: string) {
  if (slug.startsWith("curation-probe-")) openExample(slug);
  const { internalTestsRoute } = await import("./internal-tests.js");
  return internalTestsRoute.request(`/capabilities/${slug}/example-output`);
}

describe("GET /capabilities/:slug/example-output curation", () => {
  beforeEach(() => {
    executed.length = 0;
  });

  it("restricts the example source to authored fixture test types", async () => {
    // Distinct slug per test — the handler memoises responses by slug.
    await callExampleOutput("curation-probe-allowlist");
    expect(executed.length).toBeGreaterThan(0);

    const text = sqlTextOf(executed[0]);
    expect(text).toContain("test_type");
    expect(text).toContain("known_answer");
    expect(text).toContain("edge_case");
    // A positive allowlist, never customer-derived 'piggyback' rows.
    const allowlistAt = text.indexOf("test_type IN");
    expect(allowlistAt).toBeGreaterThan(-1);
    expect(text.slice(allowlistAt)).not.toContain("piggyback");
  });

  it("fails closed for the Art. 22 screening classes", async () => {
    // The decisive gate. test_type describes how a fixture is used, not
    // whether its content may be published — an operator can create a
    // 'known_answer' suite from arbitrary input. A sanctions/PEP/adverse-media
    // output asserts something about a named person, so the surface must
    // refuse regardless of which suite produced the row.
    await callExampleOutput("curation-probe-screening");
    const text = sqlTextOf(executed[0]).replace(/\s+/g, " ");
    expect(text).toContain("gdpr_art_22_classification");
    expect(text).toContain("screening_signal");
    expect(text).toContain("risk_synthesis");
    // Must be an exclusion, not an inclusion.
    expect(text).toContain("NOT IN");
  });

  it("requires the suite to belong to the result's capability", async () => {
    // The join is on suite id alone, so without this a result carrying
    // capability A's slug could be published under a suite row for B.
    await callExampleOutput("curation-probe-slug-match");
    const text = sqlTextOf(executed[0]).replace(/\s+/g, " ");
    expect(text).toContain("ts.capability_slug = tr.capability_slug");
  });

  it("excludes retired suites", async () => {
    await callExampleOutput("curation-probe-active");
    const text = sqlTextOf(executed[0]).replace(/\s+/g, " ");
    expect(text).toContain("ts.active = true");
  });

  it("answers for a tool that reads pages picked at run time as if it had no example, without asking the database", async () => {
    const res = await callExampleOutput("search-and-read");
    expect(res.status).toBe(404);
    expect(executed).toEqual([]);
  });

  it("is closed for a tool nobody has described yet, with the same answer as a tool without an example", async () => {
    const closed = await callExampleOutput("new-tool-without-facts");
    expect(closed.status).toBe(404);
    expect(executed).toEqual([]);
    const empty = await callExampleOutput("curation-probe-empty");
    expect(executed).toHaveLength(1);
    const text = async (res: Response) => (await res.text()).replace(/new-tool-without-facts|curation-probe-empty/g, "X");
    expect(empty.status).toBe(404);
    expect(await text(closed)).toBe(await text(empty));
  });
});
