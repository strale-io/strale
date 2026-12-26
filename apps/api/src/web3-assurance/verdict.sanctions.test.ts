/**
 * Regression: a sanctions hit must reach the Web3 Assurance verdict.
 *
 * sanctions-check answers `is_sanctioned`; the verdict read `is_match` and
 * `matched`, so a listed counterparty raised no flag and could be rated
 * "proceed". The evidence here comes from the real check, with only the
 * vendor's HTTP answer stubbed, so a rename on either side fails this test.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import "../capabilities/sanctions-check.js";
import { getEvaluator, computeVerdict } from "./index.js";
import { buildExplanationChain } from "./explanation.js";
import type { ComposeResult } from "./composer.js";

async function screen(records: unknown[]): Promise<ComposeResult> {
  vi.stubEnv("DILISENSE_API_KEY", "test-dilisense");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ found_records: records }), { status: 200 })),
  );
  const context = {
    target: "listed-protocol",
    targetType: "protocol" as const,
    chain: "ethereum",
    mode: "outbound" as const,
  };
  const result = await getEvaluator("sanctions")!.run(context);
  expect(result.ok).toBe(true);
  return {
    context,
    results: [{ evaluator: "sanctions", ms: 0, cached: false, ...result }],
    evidence: { sanctions: result.evidence },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("web3-assurance: sanctions screening result in the verdict", () => {
  it("blocks on a sanctions hit and shows the match as evidence", async () => {
    const composed = await screen([
      { id: "rec-1", name: "Listed Protocol", source_id: "us_ofac_sdn", source_type: "SANCTION" },
    ]);
    const verdict = computeVerdict(composed);

    expect(verdict.critical_flags).toContain("sanctions:match");
    expect(verdict.reason_codes).toContain("SANCTIONS_MATCH");
    expect(verdict.verdict).toBe("block");

    const link = buildExplanationChain(composed, verdict).find((l) => l.reason_code === "SANCTIONS_MATCH");
    expect(link?.evidence_excerpt).toMatchObject({
      is_sanctioned: true,
      match_count: 1,
      matches: [{ name: "Listed Protocol" }],
    });
  });

  it("raises no sanctions flag when the screen finds nothing", async () => {
    const verdict = computeVerdict(await screen([]));

    expect(verdict.critical_flags).not.toContain("sanctions:match");
    expect(verdict.verdict).toBe("proceed");
  });
});
